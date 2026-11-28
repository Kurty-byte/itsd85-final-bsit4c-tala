import type { Db } from "../db/pool.js";
import type { AuditActor, AuditFilters, AuditLogRow } from "./types.js";

export { recordAudit } from "./record.js";
export * from "./types.js";

const MAX_EXPORT_ROWS = 50_000;

const SELECT_AUDIT = `
  SELECT a.id, a.occurred_at, a.actor_id, a.actor_role,
         u.full_name AS actor_name, u.email AS actor_email,
         a.action, a.target_type, a.target_id, a.target_label, a.details
  FROM audit_logs a
  LEFT JOIN users u ON u.id = a.actor_id`;

function buildWhere(f: Omit<AuditFilters, "limit" | "offset">) {
  const where: string[] = [];
  const params: unknown[] = [];
  if (f.actor_id) where.push(`a.actor_id = $${params.push(f.actor_id)}`);
  if (f.action?.length) where.push(`a.action = ANY($${params.push(f.action)}::text[])`);
  if (f.target_type) where.push(`a.target_type = $${params.push(f.target_type)}`);
  if (f.target_id) where.push(`a.target_id = $${params.push(f.target_id)}`);
  if (f.from) where.push(`a.occurred_at >= $${params.push(f.from)}::timestamptz`);
  if (f.to) where.push(`a.occurred_at <= $${params.push(f.to)}::timestamptz`);
  return { where: where.length ? `WHERE ${where.join(" AND ")}` : "", params };
}

export function createAudit(db: Db) {
  return {
    async list(f: AuditFilters): Promise<{ items: AuditLogRow[]; total: number }> {
      const { where, params } = buildWhere(f);
      const [items, total] = await Promise.all([
        db.query<AuditLogRow>(
          `${SELECT_AUDIT} ${where} ORDER BY a.occurred_at DESC, a.id DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
          [...params, f.limit, f.offset],
        ),
        db.query<{ n: number }>(`SELECT count(*)::int AS n FROM audit_logs a ${where}`, params),
      ]);
      return { items: items.rows, total: total.rows[0].n };
    },

    async exportRows(f: Omit<AuditFilters, "limit" | "offset">): Promise<AuditLogRow[]> {
      const { where, params } = buildWhere(f);
      const { rows } = await db.query<AuditLogRow>(
        `${SELECT_AUDIT} ${where} ORDER BY a.occurred_at DESC, a.id DESC LIMIT $${params.length + 1}`,
        [...params, MAX_EXPORT_ROWS],
      );
      return rows;
    },

    async listActors(): Promise<AuditActor[]> {
      const { rows } = await db.query<AuditActor>(
        `SELECT DISTINCT a.actor_id, u.full_name, u.role
         FROM audit_logs a
         JOIN users u ON u.id = a.actor_id
         WHERE a.actor_id IS NOT NULL
         ORDER BY u.full_name, a.actor_id`,
      );
      return rows;
    },
  };
}

export type Audit = ReturnType<typeof createAudit>;
