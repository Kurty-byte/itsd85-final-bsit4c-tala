import type { FastifyPluginAsync } from "fastify";
import type { Db } from "../../../db/pool.js";

export const healthRoutes: FastifyPluginAsync<{ db: Db; commit: string }> = async (app, { db, commit }) => {
  app.get("/api/health", async (_req, reply) => {
    const dbUp = await db.query("SELECT 1").then(
      () => true,
      () => false,
    );
    return reply.code(dbUp ? 200 : 503).send({ status: dbUp ? "ok" : "degraded", version: commit, commit, db: dbUp ? "up" : "down" });
  });
};
