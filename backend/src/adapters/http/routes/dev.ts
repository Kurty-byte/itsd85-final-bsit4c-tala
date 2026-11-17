import type { FastifyPluginAsync } from "fastify";
import type { Attendance } from "../../../attendance/index.js";

// Development only: registered by buildApp when NODE_ENV is not production.
export const devRoutes: FastifyPluginAsync<{ attendance: Attendance }> = async (app, { attendance }) => {
  // Newest first. Optional ?limit=10
  app.get<{ Querystring: { limit?: number } }>(
    "/api/v1/dev/scans",
    {
      schema: {
        querystring: {
          type: "object",
          properties: { limit: { type: "integer", minimum: 1, maximum: 100, default: 20 } },
        },
      },
    },
    async (req) => attendance.recentScans(req.query.limit ?? 20),
  );

  app.get("/api/v1/dev/scans/latest", async (_req, reply) => {
    const latest = attendance.latestScan();
    if (!latest) return reply.code(404).send({ error: "no scans yet" });
    return latest;
  });
};
