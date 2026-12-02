// Everything the demo page shows, kept in memory: no database, no sessions.
// Pure logic with an injectable clock (`now` in ms), so it is easy to test.

const RECENT_IDS = 1000; // duplicate guard: QoS 1 may deliver a message twice

// Track for the map. GPS wanders a few meters while standing still, so the path only
// grows once the receiver has moved PATH_STEP_M from the last saved point.
const PATH_STEP_M = 2;
const MAX_PATH_POINTS = 300; // ~10 minutes of walking at 2 m per point
const MAX_TRACK_DROPS = 200;
const METERS_PER_DEGREE = 111_320;

// Distance in meters between two { latitude, longitude } points. Flat-ground formula:
// exact enough over a field, and the same one the page uses (frontend trackMath.js).
function metersBetween(a, b) {
  const north = (b.latitude - a.latitude) * METERS_PER_DEGREE;
  const east = (b.longitude - a.longitude) * METERS_PER_DEGREE * Math.cos((a.latitude * Math.PI) / 180);
  return Math.hypot(north, east);
}

function isCount(value, min) {
  return Number.isInteger(value) && value >= min;
}

function isCoordinate(value, limit) {
  return typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= limit;
}

export function createCounter({ windowMs = 3000, connectedMs = 3000 } = {}) {
  let drops = []; // [{ at, count }] for windows that saw seeds, newest last
  let total = 0;
  let bestBurst = 0;
  let lastSeed = null; // { at, count, row }
  const rows = new Map(); // rowNumber -> { lastHeardAt, total }
  let gps = null; // { lastHeardAt, fix: {...} | null }
  let brokerConnected = false;
  const recentIds = new Set();
  // Map track. Coordinates stay in degrees here; the page turns them into meters.
  let origin = null; // first fix since start/reset: the map's (0, 0)
  let path = []; // [{ latitude, longitude }], oldest first
  let trackDrops = []; // [{ latitude, longitude, count, at }], oldest first
  let unplacedSeeds = 0; // seeds counted while there was no live GPS fix

  const live = (heardAt, now) => heardAt !== null && now - heardAt < connectedMs;

  function addPathPoint(fix) {
    const point = { latitude: fix.latitude, longitude: fix.longitude };
    origin ??= point;
    if (path.length && metersBetween(path.at(-1), point) < PATH_STEP_M) return;
    path.push(point);
    if (path.length > MAX_PATH_POINTS) path.shift();
  }

  // A seed lands where the GPS last was, but only if that fix is still live: an unplugged
  // receiver must not pile every new seed onto its last position.
  function placeSeeds(count, now) {
    if (!gps?.fix || !live(gps.lastHeardAt, now)) {
      unplacedSeeds += count;
      return;
    }
    trackDrops.push({ latitude: gps.fix.latitude, longitude: gps.fix.longitude, count, at: now });
    if (trackDrops.length > MAX_TRACK_DROPS) trackDrops.shift();
  }

  function seen(id) {
    if (typeof id !== 'string' || id === '') return false;
    if (recentIds.has(id)) return true;
    recentIds.add(id);
    if (recentIds.size > RECENT_IDS) recentIds.delete(recentIds.values().next().value);
    return false;
  }

  function prune(now) {
    while (drops.length && now - drops[0].at >= windowMs) drops.shift();
  }

  function windowCount(now) {
    prune(now);
    return drops.reduce((sum, drop) => sum + drop.count, 0);
  }

  // One agridex/seed/row/<n> message (workers/mqtt_contract.py: seed_payload).
  // Returns 'counted' | 'empty' | 'duplicate' | 'invalid'.
  function recordSeed(body, now) {
    if (!body || !isCount(body.rowNumber, 1) || !isCount(body.seedCount, 0)) return 'invalid';
    if (seen(body.edgeRecordId)) return 'duplicate';

    const row = rows.get(body.rowNumber) ?? { lastHeardAt: null, total: 0 };
    row.lastHeardAt = now;
    rows.set(body.rowNumber, row);
    if (body.seedCount === 0) return 'empty';

    row.total += body.seedCount;
    total += body.seedCount;
    drops.push({ at: now, count: body.seedCount });
    lastSeed = { at: now, count: body.seedCount, row: body.rowNumber };
    bestBurst = Math.max(bestBurst, windowCount(now));
    placeSeeds(body.seedCount, now);
    return 'counted';
  }

  // One agridex/gps message (gps_payload). latitude/longitude are null without a fix.
  function recordGps(body, now) {
    if (!body) return 'invalid';
    if (seen(body.edgeRecordId)) return 'duplicate';
    const hasFix = isCoordinate(body.latitude, 90) && isCoordinate(body.longitude, 180);
    gps = {
      lastHeardAt: now,
      fix: hasFix
        ? {
            latitude: body.latitude,
            longitude: body.longitude,
            altitudeM: body.altitudeM ?? null,
            groundSpeedMps: body.groundSpeedMps ?? null,
            headingDeg: body.headingDeg ?? null,
            fixQuality: body.fixQuality ?? null,
          }
        : null,
      satelliteCount: body.satelliteCount ?? null,
    };
    if (hasFix) addPathPoint(gps.fix);
    return hasFix ? 'fix' : 'no fix';
  }

  function setBrokerConnected(connected) {
    brokerConnected = connected;
  }

  // Start the demo again. Sensor and GPS liveness are kept: the hardware didn't change.
  function reset() {
    drops = [];
    total = 0;
    bestBurst = 0;
    lastSeed = null;
    for (const row of rows.values()) row.total = 0;
    // The map starts again from where the receiver is now.
    origin = null;
    path = [];
    trackDrops = [];
    unplacedSeeds = 0;
    if (gps?.fix) addPathPoint(gps.fix);
  }

  // The JSON the page receives (GET /api/live and every /api/stream event).
  function snapshot(now) {
    return {
      serverTime: new Date(now).toISOString(),
      windowMs,
      windowCount: windowCount(now),
      total,
      bestBurst,
      lastSeed: lastSeed && {
        at: new Date(lastSeed.at).toISOString(),
        count: lastSeed.count,
        row: lastSeed.row,
        secondsAgo: Math.max(0, Math.floor((now - lastSeed.at) / 1000)),
      },
      broker: { connected: brokerConnected },
      sensors: [...rows.entries()]
        .sort(([a], [b]) => a - b)
        .map(([rowNumber, row]) => ({ rowNumber, connected: live(row.lastHeardAt, now), total: row.total })),
      gps: {
        connected: gps ? live(gps.lastHeardAt, now) : false,
        hasFix: Boolean(gps?.fix) && live(gps.lastHeardAt, now),
        satelliteCount: gps?.satelliteCount ?? null,
        ...(gps?.fix ?? {}),
      },
      track: {
        origin,
        path,
        drops: trackDrops.map((drop) => ({ ...drop, at: new Date(drop.at).toISOString() })),
        unplacedSeeds,
      },
    };
  }

  return { recordSeed, recordGps, setBrokerConnected, reset, snapshot };
}
