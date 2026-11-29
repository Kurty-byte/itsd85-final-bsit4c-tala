import type { FastifyPluginAsync } from "fastify";
import { Type, type Static } from "@sinclair/typebox";
import type { ExportRow, LabAttendanceExportRow } from "../../../attendance/index.js";
import type { Role } from "../../../shared/principal.js";
import { toCsv } from "../csv.js";
import type { Services } from "../deps.js";
import { respond, respondCreated, sendFailure } from "../errors.js";
import { BulkIds, IdParams, IsoDate, Lat, Lng, OneOf, Order, Page, resolvePagination, resolveSort, sortKeys, Uuid, withPageMeta } from "../schemas.js";

const ListQuery = Type.Object({
  ...Page,
  me: Type.Optional(Type.Boolean()),
  active: Type.Optional(Type.Boolean()),
  semester_id: Type.Optional(Type.Union([Uuid, Type.Literal("all")])),
  workstation_id: Type.Optional(Uuid),
  schedule_id: Type.Optional(Uuid),
  from: Type.Optional(IsoDate),
  to: Type.Optional(IsoDate),
  review_status: Type.Optional(Type.Array(OneOf("NONE", "PENDING_REVIEW", "APPROVED", "REJECTED"))),
  status: Type.Optional(Type.Array(OneOf("PENDING_SEAT", "OCCUPIED", "AWAITING_TIMEOUT", "COMPLETED", "UNVERIFIED_EXIT", "EXPIRED"))),
  result: Type.Optional(Type.Array(OneOf("PRESENT", "LATE", "ABSENT"))),
  has_workstation: Type.Optional(Type.Boolean()),
  sort: sortKeys("time_in", "time_out", "student", "pc_number", "subject", "status", "result", "review_status"),
  order: Order,
  export: Type.Optional(Type.Literal("csv")),
});

const ManualCheckInBody = Type.Object({
  schedule_id: Uuid,
  user_id: Uuid,
  workstation_id: Type.Optional(Type.Union([Uuid, Type.Null()])),
});

// One flat body, checked per action below: a oneOf schema would let ajv's removeAdditional strip fields of the other branches.
const ActionBody = Type.Object({
  action: Type.Union([
    Type.Literal("claim_seat"),
    Type.Literal("remote_timeout"),
    Type.Literal("instructor_review"),
    Type.Literal("set_result"),
    Type.Literal("manual_seat"),
    Type.Literal("manual_checkout"),
    Type.Literal("reassign_pc"),
  ]),
  qr_token: Type.Optional(Type.String({ minLength: 1, maxLength: 64 })),
  lat: Type.Optional(Lat),
  lng: Type.Optional(Lng),
  accuracy_m: Type.Optional(Type.Number({ minimum: 0, maximum: 100_000 })),
  workstation_id: Type.Optional(Uuid),
  mark_previous_maintenance: Type.Optional(Type.Boolean()),
  review_status: Type.Optional(Type.Union([Type.Literal("APPROVED"), Type.Literal("REJECTED")])),
  result: Type.Optional(Type.Union([Type.Literal("PRESENT"), Type.Literal("LATE"), Type.Literal("ABSENT")])),
});

const BulkBody = Type.Object({
  action: Type.Union([Type.Literal("instructor_review"), Type.Literal("set_result")]),
  ids: BulkIds,
  review_status: Type.Optional(OneOf("APPROVED", "REJECTED")),
  result: Type.Optional(OneOf("PRESENT", "LATE", "ABSENT")),
});

const CSV_COLUMNS: (keyof ExportRow & string)[] = ["student_id", "full_name", "date", "time_in", "time_out", "pc_number", "status", "result", "review_status", "notes"];

const LabAttendanceQuery = Type.Object({
  ...Page,
  lab_id: Type.Optional(Uuid),
  semester_id: Type.Optional(Type.Union([Uuid, Type.Literal("all")])),
  from: Type.Optional(IsoDate),
  to: Type.Optional(IsoDate),
  q: Type.Optional(Type.String({ maxLength: 100 })),
  status: Type.Optional(Type.Array(OneOf("PENDING_SEAT", "OCCUPIED", "AWAITING_TIMEOUT", "COMPLETED", "UNVERIFIED_EXIT", "EXPIRED"))),
  sort: sortKeys("time_in", "time_out", "student", "room_name", "pc_number", "status"),
  order: Order,
  export: Type.Optional(Type.Literal("csv")),
});

