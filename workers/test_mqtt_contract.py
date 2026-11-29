import re
from datetime import datetime, timedelta, timezone

from mqtt_contract import gps_payload, seed_payload, timestamp

# The database's CHECK constraints accept only this exact shape.
DB_TIMESTAMP = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$")


def test_timestamp_is_utc_with_milliseconds():
    pacific = timezone(timedelta(hours=-8))
    moment = datetime(2026, 11, 10, 4, 0, 0, 123456, tzinfo=pacific)
    assert timestamp(moment) == "2026-11-10T12:00:00.123Z"
    assert DB_TIMESTAMP.match(timestamp(datetime.now(timezone.utc)))


def test_seed_payload():
    start = datetime(2026, 11, 10, 12, 0, 0, tzinfo=timezone.utc)
    payload = seed_payload(3, start, start + timedelta(milliseconds=1000), 9)
    assert payload["rowNumber"] == 3
    assert payload["intervalMs"] == 1000
    assert payload["seedCount"] == 9
    assert payload["intervalStartAt"] == "2026-11-10T12:00:00.000Z"
    assert payload["edgeRecordId"] != seed_payload(3, start, start, 0)["edgeRecordId"]


def test_gps_payload_keys_match_backend_contract():
    payload = gps_payload(datetime.now(timezone.utc), None, None, fix_quality="none")
    assert set(payload) == {
        "edgeRecordId", "recordedAt", "latitude", "longitude", "altitudeM", "groundSpeedMps",
        "headingDeg", "gpsAccuracyM", "fixQuality", "satelliteCount",
    }
    assert payload["latitude"] is None
