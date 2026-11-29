"""GPIO seed counting, without a Pi: gpiozero's MockFactory stands in for the pins.

Run from agridex-demo/:  uv run --with pytest --with gpiozero pytest workers
"""

from datetime import datetime, timedelta, timezone

import pytest
from gpiozero.pins.mock import MockFactory

from mqtt_contract import seed_payload
from seed_reader import GpioCounter, parse_pins


@pytest.fixture
def factory():
    factory = MockFactory()
    yield factory
    factory.close()


def dip(pin, times: int = 1) -> None:
    """A seed passing an active-low sensor: high -> low -> high."""
    for _ in range(times):
        pin.drive_low()
        pin.drive_high()


# --- the bench circuit: open-collector, active-low, resistor from 3.3 V ---------

@pytest.fixture
def bench(factory):
    """GPIO 17 (physical pin 11) as row 1, with an external pull-up holding it high."""
    counter = GpioCounter({17: 1}, pull="external", pin_factory=factory)
    pin = factory.pin(17)
    pin.drive_high()
    yield counter, pin
    counter.close()


def test_each_dip_is_one_seed(bench):
    counter, pin = bench
    dip(pin, 5)
    assert counter.take() == {1: 5}


def test_take_starts_again_from_zero(bench):
    counter, pin = bench
    dip(pin, 3)
    counter.take()
    assert counter.take() == {1: 0}


def test_line_held_low_counts_once(bench):
    counter, pin = bench
    pin.drive_low()
    assert counter.take() == {1: 1}
    assert counter.take() == {1: 0}
    pin.drive_high()
    assert counter.take() == {1: 0}


def test_fast_dips_are_all_counted(bench):
    """No debounce: back-to-back seeds are never merged."""
    counter, pin = bench
    dip(pin, 200)
    assert counter.take() == {1: 200}


def test_rows_are_counted_separately(factory):
    counter = GpioCounter({17: 1, 27: 2}, pull="up", pin_factory=factory)
    dip(factory.pin(17), 2)
    dip(factory.pin(27), 4)
    assert counter.take() == {1: 2, 2: 4}
    counter.close()


def test_pull_down_counts_rising_pulses(factory):
    counter = GpioCounter({17: 1}, pull="down", pin_factory=factory)
    pin = factory.pin(17)
    for _ in range(3):
        pin.drive_high()
        pin.drive_low()
    assert counter.take() == {1: 3}
    counter.close()


def test_unknown_pull_mode_is_refused(factory):
    with pytest.raises(ValueError, match="SEED_PULL"):
        GpioCounter({17: 1}, pull="sideways", pin_factory=factory)


def test_counted_window_becomes_a_seed_message(bench):
    counter, pin = bench
    dip(pin, 4)
    start = datetime(2026, 1, 1, tzinfo=timezone.utc)
    (row, count), = counter.take().items()
    message = seed_payload(row, start, start + timedelta(milliseconds=100), count)
    assert (message["rowNumber"], message["seedCount"], message["intervalMs"]) == (1, 4, 100)


# --- SEED_PINS --------------------------------------------------------------------

def test_parse_pins():
    assert parse_pins("17:1, 27:2,") == {17: 1, 27: 2}
    assert parse_pins("") == {}


@pytest.mark.parametrize("spec, problem", [
    ("17", "should be <gpio>:<row>"),
    ("seventeen:1", "should be <gpio>:<row>"),
    ("1:1", "not a GPIO number"),       # physical pin 1 is 3.3 V
    ("40:1", "not a GPIO number"),
    ("14:1", "GPS serial port"),
    ("17:1,17:2", "GPIO 17 is listed twice"),
    ("17:1,27:1", "row 1 is listed twice"),
    ("17:0", "must be 1 or more"),
])
def test_parse_pins_refuses(spec, problem):
    with pytest.raises(ValueError, match=problem):
        parse_pins(spec)
