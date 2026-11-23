import { randomBytes } from "node:crypto";
import type { Db } from "../db/pool.js";
import { isUniqueViolation, tx } from "../db/tx.js";
import type { Events } from "../shared/events.js";
import { fail, ok, type Failure, type Result } from "../shared/result.js";
import type { Workstation, WorkstationPatch } from "./types.js";

const newToken = () => randomBytes(32).toString("base64url");

const publicShape = (w: Workstation & { qr_token: string }, includeQr: boolean): Workstation => {
  const { qr_token, ...rest } = w;
  return includeQr ? { ...rest, qr_token } : rest;
};

export function createWorkstations({ db, events }: { db: Db; events: Events }) {
  const announce = (w: Workstation) =>
    events.emit({ event: "WORKSTATION_UPDATED", payload: { id: w.id, lab_id: w.lab_id, pc_number: w.pc_number, status: w.status } });

  return {
    async list(f: { lab_id?: string; status?: string; includeQr: boolean; limit: number; offset: number }) {
      const where: string[] = [];
      const params: unknown[] = [];
      if (f.lab_id) where.push(`lab_id = $${params.push(f.lab_id)}`);
      if (f.status) where.push(`status = $${params.push(f.status)}`);
      const w = where.length ? `WHERE ${where.join(" AND ")}` : "";
      const rows = await db.query<Workstation & { qr_token: string }>(
        `SELECT id, lab_id, pc_number, status, qr_token FROM workstations ${w} ORDER BY lab_id, pc_number LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
        [...params, f.limit, f.offset],
      );
      const total = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM workstations ${w}`, params);
      return { items: rows.rows.map((r) => publicShape(r, f.includeQr)), total: total.rows[0].n };
    },

    async create(input: { lab_id: string; pc_number: number }): Promise<Result<Workstation, Failure>> {
      try {
        const { rows } = await db.query<Workstation & { qr_token: string }>(
          "INSERT INTO workstations (lab_id, pc_number, qr_token) VALUES ($1, $2, $3) RETURNING id, lab_id, pc_number, status, qr_token",
          [input.lab_id, input.pc_number, newToken()],
        );
        announce(rows[0]);
        return ok(publicShape(rows[0], true));
      } catch (err) {
        if (isUniqueViolation(err)) return fail("PC_NUMBER_TAKEN", "pc_number already exists in this laboratory");
        if ((err as { code?: string }).code === "23503") return fail("NOT_FOUND", "laboratory not found");
        throw err;
      }
    },

    async update(id: string, patch: WorkstationPatch): Promise<Result<Workstation, Failure>> {
      try {
        const result = await tx(db, async (c) => {
          const cur = (await c.query<Workstation>("SELECT id, lab_id, pc_number, status FROM workstations WHERE id = $1 FOR UPDATE", [id])).rows[0];
          if (!cur) return fail("NOT_FOUND", "workstation not found");
          // Flipping an OCCUPIED PC by hand would strand the student's session on a PC marked free.
          if (patch.status !== undefined && cur.status === "OCCUPIED") return fail("WORKSTATION_IN_USE", "PC is occupied");
          const sets: string[] = [];
          const params: unknown[] = [];
          if (patch.status !== undefined) sets.push(`status = $${params.push(patch.status)}`);
          if (patch.pc_number !== undefined) sets.push(`pc_number = $${params.push(patch.pc_number)}`);
          if (patch.regenerate_qr) sets.push(`qr_token = $${params.push(newToken())}`);
          if (!sets.length) return ok({ ...cur, qr_token: undefined } as Workstation);
          const { rows } = await c.query<Workstation & { qr_token: string }>(
            `UPDATE workstations SET ${sets.join(", ")} WHERE id = $${params.push(id)} RETURNING id, lab_id, pc_number, status, qr_token`,
            params,
          );
          return ok(publicShape(rows[0], true));
        });
        if (result.ok) announce(result.value);
        return result;
      } catch (err) {
        if (isUniqueViolation(err)) return fail("PC_NUMBER_TAKEN", "pc_number already exists in this laboratory");
        throw err;
      }
    },

    async remove(id: string): Promise<Result<null, Failure>> {
      try {
        const { rows } = await db.query<{ status: string }>("DELETE FROM workstations WHERE id = $1 AND status <> 'OCCUPIED' RETURNING status", [id]);
        if (rows.length) return ok(null);
        const exists = await db.query("SELECT 1 FROM workstations WHERE id = $1", [id]);
        return exists.rowCount ? fail("WORKSTATION_IN_USE", "PC is occupied") : fail("NOT_FOUND", "workstation not found");
      } catch (err) {
        if ((err as { code?: string }).code === "23503") return fail("HAS_HISTORY", "PC has attendance history; set it to MAINTENANCE instead");
        throw err;
      }
    },
  };
}
