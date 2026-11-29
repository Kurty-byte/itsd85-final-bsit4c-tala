import type { FastifyPluginAsync } from "fastify";
import { Type, type Static } from "@sinclair/typebox";
import type { Services } from "../deps.js";
import { respond, respondCreated, sendFailure } from "../errors.js";
import { IdParams, Page, resolvePagination, Uuid, withPageMeta } from "../schemas.js";

const PcNumber = Type.Integer({ minimum: 1, maximum: 9999 });
const ListQuery = Type.Object({
  ...Page,
  lab_id: Type.Optional(Uuid),
  status: Type.Optional(Type.Union([Type.Literal("AVAILABLE"), Type.Literal("OCCUPIED"), Type.Literal("MAINTENANCE")])),
});
const CreateBody = Type.Object({ lab_id: Uuid, pc_number: PcNumber });
const BatchBody = Type.Object({ lab_id: Uuid, start: PcNumber, count: Type.Integer({ minimum: 1, maximum: 100 }) });
const PatchBody = Type.Object({
  status: Type.Optional(Type.Union([Type.Literal("AVAILABLE"), Type.Literal("MAINTENANCE")])),
  regenerate_qr: Type.Optional(Type.Boolean()),
  pc_number: Type.Optional(PcNumber),
});
const BulkRotateBody = Type.Object({
  lab_id: Uuid,
  workstation_ids: Type.Optional(Type.Array(Uuid, { minItems: 1, maxItems: 500 })),
});

export const workstationRoutes: FastifyPluginAsync<{ services: Services }> = async (app, { services: { facilities } }) => {
  const custodian = { preHandler: app.requireRole("CUSTODIAN") };

  // Everyone signed in except ADMIN sees PC statuses; custodians get all qr_tokens, instructors only for labs where they own an active-semester schedule.
  app.get<{ Querystring: Static<typeof ListQuery> }>(
    "/api/v1/workstations",
    { preHandler: app.requireRole("STUDENT", "INSTRUCTOR", "CUSTODIAN"), schema: { querystring: ListQuery } },
    async (req) => {
      const { limit, offset } = resolvePagination(req.query);
      return withPageMeta(await facilities.workstations.list({ ...req.query, limit, offset, principal: req.principal }), limit, offset);
    },
  );

  app.get<{ Params: Static<typeof IdParams> }>(
    "/api/v1/workstations/:id",
    { preHandler: app.requireRole("STUDENT", "INSTRUCTOR", "CUSTODIAN"), schema: { params: IdParams } },
    async (req, reply) => respond(reply, await facilities.workstations.getById(req.params.id, req.principal)),
  );

  app.post<{ Body: Static<typeof CreateBody> }>("/api/v1/workstations", { ...custodian, schema: { body: CreateBody } }, async (req, reply) =>
    respondCreated(reply, await facilities.workstations.create(req.principal, req.body), (v) => `/api/v1/workstations/${v.id}`),
  );

  app.post<{ Body: Static<typeof BatchBody> }>("/api/v1/workstations/batch", { ...custodian, schema: { body: BatchBody } }, async (req, reply) => {
    if (req.body.start + req.body.count - 1 > 9999) return sendFailure(reply, { code: "VALIDATION_ERROR", message: "the last PC number would be above 9999" });
    return respondCreated(reply, await facilities.workstations.createMany(req.principal, req.body), () => "/api/v1/workstations");
  });

  app.patch<{ Params: Static<typeof IdParams>; Body: Static<typeof PatchBody> }>(
    "/api/v1/workstations/:id",
    { ...custodian, schema: { params: IdParams, body: PatchBody } },
    async (req, reply) => respond(reply, await facilities.workstations.update(req.principal, req.params.id, req.body)),
  );

  app.delete<{ Params: Static<typeof IdParams> }>("/api/v1/workstations/:id", { ...custodian, schema: { params: IdParams } }, async (req, reply) =>
    respond(reply, await facilities.workstations.remove(req.principal, req.params.id), 204),
  );

  app.post<{ Body: Static<typeof BulkRotateBody> }>(
    "/api/v1/workstations/bulk-rotate",
    { ...custodian, schema: { body: BulkRotateBody } },
    async (req, reply) => respond(reply, await facilities.workstations.bulkRotateQr(req.principal, req.body)),
  );
};
