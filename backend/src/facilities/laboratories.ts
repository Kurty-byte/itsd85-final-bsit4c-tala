import { parse } from "csv-parse/sync";
import { recordAudit } from "../audit/record.js";
import type { Conn, Db } from "../db/pool.js";
import { isUniqueViolation, tx } from "../db/tx.js";
import { MAX_IMPORT_ROWS } from "../identity/csv-import.js";
import type { ImportError } from "../identity/types.js";
import { normalizeHeader } from "../shared/csv-headers.js";
import type { KioskPresence } from "../shared/kiosk-presence.js";
import type { Principal } from "../shared/principal.js";
import { fail, ok, type Failure, type Result } from "../shared/result.js";
import type { Laboratory, LaboratoryInput, LaboratoryPatch } from "./types.js";

// Last tap seen from the kiosk assigned to the lab. QR_CLAIM and REMOTE_TIMEOUT rows come from phones, so they do not count.
const LIST_SQL = `SELECT l.id, l.kiosk_id, k.name AS kiosk_name, l.room_name,
  l.location_lat::float8 AS location_lat, l.location_lng::float8 AS location_lng,
  l.geofence_radius_m::float8 AS geofence_radius_m, l.is_active, seen.at AS kiosk_last_seen_at
  FROM laboratories l
  LEFT JOIN kiosks k ON k.kiosk_id = l.kiosk_id
  LEFT JOIN LATERAL (
    SELECT max(ingested_at) AS at FROM telemetry_logs WHERE kiosk_id = l.kiosk_id AND event_type IN ('LIVE_TAP', 'OFFLINE_BATCH')
  ) seen ON true`;

const EDITABLE = ["kiosk_id", "room_name", "location_lat", "location_lng", "geofence_radius_m", "is_active"] as const;
const KIOSK_ID_RE = /^[A-Za-z0-9_-]{1,50}$/;

const LAB_HEADER_ALIASES: Record<string, string> = {
  room: "room_name",
  lat: "location_lat",
  latitude: "location_lat",
  lng: "location_lng",
  lon: "location_lng",
  longitude: "location_lng",
  geofence_radius: "geofence_radius_m",
  geofence_radius_m: "geofence_radius_m",
  radius: "geofence_radius_m",
  kiosk: "kiosk_id",
  active: "is_active",
};

/** Expected constraint failures become results; anything else is a real error. */
const dbFailure = (err: unknown) => {
  if (isUniqueViolation(err)) {
    const constraint = (err as { constraint?: string }).constraint ?? "";
    if (constraint === "idx_laboratories_room_name") return fail("ROOM_NAME_TAKEN", "room_name already exists");
    return fail("KIOSK_TAKEN", "kiosk_id already used by another laboratory");
  }
  if ((err as { code?: string }).code === "23514") return fail("VALIDATION_ERROR", "geofence_radius_m must be between 30 and 150");
  throw err;
};

type DbLabRow = Omit<Laboratory, "kiosk_online" | "kiosk_offline_queue_count">;

