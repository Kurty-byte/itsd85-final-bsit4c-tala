import type { FastifyPluginAsync } from "fastify";
import { Type, type Static } from "@sinclair/typebox";
import type { Services } from "../deps.js";
import { respond, respondCreated } from "../errors.js";

const KioskIdParams = Type.Object({ kiosk_id: Type.String({ minLength: 1, maxLength: 50, pattern: "^[A-Za-z0-9_-]+$" }) });
const CreateBody = Type.Object({
  kiosk_id: Type.String({ minLength: 1, maxLength: 50, pattern: "^[A-Za-z0-9_-]+$" }),
  name: Type.Optional(Type.String({ minLength: 1, maxLength: 100 })),
});
const PatchBody = Type.Object({
  name: Type.String({ minLength: 1, maxLength: 100 }),
});

export const kioskRoutes: FastifyPluginAsync<{ services: Services }> = async (app, { services: { facilities } }) => {
  const custodian = { preHandler: app.requireRole("CUSTODIAN") };

  app.get("/api/v1/kiosks", custodian, () => facilities.kiosks.list());

  app.post<{ Body: Static<typeof CreateBody> }>("/api/v1/kiosks", { ...custodian, schema: { body: CreateBody } }, async (req, reply) =>
    respondCreated(reply, await facilities.kiosks.create(req.principal, req.body), (v) => `/api/v1/kiosks/${v.kiosk_id}`),
  );

  app.patch<{ Params: Static<typeof KioskIdParams>; Body: Static<typeof PatchBody> }>(
    "/api/v1/kiosks/:kiosk_id",
    { ...custodian, schema: { params: KioskIdParams, body: PatchBody } },
    async (req, reply) => respond(reply, await facilities.kiosks.rename(req.principal, req.params.kiosk_id, req.body.name)),
  );

  app.delete<{ Params: Static<typeof KioskIdParams> }>(
    "/api/v1/kiosks/:kiosk_id",
    { ...custodian, schema: { params: KioskIdParams } },
    async (req, reply) => respond(reply, await facilities.kiosks.remove(req.principal, req.params.kiosk_id), 204),
  );
};
