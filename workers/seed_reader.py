# /// script
# requires-python = ">=3.11"
# dependencies = [
#   "paho-mqtt>=2",
#   "gpiozero>=2; platform_machine == 'aarch64'",
#   "lgpio>=0.2; platform_machine == 'aarch64'",
# ]
# ///
"""Seed reader: counts seed-sensor pulses on GPIO and publishes one message per row
every interval (agridex/seed/row/<n>).

On the Pi:   SEED_PINS=17:1 uv run --python 3.11 workers/seed_reader.py --echo
Anywhere:    uv run workers/seed_reader.py --simulate

lgpio publishes Pi (aarch64) wheels only for Python 3.11 and 3.12; on newer Python it
compiles from source and needs `apt install swig liblgpio-dev`.

Settings (env):
  MQTT_URL     broker, default mqtt://localhost:1883
  SEED_PINS    GPIO (BCM) number:row, comma-separated, e.g. 17:1,27:2. GPIO numbers, not
               physical pin positions: GPIO 17 is physical pin 11. (11:1 would be accepted,
               since GPIO 11 exists, but it is physical pin 23.)
  SEED_PULL    how the signal line is pulled (default external):
                 external  your own resistor from 3.3 V; the sensor pulls the line low per seed
                 up        the Pi's internal pull-up; the sensor pulls the line low per seed
                 down      the Pi's internal pull-down; the sensor drives the line high per seed
  INTERVAL_MS  window length, default 100 as in the data contract
  SIM_ROWS     rows to simulate, default 12

Every pulse is counted: there is deliberately no debounce.
"""

import argparse
import os
import random
import threading
import time
from datetime import datetime, timezone

from mqtt_contract import SEED_TOPIC, connect, publish, seed_payload


# GPIO 14/15 are the UART the GPS reader uses.
RESERVED_PINS = {14: "the GPS serial port (UART TX)", 15: "the GPS serial port (UART RX)"}
GPIO_RANGE = range(2, 28)

# SEED_PULL -> gpiozero DigitalInputDevice settings. "Activated" always means "a seed is passing".
PULL_MODES = {
    "external": {"pull_up": None, "active_state": False},
    "up": {"pull_up": True},
    "down": {"pull_up": False},
}


def parse_pins(spec: str) -> dict[int, int]:
    """'17:1,27:2' -> {17: 1, 27: 2} (GPIO number -> row number). Raises ValueError with a
    message meant for whoever is wiring the Pi."""
    pins: dict[int, int] = {}
    for pair in filter(None, (p.strip() for p in spec.split(","))):
        try:
            pin_text, row_text = pair.split(":")
            pin, row = int(pin_text), int(row_text)
        except ValueError:
            raise ValueError(f"SEED_PINS: '{pair}' should be <gpio>:<row>, e.g. 17:1") from None
        if pin not in GPIO_RANGE:
            raise ValueError(f"SEED_PINS: {pin} is not a GPIO number (2-27). Use GPIO numbers, "
                             "not physical pin positions: physical pin 11 is GPIO 17")
        if pin in RESERVED_PINS:
            raise ValueError(f"SEED_PINS: GPIO {pin} is {RESERVED_PINS[pin]}")
        if pin in pins:
            raise ValueError(f"SEED_PINS: GPIO {pin} is listed twice")
        if row < 1:
            raise ValueError(f"SEED_PINS: row {row} must be 1 or more")
        if row in pins.values():
            raise ValueError(f"SEED_PINS: row {row} is listed twice")
        pins[pin] = row
    return pins


class GpioCounter:
    """Counts seeds per row: one count each time a pin becomes active (a seed starts
    passing). gpiozero calls back from its own thread, hence the lock."""

    def __init__(self, pins: dict[int, int], pull: str = "external", pin_factory=None):
        try:
            from gpiozero import DigitalInputDevice
        except ModuleNotFoundError:
            raise ValueError("GPIO needs a Raspberry Pi (gpiozero is installed only there); "
                             "use --simulate on other machines") from None

        if pull not in PULL_MODES:
            raise ValueError(f"SEED_PULL: '{pull}' should be one of {', '.join(PULL_MODES)}")
        self._lock = threading.Lock()
        self._counts = {row: 0 for row in pins.values()}
        # Keep references, or the devices are garbage-collected and stop counting.
        # No bounce_time: every pulse is a seed.
        self._devices = []
        for pin, row in pins.items():
            device = DigitalInputDevice(pin, **PULL_MODES[pull], pin_factory=pin_factory)
            device.when_activated = lambda row=row: self._pulse(row)
            self._devices.append(device)

    def _pulse(self, row: int) -> None:
        with self._lock:
            self._counts[row] += 1

    def take(self) -> dict[int, int]:
        """Counts since the last call, then start again from zero."""
        with self._lock:
            counts, self._counts = self._counts, dict.fromkeys(self._counts, 0)
        return counts

    def close(self) -> None:
        for device in self._devices:
            device.close()


# Seconds between simulated drops per row. 5 s (avg 0.3 seeds/s per row) is 40% fewer seeds
# than agridex-edge and sql/scripts/simulate_hardware.sh, which use 3 s (0.5 seeds/s).
SIM_DROP_EVERY_S = 5


class SimulatedCounter:
    """Each row drops 1-2 seeds every SIM_DROP_EVERY_S seconds."""

    def __init__(self, rows: int):
        now = time.monotonic()
        self._next_drop = {row: now + random.uniform(0, SIM_DROP_EVERY_S) for row in range(1, rows + 1)}

    def take(self) -> dict[int, int]:
        now = time.monotonic()
        counts = {}
        for row, due in self._next_drop.items():
            counts[row] = 0
            if now >= due:
                counts[row] = random.randint(1, 2)
                self._next_drop[row] = due + SIM_DROP_EVERY_S
        return counts

    def close(self) -> None:
        pass


def make_counter(simulate: bool):
    if simulate:
        return SimulatedCounter(int(os.environ.get("SIM_ROWS", "12")))
    try:
        pins = parse_pins(os.environ.get("SEED_PINS", ""))
        if not pins:
            raise ValueError("Set SEED_PINS (e.g. SEED_PINS=17:1 for physical pin 11) or use --simulate")
        return GpioCounter(pins, os.environ.get("SEED_PULL", "external"))
    except ValueError as err:
        raise SystemExit(str(err)) from None


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--simulate", action="store_true", help="random counts, no GPIO")
    parser.add_argument("--echo", action="store_true", help="print each window that has seeds (for bench checks)")
    args = parser.parse_args()

    interval_s = int(os.environ.get("INTERVAL_MS", "100")) / 1000
    counter = make_counter(args.simulate)
    client = connect("seed_reader")
    try:
        start = datetime.now(timezone.utc)
        next_tick = time.monotonic() + interval_s
        while True:
            time.sleep(max(0.0, next_tick - time.monotonic()))
            next_tick += interval_s
            end = datetime.now(timezone.utc)
            for row, count in counter.take().items():
                publish(client, SEED_TOPIC.format(row_number=row), seed_payload(row, start, end, count))
                if args.echo and count:
                    print(f"row {row}: {count} seed{'s' if count != 1 else ''}", flush=True)
            start = end
    finally:
        counter.close()


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        pass
