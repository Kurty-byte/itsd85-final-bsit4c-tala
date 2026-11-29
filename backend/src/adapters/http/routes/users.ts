import type { FastifyPluginAsync } from "fastify";
import { Type, type Static } from "@sinclair/typebox";
import type { Services } from "../deps.js";
import { respond, respondCreated, sendFailure } from "../errors.js";
import { BulkIds, IdParams, Order, Page, resolvePagination, resolveSort, sortKeys, Uuid, withPageMeta } from "../schemas.js";

const Role = Type.Union([Type.Literal("STUDENT"), Type.Literal("INSTRUCTOR"), Type.Literal("CUSTODIAN"), Type.Literal("ADMIN")]);
const ImportRole = Type.Union([Type.Literal("STUDENT"), Type.Literal("INSTRUCTOR")]);
const Fields = {
  f_name: Type.String({ minLength: 1, maxLength: 80 }),
  m_name: Type.Union([Type.String({ maxLength: 80 }), Type.Null()]),
  l_name: Type.String({ minLength: 1, maxLength: 80 }),
  suffix: Type.Union([Type.String({ maxLength: 20 }), Type.Null()]),
  email: Type.String({ format: "email", maxLength: 255 }),
  role: Role,
  student_id: Type.Union([Type.String({ maxLength: 50 }), Type.Null()]),
  rfid_uid: Type.Union([Type.String({ maxLength: 20 }), Type.Null()]),
  section_ids: Type.Array(Uuid, { maxItems: 50 }),
  is_active: Type.Boolean(),
};
const CreateBody = Type.Object({
  ...Fields,
  m_name: Type.Optional(Fields.m_name),
  suffix: Type.Optional(Fields.suffix),
  student_id: Type.Optional(Fields.student_id),
  rfid_uid: Type.Optional(Fields.rfid_uid),
  section_ids: Type.Optional(Fields.section_ids),
  is_active: Type.Optional(Fields.is_active),
});
const PatchBody = Type.Partial(Type.Object(Fields));
const ListQuery = Type.Object({
  ...Page,
  role: Type.Optional(Role),
  q: Type.Optional(Type.String({ maxLength: 100 })),
  is_active: Type.Optional(Type.Boolean()),
  has_rfid: Type.Optional(Type.Boolean()),
  section_id: Type.Optional(Uuid),
  sort: sortKeys("full_name", "email", "student_id", "is_active"),
  order: Order,
  student_ids: Type.Optional(Type.String({ maxLength: 4000 })), // comma-separated student numbers, for pasting a class list
});
const DirectoryQuery = Type.Object({
  ...Page,
  q: Type.Optional(Type.String({ maxLength: 100 })),
  section_id: Type.Optional(Uuid),
  student_ids: Type.Optional(Type.String({ maxLength: 4000 })),
});
const ResolveBody = Type.Object({
  csv: Type.Optional(Type.String({ minLength: 1, maxLength: 1_048_576 })),
  identifiers: Type.Optional(Type.Array(Type.String({ minLength: 1, maxLength: 255 }), { minItems: 1, maxItems: 500 })),
});
const BulkBody = Type.Union([
  Type.Object({
    action: Type.Union([Type.Literal("activate"), Type.Literal("deactivate"), Type.Literal("delete")]),
    ids: BulkIds,
  }),
  Type.Object({
    action: Type.Union([Type.Literal("bind_sections"), Type.Literal("replace_sections"), Type.Literal("unbind_sections")]),
    ids: BulkIds,
    section_ids: Type.Array(Uuid, { maxItems: 50 }),
  }),
]);
const RfidBody = Type.Object({ rfid_uid: Type.String({ minLength: 1, maxLength: 20 }) });
const ImportQuery = Type.Object({ role: Type.Optional(ImportRole) });

