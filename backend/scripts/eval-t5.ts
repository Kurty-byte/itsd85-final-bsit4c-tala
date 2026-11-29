/**
 * ITSD 85 Requirement T5 — Technology Integration Evaluation Harness.
 *
 * Evaluates Tala's actual production logic across three labeled test sets and exports
 * reproducible CSV datasets + a Markdown summary into docs/evaluation/:
 *   1. Geofence verification accuracy (n = 30 GPS test points, Haversine <= 50 m)
 *   2. Attendance classification & state-machine decision accuracy (n = 30 scenarios)
 *   3. End-to-end live IoT MQTT + WebSocket latency (n = 30 rounds, optional --live)
 *
 * Usage:
 *   npm run eval:t5            (runs deterministic Parts 1 & 2)
 *   npm run eval:t5 -- --live  (also runs live MQTT/WS latency Part 3 against running stack)
 */
import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import mqtt from "mqtt";
import { decide, type Decision, type SessionRow } from "../src/attendance/decide.js";
import { haversineMeters, round2 } from "../src/attendance/geo.js";
import { classify } from "../src/attendance/tap.js";
import type { AttendanceResult } from "../src/attendance/types.js";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const EVAL_DIR = path.join(ROOT, "docs", "evaluation");
mkdirSync(EVAL_DIR, { recursive: true });

const LIVE = process.argv.includes("--live");
const BUDGET_MS = 250; // NFR-01

// ---------------------------------------------------------------------------
// Part 1: Geofence Verification Accuracy (n = 30 labeled GPS test points)
// Reference lab: Lab 25 (7.859600, 125.051500), radius = 50.00 m
// 1 deg latitude ~= 111,194.93 m (spherical R = 6,371,000 m)
// ---------------------------------------------------------------------------
const LAB_LAT = 7.8596;
const LAB_LNG = 125.0515;
const RADIUS_M = 50.0;
const M_PER_DEG_LAT = (Math.PI * 6_371_000) / 180;
const M_PER_DEG_LNG = M_PER_DEG_LAT * Math.cos((LAB_LAT * Math.PI) / 180);

function offsetMeters(northM: number, eastM: number): { lat: number; lng: number } {
  return {
    lat: Number((LAB_LAT + northM / M_PER_DEG_LAT).toFixed(7)),
    lng: Number((LAB_LNG + eastM / M_PER_DEG_LNG).toFixed(7)),
  };
}

interface GeoCase {
  id: string;
  label: string;
  northM: number;
  eastM: number;
  expectedInside: boolean;
}

const GEO_CASES: GeoCase[] = [
  // 12 clearly inside (0..45 m)
  { id: "G01", label: "center", northM: 0, eastM: 0, expectedInside: true },
  { id: "G02", label: "inside_5m_N", northM: 5, eastM: 0, expectedInside: true },
  { id: "G03", label: "inside_10m_E", northM: 0, eastM: 10, expectedInside: true },
  { id: "G04", label: "inside_15m_S", northM: -15, eastM: 0, expectedInside: true },
  { id: "G05", label: "inside_20m_W", northM: 0, eastM: -20, expectedInside: true },
  { id: "G06", label: "inside_25m_NE", northM: 17.68, eastM: 17.68, expectedInside: true },
  { id: "G07", label: "inside_30m_NW", northM: 21.21, eastM: -21.21, expectedInside: true },
  { id: "G08", label: "inside_35m_SE", northM: -24.75, eastM: 24.75, expectedInside: true },
  { id: "G09", label: "inside_40m_SW", northM: -28.28, eastM: -28.28, expectedInside: true },
  { id: "G10", label: "inside_42m_N", northM: 42, eastM: 0, expectedInside: true },
  { id: "G11", label: "inside_44m_E", northM: 0, eastM: 44, expectedInside: true },
  { id: "G12", label: "inside_45m_S", northM: -45, eastM: 0, expectedInside: true },
  // 3 inner boundary (48..49.9 m)
  { id: "G13", label: "boundary_in_48m", northM: 48, eastM: 0, expectedInside: true },
  { id: "G14", label: "boundary_in_49.5m", northM: 0, eastM: 49.5, expectedInside: true },
  { id: "G15", label: "boundary_in_49.9m", northM: -49.9, eastM: 0, expectedInside: true },
  // 3 outer boundary (50.2..52 m)
  { id: "G16", label: "boundary_out_50.2m", northM: 50.2, eastM: 0, expectedInside: false },
  { id: "G17", label: "boundary_out_51m", northM: 0, eastM: -51, expectedInside: false },
  { id: "G18", label: "boundary_out_52m", northM: 36.77, eastM: 36.77, expectedInside: false },
  // 12 clearly outside (60 m .. 5000 m)
  { id: "G19", label: "outside_60m_N", northM: 60, eastM: 0, expectedInside: false },
  { id: "G20", label: "outside_75m_E", northM: 0, eastM: 75, expectedInside: false },
  { id: "G21", label: "outside_100m_S", northM: -100, eastM: 0, expectedInside: false },
  { id: "G22", label: "outside_150m_W", northM: 0, eastM: -150, expectedInside: false },
  { id: "G23", label: "outside_200m_NE", northM: 141.42, eastM: 141.42, expectedInside: false },
  { id: "G24", label: "outside_300m_NW", northM: 212.13, eastM: -212.13, expectedInside: false },
  { id: "G25", label: "outside_500m_SE", northM: -353.55, eastM: 353.55, expectedInside: false },
  { id: "G26", label: "outside_1000m_N", northM: 1000, eastM: 0, expectedInside: false },
  { id: "G27", label: "outside_2000m_E", northM: 0, eastM: 2000, expectedInside: false },
  { id: "G28", label: "outside_5000m_S", northM: -5000, eastM: 0, expectedInside: false },
  { id: "G29", label: "outside_manila", northM: 747_000, eastM: -440_000, expectedInside: false },
  { id: "G30", label: "outside_antipode", northM: -1_750_000, eastM: -2_000_000, expectedInside: false },
];

