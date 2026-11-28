import { Type } from "@sinclair/typebox";
import { Value } from "@sinclair/typebox/value";
import type { FastifyPluginAsync } from "fastify";
import mqtt from "mqtt";
import { acks, shortName, type Ack, type Attendance } from "../../attendance/index.js";
import type { Identity, PublicUser } from "../../identity/index.js";
import type { KioskPresence } from "../../shared/kiosk-presence.js";
import type { Principal } from "../../shared/principal.js";
import type { Result, Failure } from "../../shared/result.js";
import type { SystemStatus } from "../../shared/system-status.js";
import type { ArmedEnroll, EnrollResult, Hub, KioskMode } from "../ws/plugin.js";

const TAP_TOPIC_FILTER = "tala/kiosk/+/tap";
const ENROLL_TOPIC_FILTER = "tala/kiosk/+/enroll";
const STATUS_TOPIC_FILTER = "tala/kiosk/+/status";
const TAP_TOPIC = /^tala\/kiosk\/([^/+#]+)\/tap$/;
const ENROLL_TOPIC = /^tala\/kiosk\/([^/+#]+)\/enroll$/;
const STATUS_TOPIC = /^tala\/kiosk\/([^/+#]+)\/status$/;

const TapPayload = Type.Object({
  kiosk_id: Type.String(),
  rfid_uid: Type.String(),
  recorded_at_ms: Type.Integer({ minimum: 0, maximum: 8_640_000_000_000_000 }),
});

const StatusPayload = Type.Object({
  kiosk_id: Type.String({ minLength: 1, maxLength: 50 }),
  online: Type.Boolean(),
  mode: Type.Optional(Type.Union([Type.Literal("ATTENDANCE"), Type.Literal("ENROLL")])),
  offline_queue_count: Type.Optional(Type.Integer({ minimum: 0 })),
  recorded_at_ms: Type.Optional(Type.Integer({ minimum: 0, maximum: 8_640_000_000_000_000 })),
});

export interface MqttPluginOptions {
  url: string;
  clientId: string;
  username?: string;
  password?: string;
  attendance: Attendance;
  identity: Identity;
  hub: Hub;
  presence: KioskPresence;
  status?: SystemStatus;
  upsertKiosk: (kioskId: string) => Promise<{ kiosk_id: string; name: string; lab_id: string | null }>;
  /** All registered kiosks in `kiosks`: reset to ATTENDANCE on every broker connect. */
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
  findOwner(rawUid: string): Promise<{ id: string; f_name: string; l_name: string; full_name: string } | null>;
  getUser(id: string): Promise<PublicUser | null>;
  bindRfid(by: Principal, id: string, rawUid: string): Promise<Result<PublicUser, Failure>>;
  getArmed(kioskId: string): ArmedEnroll | undefined;
  read(kioskId: string, rawUid: string, recordedAtMs: number, owner: { id: string; full_name: string } | null): "UID_SENT" | "ALREADY_BOUND" | "NOT_LISTENING";
  sendCardTapped(kioskId: string, rawUid: string, recordedAtMs: number, owner: { id: string; full_name: string } | null): void;
  slideTimer(kioskId: string): void;
  notifyBound(kioskId: string, payload: { kiosk_id: string; user_id: string; full_name: string; student_name: string }): void;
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
 * Never touches attendance: no session, no telemetry row, no stored raw UID.
 */
export async function handleEnrollMessage(deps: EnrollDeps, topic: string, payload: Buffer | string): Promise<{ topic: string; ack: EnrollAck } | null> {
  const kioskId = ENROLL_TOPIC.exec(topic)?.[1];
  if (!kioskId) return null;
  const replyTopic = `tala/kiosk/${kioskId}/enroll-ack`;
  const bad = (line2: string) => ({ topic: replyTopic, ack: enrollAck("NOT_LISTENING", "ENROLL FAILED", line2, "LONG") });

  let data: unknown;
  try {
    data = JSON.parse(payload.toString());
  } catch {
    return bad("BAD DATA");
  }
  if (!Value.Check(TapPayload, data) || data.kiosk_id !== kioskId) return bad("BAD DATA");

  try {
    const armed = deps.getArmed(kioskId);
    if (!armed) return { topic: replyTopic, ack: enrollAck("NOT_LISTENING", "NOT LISTENING", "USE WEB PAGE", "LONG") };

    const owner = await deps.findOwner(data.rfid_uid);

    // SINGLE mode (or BULK without a target): preview UID on screen and let the custodian confirm.
    if (armed.mode === "SINGLE" || !armed.targetUserId) {
      const status = deps.read(kioskId, data.rfid_uid, data.recorded_at_ms, owner ? { id: owner.id, full_name: owner.full_name } : null);
      if (status === "UID_SENT") return { topic: replyTopic, ack: enrollAck(status, "CARD READ", "CHECK SCREEN", "SHORT_DOUBLE") };
      if (status === "ALREADY_BOUND") {
        const s = owner ? shortName(owner) : "";
        return { topic: replyTopic, ack: enrollAck(status, "ALREADY BOUND", s, "TRIPLE", s) };
      }
      return { topic: replyTopic, ack: enrollAck(status, "NOT LISTENING", "USE WEB PAGE", "LONG") };
    }

    // BULK atomic auto-bind mode:
    if (owner && owner.id !== armed.targetUserId) {
      const s = shortName(owner);
      deps.sendCardTapped(kioskId, data.rfid_uid, data.recorded_at_ms, { id: owner.id, full_name: owner.full_name });
      return { topic: replyTopic, ack: enrollAck("ALREADY_BOUND", "ALREADY BOUND", s, "TRIPLE", s) };
    }

    const target = await deps.getUser(armed.targetUserId);
    if (!target || !target.is_active || target.role !== "STUDENT") {
      return { topic: replyTopic, ack: enrollAck("NOT_LISTENING", "INVALID TARGET", "CHECK SCREEN", "LONG") };
    }

    if (target.has_rfid && !armed.replace && owner?.id !== target.id) {
      deps.sendCardTapped(kioskId, data.rfid_uid, data.recorded_at_ms, owner ? { id: owner.id, full_name: owner.full_name } : null);
      return { topic: replyTopic, ack: enrollAck("CONFIRM_REPLACE", "HAS CARD ALREADY", "CONFIRM SCREEN", "SHORT_SINGLE", shortName(target)) };
    }

    const bound = await deps.bindRfid(armed.by, target.id, data.rfid_uid);
    if (!bound.ok) {
      return { topic: replyTopic, ack: enrollAck("ALREADY_BOUND", "ENROLL FAILED", bound.error.code === "CARD_TAKEN" ? "CARD TAKEN" : "TRY AGAIN", "TRIPLE") };
    }

    const sName = shortName(target);
    deps.slideTimer(kioskId);
    deps.notifyBound(kioskId, { kiosk_id: kioskId, user_id: target.id, full_name: target.full_name, student_name: sName });
    return { topic: replyTopic, ack: enrollAck("BOUND", "BOUND", sName, "SHORT_DOUBLE", sName) };
  } catch {
    return bad("SYSTEM ERROR");
  }
}

export interface StatusDeps {
  presence: KioskPresence;
  upsertKiosk: (kioskId: string) => Promise<{ kiosk_id: string; name: string; lab_id: string | null }>;
  emit: (event: { event: "KIOSK_STATUS_UPDATED"; payload: Record<string, unknown> }) => void;
}

/** Handles retained heartbeat and LWT messages from `tala/kiosk/{kiosk_id}/status`. */
export async function handleStatusMessage(deps: StatusDeps, topic: string, payload: Buffer | string): Promise<boolean> {
  const kioskId = STATUS_TOPIC.exec(topic)?.[1];
  if (!kioskId) return false;
  let data: unknown;
  try {
    data = JSON.parse(payload.toString());
  } catch {
    return false;
  }
  if (!Value.Check(StatusPayload, data) || data.kiosk_id !== kioskId) return false;

  const seenAt = data.online ? (data.recorded_at_ms ? new Date(data.recorded_at_ms) : new Date()) : undefined;
  const entry = deps.presence.update(kioskId, {
    online: data.online,
    offlineQueueCount: data.offline_queue_count,
    seenAt,
  });
  const info = await deps.upsertKiosk(kioskId).catch(() => ({ kiosk_id: kioskId, name: kioskId, lab_id: null }));
  deps.emit({
    event: "KIOSK_STATUS_UPDATED",
    payload: {
      kiosk_id: kioskId,
      kiosk_name: info.name,
      lab_id: info.lab_id,
      online: entry.online,
      offline_queue_count: entry.offlineQueueCount,
      last_seen_at: entry.lastSeenAt ? entry.lastSeenAt.toISOString() : null,
    },
  });
  return true;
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
  const ackTopic = `tala/kiosk/${kioskId}/ack`;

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

export const mqttPlugin: FastifyPluginAsync<MqttPluginOptions> = async (app, { url, clientId, username, password, attendance, identity, hub, presence, status, upsertKiosk, kioskIds }) => {
  const client = mqtt.connect(url, { clientId, username, password });
  const enroll: EnrollDeps = {
    findOwner: (uid) => identity.users.findByRfid(uid),
    getUser: (id) => identity.users.getUser(id),
    bindRfid: (by, id, uid) => identity.users.bindRfid(by, id, uid),
    getArmed: (kioskId) => hub.getArmed(kioskId),
    read: (...a) => hub.enrollRead(...a),
    sendCardTapped: (...a) => hub.sendCardTapped(...a),
    slideTimer: (kioskId) => hub.slideTimer(kioskId),
    notifyBound: (kioskId, p) => hub.notifyBound(kioskId, p),
  };
  const statusDeps: StatusDeps = {
    presence,
    upsertKiosk,
    emit: (e) => hub.events.emit(e),
  };

  // Retained, so a kiosk that reconnects learns its mode. Failures (e.g. broker closing) are harmless: startup resets every kiosk.
  const publishMode = (kioskId: string, m: KioskMode) =>
    client.publishAsync(`tala/kiosk/${kioskId}/mode`, modePayload(m), { qos: 1, retain: true }).catch((err) => app.log.warn({ kioskId, reason: err.message }, "mode publish failed"));
  hub.setModeListener((kioskId, m) => void publishMode(kioskId, m));

  client.on("connect", () => {
    status?.setMqtt(true);
    app.log.info(`MQTT connected to ${url}`);
    for (const filter of [TAP_TOPIC_FILTER, ENROLL_TOPIC_FILTER, STATUS_TOPIC_FILTER]) {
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

  client.on("close", () => status?.setMqtt(false));
  client.on("offline", () => status?.setMqtt(false));
  client.on("error", (err) => app.log.error(err, "MQTT error"));
  client.on("reconnect", () => app.log.warn("MQTT reconnecting..."));

  client.on("message", (topic, payload) => {
    if (STATUS_TOPIC.test(topic)) {
      handleStatusMessage(statusDeps, topic, payload).catch((err) =>
        app.log.error({ topic, reason: err instanceof Error ? err.message : "unknown" }, "kiosk status handling failed"),
      );
      return;
    }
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
