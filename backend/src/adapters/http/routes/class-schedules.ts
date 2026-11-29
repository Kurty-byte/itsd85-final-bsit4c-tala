import type { FastifyPluginAsync } from "fastify";
import { Type, type Static } from "@sinclair/typebox";
import type { Services } from "../deps.js";
import { respond, respondCreated, sendFailure } from "../errors.js";
import { BulkIds, IdParams, IsoDate, Order, Page, resolvePagination, resolveSort, sortKeys, Time, Uuid, withPageMeta } from "../schemas.js";

const SemesterFilter = Type.Union([Uuid, Type.Literal("all")]);
const ListQuery = Type.Object({ ...Page, lab_id: Type.Optional(Uuid), instructor_id: Type.Optional(Uuid), semester_id: Type.Optional(SemesterFilter), day_of_week: Type.Optional(Type.Array(Type.Integer({ minimum: 0, maximum: 6 }))), sort: sortKeys("day", "subject", "instructor"), order: Order, current: Type.Optional(Type.Boolean()), upcoming: Type.Optional(Type.Boolean()) });
const Body = Type.Object({
  lab_id: Uuid,
  instructor_id: Uuid,
  subject_id: Uuid,
  section_id: Uuid,
  day_of_week: Type.Integer({ minimum: 0, maximum: 6 }), // 0 = Sunday, as PostgreSQL EXTRACT(DOW)
  start_time: Time,
  end_time: Time,
});
const RosterBody = Type.Object({ user_ids: Type.Array(Uuid, { maxItems: 500 }) });
// The roster is required, but emptiness is checked by the service so it answers 422 like every other roster error.
const CreateBody = Type.Composite([Body, RosterBody]);
const BulkBody = Type.Object({ action: Type.Literal("delete"), ids: BulkIds });
const AbsenceQuery = Type.Object({ date: Type.Optional(IsoDate) });

export const classScheduleRoutes: FastifyPluginAsync<{ services: Services }> = async (app, { services: { facilities, attendance } }) => {
  const { schedules, rosters } = facilities;
  const custodian = { preHandler: app.requireRole("CUSTODIAN") };
  const staff = { preHandler: app.requireRole("CUSTODIAN", "INSTRUCTOR") };

  // Instructors list only their own classes (My Classes); custodians list all.
  // `current` / `upcoming` feed the live seat map: the server decides "now" in LAB_TZ, never the browser.
  app.get<{ Querystring: Static<typeof ListQuery> }>("/api/v1/class-schedules", { ...staff, schema: { querystring: ListQuery } }, async (req, reply) => {
    const { current, upcoming, page: _p, sort, order, ...filters } = req.query;
    void _p;
    if (current && upcoming) return reply.code(400).send({ error: { code: "BAD_REQUEST", message: "current and upcoming are exclusive" } });
    if (current || upcoming) return attendance.classesForLiveMap(req.principal, current ? "current" : "upcoming");
    const { limit, offset } = resolvePagination(req.query);
    const resolvedSort = resolveSort(sort, order);
    return withPageMeta(
      await schedules.list({ ...filters, ...resolvedSort, limit, offset, ...(req.principal.role === "INSTRUCTOR" ? { instructor_id: req.principal.id } : {}) }),
      limit,
      offset,
    );
  });

  app.get<{ Params: Static<typeof IdParams> }>("/api/v1/class-schedules/:id", { ...staff, schema: { params: IdParams } }, async (req, reply) =>
    respond(reply, await schedules.getById(req.params.id, req.principal)),
  );

  app.post<{ Body: Static<typeof BulkBody> }>("/api/v1/class-schedules/bulk", { ...custodian, schema: { body: BulkBody } }, async (req, reply) => {
    const r = await schedules.bulkRemove(req.principal, req.body.ids);
    return r.ok ? reply.send({ count: r.value.length }) : sendFailure(reply, r.error);
  });

  app.post<{ Body: Static<typeof CreateBody> }>("/api/v1/class-schedules", { ...custodian, schema: { body: CreateBody } }, async (req, reply) =>
    respondCreated(reply, await schedules.create(req.principal, req.body), (v) => `/api/v1/class-schedules/${v.id}`),
  );
  app.patch<{ Params: Static<typeof IdParams>; Body: Static<typeof Body> }>(
    "/api/v1/class-schedules/:id",
    { ...custodian, schema: { params: IdParams, body: Body } },
    async (req, reply) => respond(reply, await schedules.update(req.principal, req.params.id, req.body)),
  );
  app.delete<{ Params: Static<typeof IdParams> }>("/api/v1/class-schedules/:id", { ...custodian, schema: { params: IdParams } }, async (req, reply) =>
    respond(reply, await schedules.remove(req.principal, req.params.id), 204),
  );

  app.get<{ Params: Static<typeof IdParams> }>("/api/v1/class-schedules/:id/roster", { ...staff, schema: { params: IdParams } }, async (req, reply) =>
    respond(reply, await rosters.get(req.params.id, req.principal)),
  );
  app.put<{ Params: Static<typeof IdParams>; Body: Static<typeof RosterBody> }>(
    "/api/v1/class-schedules/:id/roster",
    { ...staff, schema: { params: IdParams, body: RosterBody } },
    async (req, reply) => respond(reply, await rosters.replace(req.params.id, req.principal, req.body.user_ids)),
  );

  app.get<{ Params: Static<typeof IdParams>; Querystring: Static<typeof AbsenceQuery> }>(
    "/api/v1/class-schedules/:id/absences",
    { ...staff, schema: { params: IdParams, querystring: AbsenceQuery } },
    async (req, reply) => respond(reply, await attendance.absences(req.principal, req.params.id, req.query.date)),
  );

  app.get<{ Params: Static<typeof IdParams> }>("/api/v1/class-schedules/:id/attendance-sheet", { ...staff, schema: { params: IdParams } }, async (req, reply) =>
    respond(reply, await attendance.attendanceSheet(req.principal, req.params.id)),
  );
};
