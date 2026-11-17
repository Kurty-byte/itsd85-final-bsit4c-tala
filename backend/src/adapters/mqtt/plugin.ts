import type { FastifyPluginAsync } from "fastify";
import mqtt from "mqtt";
import type { Attendance } from "../../attendance/index.js";

// shortcut: no ack publish or recorded_at_ms handling yet; add both with the real tap().
const TAP_TOPIC_FILTER = "smartlab/kiosk/+/tap";

export interface MqttPluginOptions {
  url: string;
  clientId: string;
  attendance: Attendance;
}

export const mqttPlugin: FastifyPluginAsync<MqttPluginOptions> = async (app, { url, clientId, attendance }) => {
  const client = mqtt.connect(url, { clientId });

  client.on("connect", () => {
    app.log.info(`MQTT connected to ${url}`);
    client.subscribe(TAP_TOPIC_FILTER, (err) => {
      if (err) app.log.error(err, "subscribe failed");
      else app.log.info(`subscribed to ${TAP_TOPIC_FILTER}`);
    });
  });

  client.on("error", (err) => app.log.error(err, "MQTT error"));
  client.on("reconnect", () => app.log.warn("MQTT reconnecting..."));

  client.on("message", (topic, payload) => {
    // topic looks like: smartlab/kiosk/<KIOSK_ID>/tap
    const deviceId = topic.split("/")[2];
    try {
      const data = JSON.parse(payload.toString());
      if (data.kiosk_id !== deviceId) throw new Error("kiosk_id does not match topic");
      const result = attendance.tap({ deviceId, rawUid: data.rfid_uid });
      if (!result.ok) throw new Error(result.error);
    } catch (err) {
      // the payload is not logged: it may contain a raw UID
      app.log.warn({ topic, reason: err instanceof Error ? err.message : "unknown" }, "bad payload ignored");
    }
  });

  // Close the MQTT connection when Fastify shuts down
  app.addHook("onClose", async () => {
    await client.endAsync();
  });
};
