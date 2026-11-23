import type { FastifyPluginAsync } from "fastify";
import { Type, type Static } from "@sinclair/typebox";
import type { Services } from "../deps.js";
import { respond } from "../errors.js";
import { IdParams, Page, Uuid } from "../schemas.js";

const PcNumber = Type.Integer({ minimum: 1, maximum: 9999 });
const ListQuery = Type.Object({
  ...Page,
  lab_id: Type.Optional(Uuid),
  status: Type.Optional(Type.Union([Type.Literal("AVAILABLE"), Type.Literal("OCCUPIED"), Type.Literal("MAINTENANCE")])),
});
const CreateBody = Type.Object({ lab_id: Uuid, pc_number: PcNumber });
const PatchBody = Type.Object({
  status: Type.Optional(Type.Union([Type.Literal("AVAILABLE"), Type.Literal("MAINTENANCE")])),
  regenerate_qr: Type.Optional(Type.Boolean()),
  pc_number: Type.Optional(PcNumber),
});

export const workstationRoutes: FastifyPluginAsync<{ services: Services }> = async (app, { services: { facilities } }) => {
  const custodian = { preHandler: app.requireRole("CUSTODIAN") };

  // Everyone signed in sees PC statuses; only custodians get qr_token (it proves presence at the PC).
  app.get<{ Querystring: Static<typeof ListQuery> }>(
    "/api/v1/workstations",
    { preHandler: app.authenticate, schema: { querystring: ListQuery } },
    (req) => facilities.workstations.list({ ...req.query, includeQr: req.principal.role === "CUSTODIAN" }),
  );

  app.post<{ Body: Static<typeof CreateBody> }>("/api/v1/workstations", { ...custodian, schema: { body: CreateBody } }, async (req, reply) =>
    respond(reply, await facilities.workstations.create(req.body), 201),
  );

  app.patch<{ Params: Static<typeof IdParams>; Body: Static<typeof PatchBody> }>(
    "/api/v1/workstations/:id",
    { ...custodian, schema: { params: IdParams, body: PatchBody } },
    async (req, reply) => respond(reply, await facilities.workstations.update(req.params.id, req.body)),
  );

  app.delete<{ Params: Static<typeof IdParams> }>("/api/v1/workstations/:id", { ...custodian, schema: { params: IdParams } }, async (req, reply) =>
    respond(reply, await facilities.workstations.remove(req.params.id), 204),
  );
};