const parseBool = (raw: string | undefined, defaultVal: boolean): boolean | null => {
  const s = (raw ?? "").trim().toLowerCase();
  if (!s) return defaultVal;
  if (["true", "1", "yes", "y"].includes(s)) return true;
  if (["false", "0", "no", "n"].includes(s)) return false;
  return null;
};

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

  /** Ensures a kiosk row exists in `kiosks` before linking `laboratories.kiosk_id`. */
  const ensureKiosk = async (c: Conn, kioskId: string | null | undefined, kioskName?: string) => {
    if (!kioskId) return;
    const name = kioskName?.trim() || kioskId;
    await c.query(
      `INSERT INTO kiosks (kiosk_id, name) VALUES ($1, $2)
       ON CONFLICT (kiosk_id) DO UPDATE SET name = CASE WHEN $3::text IS NOT NULL THEN EXCLUDED.name ELSE kiosks.name END,
         updated_at = CASE WHEN $3::text IS NOT NULL THEN NOW() ELSE kiosks.updated_at END`,
      [kioskId, name, kioskName?.trim() ? name : null],
    );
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

    async getById(id: string): Promise<Result<Laboratory, Failure>> {
      const lab = await get(id);
      return lab ? ok(lab) : fail("NOT_FOUND", "laboratory not found");
    },

    async create(who: Principal, input: LaboratoryInput): Promise<Result<Laboratory, Failure>> {
      try {
        return await tx(db, async (c) => {
          await ensureKiosk(c, input.kiosk_id, input.kiosk_name);
          await takeKiosk(c, input.kiosk_id, null);
          const { rows } = await c.query<{ id: string }>(
            `INSERT INTO laboratories (kiosk_id, room_name, location_lat, location_lng, geofence_radius_m, is_active)
             VALUES ($1, $2, $3, $4, COALESCE($5, 50), COALESCE($6, TRUE)) RETURNING id`,
            [input.kiosk_id ?? null, input.room_name.trim(), input.location_lat, input.location_lng, input.geofence_radius_m ?? null, input.is_active ?? null],
          );
          const created = (await get(rows[0].id, c))!;
          await recordAudit(c, who, {
            action: "LAB_CREATED",
            target_type: "laboratory",
            target_id: created.id,
            target_label: created.room_name,
            details: {
              after: {
                room_name: created.room_name,
                kiosk_id: created.kiosk_id,
                geofence_radius_m: created.geofence_radius_m,
                is_active: created.is_active,
              },
            },
          });
          return ok(created);
        });
      } catch (err) {
        return dbFailure(err);
      }
    },

    async update(who: Principal, id: string, patch: LaboratoryPatch): Promise<Result<Laboratory, Failure>> {
      const sets: string[] = [];
      const params: unknown[] = [];
      for (const col of EDITABLE) {
        if (patch[col] !== undefined) sets.push(`${col} = $${params.push(col === "room_name" ? (patch[col] as string).trim() : patch[col])}`);
      }
      try {
        return await tx(db, async (c) => {
          if (sets.length || patch.kiosk_name !== undefined) {
            // Lock first: tx() commits a failure Result, so a missing lab must not have taken the kiosk from another one.
            const exists = await c.query<{ kiosk_id: string | null }>("SELECT kiosk_id FROM laboratories WHERE id = $1 FOR UPDATE", [id]);
            if (!exists.rowCount) return fail("NOT_FOUND", "laboratory not found");
            const prev = (await get(id, c))!;
            const effectiveKiosk = patch.kiosk_id !== undefined ? patch.kiosk_id : exists.rows[0].kiosk_id;
            await ensureKiosk(c, effectiveKiosk, patch.kiosk_name);
            await takeKiosk(c, patch.kiosk_id, id);
            if (sets.length) await c.query(`UPDATE laboratories SET ${sets.join(", ")} WHERE id = $${params.push(id)}`, params);
            const after = (await get(id, c))!;
            const beforeObj: Record<string, unknown> = {};
            const afterObj: Record<string, unknown> = {};
            for (const col of EDITABLE) {
              if (patch[col] !== undefined && prev[col] !== after[col]) {
                beforeObj[col] = prev[col];
                afterObj[col] = after[col];
              }
            }
            if (patch.kiosk_name !== undefined && prev.kiosk_name !== after.kiosk_name) {
              beforeObj.kiosk_name = prev.kiosk_name;
              afterObj.kiosk_name = after.kiosk_name;
            }
            await recordAudit(c, who, {
              action: "LAB_UPDATED",
              target_type: "laboratory",
              target_id: id,
              target_label: after.room_name,
              details: { before: beforeObj, after: afterObj },
            });
            return ok(after);
          }
          const lab = await get(id, c);
          return lab ? ok(lab) : fail("NOT_FOUND", "laboratory not found");
        });
      } catch (err) {
        return dbFailure(err);
      }
    },

    /** Workstations cascade with the lab, so schedules and attendance history are checked first. */
    async remove(who: Principal, id: string): Promise<Result<null, Failure>> {
      return tx(db, async (c) => {
        const lab = (await c.query<{ room_name: string }>("SELECT room_name FROM laboratories WHERE id = $1 FOR UPDATE", [id])).rows[0];
        if (!lab) return fail("NOT_FOUND", "laboratory not found");
        const schedules = await c.query("SELECT 1 FROM class_schedules WHERE lab_id = $1 LIMIT 1", [id]);
        if (schedules.rowCount) return fail("LAB_HAS_SCHEDULES", "laboratory has class schedules; delete them or deactivate the lab instead");
        const history = await c.query("SELECT 1 FROM attendance_sessions s JOIN workstations w ON w.id = s.workstation_id WHERE w.lab_id = $1 LIMIT 1", [id]);
        if (history.rowCount) return fail("HAS_HISTORY", "laboratory has attendance history; deactivate it instead");
        const requests = await c.query("SELECT 1 FROM room_use_requests WHERE lab_id = $1 LIMIT 1", [id]);
        if (requests.rowCount) return fail("HAS_HISTORY", "laboratory has room use request history; deactivate it instead");
        await c.query("DELETE FROM laboratories WHERE id = $1", [id]);
        await recordAudit(c, who, {
          action: "LAB_DELETED",
          target_type: "laboratory",
          target_id: id,
          target_label: lab.room_name,
        });
        return ok(null);
      });
    },

    /** All-or-nothing CSV import for laboratories. */
    async importCsv(who: Principal, csv: string): Promise<{ ok: true; created: Laboratory[] } | { ok: false; errors: ImportError[] }> {
      let records: Record<string, string>[];
      try {
        records = parse(csv, {
          columns: (h: string[]) => h.map((x) => normalizeHeader(x, LAB_HEADER_ALIASES)),
          skip_empty_lines: true,
          trim: true,
          bom: true,
        });
      } catch (err) {
        return { ok: false, errors: [{ row: 1, field: "file", message: `cannot parse CSV: ${(err as Error).message}` }] };
      }
      const header = records[0] ? Object.keys(records[0]) : [];
      const missing = ["room_name", "location_lat", "location_lng"].filter((c) => records.length && !header.includes(c));
      if (missing.length) return { ok: false, errors: [{ row: 1, field: "header", message: `missing column: ${missing.join(", ")}` }] };
      if (!records.length) return { ok: false, errors: [{ row: 1, field: "file", message: "no data rows" }] };
      if (records.length > MAX_IMPORT_ROWS) return { ok: false, errors: [{ row: 1, field: "file", message: `at most ${MAX_IMPORT_ROWS} rows per import` }] };

      const errors: ImportError[] = [];
      const rows = records.map((r, i) => {
        const row = i + 2;
        const err = (field: string, message: string) => errors.push({ row, field, message });
        const room_name = (r.room_name ?? "").trim();
        const latRaw = (r.location_lat ?? "").trim();
        const lngRaw = (r.location_lng ?? "").trim();
        const radRaw = (r.geofence_radius_m ?? "").trim();
        const kiosk_id = (r.kiosk_id ?? "").trim() || null;
        const kiosk_name = (r.kiosk_name ?? "").trim() || null;
        const is_active = parseBool(r.is_active, true);

        const lat = Number(latRaw);
        const lng = Number(lngRaw);
        const radius = radRaw ? Number(radRaw) : 50;

        if (!room_name || room_name.length > 100) err("room_name", "required, at most 100 characters");
        if (!latRaw || !Number.isFinite(lat) || Math.abs(lat) > 90) err("location_lat", "required, between -90 and 90");
        if (!lngRaw || !Number.isFinite(lng) || Math.abs(lng) > 180) err("location_lng", "required, between -180 and 180");
        if (radRaw && (!Number.isFinite(radius) || radius < 30 || radius > 150)) err("geofence_radius_m", "must be between 30 and 150");
        if (kiosk_id && !KIOSK_ID_RE.test(kiosk_id)) err("kiosk_id", "must be 1–50 characters of A–Z, a–z, 0–9, _ or -");
        if (kiosk_name && kiosk_name.length > 100) err("kiosk_name", "at most 100 characters");
        if (is_active === null) err("is_active", "must be true or false");

        return { row, room_name, lat, lng, radius, kiosk_id, kiosk_name, is_active: is_active ?? true };
      });

      const seenRooms = new Map<string, number>();
      const seenKiosks = new Map<string, number>();
      for (const r of rows) {
        const roomKey = r.room_name.toLowerCase();
        if (roomKey) {
          const prev = seenRooms.get(roomKey);
          if (prev) errors.push({ row: r.row, field: "room_name", message: `duplicate of row ${prev} in this file` });
          else seenRooms.set(roomKey, r.row);
        }
        if (r.kiosk_id) {
          const prev = seenKiosks.get(r.kiosk_id);
          if (prev) errors.push({ row: r.row, field: "kiosk_id", message: `duplicate of row ${prev} in this file` });
          else seenKiosks.set(r.kiosk_id, r.row);
        }
      }

      const existing = await db.query<{ room: string; kiosk_id: string | null }>(
        "SELECT lower(room_name) AS room, kiosk_id FROM laboratories WHERE lower(room_name) = ANY($1) OR kiosk_id = ANY($2)",
        [rows.map((r) => r.room_name.toLowerCase()), rows.map((r) => r.kiosk_id).filter(Boolean)],
      );
      const takenRooms = new Set(existing.rows.map((x) => x.room));
      const takenKiosks = new Set(existing.rows.map((x) => x.kiosk_id).filter(Boolean));
      for (const r of rows) {
        if (takenRooms.has(r.room_name.toLowerCase())) errors.push({ row: r.row, field: "room_name", message: "room_name already exists" });
        if (r.kiosk_id && takenKiosks.has(r.kiosk_id)) errors.push({ row: r.row, field: "kiosk_id", message: "kiosk_id already assigned to another laboratory" });
      }
      if (errors.length) return { ok: false, errors: errors.sort((a, b) => a.row - b.row) };

      try {
        const createdIds = await tx(db, async (c) => {
          const ids: string[] = [];
          for (const r of rows) {
            if (r.kiosk_id) await ensureKiosk(c, r.kiosk_id, r.kiosk_name ?? undefined);
            const { rows: ins } = await c.query<{ id: string }>(
              `INSERT INTO laboratories (kiosk_id, room_name, location_lat, location_lng, geofence_radius_m, is_active)
               VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
              [r.kiosk_id, r.room_name, r.lat, r.lng, r.radius, r.is_active],
            );
            ids.push(ins[0].id);
          }
          await recordAudit(c, who, { action: "LABS_IMPORTED", details: { count: ids.length } });
          return ids;
        });
        const fetched = (await db.query<DbLabRow>(`${LIST_SQL} WHERE l.id = ANY($1::uuid[])`, [createdIds])).rows;
        const byId = new Map(fetched.map((row) => [row.id, withPresence(row)]));
        return { ok: true, created: createdIds.map((id) => byId.get(id)).filter((x): x is Laboratory => Boolean(x)) };
      } catch (err) {
        if (isUniqueViolation(err)) {
          return { ok: false, errors: [{ row: 1, field: "file", message: "a value conflicts with a laboratory created meanwhile; retry" }] };
        }
        throw err;
      }
    },
  };
}
