import express from 'express';
import { createCounter } from './counter.js';
import { startSubscriber } from './subscriber.js';

const port = Number(process.env.PORT) || 3002;
const mqttUrl = process.env.MQTT_URL || 'mqtt://localhost:1883';
const windowMs = Number(process.env.DEMO_WINDOW_MS) || 3000;
const connectedMs = Number(process.env.CONNECTED_MS) || 3000;

// Pushes to open pages this often even without seeds, so the window count falls back
// to 0 on time and the status lights stay current.
const TICK_MS = 250;

const counter = createCounter({ windowMs, connectedMs });
const streams = new Set(); // open /api/stream responses

function broadcast() {
  const data = `data: ${JSON.stringify(counter.snapshot(Date.now()))}\n\n`;
  for (const res of streams) res.write(data);
}

const app = express();

// No CORS: the Vite proxy (dev) and nginx (Pi) serve the page and the API as one origin.
app.use(express.json());

app.get('/api/health', (req, res) => res.json({ ok: true }));

// The current picture, once.
app.get('/api/live', (req, res) => res.json(counter.snapshot(Date.now())));

// The same picture, pushed: at once on every seed, otherwise every TICK_MS (Server-Sent Events).
app.get('/api/stream', (req, res) => {
  res.set({
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no', // nginx: don't hold events back
  });
  res.flushHeaders();
  res.write('retry: 1000\n\n'); // the browser reconnects after 1 s if the link drops
  res.write(`data: ${JSON.stringify(counter.snapshot(Date.now()))}\n\n`);
  streams.add(res);
  req.on('close', () => streams.delete(res));
});

// "Start over" button: totals back to zero.
app.post('/api/reset', (req, res) => {
  counter.reset();
  broadcast();
  res.json(counter.snapshot(Date.now()));
});

app.use((req, res) => res.status(404).json({ message: 'Not found' }));

app.listen(port, (err) => {
  if (err) throw err;
  console.log(`Demo backend listening on port ${port} (window ${windowMs} ms)`);
  startSubscriber(counter, { url: mqttUrl, onSeed: broadcast });
  setInterval(broadcast, TICK_MS).unref();
});
