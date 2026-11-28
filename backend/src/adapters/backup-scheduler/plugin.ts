import type { FastifyPluginAsync } from "fastify";
import { BackupError, type Backups } from "../../backup/index.js";
import type { Clock } from "../../shared/clock.js";

const CHECK_MS = 60_000;

/** Every minute, asks the backup module whether tonight's backup is due and runs it. Also catches up after downtime. */
export const backupSchedulerPlugin: FastifyPluginAsync<{ backups: Backups; clock: Clock; intervalMs?: number }> = async (
  app,
  { backups, clock, intervalMs = CHECK_MS },
) => {
  let running: Promise<unknown> | null = null;

  const run = () => {
    if (running) return;
    running = backups
      .nightlyDue(clock.now())
      .then(async (due) => {
        if (!due) return;
        const b = await backups.create("nightly");
        app.log.info({ file: b.name, size_bytes: b.size_bytes }, "nightly backup done");
      })
      .catch((err) => {
        if (err instanceof BackupError && err.code === "BACKUP_IN_PROGRESS") return;
        app.log.error({ reason: err instanceof Error ? err.message : "unknown" }, "nightly backup failed");
      })
      .finally(() => (running = null));
  };

  const timer = setInterval(run, intervalMs);
  run();

  app.addHook("onClose", async () => {
    clearInterval(timer);
    await running;
  });
};
