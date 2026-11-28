import type { FastifyPluginAsync } from "fastify";
import type { Attendance } from "../../attendance/index.js";
import type { Clock } from "../../shared/clock.js";
import type { SystemStatus } from "../../shared/system-status.js";

export const TICK_MS = 60_000;

/** Calls attendance.tick() every minute. One tick at a time; a slow one makes the next wait. */
export const tickerPlugin: FastifyPluginAsync<{ attendance: Attendance; clock: Clock; status?: SystemStatus; intervalMs?: number }> = async (app, { attendance, clock, status, intervalMs = TICK_MS }) => {
  let running: Promise<unknown> | null = null;

  const run = () => {
    if (running) return;
    running = attendance
      .tick(clock.now())
      .then((r) => {
        status?.markTick(clock.now());
        if (r.expired || r.awaiting || r.unverified) app.log.info(r, "tick");
      })
      .catch((err) => app.log.error({ reason: err instanceof Error ? err.message : "unknown" }, "tick failed"))
      .finally(() => (running = null));
  };

  const timer = setInterval(run, intervalMs);
  run(); // catch up immediately after a restart instead of waiting a minute

  app.addHook("onClose", async () => {
    clearInterval(timer);
    await running;
  });
};
