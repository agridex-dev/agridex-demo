import Logo from "../logo/Logo";
import { useLiveCounter } from "../hooks/useLiveCounter";
import TrackPlot from "./TrackPlot";
import "./edge-theme.css";
import "./Demo.css";

const MAX_FALLING_SEEDS = 6;
const MPS_TO_MPH = 2.23694;

function formatCount(value) {
  return (value ?? 0).toLocaleString("en-US");
}

function plural(count, word) {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

// The status chips in the header, styled like agridex-edge's status bar.
function statusItems(snapshot, link) {
  const sensors = snapshot?.sensors ?? [];
  const connectedSensors = sensors.filter((sensor) => sensor.connected).length;
  const gps = snapshot?.gps;
  return [
    {
      key: "link",
      state: link === "live" ? "ok" : link === "lost" ? "bad" : "unknown",
      label: link === "live" ? "Pi connected" : link === "lost" ? "Pi unreachable" : "Connecting…",
    },
    {
      key: "broker",
      state: !snapshot ? "unknown" : snapshot.broker.connected ? "ok" : "bad",
      label: snapshot?.broker.connected === false ? "Broker down" : "Broker",
    },
    {
      key: "sensor",
      state: !snapshot ? "unknown" : connectedSensors > 0 ? "ok" : "bad",
      label:
        sensors.length <= 1
          ? connectedSensors ? "Seed sensor" : "No seed sensor"
          : `${connectedSensors} of ${sensors.length} sensors`,
    },
    {
      key: "gps",
      state: !gps ? "unknown" : gps.hasFix ? "ok" : gps.connected ? "warn" : "bad",
      label: !gps?.connected ? "No GPS" : gps.hasFix ? "GPS fix" : "GPS searching",
    },
  ];
}

// The one message at the top: what the audience should look at or do.
function counterState(snapshot, link) {
  if (link === "lost") {
    return { condition: "stop", title: "CONNECTION LOST", detail: "Reconnecting to the Pi… the last numbers are shown." };
  }
  if (!snapshot) {
    return { condition: "adjust", title: "CONNECTING", detail: "Waiting for the Pi to answer." };
  }
  if (!snapshot.broker.connected) {
    return { condition: "stop", title: "BROKER DOWN", detail: "Start Mosquitto on the Pi." };
  }
  if (!snapshot.sensors.some((sensor) => sensor.connected)) {
    return { condition: "adjust", title: "SENSOR NOT CONNECTED", detail: "Start the seed reader and check the wiring." };
  }
  if (snapshot.windowCount > 0) {
    return { condition: "normal", title: "SEEDS DETECTED", detail: "Counting every seed through the tube." };
  }
  return { condition: "normal", title: "READY", detail: "Drop a seed down the tube." };
}

function SeedTube({ lastSeed }) {
  const falling = Math.min(lastSeed?.count ?? 0, MAX_FALLING_SEEDS);
  return (
    <div className="operator-tube-picture demo-tube" aria-hidden="true">
      <div className="operator-tube-opening"></div>
      <div className="operator-tube-body demo-tube-body">
        {/* Keyed on the drop time so every new drop replays the animation. */}
        {lastSeed && (
          <div key={lastSeed.at} className="demo-falling">
            {Array.from({ length: falling }, (_, index) => (
              <span
                key={index}
                className="operator-seed-dot demo-falling-seed"
                style={{ animationDelay: `${index * 90}ms`, left: `${35 + (index % 3) * 15}%` }}
              ></span>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function LocationCard({ gps }) {
  let body;
  if (!gps?.connected) {
    body = <p className="workflow-muted">No GPS receiver heard from. Start <code>gps_reader.py</code> to show where the demo is.</p>;
  } else if (!gps.hasFix) {
    body = <p className="workflow-muted">Receiver connected, searching for satellites{gps.satelliteCount != null ? ` (${plural(gps.satelliteCount, "satellite")} in view)` : ""}.</p>;
  } else {
    body = (
      <dl className="demo-location-list">
        <div><dt>Latitude</dt><dd>{gps.latitude.toFixed(5)}</dd></div>
        <div><dt>Longitude</dt><dd>{gps.longitude.toFixed(5)}</dd></div>
        <div><dt>Satellites</dt><dd>{gps.satelliteCount ?? "—"}</dd></div>
        <div><dt>Speed</dt><dd>{gps.groundSpeedMps != null ? `${(gps.groundSpeedMps * MPS_TO_MPH).toFixed(1)} mph` : "—"}</dd></div>
      </dl>
    );
  }
  return (
    <section className="demo-location" aria-labelledby="demo-location-title">
      <div className="operator-tubes-heading demo-section-heading">
        <h2 id="demo-location-title">LOCATION</h2>
        <p>{gps?.hasFix ? "Live GPS fix" : "Waiting for GPS"}</p>
      </div>
      <div className="operator-metric-card demo-location-card">
        <div className="operator-metric-icon" aria-hidden="true">⌖</div>
        <div>{body}</div>
      </div>
    </section>
  );
}

export default function DemoView() {
  const { snapshot, link, reset } = useLiveCounter();
  const state = counterState(snapshot, link);
  const windowSeconds = Math.round((snapshot?.windowMs ?? 3000) / 1000);
  const lastSeed = snapshot?.lastSeed ?? null;
  const counting = (snapshot?.windowCount ?? 0) > 0;

  return (
    <main className="operator-page">
      <header className="operator-top-header">
        <div className="operator-brand">
          <Logo size={64} />
          <div className="operator-brand-title">
            <span className="operator-agridex-text">AGRIDEX</span>
            <span className="operator-edge-text">DEMO</span>
          </div>
          <span className="operator-header-divider"></span>
          <span className="operator-view-name">Live Seed Counter</span>
        </div>
        <div className="operator-connection">
          <ul className="operator-status-bar" aria-label="System status">
            {statusItems(snapshot, link).map((item) => (
              <li key={item.key} data-state={item.state}>
                <span aria-hidden="true" />
                {item.label}
              </li>
            ))}
          </ul>
        </div>
      </header>

      <section className="operator-location-bar">
        <div>
          <strong>LIVE DEMO</strong>
          <span>/</span>
          <strong>ROW {lastSeed?.row ?? snapshot?.sensors[0]?.rowNumber ?? 1}</strong>
        </div>
        <span>Drop seeds down the tube and watch them counted</span>
      </section>

      <div className="operator-content">
        <section
          className={`operator-alert operator-alert-${state.condition} demo-counter`}
          data-counting={counting}
          aria-live="polite"
        >
          <SeedTube lastSeed={lastSeed} />

          <div className="demo-counter-main">
            <p className="demo-counter-label">SEEDS IN THE LAST {windowSeconds} S</p>
            {/* Keyed on the drop time so the number pops on every new drop. */}
            <output key={lastSeed?.at ?? "none"} className="demo-count" aria-label={`${snapshot?.windowCount ?? 0} seeds in the last ${windowSeconds} seconds`}>
              {snapshot?.windowCount ?? 0}
            </output>
            <div className="operator-alert-message">
              <h2>{state.title}</h2>
              <p>{state.detail}</p>
            </div>
          </div>

          <div className="demo-last-drop" aria-label="Last drop">
            <p>LAST DROP</p>
            <strong>{lastSeed ? `+${lastSeed.count}` : "—"}</strong>
            <span>{lastSeed ? (lastSeed.secondsAgo === 0 ? "just now" : `${lastSeed.secondsAgo} s ago`) : "No seeds yet"}</span>
          </div>
        </section>

        <section className="operator-metrics">
          <article className="operator-metric-card">
            <div className="operator-metric-icon" aria-hidden="true">Σ</div>
            <div>
              <p>TOTAL SEEDS</p>
              <strong>{formatCount(snapshot?.total)}</strong>
            </div>
          </article>
          <article className="operator-metric-card">
            <div className="operator-metric-icon" aria-hidden="true">▲</div>
            <div>
              <p>BEST BURST</p>
              <strong>{formatCount(snapshot?.bestBurst)} <small className="demo-unit">in {windowSeconds} s</small></strong>
            </div>
          </article>
          <article className="operator-metric-card">
            <div className="operator-metric-icon" aria-hidden="true">◉</div>
            <div>
              <p>SENSOR</p>
              <strong>{snapshot?.sensors.some((sensor) => sensor.connected) ? "Connected" : "Not connected"}</strong>
            </div>
          </article>
        </section>

        <LocationCard gps={snapshot?.gps} />
        <TrackPlot track={snapshot?.track} gps={snapshot?.gps} serverTime={snapshot?.serverTime} />
      </div>

      <footer className="operator-footer">
        <div className="operator-update">
          <span className="operator-update-dot" data-link={link}></span>
          <span>{link === "live" ? "Live: every seed shows up instantly" : link === "lost" ? "Not receiving updates" : "Connecting…"}</span>
        </div>
        <button className="operator-session-button" type="button" onClick={reset} disabled={link !== "live"}>
          Start over
          <span aria-hidden="true">↺</span>
        </button>
      </footer>
    </main>
  );
}
