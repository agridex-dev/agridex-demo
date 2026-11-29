import mqtt from 'mqtt';

// Topics published by workers/seed_reader.py and workers/gps_reader.py
// (workers/mqtt_contract.py). Same contract as agridex-edge.
const SEED_TOPIC = 'agridex/seed/row/+';
const GPS_TOPIC = 'agridex/gps';

// Feeds MQTT messages into the counter. A missing broker never stops the backend:
// mqtt.js retries every 2 s and we only log when the connection changes.
// onSeed is called after each message that added seeds, so the page updates at once.
export function startSubscriber(counter, { url, onSeed = () => {} }) {
  const client = mqtt.connect(url, {
    clientId: `agridex-demo-backend-${process.pid}`,
    reconnectPeriod: 2000,
  });
  let connected = false;

  client.on('connect', () => {
    connected = true;
    counter.setBrokerConnected(true);
    console.log(`subscriber: connected to ${url}`);
    client.subscribe([SEED_TOPIC, GPS_TOPIC], { qos: 1 }, (err) => {
      if (err) console.error(`subscriber: subscribe failed: ${err.message}`);
    });
  });

  client.on('offline', () => {
    console.warn(connected
      ? `subscriber: lost connection to ${url}, retrying`
      : `subscriber: cannot reach broker at ${url}, retrying every 2 s`);
    connected = false;
    counter.setBrokerConnected(false);
  });

  client.on('error', (err) => {
    if (err.code !== 'ECONNREFUSED') console.error(`subscriber: ${err.message}`);
  });

  client.on('message', (topic, payload) => {
    let body;
    try {
      body = JSON.parse(payload.toString());
    } catch {
      return console.warn(`subscriber: dropped message on ${topic}: not JSON`);
    }

    const now = Date.now();
    if (topic === GPS_TOPIC) {
      if (counter.recordGps(body, now) === 'invalid') console.warn('subscriber: dropped bad GPS message');
      return;
    }
    const result = counter.recordSeed(body, now);
    if (result === 'invalid') console.warn(`subscriber: dropped bad seed message on ${topic}`);
    if (result === 'counted') onSeed();
  });

  return client;
}
