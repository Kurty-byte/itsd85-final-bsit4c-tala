/**
 * Live kiosk path check against the RUNNING stack: kiosk -> Mosquitto -> backend -> ack, and CARD_TAPPED over a real socket.
 * Uses an unbound card, so no attendance session is created. Reads root .env; never prints secrets or raw UIDs.
 *   npm run smoke:kiosk            (stack up, DB seeded)
 */
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import mqtt from "mqtt";
import WebSocket from "ws";

const env = Object.fromEntries(
  readFileSync(new URL("../../.env", import.meta.url), "utf8")
    .split("\n")
    .filter((l) => /^[A-Z_]+=/.test(l))
    .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]),
);
const API = process.env.API_URL ?? "http://localhost:3000";
const BROKER = process.env.MQTT_URL ?? "mqtt://localhost:1883";
const KIOSK = process.env.KIOSK_ID ?? "kiosk-lab25";
const ROUNDS = Number(process.env.ROUNDS ?? 20);
const BUDGET_MS = 250; // NFR-01

const login = await fetch(`${API}/api/v1/auth/login`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ email: "custodian@smartlab.test", password: "smartlab123" }),
});
if (!login.ok) throw new Error(`login failed: ${login.status}`);
const { token } = (await login.json()) as { token: string };

const ws = new WebSocket(`${API.replace("http", "ws")}/api/v1/iot/live?token=${token}`);
await new Promise<void>((res, rej) => (ws.once("open", res), ws.once("error", rej)));
const cardTapped: ((at: number) => void)[] = [];
ws.on("message", (d) => {
  if (JSON.parse(d.toString()).event === "CARD_TAPPED") cardTapped.shift()?.(performance.now());
});
const arm = () => ws.send(JSON.stringify({ event: "ENROLL_LISTEN", payload: { kiosk_id: KIOSK, enabled: true } }));
arm();

const kiosk = await mqtt.connectAsync(BROKER, { clientId: KIOSK, username: KIOSK, password: env.KIOSK_MQTT_PASSWORD });
const ackTopic = `smartlab/kiosk/${KIOSK}/ack`;
const acks: ((at: number, ack: { status: string }) => void)[] = [];
kiosk.on("message", (_t, p) => acks.shift()?.(performance.now(), JSON.parse(p.toString())));
await kiosk.subscribeAsync(ackTopic, { qos: 1 });
await new Promise((r) => setTimeout(r, 300)); // let ENROLL_LISTEN land

const timeout = <T>(p: Promise<T>, what: string) =>
  Promise.race([p, new Promise<never>((_, rej) => setTimeout(() => rej(new Error(`timeout waiting for ${what}`)), 3000))]);

const ackMs: number[] = [];
const tapMs: number[] = [];
for (let i = 0; i < ROUNDS; i++) {
  const uid = "0F" + randomBytes(3).toString("hex").toUpperCase();
  const gotAck = new Promise<[number, { status: string }]>((res) => acks.push((at, a) => res([at, a])));
  const gotTap = new Promise<number>((res) => cardTapped.push(res));
  const t0 = performance.now();
  await kiosk.publishAsync(`smartlab/kiosk/${KIOSK}/tap`, JSON.stringify({ kiosk_id: KIOSK, rfid_uid: uid, recorded_at_ms: Date.now() }), { qos: 1 });
  const [ackAt, ack] = await timeout(gotAck, "ack");
  const tapAt = await timeout(gotTap, "CARD_TAPPED");
  if (ack.status !== "INVALID_CARD") throw new Error(`expected INVALID_CARD for an unbound card, got ${ack.status}`);
  ackMs.push(ackAt - t0);
  tapMs.push(tapAt - t0);
}

const pct = (a: number[], p: number) => [...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(a.length * p))].toFixed(1);
console.log(`rounds=${ROUNDS} kiosk=${KIOSK}`);
console.log(`publish -> ack          p50=${pct(ackMs, 0.5)}ms p95=${pct(ackMs, 0.95)}ms`);
console.log(`publish -> CARD_TAPPED  p50=${pct(tapMs, 0.5)}ms p95=${pct(tapMs, 0.95)}ms (NFR-01 budget ${BUDGET_MS}ms)`);
await kiosk.endAsync();
ws.close();
if (Number(pct(tapMs, 0.95)) > BUDGET_MS) {
  console.error("FAIL: NFR-01 budget exceeded");
  process.exit(1);
}
console.log("OK");
