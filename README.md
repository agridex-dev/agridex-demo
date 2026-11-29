# agridex-demo

A **live seed counter** for demos. Drop seeds down the tube and the number on screen jumps
to match, then falls back to 0 a few seconds later. It runs on the same Raspberry Pi, sensor
and MQTT pipeline as `agridex-edge`, with a single-screen page in the edge app's style.

For a demo, the Pi runs **agridex-demo instead of agridex-edge**. The edge operator app is
shown in a recorded video.

Part of **Agridex**, a CSUB senior project built by the Dust Devils team.

---

## How it works

```
 seed sensor ─► workers/seed_reader.py ─┐                 backend (port 3002)               frontend
 (GPIO 17)      100 ms windows          ├─► Mosquitto ─► subscriber.js ─► counter.js ─► /api/stream ─► big number
 GPS ─────────► workers/gps_reader.py ──┘    (1883)       (MQTT in)       (in memory)     (pushed)       + status
```

- **Same MQTT contract as agridex-edge.** The readers are copied unchanged from edge
  (`workers/mqtt_contract.py`): `agridex/seed/row/<n>` and `agridex/gps`.
- **No database, no sessions.** The backend keeps the counts in memory. Restarting it starts
  the demo from zero, and so does the **Start over** button.
- **Pushed, not polled.** The page holds a Server-Sent Events connection (`/api/stream`). Each
  seed is sent the moment it arrives, plus a refresh every 250 ms so the count falls back to 0
  on time. The browser reconnects by itself if the link drops.

### What the page shows

| On screen | Meaning |
|---|---|
| **Seeds in the last 3 s** (the big number) | Sum of all seeds counted in the last `DEMO_WINDOW_MS` (3000 by default). Two seeds show 2, then 0 three seconds later |
| Last drop | Size of the most recent drop (`+2`) and how long ago it was |
| Total seeds | Everything since the backend started or **Start over** was pressed |
| Best burst | The highest the big number has been |
| Sensor / GPS / Broker / Pi chips | Green = heard from in the last 3 s; same rule as edge's "connected" |
| Location | GPS fix: latitude, longitude, satellites, speed (stretch goal, see below) |

The banner matches edge's alert colors: green **READY** or **SEEDS DETECTED**, yellow
**SENSOR NOT CONNECTED**, red **BROKER DOWN** or **CONNECTION LOST**.

## Repository layout

| Folder | Contents |
|---|---|
| `workers/` | Publishers. `seed_reader.py`, `gps_reader.py` and `mqtt_contract.py`, copied from agridex-edge (branch `bjj-gpio`) with their tests; `drop_seeds.py` to fake a hand drop |
| `backend/` | Node + Express. `src/subscriber.js` (MQTT in), `src/counter.js` (rolling window, totals, liveness), `src/server.js` (API) |
| `frontend/` | React + Vite. `src/views/DemoView.jsx` (the one page), `src/views/edge-theme.css` (copied from edge, unchanged), `src/views/Demo.css` (demo-only styles) |
| `docker/` | Mosquitto broker for development |

### API (port 3002)

| Route | Answer |
|---|---|
| `GET /api/live` | The current snapshot (JSON) |
| `GET /api/stream` | The same snapshot, pushed as Server-Sent Events |
| `POST /api/reset` | Totals back to zero; returns the snapshot |
| `GET /api/health` | `{ "ok": true }` |

## Run it on a laptop