const LAB_ATTENDANCE_CSV_COLUMNS: (keyof LabAttendanceExportRow & string)[] = [
  "date",
  "room_name",
  "student_id",
  "full_name",
  "time_in",
  "time_out",
  "duration_mins",
  "pc_number",
  "subject_code",
  "section",
  "instructor_name",
  "status",
  "notes",
];

const ACTION_ROLES: Record<Static<typeof ActionBody>["action"], Role[]> = {
  claim_seat: ["STUDENT"],
  remote_timeout: ["STUDENT"],
  instructor_review: ["INSTRUCTOR", "CUSTODIAN"],
  set_result: ["INSTRUCTOR"],
  manual_seat: ["INSTRUCTOR", "CUSTODIAN"],
  manual_checkout: ["INSTRUCTOR", "CUSTODIAN"],
  reassign_pc: ["INSTRUCTOR", "CUSTODIAN"],
};

const CalendarQuery = Type.Object({
  month: Type.String({ pattern: "^\\d{4}-(0[1-9]|1[0-2])$" }),
  schedule_id: Type.Optional(Uuid),
});

export const attendanceSessionRoutes: FastifyPluginAsync<{ services: Services }> = async (app, { services: { attendance, clock } }) => {
  const nonAdmin = app.requireRole("STUDENT", "INSTRUCTOR", "CUSTODIAN");

  // Custodian room-level laboratory entry/exit log (separate from per-schedule grading attendance).
  app.get<{ Querystring: Static<typeof LabAttendanceQuery> }>(
    "/api/v1/lab-attendance",
    { preHandler: app.requireRole("CUSTODIAN"), schema: { querystring: LabAttendanceQuery } },
    async (req, reply) => {
      const { export: exportAs, page: _p, limit: _l, offset: _o, sort, order, ...filters } = req.query;
      void _p;
      void _l;
      void _o;
      const resolvedSort = resolveSort(sort, order);
      if (exportAs === "csv") {
        const rows = await attendance.exportLabAttendance(req.principal, { ...filters, ...resolvedSort });
        const day = clock.now().toISOString().slice(0, 10);
        return reply
          .header("content-type", "text/csv; charset=utf-8")
          .header("content-disposition", `attachment; filename="tala-lab-attendance-${day}.csv"`)
          .send(toCsv(LAB_ATTENDANCE_CSV_COLUMNS, rows));
      }
      const { limit, offset } = resolvePagination(req.query);
      return withPageMeta(await attendance.listLabAttendance(req.principal, { ...filters, ...resolvedSort, limit, offset }), limit, offset);
    },
  );

  // Student home: today and the next 24 hours of roster classes, with the student's own check-in state.
  app.get("/api/v1/me/classes", { preHandler: app.requireRole("STUDENT") }, (req) => attendance.myClasses(req.principal));

  // Student History calendar: one month of class meetings with the student's own marks.
  app.get<{ Querystring: Static<typeof CalendarQuery> }>(
    "/api/v1/me/attendance-calendar",
    { preHandler: app.requireRole("STUDENT"), schema: { querystring: CalendarQuery } },
    (req) => attendance.myAttendanceCalendar(req.principal, req.query.month, req.query.schedule_id),
  );

  app.get<{ Querystring: Static<typeof ListQuery> }>(
    "/api/v1/attendance-sessions",
    { preHandler: nonAdmin, schema: { querystring: ListQuery } },
    async (req, reply) => {
      const { export: exportAs, page: _p, limit: _l, offset: _o, sort, order, ...filters } = req.query;
      void _p;
      void _l;
      void _o;
      const resolvedSort = resolveSort(sort, order);
      if (exportAs === "csv") {
        const rows = await attendance.exportSessions(req.principal, { ...filters, ...resolvedSort });
        return reply
          .header("content-type", "text/csv; charset=utf-8")
          .header("content-disposition", 'attachment; filename="attendance.csv"')
          .send(toCsv(CSV_COLUMNS, rows));
      }
      const { limit, offset } = resolvePagination(req.query);
      return withPageMeta(await attendance.listSessions(req.principal, { ...filters, ...resolvedSort, limit, offset }), limit, offset);
    },
  );

  app.get<{ Params: Static<typeof IdParams> }>(
    "/api/v1/attendance-sessions/:id",
    { preHandler: nonAdmin, schema: { params: IdParams } },
    async (req, reply) => respond(reply, await attendance.getSession(req.principal, req.params.id)),
  );

  app.post<{ Body: Static<typeof ManualCheckInBody> }>(
    "/api/v1/attendance-sessions/manual",
    { preHandler: app.requireRole("INSTRUCTOR", "CUSTODIAN"), schema: { body: ManualCheckInBody } },
    async (req, reply) =>
      respondCreated(
        reply,
        await attendance.manualCheckIn(req.principal, {
          scheduleId: req.body.schedule_id,
          userId: req.body.user_id,
          workstationId: req.body.workstation_id,
        }),
        (v) => `/api/v1/attendance-sessions/${v.id}`,
      ),
  );

  app.post<{ Body: Static<typeof BulkBody> }>("/api/v1/attendance-sessions/bulk", { preHandler: nonAdmin, schema: { body: BulkBody } }, async (req, reply) => {
    const { action, ids, review_status, result } = req.body;
    if (!ACTION_ROLES[action].includes(req.principal.role)) return sendFailure(reply, { code: "FORBIDDEN", message: "your role cannot do this action" });
    if (action === "instructor_review" && !review_status) return sendFailure(reply, { code: "BAD_REQUEST", message: "instructor_review needs review_status" });
    if (action === "set_result" && !result) return sendFailure(reply, { code: "BAD_REQUEST", message: "set_result needs result" });
    const r = await attendance.bulkAction(req.principal, action === "instructor_review" ? { action, ids, review_status: review_status! } : { action, ids, result: result! });
    return r.ok ? reply.send({ count: r.value }) : sendFailure(reply, r.error);
  });

  app.patch<{ Params: Static<typeof IdParams>; Body: Static<typeof ActionBody> }>(
    "/api/v1/attendance-sessions/:id",
    { preHandler: nonAdmin, schema: { params: IdParams, body: ActionBody } },
    async (req, reply) => {
      const who = req.principal;
      const b = req.body;
      const id = req.params.id;
      if (!ACTION_ROLES[b.action].includes(who.role)) return sendFailure(reply, { code: "FORBIDDEN", message: "your role cannot do this action" });
      const missing = (...fields: (keyof typeof b)[]) => fields.filter((f) => b[f] === undefined);

      switch (b.action) {
        case "claim_seat": {
          const m = missing("qr_token", "lat", "lng");
          if (m.length) return sendFailure(reply, { code: "BAD_REQUEST", message: `claim_seat needs ${m.join(", ")}` });
          return respond(reply, await attendance.claimSeat(who, id, { qrToken: b.qr_token!, lat: b.lat!, lng: b.lng!, accuracyM: b.accuracy_m }));
        }
        case "remote_timeout": {
          const m = missing("lat", "lng");
          if (m.length) return sendFailure(reply, { code: "BAD_REQUEST", message: `remote_timeout needs ${m.join(", ")}` });
          return respond(reply, await attendance.remoteTimeout(who, id, { lat: b.lat!, lng: b.lng!, accuracyM: b.accuracy_m }));
        }
        case "instructor_review":
          if (!b.review_status) return sendFailure(reply, { code: "BAD_REQUEST", message: "instructor_review needs review_status" });
          return respond(reply, await attendance.review(who, id, b.review_status));
        case "set_result":
          if (!b.result) return sendFailure(reply, { code: "BAD_REQUEST", message: "set_result needs result" });
          return respond(reply, await attendance.setResult(who, id, b.result));
        case "manual_seat":
          if (!b.workstation_id) return sendFailure(reply, { code: "BAD_REQUEST", message: "manual_seat needs workstation_id" });
          return respond(reply, await attendance.manualSeat(who, id, b.workstation_id));
        case "manual_checkout":
          return respond(reply, await attendance.manualCheckout(who, id));
        case "reassign_pc":
          if (!b.workstation_id) return sendFailure(reply, { code: "BAD_REQUEST", message: "reassign_pc needs workstation_id" });
          return respond(
            reply,
            await attendance.reassignPc(who, id, {
              workstationId: b.workstation_id,
              markPreviousMaintenance: b.mark_previous_maintenance,
            }),
          );
      }
    },
  );
};
