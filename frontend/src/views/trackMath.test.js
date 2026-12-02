import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dropOpacity, gridStep, mergeDrops, pathLength, smoothCurve, smoothSegments, snapToLine, toMeters, viewArea, VIEW_ASPECT, MIN_VIEW_M } from './trackMath.js';

const origin = { latitude: 35.35, longitude: -119.1 };

test('degrees become meters east and north of the origin', () => {
  const north = toMeters({ latitude: 35.35 + 10 / 111_320, longitude: -119.1 }, origin);
  assert.ok(Math.abs(north.north - 10) < 1e-6);
  assert.ok(Math.abs(north.east) < 1e-6);
  // At 35 degrees north, 0.0001 degrees of longitude is ~9.1 m, not 11.1 m.
  const east = toMeters({ latitude: 35.35, longitude: -119.0999 }, origin);
  assert.ok(Math.abs(east.east - 9.08) < 0.01, `got ${east.east}`);
});

test('drops in the same spot merge into one bigger dot', () => {
  const dots = mergeDrops([
    { east: 0, north: 0, count: 1, at: 'a' },
    { east: 1, north: 1, count: 2, at: 'b' }, // GPS wander: 1.4 m away
    { east: 2, north: -1, count: 1, at: 'c' },
  ]);
  assert.equal(dots.length, 1);
  assert.deepEqual(dots[0], { east: 0, north: 0, count: 4, at: 'c' });
});

test('drops 10 m apart stay separate dots', () => {
  const dots = mergeDrops([
    { east: 0, north: 0, count: 1, at: 'a' },
    { east: 10, north: 0, count: 1, at: 'b' },
  ]);
  assert.equal(dots.length, 2);
});

test('the view is at least 40 m across, shaped like the panel, and holds every point', () => {
  const small = viewArea([{ east: 3, north: 2 }]);
  assert.equal(small.width, MIN_VIEW_M);
  assert.equal(small.width / small.height, VIEW_ASPECT);

  const points = [{ east: -30, north: 5 }, { east: 90, north: -40 }];
  const view = viewArea(points);
  assert.equal(view.width / view.height, VIEW_ASPECT);
  for (const p of points) {
    assert.ok(p.east >= view.x && p.east <= view.x + view.width);
    assert.ok(-p.north >= view.y && -p.north <= view.y + view.height); // north is drawn as -y
  }
});

test('grid steps stay readable and path length adds up', () => {
  assert.equal(gridStep(40), 10);
  assert.equal(gridStep(300), 50);
  assert.equal(pathLength([{ east: 0, north: 0 }, { east: 3, north: 4 }, { east: 3, north: 10 }]), 11);
});

test('seed dots stay for 20 s, fade, and are gone at 30 s', () => {
  assert.equal(dropOpacity(0), 1);
  assert.equal(dropOpacity(20_000), 1);
  assert.equal(dropOpacity(25_000), 0.5);
  assert.equal(dropOpacity(30_000), 0);
  assert.equal(dropOpacity(45_000), 0);
});

test('the smooth path has one piece per point, from the first point to the last', () => {
  assert.deepEqual(smoothSegments([{ east: 0, north: 0 }]), []);
  const pieces = smoothSegments([{ east: 0, north: 0 }, { east: 10, north: 0 }, { east: 10, north: 10 }]);
  assert.equal(pieces.length, 3);
  assert.ok(pieces[0].startsWith('M 0 0'));
  assert.ok(pieces[1].includes('Q 10 0')); // bends through the middle point
  assert.ok(pieces[2].endsWith('L 10 -10')); // north is drawn as -y
});

test('a drop beside the line slides onto it; one far away stays put', () => {
  const line = smoothCurve([{ east: 0, north: 0 }, { east: 10, north: 0 }, { east: 20, north: 0 }]);
  assert.deepEqual(snapToLine({ east: 6, north: 1.5 }, line), { east: 6, north: 0 });
  assert.deepEqual(snapToLine({ east: 6, north: 8 }, line), { east: 6, north: 8 });
});

test('the curve the drops snap to is the curve that is drawn: it starts and ends at the path ends', () => {
  const points = [{ east: 0, north: 0 }, { east: 10, north: 0 }, { east: 10, north: 10 }];
  const curve = smoothCurve(points);
  assert.deepEqual(curve[0], points[0]);
  assert.deepEqual(curve.at(-1), points[2]);
  // The corner is rounded: the curve passes ~1.8 m inside the GPS point at (10, 0), not through it.
  const corner = snapToLine({ east: 10, north: 0 }, curve);
  assert.ok(Math.abs(corner.east - 8.75) < 0.01 && Math.abs(corner.north - 1.25) < 0.01, JSON.stringify(corner));
});
