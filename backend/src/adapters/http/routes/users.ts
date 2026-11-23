import type { FastifyPluginAsync } from "fastify";
import { Type, type Static } from "@sinclair/typebox";
import type { Services } from "../deps.js";
import { respond, sendFailure } from "../errors.js";
import { BulkIds, IdParams, Order, Page, sortKeys } from "../schemas.js";

const Role = Type.Union([Type.Literal("STUDENT"), Type.Literal("INSTRUCTOR")]);
const Fields = {
  f_name: Type.String({ minLength: 1, maxLength: 80 }),
  m_name: Type.Union([Type.String({ maxLength: 80 }), Type.Null()]),
  l_name: Type.String({ minLength: 1, maxLength: 80 }),
  suffix: Type.Union([Type.String({ maxLength: 20 }), Type.Null()]),
  email: Type.String({ format: "email", maxLength: 255 }),
  role: Role,
  student_id: Type.Union([Type.String({ maxLength: 50 }), Type.Null()]),
  rfid_uid: Type.Union([Type.String({ maxLength: 20 }), Type.Null()]),
  is_active: Type.Boolean(),
};
const CreateBody = Type.Object({
  ...Fields,
  m_name: Type.Optional(Fields.m_name),
  suffix: Type.Optional(Fields.suffix),
  student_id: Type.Optional(Fields.student_id),
  rfid_uid: Type.Optional(Fields.rfid_uid),
  is_active: Type.Optional(Fields.is_active),
});
const PatchBody = Type.Partial(Type.Object(Fields));
const ListQuery = Type.Object({
  ...Page,
  role: Type.Optional(Role),
  q: Type.Optional(Type.String({ maxLength: 100 })),
  is_active: Type.Optional(Type.Boolean()),
  has_rfid: Type.Optional(Type.Boolean()),
  sort: sortKeys("full_name", "email", "student_id", "is_active"),
  order: Order,
  student_ids: Type.Optional(Type.String({ maxLength: 4000 })), // comma-separated student numbers, for pasting a class list
});
const DirectoryQuery = Type.Object({
  ...Page,
  q: Type.Optional(Type.String({ maxLength: 100 })),
  student_ids: Type.Optional(Type.String({ maxLength: 4000 })),
});
const BulkBody = Type.Object({ action: Type.Union([Type.Literal("activate"), Type.Literal("deactivate"), Type.Literal("delete")]), ids: BulkIds });
const RfidBody = Type.Object({ rfid_uid: Type.String({ minLength: 1, maxLength: 20 }) });

export const userRoutes: FastifyPluginAsync<{ services: Services }> = async (app, { services: { identity } }) => {
  const users = identity.users;
  const custodian = { preHandler: app.requireRole("CUSTODIAN") };
  const staff = { preHandler: app.requireRole("INSTRUCTOR", "CUSTODIAN") };

  app.get<{ Querystring: Static<typeof DirectoryQuery> }>("/api/v1/students", { ...staff, schema: { querystring: DirectoryQuery } }, (req) => {
    const { student_ids, ...rest } = req.query;
    const ids = student_ids?.split(",").map((s) => s.trim()).filter(Boolean).slice(0, 200);
    return users.listDirectory({ ...rest, ...(ids ? { student_ids: ids } : {}) });
  });

  app.get<{ Querystring: Static<typeof ListQuery> }>("/api/v1/users", { ...custodian, schema: { querystring: ListQuery } }, (req) => {
    const { student_ids, ...rest } = req.query;
    const ids = student_ids?.split(",").map((s) => s.trim()).filter(Boolean).slice(0, 200);
    return users.list({ ...rest, ...(ids ? { student_ids: ids } : {}) });
  });

  app.post<{ Body: Static<typeof BulkBody> }>("/api/v1/users/bulk", { ...custodian, schema: { body: BulkBody } }, async (req, reply) => {
    const r = await users.bulk(req.body.action, req.body.ids);
    return r.ok ? reply.send({ count: r.value.length }) : sendFailure(reply, r.error);
  });

  app.post<{ Body: Static<typeof CreateBody> }>("/api/v1/users", { ...custodian, schema: { body: CreateBody } }, async (req, reply) =>
    respond(reply, await users.create(req.body), 201),
  );

  app.patch<{ Params: Static<typeof IdParams>; Body: Static<typeof PatchBody> }>(
    "/api/v1/users/:id",
    { ...custodian, schema: { params: IdParams, body: PatchBody } },
    async (req, reply) => respond(reply, await users.update(req.params.id, req.body)),
  );

  app.delete<{ Params: Static<typeof IdParams> }>("/api/v1/users/:id", { ...custodian, schema: { params: IdParams } }, async (req, reply) =>
    respond(reply, await users.remove(req.params.id), 204),
  );

  // CSV arrives as text/csv (or JSON { csv }); the 1 MB limit is far above the 500-row cap.
  app.addContentTypeParser("text/csv", { parseAs: "string", bodyLimit: 1_048_576 }, (_req, body, done) => done(null, body));
  app.post<{ Body: string | { csv?: string } }>("/api/v1/users/import", custodian, async (req, reply) => {
    const csv = typeof req.body === "string" ? req.body : req.body?.csv;
    if (typeof csv !== "string" || !csv.trim()) return sendFailure(reply, { code: "BAD_REQUEST", message: "send the CSV as text/csv or JSON { csv }" });
    const r = await identity.importStudents(csv);
    if (r.ok) return reply.code(201).send({ created: r.created });
    return sendFailure(reply, { code: "IMPORT_INVALID", message: "import rejected, nothing was created", details: { errors: r.errors } });
  });

  app.post<{ Params: Static<typeof IdParams>; Body: Static<typeof RfidBody> }>(
    "/api/v1/users/:id/rfid",
    { ...custodian, schema: { params: IdParams, body: RfidBody } },
    async (req, reply) => respond(reply, await users.bindRfid(req.params.id, req.body.rfid_uid)),
  );
  app.delete<{ Params: Static<typeof IdParams> }>("/api/v1/users/:id/rfid", { ...custodian, schema: { params: IdParams } }, async (req, reply) =>
    respond(reply, await users.unbindRfid(req.params.id)),
  );
  app.post<{ Params: Static<typeof IdParams> }>("/api/v1/users/:id/rfid/block", { ...custodian, schema: { params: IdParams } }, async (req, reply) =>
    respond(reply, await users.setBlocked(req.params.id, true)),
  );
  app.delete<{ Params: Static<typeof IdParams> }>("/api/v1/users/:id/rfid/block", { ...custodian, schema: { params: IdParams } }, async (req, reply) =>
    respond(reply, await users.setBlocked(req.params.id, false)),
  );

  app.post<{ Params: Static<typeof IdParams> }>("/api/v1/users/:id/reset-password", { ...custodian, schema: { params: IdParams } }, async (req, reply) =>
    respond(reply, await users.resetPassword(req.params.id)),
  );
};