let geoTp = 0;
let geoFp = 0;
let geoTn = 0;
let geoFn = 0;
const geoRows: string[] = ["case_id,label,lat,lng,computed_distance_m,expected_inside,predicted_inside,correct,compute_us"];

let geoTimeUsSum = 0;
for (const c of GEO_CASES) {
  const pt = offsetMeters(c.northM, c.eastM);
  const t0 = performance.now();
  const dist = round2(haversineMeters(pt.lat, pt.lng, LAB_LAT, LAB_LNG));
  const dtUs = (performance.now() - t0) * 1000;
  geoTimeUsSum += dtUs;
  const predicted = dist <= RADIUS_M;
  const correct = predicted === c.expectedInside;
  if (c.expectedInside && predicted) geoTp++;
  else if (!c.expectedInside && predicted) geoFp++;
  else if (!c.expectedInside && !predicted) geoTn++;
  else geoFn++;
  geoRows.push(`${c.id},${c.label},${pt.lat},${pt.lng},${dist.toFixed(2)},${c.expectedInside},${predicted},${correct},${dtUs.toFixed(2)}`);
}
writeFileSync(path.join(EVAL_DIR, "t5-geofence-eval.csv"), `${geoRows.join("\n")}\n`);

const geoAccuracy = ((geoTp + geoTn) / GEO_CASES.length) * 100;
const geoPrecision = geoTp + geoFp === 0 ? 0 : (geoTp / (geoTp + geoFp)) * 100;
const geoRecall = geoTp + geoFn === 0 ? 0 : (geoTp / (geoTp + geoFn)) * 100;
const geoF1 = geoPrecision + geoRecall === 0 ? 0 : (2 * geoPrecision * geoRecall) / (geoPrecision + geoRecall);
const geoMeanUs = geoTimeUsSum / GEO_CASES.length;

// ---------------------------------------------------------------------------
// Part 2: Attendance Classification & State-Machine Decision Accuracy (n = 30)
// Class window: 08:00–10:00 Asia/Manila
// ---------------------------------------------------------------------------
const START = new Date("2026-11-16T08:00:00+08:00");
const END = new Date("2026-11-16T10:00:00+08:00");
const atOffsetMin = (min: number) => new Date(START.getTime() + min * 60_000);

