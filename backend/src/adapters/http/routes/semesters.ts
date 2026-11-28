import type { FastifyPluginAsync } from "fastify";
import { Type, type Static } from "@sinclair/typebox";
import type { Services } from "../deps.js";
import { respond } from "../errors.js";

const AdvanceBody = Type.Object({
  name: Type.String({ minLength: 1, maxLength: 100 }),
});

export const semesterRoutes: FastifyPluginAsync<{ services: Services }> = async (app, { services: { facilities } }) => {
  const custodian = { preHandler: app.requireRole("CUSTODIAN") };
  const staff = { preHandler: app.requireRole("CUSTODIAN", "INSTRUCTOR") };

  app.get("/api/v1/semesters", staff, () => facilities.semesters.list());

  app.post<{ Body: Static<typeof AdvanceBody> }>(
    "/api/v1/semesters/advance",
    { ...custodian, schema: { body: AdvanceBody } },
    async (req, reply) => respond(reply, await facilities.semesters.advance(req.body.name), 201),
  );
};
