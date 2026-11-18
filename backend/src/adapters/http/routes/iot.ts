import type { FastifyPluginAsync } from "fastify";
import { Type, type Static } from "@sinclair/typebox";
import type { Services } from "../deps.js";

// Lenient on purpose: one malformed scan must not 400 the whole batch, or the kiosk keeps its queue file and retries forever.
// Bad UIDs and timestamps get per-scan acks from the attendance module instead.
const Body = Type.Object({
  kiosk_id: Type.String({ minLength: 1, maxLength: 50 }),
  is_offline_batch: Type.Boolean(),
  scans: Type.Array(
    Type.Object({
      rfid_uid: Type.String({ maxLength: 64 }),
      recorded_at_ms: Type.Integer({ minimum: 0, maximum: 8_640_000_000_000_000 }),
    }),
    { maxItems: 1000 },
  ),
});

export const iotRoutes: FastifyPluginAsync<{ services: Services }> = async (app, { services: { attendance } }) => {
  app.post<{ Body: Static<typeof Body> }>("/api/v1/iot/telemetry", { preHandler: app.requireKiosk, schema: { body: Body }, bodyLimit: 512 * 1024 }, async (req) => {
    const { kiosk_id, is_offline_batch, scans } = req.body;
    const mapped = scans.map((s) => ({ rfidUid: s.rfid_uid, recordedAtMs: s.recorded_at_ms }));
    if (is_offline_batch) return { results: await attendance.ingestBatch(kiosk_id, mapped) };

    // Simulation / CI: the live path, one tap at a time; acks come back in the response, not over MQTT.
    const results = [];
    for (const s of mapped) results.push(await attendance.tap({ kioskId: kiosk_id, rawUid: s.rfidUid, recordedAtMs: s.recordedAtMs }));
    return { results };
  });
};
