# /// script
# requires-python = ">=3.11"
# dependencies = [
#   "paho-mqtt>=2",
#   "pyserial>=3.5",
#   "pynmea2>=1.19",
# ]
# ///
"""GPS reader: reads NMEA sentences from the GPS receiver and publishes one message
per fix (agridex/gps).

On the Pi:   GPS_SERIAL_PORT=/dev/serial0 uv run workers/gps_reader.py
Anywhere:    uv run workers/gps_reader.py --simulate

Settings (env): MQTT_URL, GPS_SERIAL_PORT (default /dev/serial0), GPS_BAUD (default 9600).
"""

import argparse
import math
import os
import random
import time
from datetime import datetime, timezone

from mqtt_contract import GPS_TOPIC, connect, gps_payload, publish

KNOTS_TO_MPS = 0.514444

# GGA fix quality -> the names the database uses.
FIX_QUALITY = {0: "none", 1: "3d", 2: "dgps", 4: "rtk_fixed", 5: "rtk_float"}


def read_serial(client, port: str, baud: int) -> None:
    """Publish on every GGA (position + fix), with speed/heading from the latest RMC."""
    import pynmea2
    import serial

    speed_mps = heading_deg = None
    with serial.Serial(port, baud, timeout=2) as gps:
        while True:
            line = gps.readline().decode("ascii", errors="replace").strip()
            try:
                sentence = pynmea2.parse(line, check=True)  # needs a valid checksum: drops cut-off lines
            except pynmea2.ParseError:
                continue

            # The MTK3339 on the Adafruit HAT also sends proprietary sentences ($PMTK... at
            # power-on, $PGTOP antenna status). pynmea2 gives them no sentence_type: skip them.
            kind = getattr(sentence, "sentence_type", None)
            if kind == "RMC":
                speed_mps = sentence.spd_over_grnd * KNOTS_TO_MPS if sentence.spd_over_grnd is not None else None
                heading_deg = sentence.true_course
            elif kind == "GGA":
                quality = int(sentence.gps_qual or 0)
                has_fix = quality > 0
                publish(client, GPS_TOPIC, gps_payload(
                    datetime.now(timezone.utc),
                    sentence.latitude if has_fix else None,
                    sentence.longitude if has_fix else None,
                    altitude_m=sentence.altitude if has_fix else None,
                    ground_speed_mps=speed_mps if has_fix else None,
                    heading_deg=heading_deg if has_fix else None,
                    fix_quality=FIX_QUALITY.get(quality, "3d"),
                    satellite_count=int(sentence.num_sats or 0),
                ))


# Simulated walk: (seconds, heading in degrees, speed in m/s). A ~40 x 20 m rectangle at
# walking pace with stops, repeated. Heading None = standing still.
SIM_LEGS = [(30, 90.0, 1.4), (10, None, 0.0), (15, 0.0, 1.4), (10, None, 0.0),
            (30, 270.0, 1.4), (10, None, 0.0), (15, 180.0, 1.4), (10, None, 0.0)]
SIM_ERROR_M = 1.0  # how far the GPS error drifts each second; it settles around 2-3 m


def simulate(client) -> None:
    """One fix per second from a point near Bakersfield, with the errors of a real receiver
    like the Adafruit Ultimate GPS: the position wanders a few meters (more while standing
    still than it looks), speed is never exactly 0, heading is random when stopped, and the
    fix is a plain GPS fix (no RTK, no accuracy figure)."""
    start_lat, start_lon = 35.35, -119.10
    meters_per_degree_lat = 111_320
    meters_per_degree_lon = 111_320 * math.cos(math.radians(start_lat))
    east = north = 0.0          # where the walker really is, meters from the start
    error_e = error_n = 0.0     # GPS error: drifts slowly instead of jumping every second
    while True:
        for seconds, heading, speed in SIM_LEGS:
            for _ in range(seconds):
                if heading is not None:
                    east += speed * math.sin(math.radians(heading))
                    north += speed * math.cos(math.radians(heading))
                error_e = 0.9 * error_e + random.gauss(0, SIM_ERROR_M)
                error_n = 0.9 * error_n + random.gauss(0, SIM_ERROR_M)
                publish(client, GPS_TOPIC, gps_payload(
                    datetime.now(timezone.utc),
                    start_lat + (north + error_n) / meters_per_degree_lat,
                    start_lon + (east + error_e) / meters_per_degree_lon,
                    altitude_m=round(120 + random.gauss(0, 1.5), 1),
                    ground_speed_mps=round(max(0.0, speed + random.gauss(0, 0.15)), 2),
                    heading_deg=heading if heading is not None else round(random.uniform(0, 360), 1),
                    fix_quality="3d", satellite_count=random.randint(7, 10),
                ))
                time.sleep(1)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--simulate", action="store_true", help="fake fixes, no receiver")
    args = parser.parse_args()

    client = connect("gps_reader")
    if args.simulate:
        simulate(client)
    else:
        read_serial(client, os.environ.get("GPS_SERIAL_PORT", "/dev/serial0"), int(os.environ.get("GPS_BAUD", "9600")))


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        pass