const CLASSIFY_CASES: { id: string; offsetMin: number; expected: AttendanceResult }[] = [
  { id: "C01", offsetMin: -15, expected: "PRESENT" },
  { id: "C02", offsetMin: -10, expected: "PRESENT" },
  { id: "C03", offsetMin: -5, expected: "PRESENT" },
  { id: "C04", offsetMin: 0, expected: "PRESENT" },
  { id: "C05", offsetMin: 5, expected: "PRESENT" },
  { id: "C06", offsetMin: 9.9, expected: "PRESENT" },
  { id: "C07", offsetMin: 10, expected: "PRESENT" },
  { id: "C08", offsetMin: 10.1, expected: "LATE" },
  { id: "C09", offsetMin: 15, expected: "LATE" },
  { id: "C10", offsetMin: 20, expected: "LATE" },
  { id: "C11", offsetMin: 29.9, expected: "LATE" },
  { id: "C12", offsetMin: 30, expected: "LATE" },
  { id: "C13", offsetMin: 30.1, expected: "ABSENT" },
  { id: "C14", offsetMin: 45, expected: "ABSENT" },
  { id: "C15", offsetMin: 90, expected: "ABSENT" },
];

const mkRow = (overrides: Partial<SessionRow>): SessionRow => ({
  id: "s-1",
  status: "PENDING_SEAT",
  time_in: atOffsetMin(0),
  class_end: END,
  workstation_id: null,
  notes: [],
  review_status: "NONE",
  ...overrides,
});

const DECISION_CASES: { id: string; desc: string; sessions: SessionRow[]; tapAtMin: number; expected: Decision["kind"] }[] = [
  { id: "D01", desc: "fresh_tap_in", sessions: [], tapAtMin: 0, expected: "TAP_IN" },
  { id: "D02", desc: "retap_pending_2m", sessions: [mkRow({ status: "PENDING_SEAT", time_in: atOffsetMin(0) })], tapAtMin: 2, expected: "CONFIRM" },
  { id: "D03", desc: "retap_pending_10m_boundary", sessions: [mkRow({ status: "PENDING_SEAT", time_in: atOffsetMin(0) })], tapAtMin: 10, expected: "CONFIRM" },
  { id: "D04", desc: "retap_pending_11m_unclaimed", sessions: [mkRow({ status: "PENDING_SEAT", time_in: atOffsetMin(0) })], tapAtMin: 11, expected: "UNCLAIMED_EXIT" },
  { id: "D05", desc: "expired_unclaimed_during_class", sessions: [mkRow({ status: "EXPIRED", time_in: atOffsetMin(0) })], tapAtMin: 20, expected: "UNCLAIMED_EXIT" },
  { id: "D06", desc: "expired_after_grace_new_tap", sessions: [mkRow({ status: "EXPIRED", time_in: atOffsetMin(0) })], tapAtMin: 155, expected: "TAP_IN" },
  { id: "D07", desc: "occupied_mid_class_tapout", sessions: [mkRow({ status: "OCCUPIED", workstation_id: "pc-1" })], tapAtMin: 60, expected: "CLOSE" },
  { id: "D08", desc: "occupied_at_class_end_grace", sessions: [mkRow({ status: "OCCUPIED", workstation_id: "pc-1" })], tapAtMin: 125, expected: "CLOSE" },
  { id: "D09", desc: "awaiting_timeout_inside_grace", sessions: [mkRow({ status: "AWAITING_TIMEOUT" })], tapAtMin: 140, expected: "CLOSE" },
  { id: "D10", desc: "awaiting_timeout_at_30m_boundary", sessions: [mkRow({ status: "AWAITING_TIMEOUT" })], tapAtMin: 150, expected: "CLOSE" },
  { id: "D11", desc: "awaiting_timeout_after_grace", sessions: [mkRow({ status: "AWAITING_TIMEOUT" })], tapAtMin: 151, expected: "TAP_IN" },
  { id: "D12", desc: "unverified_exit_batch_inside_grace", sessions: [mkRow({ status: "UNVERIFIED_EXIT", review_status: "PENDING_REVIEW" })], tapAtMin: 135, expected: "CLOSE" },
  { id: "D13", desc: "unclaimed_exit_final_reentry", sessions: [mkRow({ status: "UNVERIFIED_EXIT", notes: ["UNCLAIMED_SEAT_EXIT"], review_status: "PENDING_REVIEW" })], tapAtMin: 50, expected: "TAP_IN" },
  { id: "D14", desc: "completed_reentry_same_class", sessions: [mkRow({ status: "COMPLETED" })], tapAtMin: 70, expected: "TAP_IN" },
  { id: "D15", desc: "expired_batch_within_10m_confirm", sessions: [mkRow({ status: "EXPIRED", time_in: atOffsetMin(0) })], tapAtMin: 5, expected: "CONFIRM" },
];

