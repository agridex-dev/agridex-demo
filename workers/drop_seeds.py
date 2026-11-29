# /// script
# requires-python = ">=3.11"
# dependencies = ["paho-mqtt>=2"]
# ///
"""Pretend to drop seeds by hand: publishes one seed message, exactly like seed_reader.py
does when the sensor sees seeds. For trying the demo page without a sensor.

    uv run workers/drop_seeds.py          # 1 seed on row 1
    uv run workers/drop_seeds.py 2        # 2 seeds at once
    uv run workers/drop_seeds.py 3 --row 2

Settings (env): MQTT_URL, default mqtt://localhost:1883.
"""

import argparse
import json
import time
from datetime import datetime, timedelta, timezone

from mqtt_contract import QOS, SEED_TOPIC, connect, seed_payload


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("count", type=int, nargs="?", default=1, help="seeds to drop (default 1)")
    parser.add_argument("--row", type=int, default=1, help="row number (default 1)")
    args = parser.parse_args()
    if args.count < 1:
        raise SystemExit("count must be 1 or more")

    client = connect("drop_seeds")
    deadline = time.monotonic() + 5
    while not client.is_connected():
        if time.monotonic() > deadline:
            raise SystemExit("drop_seeds: no broker at MQTT_URL (is mosquitto running?)")
        time.sleep(0.05)

    end = datetime.now(timezone.utc)
    payload = seed_payload(args.row, end - timedelta(milliseconds=100), end, args.count)
    client.publish(SEED_TOPIC.format(row_number=args.row), json.dumps(payload), qos=QOS).wait_for_publish(timeout=5)
    print(f"row {args.row}: dropped {args.count} seed{'s' if args.count != 1 else ''}", flush=True)
    client.disconnect()
    client.loop_stop()


if __name__ == "__main__":
    main()
