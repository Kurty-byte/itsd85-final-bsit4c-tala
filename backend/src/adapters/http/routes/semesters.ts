import type { FastifyPluginAsync } from "fastify";
import { Type, type Static } from "@sinclair/typebox";
import type { Services } from "../deps.js";
import { respondCreated } from "../errors.js";

const AdvanceBody = Type.Object({
  name: Type.String({ minLength: 1, maxLength: 100 }),
});

export const semesterRoutes: FastifyPluginAsync<{ services: Services }> = async (app, { services: { facilities } }) => {
  const admin = { preHandler: app.requireRole("ADMIN") };
  const staff = { preHandler: app.requireRole("CUSTODIAN", "INSTRUCTOR", "ADMIN") };

  app.get("/api/v1/semesters", staff, () => facilities.semesters.list());

  app.post<{ Body: Static<typeof AdvanceBody> }>(
    "/api/v1/semesters/advance",
    { ...admin, schema: { body: AdvanceBody } },
    async (req, reply) => respondCreated(reply, await facilities.semesters.advance(req.principal, req.body.name), (v) => `/api/v1/semesters/${v.semester.id}`),
  );
};