Prerequisites as in agridex-edge: Node (LTS), [uv](https://docs.astral.sh/uv/), Docker.

```bash
cd backend && npm install && cp .env.example .env.local
cd ../frontend && npm install
```

| Terminal | From `agridex-demo/` | Expect |
|---|---|---|
| 1. Broker | `docker compose -f docker/docker-compose.yml up mosquitto` | `mosquitto version 2… running` |
| 2. Backend | `cd backend && npm run dev` | `Demo backend listening on port 3002` then `subscriber: connected` |
| 3. Frontend | `cd frontend && npm run dev` | `Local: http://localhost:5174/` |
| 4. Seeds | `uv run workers/drop_seeds.py 2` | `row 1: dropped 2 seeds`; the page shows **2** |

For a steady stream instead of single drops: `SIM_ROWS=1 uv run workers/seed_reader.py --simulate`.
For GPS: `uv run workers/gps_reader.py --simulate`.

> The demo and agridex-edge use the same broker port (1883) and topics. If edge's simulated
> readers are still running, their seeds show up on the demo page too. Stop them first.
> The ports are different (3002/5174 vs 3001/5173), so both apps can run side by side.

## Run it on the Pi

Wiring is the same as agridex-edge's bench sensor (README §10 there): 3.3 V via a ~10 kΩ
resistor to the signal line, ground on physical pin 9, signal on physical pin 11 = **GPIO 17**.

```bash
sudo apt install -y mosquitto        # starts at boot, port 1883
cd agridex-demo/backend && npm install && npm start
cd agridex-demo/frontend && npm install && npm run dev      # or build + nginx, see below
SEED_PINS=17:1 uv run --python 3.11 workers/seed_reader.py --echo
GPS_SERIAL_PORT=/dev/serial0 uv run workers/gps_reader.py    # stretch goal
```

Open `http://<pi-address>:5174` on the tablet or laptop. Vite runs with `host: true`, so other
devices on the network can reach it.

**Demo-day check:** the chips read *Pi connected · Broker · Seed sensor*, and the banner says
**READY**. Drop 2 seeds: the number jumps to 2, `--echo` prints `row 1: 2 seeds`, and the
number is back to 0 three seconds later.

## Settings (`backend/.env.local`, or `.env` on the Pi)

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | 3002 | Backend port; the Vite proxy reads it |
| `MQTT_URL` | `mqtt://localhost:1883` | Broker |
| `DEMO_WINDOW_MS` | 3000 | Length of the "last N seconds" window behind the big number |
| `CONNECTED_MS` | 3000 | How recently a sensor or GPS must be heard from to count as connected |

The readers take the same settings as in edge (`SEED_PINS`, `SEED_PULL`, `INTERVAL_MS`,
`GPS_SERIAL_PORT`, …). See the top of each file.

## Testing

| Command (from `agridex-demo/`) | Checks |
|---|---|
| `cd backend && npm test` | Counter: 2 seeds show 2 then 0, rolling window, empty windows, duplicates, bad messages, reset, GPS fix/no fix/stale (7 checks) |
| `uv run --with pytest --with gpiozero --with paho-mqtt pytest workers` | Reader messages and GPIO counting on mock pins, the same as edge (20 checks) |
| `cd frontend && npm run lint && npm run build` | Lint and production build |

## Plan and status

| Step | State |
|---|---|
| Repo scaffold: workers, backend, frontend, broker | Done |
| Rolling-window counter with totals, best burst, reset | Done, tested |
| MQTT subscriber (seed + GPS) feeding the counter | Done, tested end to end with `drop_seeds.py` |
| Live page in the edge style, pushed over SSE | Done, checked at desktop and phone width |
| Bench run on the Pi with the real sensor | **Next** |
| Serve the built page from the Pi (nginx or `vite preview`) and start everything at boot (systemd) | Next |
| **Stretch: GPS on a map** | Coordinates are shown already; the map is open (below) |

### Stretch goal: GPS map

The backend already takes `agridex/gps` and the page shows the fix. What's left:

1. **Check that the GPS works on the Pi** (`gps_reader.py` with the receiver on the UART,
   GPIO 14/15). The Location card shows satellites while it searches and coordinates once it has a fix.
2. **Add a map.** Leaflet (`react-leaflet`) is a small dependency and draws a marker plus a
   short trail of recent fixes. **The open question is map tiles.** OpenStreetMap tiles need
   internet. If the Pi runs as its own access point with no upstream connection at the demo, choose one:
   - the viewing laptop has internet (simplest);
   - pre-download tiles for the demo area and serve them from the Pi;
   - no tiles: draw the trail on a plain grid around the current position.

## Contributing

Same rules as agridex-edge: work on a branch, open a pull request, LF line endings, never commit
`node_modules/`, `dist/` or `.env` files (only `.env.example`). If the MQTT contract changes in
edge, copy `workers/` across again so the two stay identical.
