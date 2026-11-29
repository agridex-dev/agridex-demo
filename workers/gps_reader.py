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
                sentence = pynmea2.parse(line)
            except pynmea2.ParseError:
                continue

            if sentence.sentence_type == "RMC":
                speed_mps = sentence.spd_over_grnd * KNOTS_TO_MPS if sentence.spd_over_grnd is not None else None
                heading_deg = sentence.true_course
            elif sentence.sentence_type == "GGA":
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


def simulate(client) -> None:
    """Drive east at 2.5 m/s from a point near Bakersfield, one fix per second."""
    latitude, longitude, speed_mps, heading_deg = 35.35, -119.10, 2.5, 90.0
    meters_per_degree_lon = 111_320 * math.cos(math.radians(latitude))
    while True:
        publish(client, GPS_TOPIC, gps_payload(
            datetime.now(timezone.utc), latitude, longitude,
            altitude_m=120.0, ground_speed_mps=speed_mps, heading_deg=heading_deg,
            gps_accuracy_m=0.02, fix_quality="rtk_fixed", satellite_count=14,
        ))
        longitude += speed_mps / meters_per_degree_lon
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
