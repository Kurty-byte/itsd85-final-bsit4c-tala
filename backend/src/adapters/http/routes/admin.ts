import { performance } from "node:perf_hooks";
import type { FastifyPluginAsync } from "fastify";
import { Type, type Static } from "@sinclair/typebox";
import { AUDIT_ACTIONS, recordAudit, type AuditAction, type AuditTargetType } from "../../../audit/index.js";
import { BackupError } from "../../../backup/index.js";
import { sendFailure } from "../errors.js";
import { toCsv } from "../csv.js";
import type { Services } from "../deps.js";
import { OneOf, Page, resolvePagination, Uuid, withPageMeta } from "../schemas.js";

const STALE_TICK_MS = 120_000;

const ActionEnum = OneOf(...AUDIT_ACTIONS);
const TargetTypeEnum = OneOf(
  "user",
  "kiosk",
  "laboratory",
  "workstation",
  "semester",
  "schedule",
  "subject",
  "section",
  "enrollment_batch",
  "room_use_request",
  "attendance_session",
  "backup",
);

const AuditListQuery = Type.Object({
  ...Page,
  actor_id: Type.Optional(Uuid),
  action: Type.Optional(Type.Union([ActionEnum, Type.Array(ActionEnum)])),
  target_type: Type.Optional(TargetTypeEnum),
  target_id: Type.Optional(Type.String({ minLength: 1, maxLength: 64 })),
  from: Type.Optional(Type.String({ minLength: 10, maxLength: 40 })),
  to: Type.Optional(Type.String({ minLength: 10, maxLength: 40 })),
  export: Type.Optional(Type.Literal("csv")),
});

const CSV_COLUMNS = [
  "occurred_at",
  "actor_name",
  "actor_email",
  "actor_role",
  "action",
  "target_type",
  "target_id",
  "target_label",
  "details",
] as const;

export const adminRoutes: FastifyPluginAsync<{ services: Services }> = async (
  app,
  { services: { config, db, clock, audit, backups, status, facilities, clientCount } },
) => {
  const admin = { preHandler: app.requireRole("ADMIN") };

  app.get<{ Querystring: Static<typeof AuditListQuery> }>(
    "/api/v1/admin/audit-logs",
    { ...admin, schema: { querystring: AuditListQuery } },
    async (req, reply) => {
      const { export: exportAs, page: _p, limit: _l, offset: _o, action, target_type, ...rest } = req.query;
      void _p;
      void _l;
      void _o;
      const { limit, offset } = resolvePagination(req.query);
      const actions = action === undefined ? undefined : ((Array.isArray(action) ? action : [action]) as AuditAction[]);
      const filters = {
        ...rest,
        action: actions,
        target_type: target_type as AuditTargetType | undefined,
      };

      if (exportAs === "csv") {
        const rows = await audit.exportRows(filters);
        const flat = rows.map((r) => ({
          occurred_at: typeof r.occurred_at === "string" ? r.occurred_at : new Date(r.occurred_at).toISOString(),
          actor_name: r.actor_name,
          actor_email: r.actor_email,
          actor_role: r.actor_role,
          action: r.action,
          target_type: r.target_type,
          target_id: r.target_id,
          target_label: r.target_label,
          details: JSON.stringify(r.details ?? {}),
        }));
        const day = clock.now().toISOString().slice(0, 10);
        return reply
          .header("content-type", "text/csv; charset=utf-8")
          .header("content-disposition", `attachment; filename="tala-audit-log-${day}.csv"`)
          .send(toCsv([...CSV_COLUMNS], flat));
      }

      return withPageMeta(await audit.list({ ...filters, limit, offset }), limit, offset);
    },
  );

  app.get("/api/v1/admin/audit-logs/actors", admin, async () => {
    const items = await audit.listActors();
    return { items };
  });

  app.get("/api/v1/admin/system", admin, async () => {
    const now = clock.now();
    const t0 = performance.now();
    const dbUp = await db.query("SELECT 1").then(
      () => true,
      () => false,
    );
    const latencyMs = dbUp ? Math.round((performance.now() - t0) * 100) / 100 : null;
    const kiosks = dbUp
      ? (await facilities.kiosks.list()).map((k) => ({
          kiosk_id: k.kiosk_id,
          name: k.name,
          room_name: k.room_name,
          online: k.online,
          offline_queue_count: k.offline_queue_count,
          last_seen_at: k.last_seen_at,
        }))
      : [];

    const lastTick = status.lastTickAt;
    const stale = !lastTick || now.getTime() - lastTick.getTime() > STALE_TICK_MS;

    return {
      commit: config.gitSha,
      node_env: config.nodeEnv,
      started_at: status.startedAt.toISOString(),
      uptime_s: Math.max(0, Math.floor((now.getTime() - status.startedAt.getTime()) / 1000)),
      db: { up: dbUp, latency_ms: latencyMs },
      mqtt: { connected: status.mqttConnected },
      ticker: { last_run_at: lastTick ? lastTick.toISOString() : null, stale },
      websocket: { clients: clientCount() },
      kiosks,
      backup: await backupSummary(),
    };
  });

  const backupSummary = async () => {
    const s = await backups.status(clock.now());
    return s.enabled ? { enabled: true, last_success_at: s.last_success_at, last_attempt_ok: s.last_attempt_ok, stale: s.stale } : { enabled: false };
  };

  app.get("/api/v1/admin/backups", admin, async () => {
    const [items, status] = await Promise.all([backups.list(), backups.status(clock.now())]);
    return { items, ...status };
  });

  app.post("/api/v1/admin/backups", admin, async (req, reply) => {
    try {
      const b = await backups.create("manual");
      await recordAudit(db, req.principal, { action: "BACKUP_CREATED", target_type: "backup", target_id: b.name, details: { size_bytes: b.size_bytes } });
      return reply.code(201).header("location", `/api/v1/admin/backups/${b.name}/download`).send(b);
    } catch (err) {
      if (err instanceof BackupError) return sendFailure(reply, { code: err.code, message: err.message });
      throw err;
    }
  });

  app.get<{ Params: { name: string } }>(
    "/api/v1/admin/backups/:name/download",
    { ...admin, schema: { params: Type.Object({ name: Type.String({ maxLength: 64 }) }) } },
    async (req, reply) => {
      const file = await backups.open(req.params.name);
      if (!file) return sendFailure(reply, { code: "NOT_FOUND", message: "backup not found" });
      await recordAudit(db, req.principal, { action: "BACKUP_DOWNLOADED", target_type: "backup", target_id: req.params.name });
      return reply
        .header("content-type", "application/octet-stream")
        .header("content-length", file.size)
        .header("content-disposition", `attachment; filename="${req.params.name}"`)
        .send(file.stream);
    },
  );
};
