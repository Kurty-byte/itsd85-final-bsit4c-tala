import type { FastifyPluginAsync } from "fastify";
import { Type, type Static } from "@sinclair/typebox";
import type { Services } from "../deps.js";
import { respond, respondCreated } from "../errors.js";
import { IdParams, OneOf, Page, resolvePagination, Uuid, withPageMeta } from "../schemas.js";

const ListQuery = Type.Object({
  ...Page,
  status: Type.Optional(OneOf("ACTIVE", "ARCHIVED")),
});

const CreateBody = Type.Object({
  csv: Type.String({ minLength: 1, maxLength: 1_048_576 }),
  name: Type.Optional(Type.String({ minLength: 1, maxLength: 150 })),
  schedule_ids: Type.Optional(Type.Array(Uuid, { maxItems: 50, uniqueItems: true })),
});

const PatchBody = Type.Partial(
  Type.Object({
    name: Type.String({ minLength: 1, maxLength: 150 }),
    status: OneOf("ACTIVE", "ARCHIVED"),
  }),
);

const EnrollSchedulesBody = Type.Object({
  schedule_ids: Type.Array(Uuid, { minItems: 1, maxItems: 50, uniqueItems: true }),
});

export const enrollmentBatchRoutes: FastifyPluginAsync<{ services: Services }> = async (app, { services: { identity } }) => {
  const batches = identity.enrollmentBatches;
  const custodian = { preHandler: app.requireRole("CUSTODIAN") };

  app.get<{ Querystring: Static<typeof ListQuery> }>(
    "/api/v1/enrollment-batches",
    { ...custodian, schema: { querystring: ListQuery } },
    async (req) => {
      const { limit, offset } = resolvePagination(req.query);
      return withPageMeta(await batches.list({ status: req.query.status, limit, offset }), limit, offset);
    },
  );

  app.post<{ Body: Static<typeof CreateBody> }>(
    "/api/v1/enrollment-batches",
    { ...custodian, schema: { body: CreateBody } },
    async (req, reply) =>
      respondCreated(
        reply,
        await batches.create(req.principal, {
          csv: req.body.csv,
          name: req.body.name,
          scheduleIds: req.body.schedule_ids,
        }),
        (v) => `/api/v1/enrollment-batches/${v.batch.id}`,
      ),
  );

  app.get<{ Params: Static<typeof IdParams> }>(
    "/api/v1/enrollment-batches/:id",
    { ...custodian, schema: { params: IdParams } },
    async (req, reply) => respond(reply, await batches.get(req.params.id)),
  );

  app.patch<{ Params: Static<typeof IdParams>; Body: Static<typeof PatchBody> }>(
    "/api/v1/enrollment-batches/:id",
    { ...custodian, schema: { params: IdParams, body: PatchBody } },
    async (req, reply) => respond(reply, await batches.update(req.principal, req.params.id, req.body)),
  );

  app.delete<{ Params: Static<typeof IdParams> }>(
    "/api/v1/enrollment-batches/:id",
    { ...custodian, schema: { params: IdParams } },
    async (req, reply) => respond(reply, await batches.remove(req.principal, req.params.id), 204),
  );

  app.post<{ Params: Static<typeof IdParams>; Body: Static<typeof EnrollSchedulesBody> }>(
    "/api/v1/enrollment-batches/:id/enroll-schedules",
    { ...custodian, schema: { params: IdParams, body: EnrollSchedulesBody } },
    async (req, reply) => respond(reply, await batches.enrollSchedules(req.principal, req.params.id, req.body.schedule_ids)),
  );
};
