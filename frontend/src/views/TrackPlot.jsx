import { useEffect, useRef, useState } from "react";
import { dropOpacity, gridStep, mergeDrops, pathLength, smoothCurve, smoothSegments, snapToLine, toMeters, viewArea, DROP_LIFE_MS } from "./trackMath";

// The track map: where the GPS has been (a smooth line that fades toward the start), where
// seeds fell in the last 30 s (see-through drops, gently bigger with more seeds, plus the
// count), and where it is now.
// Plain SVG, no map tiles, so it works with no internet. The SVG viewBox is in meters: the
// browser scales meters to pixels. North is up; north is drawn as -y because screens count
// y downward.

const MOVING_MPS = 0.5; // below this, GPS heading is noise: show a dot instead of an arrow
const NEW_DROP_MS = 2000; // a drop younger than this plays the ripple
const DROP_R = 1.1; // radius of a 1-seed drop, in % of the map's width (~12 px on a laptop)
const GLIDE_MS = 700; // how long the map takes to slide or zoom to a new view

function plural(count, word) {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

const prefersReducedMotion = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

// Glides from the current view to `target` instead of jumping, so zooming out as the walk
// grows looks continuous. Ease-out: fast at first, settling gently.
function useGlidingView(target) {
  const [view, setView] = useState(target);
  const shown = useRef(target);
  const key = `${target.x} ${target.y} ${target.width} ${target.height}`;

  useEffect(() => {
    const from = shown.current;
    const to = target;
    const duration = prefersReducedMotion() ? 0 : GLIDE_MS; // reduced motion: jump straight there
    const start = performance.now();
    let frame;
    const step = (time) => {
      const k = duration ? Math.min(1, (time - start) / duration) : 1;
      const ease = 1 - (1 - k) ** 3;
      const next = {};
      for (const side of ["x", "y", "width", "height"]) next[side] = from[side] + (to[side] - from[side]) * ease;
      shown.current = next;
      setView(next);
      if (k < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
    // `key` holds everything `target` says; a new object with the same numbers must not restart the glide.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  return view;
}

// Gradients shared by every drop. Colors match edge-theme.css (--green, --bright-green, --dark-green).
function Defs() {
  return (
    <defs>
      {/* A drop of water seen from above: see-through, a little brighter in the middle,
          melting into the page at the edge. */}
      <radialGradient id="track-drop">
        <stop offset="0%" stopColor="#8ff79b" stopOpacity="0.5" />
        <stop offset="55%" stopColor="#4bed5d" stopOpacity="0.26" />
        <stop offset="100%" stopColor="#31d843" stopOpacity="0.06" />
      </radialGradient>
      <radialGradient id="track-pin-glow">
        <stop offset="0%" stopColor="#ff8a1f" stopOpacity="0.5" />
        <stop offset="100%" stopColor="#ff8a1f" stopOpacity="0" />
      </radialGradient>
      {/* The grid fades out toward the edges so it melts into the page. */}
      <radialGradient id="track-grid-fade-gradient" cx="50%" cy="50%" r="50%">
        <stop offset="55%" stopColor="#fff" />
        <stop offset="100%" stopColor="#000" />
      </radialGradient>
    </defs>
  );
}

function Grid({ view, step, unit }) {
  const lines = [];
  for (let x = Math.ceil(view.x / step) * step; x <= view.x + view.width; x += step) {
    lines.push(<line key={`x${x}`} x1={x} y1={view.y} x2={x} y2={view.y + view.height} />);
  }
  for (let y = Math.ceil(view.y / step) * step; y <= view.y + view.height; y += step) {
    lines.push(<line key={`y${y}`} x1={view.x} y1={y} x2={view.x + view.width} y2={y} />);
  }
  const barX = view.x + 3 * unit;
  const barY = view.y + view.height - 3 * unit;
  return (
    <g>
      <mask id="track-grid-fade" maskUnits="userSpaceOnUse" x={view.x} y={view.y} width={view.width} height={view.height}>
        <rect x={view.x} y={view.y} width={view.width} height={view.height} fill="url(#track-grid-fade-gradient)" />
      </mask>
      <g className="demo-track-grid" mask="url(#track-grid-fade)">{lines}</g>
      <g className="demo-track-scale">
        <line x1={barX} y1={barY} x2={barX + step} y2={barY} />
        <text x={barX + step + unit} y={barY + unit * 0.6} fontSize={unit * 1.9}>{step} m</text>
      </g>
      <text className="demo-track-north" x={view.x + view.width - 4.5 * unit} y={view.y + 4 * unit} fontSize={unit * 2}>N ↑</text>
    </g>
  );
}

function Path({ points }) {
  const pieces = smoothSegments(points);
  return (
    <g className="demo-track-path">
      {/* A soft wide glow under the whole line, then the line itself fading toward the start. */}
      <path className="demo-track-path-glow" d={pieces.join(" ")} />
      {pieces.map((d, index) => (
        <path key={index} d={d} opacity={0.15 + (0.85 * (index + 1)) / pieces.length} />
      ))}
    </g>
  );
}

// Drop size grows gently with the seed count and stops at 2.5x: 1 seed 1x, 2 -> 1.5x,
// 4 -> 2x, 8 or more -> 2.5x. The number beside the drop gives the exact count.
function dropRadius(count, unit) {
  return DROP_R * unit * Math.min(1 + 0.5 * Math.log2(count), 2.5);
}

// The see-through disc of a drop, soft at the edge like watercolor. Drawn below the path,
// so the line walked always shows through.
function DropDisc({ dot, unit, isNew }) {
  return (
    <g className="demo-track-drop" style={{ opacity: dot.opacity }}>
      {/* Keyed on the last seed's time, so the drop "lands" again whenever a seed joins it. */}
      <circle
        key={dot.at}
        className={`demo-track-drop-disc${isNew ? " demo-track-drop-land" : ""}`}
        cx={dot.east} cy={-dot.north} r={dropRadius(dot.count, unit)}
        fill="url(#track-drop)"
      />
    </g>
  );
}

// The drop's small bright center (the exact spot) and its count, drawn above the path.
function DropCenter({ dot, unit }) {
  const r = dropRadius(dot.count, unit);
  return (
    <g className="demo-track-drop" style={{ opacity: dot.opacity }}>
      <circle className="demo-track-drop-center" cx={dot.east} cy={-dot.north} r={unit * 0.35} />
      {dot.count > 1 && (
        <text x={dot.east + r * 0.75 + unit * 0.5} y={-dot.north - r * 0.55} fontSize={unit * 1.8}>{dot.count}</text>
      )}
    </g>
  );
}

// A tractor seen from above, pointing north (up), centred on the cab, where the GPS sits.
// Drawn in its own small units (about 24 wide, 30 long) and scaled onto the map by Pin.
// Also used as the legend icon.
function TractorShape() {
  return (
    <g className="demo-tractor">
      <rect className="demo-tractor-wheel" x="-9.5" y="-19" width="4" height="8" rx="1.2" />
      <rect className="demo-tractor-wheel" x="5.5" y="-19" width="4" height="8" rx="1.2" />
      <line className="demo-tractor-axle" x1="-6" y1="-15" x2="6" y2="-15" />
      <rect className="demo-tractor-body" x="-4" y="-21" width="8" height="17" rx="2.5" />
      <rect className="demo-tractor-wheel" x="-12" y="-5" width="5.5" height="14" rx="1.8" />
      <rect className="demo-tractor-wheel" x="6.5" y="-5" width="5.5" height="14" rx="1.8" />
      <rect className="demo-tractor-body" x="-6" y="-6" width="12" height="12" rx="2.2" />
      <rect className="demo-tractor-roof" x="-4" y="-4" width="8" height="8" rx="1.5" />
    </g>
  );
}

const TRACTOR_SCALE = 0.11; // tractor units -> % of map width: ~3.3% long, ~35 px on a laptop

function Pin({ at, headingDeg, live, unit }) {
  const size = unit * 1.9;
  return (
    <g className="demo-track-pin" data-live={live} transform={`translate(${at.east} ${-at.north})`}>
      {live && <circle className="demo-track-pin-glow" r={size * 2.6} fill="url(#track-pin-glow)" />}
      {headingDeg == null ? (
        <circle className="demo-track-pin-mark" r={size * 0.65} />
      ) : (
        // Turned clockwise by the heading: 0 = north, 90 = east.
        <g transform={`rotate(${headingDeg}) scale(${unit * TRACTOR_SCALE})`}>
          <TractorShape />
        </g>
      )}
    </g>
  );
}

// Everything the map shows, in meters, worked out from the snapshot.
function trackPicture(track, gps, serverTime) {
  const origin = track.origin;
  const now = Date.parse(serverTime);
  const path = track.path.map((point) => toMeters(point, origin));
  const current = gps?.hasFix ? toMeters(gps, origin) : path.at(-1);

  // Only the last 30 s of seeds; a spot stays as long as seeds keep landing on it.
  const recent = track.drops
    .filter((drop) => now - Date.parse(drop.at) < DROP_LIFE_MS)
    .map((drop) => ({ ...toMeters(drop, origin), count: drop.count, at: drop.at }));
  // Each dot slides onto the drawn line (at most a few meters, inside GPS error). `id` is the
  // dot's own position before sliding: it stays the same while the line's tip moves on, so
  // React keeps the same dot instead of replaying its landing.
  const line = smoothCurve([...path, current]);
  const dots = mergeDrops(recent).map((dot) => ({
    ...dot,
    ...snapToLine(dot, line),
    id: `${dot.east},${dot.north}`,
    opacity: dropOpacity(now - Date.parse(dot.at)),
  }));

  const seeds = dots.reduce((sum, dot) => sum + dot.count, 0);
  const walked = Math.round(pathLength([...path, current]));
  return {
    now, path, current, dots,
    summary: `${plural(seeds, "seed")} in the last ${DROP_LIFE_MS / 1000} s · ${walked} m walked`,
  };
}

function TrackMap({ picture, track, gps }) {
  const { now, path, current, dots, summary } = picture;
  const view = useGlidingView(viewArea([...path, current, ...dots]));
  const unit = view.width / 100; // 1% of the map's width: keeps marks the same size on screen
  const step = gridStep(view.width);
  const moving = gps?.hasFix && (gps.groundSpeedMps ?? 0) >= MOVING_MPS && gps.headingDeg != null;
  const newest = track.drops.at(-1);
  const rippleDot = newest && now - Date.parse(newest.at) < NEW_DROP_MS ? dots.find((dot) => dot.at === newest.at) : null;

  return (
    <svg
      className="demo-track-map"
      viewBox={`${view.x} ${view.y} ${view.width} ${view.height}`}
      role="img"
      aria-label={`Track map: ${summary}`}
    >
      <Defs />
      <Grid view={view} step={step} unit={unit} />
      {dots.map((dot) => (
        <DropDisc key={dot.id} dot={dot} unit={unit} isNew={now - Date.parse(dot.at) < NEW_DROP_MS} />
      ))}
      {path[0] && <circle className="demo-track-start" cx={path[0].east} cy={-path[0].north} r={unit * 0.8} />}
      <Path points={[...path, current]} />
      {dots.map((dot) => <DropCenter key={dot.id} dot={dot} unit={unit} />)}
      {rippleDot && (
        // Two rings spreading out like a drop hitting water.
        <g key={newest.at} className="demo-track-ripples">
          <circle cx={rippleDot.east} cy={-rippleDot.north} r={DROP_R * unit * 1.4} />
          <circle cx={rippleDot.east} cy={-rippleDot.north} r={DROP_R * unit * 1.4} />
        </g>
      )}
      {current && <Pin at={current} headingDeg={moving ? gps.headingDeg : null} live={Boolean(gps?.hasFix)} unit={unit} />}
    </svg>
  );
}

export default function TrackPlot({ track, gps, serverTime }) {
  const unplaced = track?.unplacedSeeds ?? 0;
  const picture = track?.origin && serverTime ? trackPicture(track, gps, serverTime) : null;
  const map = picture ? <TrackMap picture={picture} track={track} gps={gps} /> : null;

  return (
    <section className="demo-track" aria-labelledby="demo-track-title">
      <div className="operator-tubes-heading demo-section-heading">
        <h2 id="demo-track-title">TRACK</h2>
        <p>{picture?.summary ?? "Waiting for GPS"}</p>
      </div>
      <div className="demo-track-card">
        {map ?? (
          <p className="workflow-muted demo-track-empty">
            {gps?.connected
              ? "Waiting for a GPS fix. The map starts at the first position. Outdoors this takes a minute or two."
              : "No GPS receiver heard from. Seeds are still counted."}
          </p>
        )}
        {map && (
          <p className="demo-track-legend">
            <span><i className="demo-key-drop"></i>Seeds (bigger and the number = more, fade after {DROP_LIFE_MS / 1000} s)</span>
            <span><svg className="demo-key-tractor" viewBox="-13 -22 26 32" aria-hidden="true"><TractorShape /></svg>{gps?.hasFix ? "You are here" : "Last known position (GPS fix lost)"}</span>
            <span><i className="demo-key-path"></i>Path</span>
          </p>
        )}
        {unplaced > 0 && (
          <p className="workflow-muted demo-track-note">{plural(unplaced, "seed")} counted without a GPS position (not on the map).</p>
        )}
      </div>
    </section>
  );
}