const clsRows: string[] = ["case_id,suite,scenario,expected,predicted,correct"];
let clsCorrect = 0;
for (const c of CLASSIFY_CASES) {
  const predicted = classify(atOffsetMin(c.offsetMin), START);
  const ok = predicted === c.expected;
  if (ok) clsCorrect++;
  clsRows.push(`${c.id},classification,offset_${c.offsetMin}m,${c.expected},${predicted},${ok}`);
}
let decCorrect = 0;
for (const d of DECISION_CASES) {
  const predicted = decide(d.sessions, atOffsetMin(d.tapAtMin)).kind;
  const ok = predicted === d.expected;
  if (ok) decCorrect++;
  clsRows.push(`${d.id},state_machine,${d.desc},${d.expected},${predicted},${ok}`);
}
writeFileSync(path.join(EVAL_DIR, "t5-classification-eval.csv"), `${clsRows.join("\n")}\n`);

const clsAcc = (clsCorrect / CLASSIFY_CASES.length) * 100;
const decAcc = (decCorrect / DECISION_CASES.length) * 100;
const combinedAcc = ((clsCorrect + decCorrect) / (CLASSIFY_CASES.length + DECISION_CASES.length)) * 100;

// ---------------------------------------------------------------------------
// Part 3 (Optional --live): End-to-End MQTT Tap -> Backend -> ACK Latency
// ---------------------------------------------------------------------------
interface LiveStats {
  rounds: number;
  meanMs: number;
  p50Ms: number;
  p95Ms: number;
  minMs: number;
  maxMs: number;
  withinBudgetPct: number;
}

async function runLiveMqttBenchmark(rounds = 30): Promise<LiveStats> {
  const envPath = path.join(ROOT, ".env");
  const envFile = Object.fromEntries(
    readFileSync(envPath, "utf8")
      .split("\n")
      .filter((l) => /^[A-Z_]+=/.test(l))
      .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]),
  );
  const brokerUrl = process.env.MQTT_URL ?? "mqtt://localhost:1883";
  const kioskId = process.env.KIOSK_ID ?? envFile.KIOSK_ID ?? "kiosk-lab25";
  const password = process.env.KIOSK_MQTT_PASSWORD ?? envFile.KIOSK_MQTT_PASSWORD;

  const client = mqtt.connect(brokerUrl, { clientId: `eval-t5-${Date.now()}`, username: kioskId, password });
  await new Promise<void>((res, rej) => {
    client.once("connect", () => res());
    client.once("error", rej);
  });
  await client.subscribeAsync(`tala/kiosk/${kioskId}/ack`, { qos: 1 });

  const ackQueue: ((atMs: number, status: string) => void)[] = [];
  client.on("message", (_topic, buf) => {
    const receivedAt = performance.now();
    const parsed = JSON.parse(buf.toString()) as { status?: string };
    ackQueue.shift()?.(receivedAt, parsed.status ?? "UNKNOWN");
  });

  const rows: string[] = ["round,ack_status,latency_ms,within_250ms_budget"];
  const latencies: number[] = [];

  for (let i = 1; i <= rounds; i++) {
    const uid = randomBytes(4).toString("hex").toUpperCase();
    const waitAck = new Promise<{ atMs: number; status: string }>((res, rej) => {
      const timer = setTimeout(() => rej(new Error(`round ${i}: timed out waiting for MQTT ack`)), 5000);
      ackQueue.push((atMs, status) => {
        clearTimeout(timer);
        res({ atMs, status });
      });
    });
    const t0 = performance.now();
    await client.publishAsync(
      `tala/kiosk/${kioskId}/tap`,
      JSON.stringify({ kiosk_id: kioskId, rfid_uid: uid, recorded_at_ms: Date.now() }),
      { qos: 1 },
    );
    const { atMs, status } = await waitAck;
    const ms = atMs - t0;
    latencies.push(ms);
    rows.push(`${i},${status},${ms.toFixed(2)},${ms <= BUDGET_MS}`);
  }

  await client.endAsync();
  writeFileSync(path.join(EVAL_DIR, "t5-iot-latency.csv"), `${rows.join("\n")}\n`);

  const sorted = [...latencies].sort((a, b) => a - b);
  const pct = (p: number) => sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))];
  const meanMs = latencies.reduce((a, b) => a + b, 0) / latencies.length;
  const withinBudgetPct = (latencies.filter((x) => x <= BUDGET_MS).length / latencies.length) * 100;
  return { rounds, meanMs, p50Ms: pct(50), p95Ms: pct(95), minMs: sorted[0], maxMs: sorted[sorted.length - 1], withinBudgetPct };
}

