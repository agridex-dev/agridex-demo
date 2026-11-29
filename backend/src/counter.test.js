import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCounter } from './counter.js';

let nextId = 0;
const seed = (seedCount, rowNumber = 1) => ({ edgeRecordId: `id-${nextId++}`, rowNumber, seedCount });

test('two seeds show as 2, then fall back to 0 after the window', () => {
  const counter = createCounter({ windowMs: 3000 });
  assert.equal(counter.recordSeed(seed(2), 1000), 'counted');
  assert.equal(counter.snapshot(1000).windowCount, 2);
  assert.equal(counter.snapshot(3999).windowCount, 2);
  assert.equal(counter.snapshot(4000).windowCount, 0);
  assert.equal(counter.snapshot(4000).total, 2);
});

test('drops add up inside the window and roll off one by one', () => {
  const counter = createCounter({ windowMs: 3000 });
  counter.recordSeed(seed(1), 0);
  counter.recordSeed(seed(2), 1000);
  counter.recordSeed(seed(1), 2000);
  assert.equal(counter.snapshot(2000).windowCount, 4);
  assert.equal(counter.snapshot(3000).windowCount, 3);
  assert.equal(counter.snapshot(5000).windowCount, 0);
  assert.equal(counter.snapshot(5000).bestBurst, 4);
});

test('empty windows keep the sensor connected but count nothing', () => {
  const counter = createCounter({ connectedMs: 3000 });
  assert.equal(counter.recordSeed(seed(0), 1000), 'empty');
  const snap = counter.snapshot(2000);
  assert.equal(snap.total, 0);
  assert.equal(snap.lastSeed, null);
  assert.deepEqual(snap.sensors, [{ rowNumber: 1, connected: true, total: 0 }]);
  assert.equal(counter.snapshot(4000).sensors[0].connected, false);
});

test('a redelivered message is not counted twice', () => {
  const counter = createCounter();
  const message = seed(3);
  counter.recordSeed(message, 0);
  assert.equal(counter.recordSeed(message, 10), 'duplicate');
  assert.equal(counter.snapshot(10).total, 3);
});

test('bad seed messages are refused', () => {
  const counter = createCounter();
  for (const body of [null, {}, { rowNumber: 0, seedCount: 1 }, { rowNumber: 1, seedCount: -1 }, { rowNumber: 1, seedCount: 1.5 }]) {
    assert.equal(counter.recordSeed(body, 0), 'invalid');
  }
  assert.equal(counter.snapshot(0).total, 0);
});

test('reset zeroes the totals but keeps sensor liveness', () => {
  const counter = createCounter();
  counter.recordSeed(seed(5), 0);
  counter.reset();
  const snap = counter.snapshot(100);
  assert.equal(snap.total, 0);
  assert.equal(snap.windowCount, 0);
  assert.equal(snap.bestBurst, 0);
  assert.deepEqual(snap.sensors, [{ rowNumber: 1, connected: true, total: 0 }]);
});

test('GPS: a fix is shown, no fix is reported, stale GPS goes disconnected', () => {
  const counter = createCounter({ connectedMs: 3000 });
  assert.equal(counter.recordGps({ edgeRecordId: 'g1', latitude: 35.35, longitude: -119.1, satelliteCount: 8 }, 0), 'fix');
  let gps = counter.snapshot(1000).gps;
  assert.equal(gps.hasFix, true);
  assert.equal(gps.latitude, 35.35);
  assert.equal(gps.satelliteCount, 8);

  assert.equal(counter.recordGps({ edgeRecordId: 'g2', latitude: null, longitude: null, satelliteCount: 2 }, 1000), 'no fix');
  gps = counter.snapshot(1500).gps;
  assert.equal(gps.connected, true);
  assert.equal(gps.hasFix, false);

  assert.equal(counter.snapshot(5000).gps.connected, false);
});
