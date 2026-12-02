// Math for the track map (TrackPlot.jsx). Plain functions, no drawing, so they can be
// tested with `npm test`. Everything here works in meters east/north of the map's origin.

const METERS_PER_DEGREE = 111_320; // one degree of latitude, anywhere on Earth

export const MERGE_RADIUS_M = 3; // drops this close share one dot (GPS wanders 5-10 m)
export const MIN_VIEW_M = 40; // never zoom in tighter than this: 10 m stays a clear gap
export const VIEW_ASPECT = 2; // map width / height; the CSS gives the panel the same shape
const PADDING_M = 5;

// Degrees -> meters east/north of `origin`. Flat-ground formula: exact enough over a
// field. Lines of longitude squeeze together away from the equator, hence the cos().
export function toMeters(point, origin) {
  return {
    east: (point.longitude - origin.longitude) * METERS_PER_DEGREE * Math.cos((origin.latitude * Math.PI) / 180),
    north: (point.latitude - origin.latitude) * METERS_PER_DEGREE,
  };
}

export function distance(a, b) {
  return Math.hypot(a.east - b.east, a.north - b.north);
}

// Seed drops (in meters, oldest first) -> dots. A drop within MERGE_RADIUS_M of an
// existing dot is added to the nearest one; the dot keeps its first position, so it
// grows in place instead of creeping around.
export function mergeDrops(drops, radius = MERGE_RADIUS_M) {
  const dots = [];
  for (const drop of drops) {
    let nearest = null;
    for (const dot of dots) {
      const d = distance(dot, drop);
      if (d <= radius && (!nearest || d < distance(nearest, drop))) nearest = dot;
    }
    if (nearest) {
      nearest.count += drop.count;
      nearest.at = drop.at;
    } else {
      dots.push({ east: drop.east, north: drop.north, count: drop.count, at: drop.at });
    }
  }
  return dots;
}

// The area to show, in meters: everything in `points` plus padding, at least
// MIN_VIEW_M across, shaped VIEW_ASPECT wide. y is "south" (screens count y downward).
export function viewArea(points) {
  let minE = 0, maxE = 0, minN = 0, maxN = 0; // the origin is always included
  for (const p of points) {
    minE = Math.min(minE, p.east); maxE = Math.max(maxE, p.east);
    minN = Math.min(minN, p.north); maxN = Math.max(maxN, p.north);
  }
  let width = Math.max(maxE - minE + 2 * PADDING_M, MIN_VIEW_M);
  let height = Math.max(maxN - minN + 2 * PADDING_M, MIN_VIEW_M / VIEW_ASPECT);
  if (width / height < VIEW_ASPECT) width = height * VIEW_ASPECT;
  else height = width / VIEW_ASPECT;
  const centerE = (minE + maxE) / 2;
  const centerN = (minN + maxN) / 2;
  return { x: centerE - width / 2, y: -centerN - height / 2, width, height };
}

// Grid spacing that gives roughly 4-12 squares across: 10 m, 50 m, 100 m, ...
export function gridStep(viewWidth) {
  for (const step of [10, 50, 100, 500]) if (viewWidth / step <= 12) return step;
  return 1000;
}

// Seed history on the map: a dot is fully visible for DROP_SOLID_MS after its last seed,
// then fades out and is gone at DROP_LIFE_MS.
export const DROP_LIFE_MS = 30_000;
const DROP_SOLID_MS = 20_000;

export function dropOpacity(ageMs) {
  if (ageMs <= DROP_SOLID_MS) return 1;
  return Math.max(0, (DROP_LIFE_MS - ageMs) / (DROP_LIFE_MS - DROP_SOLID_MS));
}

// The path as one smooth curve, cut into one piece per point so each piece can fade on its
// own. Each piece bends through a GPS point and ends halfway to the next one, so the pieces
// join without corners. Returns SVG path strings in drawing coordinates (north is -y).
export function smoothSegments(points) {
  const p = points.map((point) => [point.east, -point.north]);
  if (p.length < 2) return [];
  const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const xy = ([x, y]) => `${x} ${y}`;
  const segments = [`M ${xy(p[0])} L ${xy(mid(p[0], p[1]))}`];
  for (let i = 1; i < p.length - 1; i += 1) {
    segments.push(`M ${xy(mid(p[i - 1], p[i]))} Q ${xy(p[i])} ${xy(mid(p[i], p[i + 1]))}`);
  }
  segments.push(`M ${xy(mid(p.at(-2), p.at(-1)))} L ${xy(p.at(-1))}`);
  return segments;
}

// The same smooth curve as smoothSegments, as a list of closely spaced points in meters,
// so drops can be placed exactly on the line that is drawn.
export function smoothCurve(points, steps = 8) {
  if (points.length < 2) return points.slice();
  const mid = (a, b) => ({ east: (a.east + b.east) / 2, north: (a.north + b.north) / 2 });
  const curve = [points[0], mid(points[0], points[1])];
  for (let i = 1; i < points.length - 1; i += 1) {
    const start = mid(points[i - 1], points[i]);
    const end = mid(points[i], points[i + 1]);
    for (let s = 1; s <= steps; s += 1) {
      const t = s / steps; // a point along the bend through points[i]
      const a = (1 - t) ** 2, b = 2 * (1 - t) * t, c = t ** 2;
      curve.push({
        east: a * start.east + b * points[i].east + c * end.east,
        north: a * start.north + b * points[i].north + c * end.north,
      });
    }
  }
  curve.push(points.at(-1));
  return curve;
}

// A drop and the line come from the same GPS but at different moments, so a drop can sit up
// to ~2 m beside the line. Slide it onto the nearest point of the line, unless it is more than
// maxDistance away (then something else is going on: leave it where the GPS put it).
export const SNAP_MAX_M = 5;

export function snapToLine(point, line, maxDistance = SNAP_MAX_M) {
  let best = null;
  let bestDistance = Infinity;
  for (let i = 1; i < line.length; i += 1) {
    const a = line[i - 1], b = line[i];
    const dx = b.east - a.east, dy = b.north - a.north;
    const lengthSq = dx * dx + dy * dy;
    const t = lengthSq ? Math.max(0, Math.min(1, ((point.east - a.east) * dx + (point.north - a.north) * dy) / lengthSq)) : 0;
    const nearest = { east: a.east + t * dx, north: a.north + t * dy };
    const d = distance(point, nearest);
    if (d < bestDistance) { best = nearest; bestDistance = d; }
  }
  return best && bestDistance <= maxDistance ? best : { east: point.east, north: point.north };
}

// Total length of the path in meters.
export function pathLength(points) {
  let total = 0;
  for (let i = 1; i < points.length; i += 1) total += distance(points[i - 1], points[i]);
  return total;
}