let liveStats: LiveStats | null = null;
if (LIVE) {
  liveStats = await runLiveMqttBenchmark(30);
}

// ---------------------------------------------------------------------------
// Summary Report (docs/evaluation/t5-summary.md)
// ---------------------------------------------------------------------------
const summary = `# T5 Technology Integration Evaluation Summary

> **Generated:** ${new Date().toISOString()}  
> **Script:** \`backend/scripts/eval-t5.ts\` (\`npm run eval:t5\`)  
> **Raw Datasets:** \`docs/evaluation/t5-geofence-eval.csv\`, \`docs/evaluation/t5-classification-eval.csv\`${liveStats ? ", `docs/evaluation/t5-iot-latency.csv`" : ""}

---

## 1. Geofence Verification Accuracy (Haversine, 50 m Radius)

| Metric | Measured Result |
| :--- | ---: |
| Test Set Size ($n$) | ${GEO_CASES.length} labeled GPS points (15 inside, 15 outside) |
| True Positives / True Negatives | ${geoTp} / ${geoTn} |
| False Positives / False Negatives | ${geoFp} / ${geoFn} |
| **Accuracy** | **${geoAccuracy.toFixed(2)}%** |
| **Precision / Recall / F1-Score** | **${geoPrecision.toFixed(2)}% / ${geoRecall.toFixed(2)}% / ${geoF1.toFixed(2)}%** |
| Mean Computation Time | ${geoMeanUs.toFixed(2)} µs |

---

## 2. Attendance Classification & State-Machine Accuracy

| Sub-Suite | Test Cases ($n$) | Correct | Accuracy |
| :--- | ---: | ---: | ---: |
| Late / Absent Classification (\`classify\`) | ${CLASSIFY_CASES.length} | ${clsCorrect} | **${clsAcc.toFixed(2)}%** |
| Session State-Machine Decisions (\`decide\`) | ${DECISION_CASES.length} | ${decCorrect} | **${decAcc.toFixed(2)}%** |
| **Combined** | **${CLASSIFY_CASES.length + DECISION_CASES.length}** | **${clsCorrect + decCorrect}** | **${combinedAcc.toFixed(2)}%** |

---

## 3. End-to-End IoT MQTT Tap → Backend → ACK Latency (NFR-01 Target: <= ${BUDGET_MS} ms)

${
  liveStats
    ? `| Metric | Measured Result |
| :--- | ---: |
| Live Rounds ($n$) | ${liveStats.rounds} |
| **Mean Latency** | **${liveStats.meanMs.toFixed(2)} ms** |
| **Median (p50) / p95 Latency** | **${liveStats.p50Ms.toFixed(2)} ms / ${liveStats.p95Ms.toFixed(2)} ms** |
| Min / Max Latency | ${liveStats.minMs.toFixed(2)} ms / ${liveStats.maxMs.toFixed(2)} ms |
| **Within ${BUDGET_MS} ms Budget** | **${liveStats.withinBudgetPct.toFixed(2)}%** |`
    : `_Pending live run against running Docker stack: execute \`cd backend && npm run eval:t5 -- --live\` to record 30 live MQTT round-trip latency measurements into \`docs/evaluation/t5-iot-latency.csv\`._`
}
`;

writeFileSync(path.join(EVAL_DIR, "t5-summary.md"), summary);
console.log(
  `T5 evaluation complete: geofence=${geoAccuracy.toFixed(1)}% (F1=${geoF1.toFixed(1)}%, n=${GEO_CASES.length}), ` +
    `classification+decisions=${combinedAcc.toFixed(1)}% (n=${CLASSIFY_CASES.length + DECISION_CASES.length})` +
    (liveStats ? `, live_mqtt_p50=${liveStats.p50Ms.toFixed(1)}ms p95=${liveStats.p95Ms.toFixed(1)}ms (n=${liveStats.rounds})` : " [run with --live for MQTT latency]"),
);
