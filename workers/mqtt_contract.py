"""MQTT topics and payloads shared by seed_reader.py and gps_reader.py.

The backend checks the other side in backend/src/modules/ingest/ingest.validator.js;
change both together. Payloads are camelCase JSON, UTC timestamps, metric units.
"""

import json
import os
import uuid
from datetime import datetime, timezone
from urllib.parse import urlparse

SEED_TOPIC = "agridex/seed/row/{row_number}"
GPS_TOPIC = "agridex/gps"
QOS = 1


def timestamp(moment: datetime) -> str:
    """UTC with milliseconds, the exact format the database stores: 2026-01-01T00:00:00.000Z."""
    utc = moment.astimezone(timezone.utc)
    return utc.strftime("%Y-%m-%dT%H:%M:%S.") + f"{utc.microsecond // 1000:03d}Z"


def seed_payload(row_number: int, start: datetime, end: datetime, seed_count: int,
                 sensor_status: str = "ok") -> dict:
    """One row's seed count for one interval."""
    return {
        "edgeRecordId": str(uuid.uuid4()),
        "rowNumber": row_number,
        "intervalStartAt": timestamp(start),
        "intervalEndAt": timestamp(end),
        "intervalMs": round((end - start).total_seconds() * 1000),
        "seedCount": seed_count,
        "sensorStatus": sensor_status,
    }


def gps_payload(recorded_at: datetime, latitude: float | None, longitude: float | None, *,
                altitude_m: float | None = None, ground_speed_mps: float | None = None,
                heading_deg: float | None = None, gps_accuracy_m: float | None = None,
                fix_quality: str | None = None, satellite_count: int | None = None) -> dict:
    """One GPS fix. latitude/longitude are None while there is no fix."""
    return {
        "edgeRecordId": str(uuid.uuid4()),
        "recordedAt": timestamp(recorded_at),
        "latitude": latitude,
        "longitude": longitude,
        "altitudeM": altitude_m,
        "groundSpeedMps": ground_speed_mps,
        "headingDeg": heading_deg,
        "gpsAccuracyM": gps_accuracy_m,
        "fixQuality": fix_quality,
        "satelliteCount": satellite_count,
    }


def connect(client_id: str):
    """Start a paho client in the background. It keeps retrying if the broker is down,
    and holds QoS 1 messages until it reconnects."""
    import paho.mqtt.client as mqtt

    url = urlparse(os.environ.get("MQTT_URL", "mqtt://localhost:1883"))
    client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id=client_id)
    client.on_connect = lambda c, userdata, flags, reason, props: print(f"{client_id}: connected ({reason})", flush=True)
    client.on_disconnect = lambda c, userdata, flags, reason, props: print(f"{client_id}: disconnected ({reason}), retrying", flush=True)
    client.connect_async(url.hostname or "localhost", url.port or 1883)
    client.loop_start()
    return client


def publish(client, topic: str, payload: dict) -> None:
    client.publish(topic, json.dumps(payload), qos=QOS)
