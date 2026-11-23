import type { Conn, Db } from "../db/pool.js";
import { isUniqueViolation, tx } from "../db/tx.js";
import type { KioskPresence } from "../shared/kiosk-presence.js";
import { fail, ok, type Failure, type Result } from "../shared/result.js";
import type { Laboratory, LaboratoryInput, LaboratoryPatch } from "./types.js";

// Last tap seen from the kiosk assigned to the lab. QR_CLAIM and REMOTE_TIMEOUT rows come from phones, so they do not count.
const LIST_SQL = `SELECT l.id, l.kiosk_id, l.room_name, l.location_lat::float8 AS location_lat, l.location_lng::float8 AS location_lng,
  l.geofence_radius_m::float8 AS geofence_radius_m, l.is_active, seen.at AS kiosk_last_seen_at
  FROM laboratories l
  LEFT JOIN LATERAL (
    SELECT max(ingested_at) AS at FROM telemetry_logs WHERE kiosk_id = l.kiosk_id AND event_type IN ('LIVE_TAP', 'OFFLINE_BATCH')
  ) seen ON true`;

const EDITABLE = ["kiosk_id", "room_name", "location_lat", "location_lng", "geofence_radius_m", "is_active"] as const;

/** Expected constraint failures become results; anything else is a real error. */
const dbFailure = (err: unknown) => {
  if (isUniqueViolation(err)) return fail("KIOSK_TAKEN", "kiosk_id already used by another laboratory");
  if ((err as { code?: string }).code === "23514") return fail("VALIDATION_ERROR", "geofence_radius_m must be between 30 and 150");
  throw err;
};

type DbLabRow = Omit<Laboratory, "kiosk_online" | "kiosk_offline_queue_count">;

export function createLaboratories(db: Db, presence?: KioskPresence) {
  const withPresence = (row: DbLabRow): Laboratory => {
    const p = row.kiosk_id ? presence?.get(row.kiosk_id) : undefined;
    const dbSeen = row.kiosk_last_seen_at ? new Date(row.kiosk_last_seen_at).getTime() : null;
    const memSeen = p?.lastSeenAt ? p.lastSeenAt.getTime() : null;
    const latestMs = dbSeen !== null && memSeen !== null ? Math.max(dbSeen, memSeen) : (memSeen ?? dbSeen);
    return {
      ...row,
      kiosk_online: p?.online ?? false,
      kiosk_offline_queue_count: p?.offlineQueueCount ?? null,
      kiosk_last_seen_at: latestMs !== null ? new Date(latestMs).toISOString() : null,
    };
  };

  const get = async (id: string, conn: Conn = db): Promise<Laboratory | null> => {
    const row = (await conn.query<DbLabRow>(`${LIST_SQL} WHERE l.id = $1`, [id])).rows[0];
    return row ? withPresence(row) : null;
  };

  /** A kiosk belongs to one lab. The unique constraint is not deferrable, so the old holder is cleared first. */
  const takeKiosk = (c: Conn, kioskId: string | null | undefined, exceptLab: string | null) =>
    kioskId ? c.query("UPDATE laboratories SET kiosk_id = NULL WHERE kiosk_id = $1 AND id IS DISTINCT FROM $2::uuid", [kioskId, exceptLab]) : null;

  return {
    /** What a student's GPS pre-check needs: where the lab is and how far is too far. No kiosk_id. */
    async geofences() {
      return (
        await db.query<Pick<Laboratory, "id" | "room_name" | "location_lat" | "location_lng" | "geofence_radius_m">>(
          `SELECT id, room_name, location_lat::float8 AS location_lat, location_lng::float8 AS location_lng, geofence_radius_m::float8 AS geofence_radius_m
           FROM laboratories WHERE is_active ORDER BY room_name`,
        )
      ).rows;
    },

    async list(): Promise<Laboratory[]> {
      return (await db.query<DbLabRow>(`${LIST_SQL} ORDER BY l.room_name`)).rows.map(withPresence);
    },

    async create(input: LaboratoryInput): Promise<Result<Laboratory, Failure>> {
      try {
        return await tx(db, async (c) => {
          await takeKiosk(c, input.kiosk_id, null);
          const { rows } = await c.query<{ id: string }>(
            `INSERT INTO laboratories (kiosk_id, room_name, location_lat, location_lng, geofence_radius_m, is_active)
             VALUES ($1, $2, $3, $4, COALESCE($5, 50), COALESCE($6, TRUE)) RETURNING id`,
            [input.kiosk_id ?? null, input.room_name.trim(), input.location_lat, input.location_lng, input.geofence_radius_m ?? null, input.is_active ?? null],
          );
          return ok((await get(rows[0].id, c))!);
        });
      } catch (err) {
        return dbFailure(err);
      }
    },

    async update(id: string, patch: LaboratoryPatch): Promise<Result<Laboratory, Failure>> {
      const sets: string[] = [];
      const params: unknown[] = [];
      for (const col of EDITABLE) {
        if (patch[col] !== undefined) sets.push(`${col} = $${params.push(col === "room_name" ? (patch[col] as string).trim() : patch[col])}`);
      }
      try {
        return await tx(db, async (c) => {
          if (sets.length) {
            // Lock first: tx() commits a failure Result, so a missing lab must not have taken the kiosk from another one.
            const exists = await c.query("SELECT 1 FROM laboratories WHERE id = $1 FOR UPDATE", [id]);
            if (!exists.rowCount) return fail("NOT_FOUND", "laboratory not found");
            await takeKiosk(c, patch.kiosk_id, id);
            await c.query(`UPDATE laboratories SET ${sets.join(", ")} WHERE id = $${params.push(id)}`, params);
          }
          const lab = await get(id, c);
          return lab ? ok(lab) : fail("NOT_FOUND", "laboratory not found");
        });
      } catch (err) {
        return dbFailure(err);
      }
    },

    /** Workstations cascade with the lab, so schedules and attendance history are checked first. */
    async remove(id: string): Promise<Result<null, Failure>> {
      return tx(db, async (c) => {
        const lab = await c.query("SELECT 1 FROM laboratories WHERE id = $1 FOR UPDATE", [id]);
        if (!lab.rowCount) return fail("NOT_FOUND", "laboratory not found");
        const schedules = await c.query("SELECT 1 FROM class_schedules WHERE lab_id = $1 LIMIT 1", [id]);
        if (schedules.rowCount) return fail("LAB_HAS_SCHEDULES", "laboratory has class schedules; delete them or deactivate the lab instead");
        const history = await c.query("SELECT 1 FROM attendance_sessions s JOIN workstations w ON w.id = s.workstation_id WHERE w.lab_id = $1 LIMIT 1", [id]);
        if (history.rowCount) return fail("HAS_HISTORY", "laboratory has attendance history; deactivate it instead");
        await c.query("DELETE FROM laboratories WHERE id = $1", [id]);
        return ok(null);
      });
    },
  };
}
