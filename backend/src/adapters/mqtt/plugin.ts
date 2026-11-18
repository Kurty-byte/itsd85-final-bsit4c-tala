import { Type } from "@sinclair/typebox";
import { Value } from "@sinclair/typebox/value";
import type { FastifyPluginAsync } from "fastify";
import mqtt from "mqtt";
import { acks, type Ack, type Attendance } from "../../attendance/index.js";

const TAP_TOPIC_FILTER = "smartlab/kiosk/+/tap";
const TAP_TOPIC = /^smartlab\/kiosk\/([^/+#]+)\/tap$/;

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
}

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

export const mqttPlugin: FastifyPluginAsync<MqttPluginOptions> = async (app, { url, clientId, username, password, attendance }) => {
  const client = mqtt.connect(url, { clientId, username, password });

  client.on("connect", () => {
    app.log.info(`MQTT connected to ${url}`);
    client.subscribe(TAP_TOPIC_FILTER, { qos: 1 }, (err) => {
      if (err) app.log.error(err, "subscribe failed");
      else app.log.info(`subscribed to ${TAP_TOPIC_FILTER}`);
    });
  });

  client.on("error", (err) => app.log.error(err, "MQTT error"));
  client.on("reconnect", () => app.log.warn("MQTT reconnecting..."));

  client.on("message", (topic, payload) => {
    handleTapMessage(attendance, topic, payload)
      .then((out) => out && client.publishAsync(out.topic, JSON.stringify(out.ack), { qos: 1 }))
      .catch((err) => app.log.error({ topic, reason: err instanceof Error ? err.message : "unknown" }, "tap handling failed"));
  });

  // Close the MQTT connection when Fastify shuts down
  app.addHook("onClose", async () => {
    await client.endAsync();
  });
};