export const userRoutes: FastifyPluginAsync<{ services: Services }> = async (app, { services: { identity } }) => {
  const users = identity.users;
  const custodian = { preHandler: app.requireRole("CUSTODIAN") };
  const userManager = { preHandler: app.requireRole("CUSTODIAN", "ADMIN") };
  const staff = { preHandler: app.requireRole("INSTRUCTOR", "CUSTODIAN") };

  app.get<{ Querystring: Static<typeof DirectoryQuery> }>("/api/v1/students", { ...staff, schema: { querystring: DirectoryQuery } }, async (req) => {
    const { student_ids, page: _p, ...rest } = req.query;
    void _p;
    const { limit, offset } = resolvePagination(req.query);
    const ids = student_ids?.split(",").map((s) => s.trim()).filter(Boolean).slice(0, 200);
    return withPageMeta(await users.listDirectory({ ...rest, limit, offset, ...(ids ? { student_ids: ids } : {}) }), limit, offset);
  });

  app.post<{ Body: Static<typeof ResolveBody> }>("/api/v1/students/resolve", { ...staff, schema: { body: ResolveBody } }, async (req, reply) => {
    if (!req.body.csv && !req.body.identifiers) {
      return sendFailure(reply, { code: "BAD_REQUEST", message: "provide csv or identifiers" });
    }
    return respond(reply, await users.resolveStudents(req.body));
  });

  app.get<{ Querystring: Static<typeof ListQuery> }>("/api/v1/users", { ...userManager, schema: { querystring: ListQuery } }, async (req) => {
    const { student_ids, page: _p, sort, order, ...rest } = req.query;
    void _p;
    const { limit, offset } = resolvePagination(req.query);
    const resolvedSort = resolveSort(sort, order);
    const ids = student_ids?.split(",").map((s) => s.trim()).filter(Boolean).slice(0, 200);
    return withPageMeta(await users.list(req.principal, { ...rest, ...resolvedSort, limit, offset, ...(ids ? { student_ids: ids } : {}) }), limit, offset);
  });

  app.get<{ Params: Static<typeof IdParams> }>("/api/v1/users/:id", { ...userManager, schema: { params: IdParams } }, async (req, reply) =>
    respond(reply, await users.getById(req.principal, req.params.id)),
  );

  app.post<{ Body: Static<typeof BulkBody> }>("/api/v1/users/bulk", { ...custodian, schema: { body: BulkBody } }, async (req, reply) => {
    const sectionIds = "section_ids" in req.body ? req.body.section_ids : undefined;
    const r = await users.bulk(req.principal, req.body.action, req.body.ids, sectionIds);
    return r.ok ? reply.send({ count: r.value.length }) : sendFailure(reply, r.error);
  });

  app.post<{ Body: Static<typeof CreateBody> }>("/api/v1/users", { ...userManager, schema: { body: CreateBody } }, async (req, reply) =>
    respondCreated(reply, await users.create(req.principal, req.body), (v) => `/api/v1/users/${v.user.id}`),
  );

  app.patch<{ Params: Static<typeof IdParams>; Body: Static<typeof PatchBody> }>(
    "/api/v1/users/:id",
    { ...userManager, schema: { params: IdParams, body: PatchBody } },
    async (req, reply) => respond(reply, await users.update(req.principal, req.params.id, req.body)),
  );

  app.delete<{ Params: Static<typeof IdParams> }>("/api/v1/users/:id", { ...userManager, schema: { params: IdParams } }, async (req, reply) =>
    respond(reply, await users.remove(req.principal, req.params.id), 204),
  );

  // CSV arrives as text/csv (or JSON { csv, role? }); the 1 MB limit is far above the 500-row cap.
  app.addContentTypeParser("text/csv", { parseAs: "string", bodyLimit: 1_048_576 }, (_req, body, done) => done(null, body));
  app.post<{ Querystring: Static<typeof ImportQuery>; Body: string | { csv?: string; role?: "STUDENT" | "INSTRUCTOR" } }>(
    "/api/v1/users/import",
    { ...custodian, schema: { querystring: ImportQuery } },
    async (req, reply) => {
      const csv = typeof req.body === "string" ? req.body : req.body?.csv;
      const role = req.query.role ?? (typeof req.body === "object" && req.body ? req.body.role : undefined) ?? "STUDENT";
      if (role !== "STUDENT" && role !== "INSTRUCTOR") {
        return sendFailure(reply, { code: "BAD_REQUEST", message: "role must be STUDENT or INSTRUCTOR" });
      }
      if (typeof csv !== "string" || !csv.trim()) return sendFailure(reply, { code: "BAD_REQUEST", message: "send the CSV as text/csv or JSON { csv }" });
      const r = role === "INSTRUCTOR" ? await identity.importInstructors(req.principal, csv) : await identity.importStudents(req.principal, csv);
      if (r.ok) return reply.code(201).header("location", "/api/v1/users").send({ created: r.created });
      return sendFailure(reply, { code: "IMPORT_INVALID", message: "import rejected, nothing was created", details: { errors: r.errors } });
    },
  );

  app.post<{ Params: Static<typeof IdParams>; Body: Static<typeof RfidBody> }>(
    "/api/v1/users/:id/rfid",
    { ...custodian, schema: { params: IdParams, body: RfidBody } },
    async (req, reply) => respond(reply, await users.bindRfid(req.principal, req.params.id, req.body.rfid_uid)),
  );
  app.delete<{ Params: Static<typeof IdParams> }>("/api/v1/users/:id/rfid", { ...custodian, schema: { params: IdParams } }, async (req, reply) =>
    respond(reply, await users.unbindRfid(req.principal, req.params.id)),
  );
  app.post<{ Params: Static<typeof IdParams> }>("/api/v1/users/:id/rfid/block", { ...custodian, schema: { params: IdParams } }, async (req, reply) =>
    respond(reply, await users.setBlocked(req.principal, req.params.id, true)),
  );
  app.delete<{ Params: Static<typeof IdParams> }>("/api/v1/users/:id/rfid/block", { ...custodian, schema: { params: IdParams } }, async (req, reply) =>
    respond(reply, await users.setBlocked(req.principal, req.params.id, false)),
  );

  app.post<{ Params: Static<typeof IdParams> }>("/api/v1/users/:id/reset-password", { ...userManager, schema: { params: IdParams } }, async (req, reply) =>
    respond(reply, await users.resetPassword(req.principal, req.params.id)),
  );
};
