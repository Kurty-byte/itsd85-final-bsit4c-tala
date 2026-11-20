import { Type } from "@sinclair/typebox";
import { Value } from "@sinclair/typebox/value";
import type { FastifyPluginAsync } from "fastify";
import mqtt from "mqtt";
import { acks, shortName, type Ack, type Attendance } from "../../attendance/index.js";
import type { Identity } from "../../identity/index.js";
import type { EnrollResult, Hub, KioskMode } from "../ws/plugin.js";

const TAP_TOPIC_FILTER = "smartlab/kiosk/+/tap";
const ENROLL_TOPIC_FILTER = "smartlab/kiosk/+/enroll";
const TAP_TOPIC = /^smartlab\/kiosk\/([^/+#]+)\/tap$/;
const ENROLL_TOPIC = /^smartlab\/kiosk\/([^/+#]+)\/enroll$/;

const TapPayload = Type.Object({
  kiosk_id: Type.String(),
  rfid_uid: Type.String(),
  recorded_at_ms: Type.Integer({ minimum: 0, maximum: 8_640_000_000_000_000 }),
});

export interface MqttPluginOptions {
  url: string;
  clientId: string;
  username?: string;
  password?: string;
  attendance: Attendance;
  identity: Identity;
  hub: Hub;
  /** Kiosks assigned to a laboratory: reset to ATTENDANCE on every broker connect. */
  kioskIds: () => Promise<string[]>;
}

export interface EnrollAck {
  status: EnrollResult;
  student_name: string;
  lcd_line_1: string;
  lcd_line_2: string;
  beep_pattern: string;
}

export interface EnrollDeps {
  findOwner(rawUid: string): Promise<{ id: string; full_name: string } | null>;
  read(kioskId: string, rawUid: string, recordedAtMs: number, owner: { id: string; full_name: string } | null): EnrollResult;
}

const enrollAck = (status: EnrollResult, line1: string, line2: string, beep: string, name = ""): EnrollAck => ({
  status,
  student_name: name,
  lcd_line_1: line1,
  lcd_line_2: line2,
  beep_pattern: beep,
});

/**
 * Turns one /enroll message (a card read while the kiosk is in ENROLL mode) into the reply for /enroll-ack.
 * Never touches attendance: no session, no telemetry row, no stored UID. The payload is never logged (raw UID).
 */
export async function handleEnrollMessage(deps: EnrollDeps, topic: string, payload: Buffer | string): Promise<{ topic: string; ack: EnrollAck } | null> {
  const kioskId = ENROLL_TOPIC.exec(topic)?.[1];
  if (!kioskId) return null;
  const replyTopic = `smartlab/kiosk/${kioskId}/enroll-ack`;
  const bad = (line2: string) => ({ topic: replyTopic, ack: enrollAck("NOT_LISTENING", "ENROLL FAILED", line2, "LONG") });

  let data: unknown;
  try {
    data = JSON.parse(payload.toString());
  } catch {
    return bad("BAD DATA");
  }
  if (!Value.Check(TapPayload, data) || data.kiosk_id !== kioskId) return bad("BAD DATA");

  try {
    const owner = await deps.findOwner(data.rfid_uid);
    const status = deps.read(kioskId, data.rfid_uid, data.recorded_at_ms, owner);
    if (status === "UID_SENT") return { topic: replyTopic, ack: enrollAck(status, "CARD READ", "CHECK SCREEN", "SHORT_DOUBLE") };
    if (status === "ALREADY_BOUND") return { topic: replyTopic, ack: enrollAck(status, "ALREADY BOUND", owner ? shortName(owner.full_name) : "", "TRIPLE", owner ? shortName(owner.full_name) : "") };
    return { topic: replyTopic, ack: enrollAck(status, "NOT LISTENING", "USE WEB PAGE", "LONG") };
  } catch {
    return bad("SYSTEM ERROR");
  }
}

export const modePayload = (m: KioskMode) => JSON.stringify(m.mode === "ENROLL" ? { mode: "ENROLL", until_ms: m.untilMs } : { mode: "ATTENDANCE" });

/**
 * Turns one /tap message into the ack to publish. Pure of broker I/O so tests call it directly.
 * Anything that reached a kiosk topic gets an ack, even a malformed payload: otherwise the kiosk
 * queues the tap offline and its batch upload would carry the bad line forever. The payload is never logged (raw UID).
 */
export async function handleTapMessage(attendance: Attendance, topic: string, payload: Buffer | string): Promise<{ topic: string; ack: Ack } | null> {
  const kioskId = TAP_TOPIC.exec(topic)?.[1];
  if (!kioskId) return null;
  const ackTopic = `smartlab/kiosk/${kioskId}/ack`;

  let data: unknown;
  try {
    data = JSON.parse(payload.toString());
  } catch {
    return { topic: ackTopic, ack: acks.invalidCard("BAD DATA") };
  }
  if (!Value.Check(TapPayload, data) || data.kiosk_id !== kioskId) return { topic: ackTopic, ack: acks.invalidCard("BAD DATA") };

  const ack = await attendance.tap({ kioskId, rawUid: data.rfid_uid, recordedAtMs: data.recorded_at_ms });
  return { topic: ackTopic, ack };
}

export const mqttPlugin: FastifyPluginAsync<MqttPluginOptions> = async (app, { url, clientId, username, password, attendance, identity, hub, kioskIds }) => {
  const client = mqtt.connect(url, { clientId, username, password });
  const enroll: EnrollDeps = { findOwner: (uid) => identity.users.findByRfid(uid), read: (...a) => hub.enrollRead(...a) };

  // Retained, so a kiosk that reconnects learns its mode. Failures (e.g. broker closing) are harmless: startup resets every kiosk.
  const publishMode = (kioskId: string, m: KioskMode) =>
    client.publishAsync(`smartlab/kiosk/${kioskId}/mode`, modePayload(m), { qos: 1, retain: true }).catch((err) => app.log.warn({ kioskId, reason: err.message }, "mode publish failed"));
  hub.setModeListener((kioskId, m) => void publishMode(kioskId, m));

  client.on("connect", () => {
    app.log.info(`MQTT connected to ${url}`);
    for (const filter of [TAP_TOPIC_FILTER, ENROLL_TOPIC_FILTER]) {
      client.subscribe(filter, { qos: 1 }, (err) => {
        if (err) app.log.error(err, "subscribe failed");
        else app.log.info(`subscribed to ${filter}`);
      });
    }
    // A restart (or a crash mid-enrollment) must never leave a kiosk in ENROLL.
    kioskIds()
      .then((ids) => Promise.all(ids.map((id) => publishMode(id, { mode: "ATTENDANCE" }))))
      .catch((err) => app.log.error(err, "mode reset failed"));
  });

  client.on("error", (err) => app.log.error(err, "MQTT error"));
  client.on("reconnect", () => app.log.warn("MQTT reconnecting..."));

  client.on("message", (topic, payload) => {
    const handle = ENROLL_TOPIC.test(topic) ? handleEnrollMessage(enroll, topic, payload) : handleTapMessage(attendance, topic, payload);
    handle
      .then((out) => out && client.publishAsync(out.topic, JSON.stringify(out.ack), { qos: 1 }))
      .catch((err) => app.log.error({ topic, reason: err instanceof Error ? err.message : "unknown" }, "kiosk message handling failed"));
  });

  // Close the MQTT connection when Fastify shuts down
  app.addHook("onClose", async () => {
    await client.endAsync();
  });
};
