import type { FastifyPluginAsync } from "fastify";
import { Type, type Static } from "@sinclair/typebox";
import type { RoomRequestStatus } from "../../../facilities/types.js";
import type { Services } from "../deps.js";
import { respond, respondCreated } from "../errors.js";
import { resolvePagination, withPageMeta } from "../schemas.js";

const StatusEnum = Type.Union([
  Type.Literal("PENDING_ENDORSEMENT"),
  Type.Literal("PENDING_CUSTODIAN_APPROVAL"),
  Type.Literal("APPROVED"),
  Type.Literal("REJECTED"),
  Type.Literal("CANCELLED"),
]);

const ListQuery = Type.Object({
  status: Type.Optional(Type.Union([StatusEnum, Type.Array(StatusEnum)])),
  lab_id: Type.Optional(Type.String({ format: "uuid" })),
  from: Type.Optional(Type.String({ pattern: "^\\d{4}-\\d{2}-\\d{2}$" })),
  to: Type.Optional(Type.String({ pattern: "^\\d{4}-\\d{2}-\\d{2}$" })),
  mine: Type.Optional(Type.Boolean()),
  page: Type.Optional(Type.Integer({ minimum: 1 })),
  limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 200 })),
  offset: Type.Optional(Type.Integer({ minimum: 0 })),
});

const IdParams = Type.Object({ id: Type.String({ format: "uuid" }) });

const CreateBody = Type.Object({
  lab_id: Type.String({ format: "uuid" }),
  request_date: Type.String({ pattern: "^\\d{4}-\\d{2}-\\d{2}$" }),
  start_time: Type.String({ pattern: "^\\d{2}:\\d{2}(:\\d{2})?$" }),
  end_time: Type.String({ pattern: "^\\d{2}:\\d{2}(:\\d{2})?$" }),
  purpose: Type.String({ minLength: 1, maxLength: 1000 }),
  endorser_id: Type.Optional(Type.Union([Type.String({ format: "uuid" }), Type.Null()])),
});

const EndorseBody = Type.Object({
  decision: Type.Union([Type.Literal("ENDORSE"), Type.Literal("DECLINE")]),
  remark: Type.Optional(Type.String({ maxLength: 1000 })),
});

const ReviewBody = Type.Object({
  decision: Type.Union([Type.Literal("APPROVE"), Type.Literal("REJECT")]),
  remark: Type.Optional(Type.String({ maxLength: 1000 })),
});

export const roomUseRequestRoutes: FastifyPluginAsync<{ services: Services }> = async (app, { services: { facilities } }) => {
  const anyUser = { preHandler: app.requireRole("STUDENT", "INSTRUCTOR", "CUSTODIAN") };
  const requester = { preHandler: app.requireRole("STUDENT", "INSTRUCTOR") };
  const instructor = { preHandler: app.requireRole("INSTRUCTOR") };
  const custodian = { preHandler: app.requireRole("CUSTODIAN") };

  app.get("/api/v1/room-use-requests/options", anyUser, () => facilities.roomRequests.options());

  app.get<{ Querystring: Static<typeof ListQuery> }>(
    "/api/v1/room-use-requests",
    { ...anyUser, schema: { querystring: ListQuery } },
    async (req) => {
      const q = req.query;
      const { limit, offset } = resolvePagination(q);
      const statuses = q.status === undefined ? undefined : ((Array.isArray(q.status) ? q.status : [q.status]) as RoomRequestStatus[]);
      return withPageMeta(
        await facilities.roomRequests.list(req.principal, {
          statuses,
          lab_id: q.lab_id,
          from: q.from,
          to: q.to,
          mine: q.mine,
          limit,
          offset,
        }),
        limit,
        offset,
      );
    },
  );

  app.get<{ Params: Static<typeof IdParams> }>(
    "/api/v1/room-use-requests/:id",
    { ...anyUser, schema: { params: IdParams } },
    async (req, reply) => respond(reply, await facilities.roomRequests.getById(req.principal, req.params.id)),
  );

  app.post<{ Body: Static<typeof CreateBody> }>(
    "/api/v1/room-use-requests",
    { ...requester, schema: { body: CreateBody } },
    async (req, reply) => respondCreated(reply, await facilities.roomRequests.create(req.principal, req.body), (v) => `/api/v1/room-use-requests/${v.id}`),
  );

  app.post<{ Params: Static<typeof IdParams>; Body: Static<typeof EndorseBody> }>(
    "/api/v1/room-use-requests/:id/endorse",
    { ...instructor, schema: { params: IdParams, body: EndorseBody } },
    async (req, reply) => respond(reply, await facilities.roomRequests.endorse(req.principal, req.params.id, req.body)),
  );

  app.post<{ Params: Static<typeof IdParams>; Body: Static<typeof ReviewBody> }>(
    "/api/v1/room-use-requests/:id/review",
    { ...custodian, schema: { params: IdParams, body: ReviewBody } },
    async (req, reply) => respond(reply, await facilities.roomRequests.review(req.principal, req.params.id, req.body)),
  );

  app.post<{ Params: Static<typeof IdParams> }>(
    "/api/v1/room-use-requests/:id/cancel",
    { ...requester, schema: { params: IdParams } },
    async (req, reply) => respond(reply, await facilities.roomRequests.cancel(req.principal, req.params.id)),
  );
};
