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

- **Same MQTT contract as agridex-edge.** The readers are copied from edge
  (`workers/mqtt_contract.py`): `agridex/seed/row/<n>` and `agridex/gps`. Only their
  `--simulate` modes differ (see [Contributing](#contributing)).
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
| Location | GPS fix: latitude, longitude, satellites, speed |
| Track | Offline map of the walk: path, seed drops where they fell, current position (see [Track map](#track-map)) |

The banner matches edge's alert colors: green **READY** or **SEEDS DETECTED**, yellow
**SENSOR NOT CONNECTED**, red **BROKER DOWN** or **CONNECTION LOST**.

## Repository layout

| Folder | Contents |
|---|---|
| `workers/` | Publishers. `seed_reader.py`, `gps_reader.py` and `mqtt_contract.py`, copied from agridex-edge (branch `bjj-gpio`) with their tests; `drop_seeds.py` to fake a hand drop. The `--simulate` modes of both readers differ from edge (see [Contributing](#contributing)) |
| `backend/` | Node + Express. `src/subscriber.js` (MQTT in), `src/counter.js` (rolling window, totals, liveness, map track), `src/server.js` (API) |
| `frontend/` | React + Vite. `src/views/DemoView.jsx` (the one page), `src/views/TrackPlot.jsx` (the track map) with `src/views/trackMath.js` (its math), `src/views/edge-theme.css` (copied from edge, unchanged), `src/views/Demo.css` (demo-only styles) |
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

For a steady stream instead of single drops: `SIM_ROWS=1 uv run workers/seed_reader.py --simulate`
(1–2 seeds every 5 s per row).
For GPS: `uv run workers/gps_reader.py --simulate` walks a ~40 x 20 m loop; drop seeds while
it walks to see them land on the track map.

> The demo and agridex-edge use the same broker port (1883) and topics. If edge's simulated
> readers are still running, their seeds show up on the demo page too. Stop them first.
> The ports are different (3002/5174 vs 3001/5173), so both apps can run side by side.
>
> **Run exactly one GPS reader.** Two at once (an old simulator left running, or the simulator
> and the real receiver) both publish to `agridex/gps`, and the map jumps between them.
>
> **Stop programs with Ctrl+C, not Ctrl+Z.** Ctrl+Z only pauses a program: it keeps its port,
> never answers, and the next start fails with `EADDRINUSE`. (Paused ones: `jobs`, then `kill %1`.)
>
> After changing backend code, restart it: `npm start` doesn't reload by itself, only
> `npm run dev` does.

## Run it on the Pi

**For the expo setup** (from GitHub, starts at every boot, phones on the Pi's WiFi see the
demo pop up), follow the guide in [pi/README.md](pi/README.md). The steps below are for
trying things out by hand.

Wiring is the same as agridex-edge's bench sensor (README §10 there): 3.3 V via a ~10 kΩ
resistor to the signal line, ground on physical pin 9, signal on physical pin 11 = **GPIO 17**.

```bash
sudo apt install -y mosquitto        # starts at boot, port 1883
cd agridex-demo/backend && npm install && npm start
cd agridex-demo/frontend && npm install && npm run dev      # or build + nginx, see below
SEED_PINS=17:1 uv run --python 3.11 workers/seed_reader.py --echo
GPS_SERIAL_PORT=/dev/serial0 uv run workers/gps_reader.py    # GPS HAT: set up first, see below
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
| `cd backend && npm test` | Counter: 2 seeds show 2 then 0, rolling window, empty windows, duplicates, bad messages, reset, GPS fix/no fix/stale; map: 2 m path rule, seeds placed or unplaced, reset (10 checks) |
| `uv run --with pytest --with gpiozero --with paho-mqtt pytest workers` | Reader messages and GPIO counting on mock pins, the same as edge (20 checks) |
| `cd frontend && npm test` | Map math: degrees to meters, same-spot drops merge, 10 m apart stay separate, view size, grid, 30 s fade, smooth path, drops snap onto the line (9 checks) |
| `cd frontend && npm run lint && npm run build` | Lint and production build |

## Plan and status

| Step | State |
|---|---|
| Repo scaffold: workers, backend, frontend, broker | Done |
| Rolling-window counter with totals, best burst, reset | Done, tested |
| MQTT subscriber (seed + GPS) feeding the counter | Done, tested end to end with `drop_seeds.py` |
| Live page in the edge style, pushed over SSE | Done, checked at desktop and phone width |
| Bench run on the Pi with the real sensor | **Next** |
| Serve the built page from the Pi (nginx) and start everything at boot (systemd), captive-portal pop-up on the Pi's WiFi | Guide in `pi/README.md` (Billie, 2026-12-01); **not yet done on the Pi** |
| GPS track map (offline, plain SVG) | Done, tested with the simulator (Billie, 2026-12-01) |
| GPS on the Pi with the Adafruit Ultimate GPS HAT | **Next** (setup below) |

### Track map

The Track section draws the walk on a plain grid: no map tiles, no API key, no internet, no
extra packages. It answers the open question of map tiles by not needing any.

| On the map | Meaning |
|---|---|
| Line | Where the GPS has been: one smooth curve, fading from faint (oldest) to white (newest) |
| Green water drop | Seeds that fell there in the last 30 s: a see-through disc with a bright center at the exact spot. It grows gently with more seeds (1 seed 1x, 2 → 1.5x, 4 → 2x, 8 or more → 2.5x, no bigger), and the number beside it gives the exact count. Drawn under the path, so the path always shows. Fully visible for 20 s after the last seed on that spot, then fades out and is gone at 30 s |
| Landing + ripples | A new drop pops in with two rings spreading out, like a drop hitting water |
| Tractor / dot | Current position, orange with a slow breathing glow: a tractor seen from above, pointing the way when moving (0.5 m/s or more), a dot when stopped, dashed when the GPS fix is lost |
| Grid, scale bar, N ↑ | Distance and north, in place of a map. No card around it: the grid fades out at its edges into the page, and glides when the view zooms or slides |

How it works:

- **Backend (`counter.js`)** keeps raw degrees: a start point (the first fix since start or
  **Start over**), the path, and each drop with the position of the latest fix. The path only
  grows after moving **2 m**, because GPS wanders a few meters while standing still. Caps: 300
  path points, 200 drops. A seed only gets a position if the GPS was heard from in the last
  `CONNECTED_MS`; otherwise it counts as "without a GPS position" and the map says how many.
- **Page (`trackMath.js`)** turns degrees into meters east/north of the start point
  (1 degree of latitude = 111,320 m; longitude is multiplied by cos(latitude)), keeps the
  drops of the last **30 s**, merges drops within **3 m** into one dot, and picks the view:
  everything visible, at least **40 m** across. It also slides each dot onto the drawn line:
  the drop and the line come from the same GPS at different moments, so they can disagree by
  ~2 m. Dots more than 5 m off stay where the GPS put them. The backend still remembers older
  drops and the real positions; only the page lets them go.
- **Drawing (`TrackPlot.jsx`)** uses an SVG whose viewBox is in meters, so the browser does the
  scaling. North is drawn as -y because screens count y downward.

Accuracy: the Ultimate GPS is good to about 5–10 m. Drops in one spot show as one dot; drops
10 m apart show as separate dots, but the drawn gap can be anywhere from about 4 to 16 m. The
map shows the walk, not exact distances.

### GPS on the Pi (Adafruit Ultimate GPS HAT, ADA2324)

1. Turn off the serial login console, keep the serial hardware on:
   `sudo raspi-config nonint do_serial_cons 1`.
2. Add `dtoverlay=disable-bt` to `/boot/firmware/config.txt`. This gives the GPS the Pi 4's
   full UART instead of the mini UART (the demo doesn't use Bluetooth). Reboot.
3. Make sure nothing else holds the port: `sudo lsof /dev/serial0` should list nothing.
   `gps_reader.py` reads the port itself, so **don't set up gpsd** as in Adafruit's guide; two
   programs on one serial port each get half the data.
4. Check: `cat /dev/serial0` scrolls `$GN…` or `$GP…` lines. Then run `gps_reader.py`.
5. **Leave GPIO 4 free**: it carries the HAT's once-per-second time pulse (PPS).

Getting a fix: the built-in antenna needs open sky. Indoors expect "Waiting for a GPS fix" (seeds
still count); by a window, maybe a fix after several minutes. The red LED blinks every 1–2 s
while searching and only every 10–15 s once it has a fix. A CR1220 coin cell (not included,
CR2032 doesn't fit) makes later fixes much faster. An external active antenna on the u.FL
socket is the fix for indoor demos.

## Contributing

Same rules as agridex-edge: work on a branch, open a pull request, LF line endings, never commit
`node_modules/`, `dist/` or `.env` files (only `.env.example`). If the MQTT contract changes in
edge, copy `workers/` across again so the two stay identical.

**Two planned differences,** both in the simulators only. The real-hardware code and the MQTT
messages are unchanged. When copying `workers/` from edge, keep them:

- `simulate()` in `workers/gps_reader.py` behaves like the real receiver (walking loop, stops,
  a few meters of wander, plain GPS fix) so the track map is tested on realistic data. Without
  it the simulator goes back to a perfect straight line.
- `SIM_DROP_EVERY_S = 5` in `workers/seed_reader.py`: each simulated row drops 1–2 seeds every
  5 s (0.3 seeds/s), 40% fewer than edge's every 3 s. Not for edge: its Live page turns a row
  yellow after 5 s without a seed, so this rate would trip that alert all the time.
