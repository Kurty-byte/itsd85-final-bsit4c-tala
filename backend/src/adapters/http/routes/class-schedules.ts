import type { FastifyPluginAsync } from "fastify";
import { Type, type Static } from "@sinclair/typebox";
import type { Services } from "../deps.js";
import { respond } from "../errors.js";
import { IdParams, IsoDate, Page, Time, Uuid } from "../schemas.js";

const ListQuery = Type.Object({ ...Page, lab_id: Type.Optional(Uuid), instructor_id: Type.Optional(Uuid), day_of_week: Type.Optional(Type.Integer({ minimum: 0, maximum: 6 })) });
const Body = Type.Object({
  lab_id: Uuid,
  instructor_id: Uuid,
  subject_id: Uuid,
  section_id: Type.Optional(Type.Union([Uuid, Type.Null()])),
  day_of_week: Type.Integer({ minimum: 0, maximum: 6 }), // 0 = Sunday, as PostgreSQL EXTRACT(DOW)
  start_time: Time,
  end_time: Time,
});
const RosterBody = Type.Object({ user_ids: Type.Array(Uuid, { maxItems: 500 }) });
// The roster is required, but emptiness is checked by the service so it answers 422 like every other roster error.
const CreateBody = Type.Composite([Body, RosterBody]);
const AbsenceQuery = Type.Object({ date: Type.Optional(IsoDate) });

export const classScheduleRoutes: FastifyPluginAsync<{ services: Services }> = async (app, { services: { facilities, attendance } }) => {
  const { schedules, rosters } = facilities;
  const custodian = { preHandler: app.requireRole("CUSTODIAN") };
  const staff = { preHandler: app.requireRole("CUSTODIAN", "INSTRUCTOR") };

  // Instructors list only their own classes (My Classes); custodians list all.
  app.get<{ Querystring: Static<typeof ListQuery> }>("/api/v1/class-schedules", { ...staff, schema: { querystring: ListQuery } }, (req) =>
    schedules.list({ ...req.query, ...(req.principal.role === "INSTRUCTOR" ? { instructor_id: req.principal.id } : {}) }),
  );

  app.post<{ Body: Static<typeof CreateBody> }>("/api/v1/class-schedules", { ...custodian, schema: { body: CreateBody } }, async (req, reply) =>
    respond(reply, await schedules.create(req.body), 201),
  );
  app.patch<{ Params: Static<typeof IdParams>; Body: Static<typeof Body> }>(
    "/api/v1/class-schedules/:id",
    { ...custodian, schema: { params: IdParams, body: Body } },
    async (req, reply) => respond(reply, await schedules.update(req.params.id, req.body)),
  );
  app.delete<{ Params: Static<typeof IdParams> }>("/api/v1/class-schedules/:id", { ...custodian, schema: { params: IdParams } }, async (req, reply) =>
    respond(reply, await schedules.remove(req.params.id), 204),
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
};
