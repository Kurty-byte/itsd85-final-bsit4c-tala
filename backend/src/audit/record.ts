import type { Conn } from "../db/pool.js";
import type { Principal } from "../shared/principal.js";
import type { AuditEntry } from "./types.js";

/**
 * Appends one immutable audit row inside the caller's connection/transaction.
 * Student actors are skipped — the audit log watches staff actions and failed logins (actor NULL).
 */
export async function recordAudit(c: Conn, who: Principal | null, entry: AuditEntry): Promise<void> {
  if (who?.role === "STUDENT") return;
  await c.query(
    `INSERT INTO audit_logs (actor_id, actor_role, action, target_type, target_id, target_label, details)
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
    [
      who?.id ?? null,
      who?.role ?? null,
      entry.action,
      entry.target_type ?? null,
      entry.target_id ?? null,
      entry.target_label ?? null,
      JSON.stringify(entry.details ?? {}),
    ],
  );
}
