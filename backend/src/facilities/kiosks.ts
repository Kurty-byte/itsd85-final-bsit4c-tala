import { recordAudit } from "../audit/record.js";
import type { Conn, Db } from "../db/pool.js";
import { isUniqueViolation, tx } from "../db/tx.js";
import type { KioskPresence } from "../shared/kiosk-presence.js";
import type { Principal } from "../shared/principal.js";
import { fail, ok, type Failure, type Result } from "../shared/result.js";
import type { Kiosk } from "./types.js";

const KIOSK_ID_RE = /^[A-Za-z0-9_-]{1,50}$/;

const SELECT_SQL = `
  SELECT k.kiosk_id, k.name, l.id AS lab_id, l.room_name,
         seen.at AS last_seen_at, k.created_at, k.updated_at
  FROM kiosks k
  LEFT JOIN laboratories l ON l.kiosk_id = k.kiosk_id
  LEFT JOIN LATERAL (
    SELECT max(ingested_at) AS at FROM telemetry_logs
    WHERE kiosk_id = k.kiosk_id AND event_type IN ('LIVE_TAP', 'OFFLINE_BATCH')
  ) seen ON true`;

type DbKioskRow = Omit<Kiosk, "online" | "offline_queue_count">;

export function createKiosks(db: Db, presence?: KioskPresence) {
  const withPresence = (row: DbKioskRow): Kiosk => {
    const p = presence?.get(row.kiosk_id);
    const dbSeen = row.last_seen_at ? new Date(row.last_seen_at).getTime() : null;
    const memSeen = p?.lastSeenAt ? p.lastSeenAt.getTime() : null;
    const latestMs = dbSeen !== null && memSeen !== null ? Math.max(dbSeen, memSeen) : (memSeen ?? dbSeen);
    return {
      ...row,
      online: p?.online ?? false,
      offline_queue_count: p?.offlineQueueCount ?? null,
      last_seen_at: latestMs !== null ? new Date(latestMs).toISOString() : null,
    };
  };

  const get = async (kioskId: string, conn: Conn = db): Promise<Kiosk | null> => {
    const row = (await conn.query<DbKioskRow>(`${SELECT_SQL} WHERE k.kiosk_id = $1`, [kioskId])).rows[0];
    return row ? withPresence(row) : null;
  };

  return {
    get,

    async list(): Promise<Kiosk[]> {
      return (await db.query<DbKioskRow>(`${SELECT_SQL} ORDER BY lower(k.name), k.kiosk_id`)).rows.map(withPresence);
    },

    /** Used by MQTT connect mode reset and WS ENROLL_LISTEN validation. */
    async allIds(): Promise<string[]> {
      return (await db.query<{ kiosk_id: string }>("SELECT kiosk_id FROM kiosks ORDER BY kiosk_id")).rows.map((r) => r.kiosk_id);
    },

    async exists(kioskId: string): Promise<boolean> {
      const r = await db.query("SELECT 1 FROM kiosks WHERE kiosk_id = $1", [kioskId]);
      return Boolean(r.rowCount);
    },

    /**
     * Auto-registers an ESP32 kiosk on first MQTT /status heartbeat (defaulting name = kiosk_id)
     * and returns its lab_id and friendly name for KIOSK_STATUS_UPDATED.
     */
    async upsertFromHeartbeat(kioskId: string): Promise<{ kiosk_id: string; name: string; lab_id: string | null }> {
      await db.query("INSERT INTO kiosks (kiosk_id, name) VALUES ($1, $1) ON CONFLICT DO NOTHING", [kioskId]);
      const row = (
        await db.query<{ kiosk_id: string; name: string; lab_id: string | null }>(
          "SELECT k.kiosk_id, k.name, l.id AS lab_id FROM kiosks k LEFT JOIN laboratories l ON l.kiosk_id = k.kiosk_id WHERE k.kiosk_id = $1",
          [kioskId],
        )
      ).rows[0];
      return row ?? { kiosk_id: kioskId, name: kioskId, lab_id: null };
    },

    async create(who: Principal, input: { kiosk_id: string; name?: string }): Promise<Result<Kiosk, Failure>> {
      const id = input.kiosk_id.trim();
      if (!KIOSK_ID_RE.test(id)) return fail("VALIDATION_ERROR", "kiosk_id must be 1–50 characters of A–Z, a–z, 0–9, _ or -");
      const name = (input.name?.trim() || id).slice(0, 100);
      try {
        return await tx(db, async (c) => {
          await c.query("INSERT INTO kiosks (kiosk_id, name) VALUES ($1, $2)", [id, name]);
          await recordAudit(c, who, {
            action: "KIOSK_CREATED",
            target_type: "kiosk",
            target_id: id,
            target_label: name,
            details: { after: { name } },
          });
          return ok((await get(id, c))!);
        });
      } catch (err) {
        if (isUniqueViolation(err)) return fail("KIOSK_EXISTS", "kiosk_id is already registered");
        throw err;
      }
    },

    async rename(who: Principal, kioskId: string, rawName: string): Promise<Result<Kiosk, Failure>> {
      const name = rawName.trim();
      if (!name || name.length > 100) return fail("VALIDATION_ERROR", "name is required, at most 100 characters");
      return tx(db, async (c) => {
        const prev = (await c.query<{ name: string }>("SELECT name FROM kiosks WHERE kiosk_id = $1 FOR UPDATE", [kioskId])).rows[0];
        if (!prev) return fail("NOT_FOUND", "kiosk not found");
        await c.query("UPDATE kiosks SET name = $1, updated_at = NOW() WHERE kiosk_id = $2", [name, kioskId]);
        await recordAudit(c, who, {
          action: "KIOSK_RENAMED",
          target_type: "kiosk",
          target_id: kioskId,
          target_label: name,
          details: { before: { name: prev.name }, after: { name } },
        });
        return ok((await get(kioskId, c))!);
      });
    },

    async remove(who: Principal, kioskId: string): Promise<Result<null, Failure>> {
      return tx(db, async (c) => {
        const prev = (await c.query<{ name: string }>("SELECT name FROM kiosks WHERE kiosk_id = $1 FOR UPDATE", [kioskId])).rows[0];
        if (!prev) return fail("NOT_FOUND", "kiosk not found");
        const assigned = await c.query("SELECT 1 FROM laboratories WHERE kiosk_id = $1 LIMIT 1", [kioskId]);
        if (assigned.rowCount) return fail("KIOSK_ASSIGNED", "kiosk is assigned to a laboratory; unassign it first");
        await c.query("DELETE FROM kiosks WHERE kiosk_id = $1", [kioskId]);
        await recordAudit(c, who, {
          action: "KIOSK_DELETED",
          target_type: "kiosk",
          target_id: kioskId,
          target_label: prev.name,
        });
        return ok(null);
      });
    },
  };
}
