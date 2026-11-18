import type { Db } from "../db/pool.js";
import { isUniqueViolation } from "../db/tx.js";
import { fail, ok, type Failure, type Result } from "../shared/result.js";
import type { Laboratory, LaboratoryPatch } from "./types.js";

const COLUMNS = "id, kiosk_id, room_name, location_lat::float8 AS location_lat, location_lng::float8 AS location_lng, geofence_radius_m::float8 AS geofence_radius_m, is_active";

const EDITABLE = ["kiosk_id", "room_name", "location_lat", "location_lng", "geofence_radius_m", "is_active"] as const;

export function createLaboratories(db: Db) {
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
      return (await db.query<Laboratory>(`SELECT ${COLUMNS} FROM laboratories ORDER BY room_name`)).rows;
    },

    async update(id: string, patch: LaboratoryPatch): Promise<Result<Laboratory, Failure>> {
      const sets: string[] = [];
      const params: unknown[] = [];
      for (const col of EDITABLE) {
        if (patch[col] !== undefined) sets.push(`${col} = $${params.push(patch[col])}`);
      }
      if (!sets.length) {
        const cur = await db.query<Laboratory>(`SELECT ${COLUMNS} FROM laboratories WHERE id = $1`, [id]);
        return cur.rows[0] ? ok(cur.rows[0]) : fail("NOT_FOUND", "laboratory not found");
      }
      try {
        const { rows } = await db.query<Laboratory>(`UPDATE laboratories SET ${sets.join(", ")} WHERE id = $${params.push(id)} RETURNING ${COLUMNS}`, params);
        return rows[0] ? ok(rows[0]) : fail("NOT_FOUND", "laboratory not found");
      } catch (err) {
        if (isUniqueViolation(err)) return fail("KIOSK_TAKEN", "kiosk_id already used by another laboratory");
        if ((err as { code?: string }).code === "23514") return fail("VALIDATION_ERROR", "geofence_radius_m must be between 30 and 50");
        throw err;
      }
    },
  };
}
