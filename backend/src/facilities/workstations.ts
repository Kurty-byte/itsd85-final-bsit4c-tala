import { randomBytes } from "node:crypto";
import type { Db } from "../db/pool.js";
import { isUniqueViolation, tx } from "../db/tx.js";
import type { Events } from "../shared/events.js";
import type { Principal } from "../shared/principal.js";
import { fail, ok, type Failure, type Result } from "../shared/result.js";
import type { Workstation, WorkstationPatch } from "./types.js";

const newToken = () => randomBytes(32).toString("base64url");

const publicShape = (w: Workstation & { qr_token: string }, includeQr: boolean): Workstation => {
  const { qr_token, ...rest } = w;
  return includeQr ? { ...rest, qr_token } : rest;
};

export function createWorkstations({ db, events }: { db: Db; events: Events }) {
  const announce = (w: Workstation, extra?: { qr_rotated?: boolean }) =>
    events.emit({
      event: "WORKSTATION_UPDATED",
      payload: { id: w.id, lab_id: w.lab_id, pc_number: w.pc_number, status: w.status, ...(extra?.qr_rotated ? { qr_rotated: true } : {}) },
    });

  return {
    async list(f: { lab_id?: string; status?: string; principal: Principal; limit: number; offset: number }) {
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

      let allowedLabs: Set<string> | null = null;
      if (f.principal.role === "INSTRUCTOR") {
        const labs = await db.query<{ lab_id: string }>(
          `SELECT DISTINCT cs.lab_id
           FROM class_schedules cs
           JOIN semesters sem ON sem.id = cs.semester_id
           WHERE cs.instructor_id = $1 AND sem.is_active = TRUE`,
          [f.principal.id],
        );
        allowedLabs = new Set(labs.rows.map((r) => r.lab_id));
      }

      const includeFor = (labId: string) =>
        f.principal.role === "CUSTODIAN" || (f.principal.role === "INSTRUCTOR" && Boolean(allowedLabs?.has(labId)));

      return { items: rows.rows.map((r) => publicShape(r, includeFor(r.lab_id))), total: total.rows[0].n };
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
        if (result.ok) announce(result.value, { qr_rotated: Boolean(patch.regenerate_qr) });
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

    async bulkRotateQr(input: { lab_id: string; workstation_ids?: string[] }): Promise<Result<{ items: Workstation[]; rotated: number }, Failure>> {
      const result = await tx(db, async (c) => {
        const lab = await c.query("SELECT 1 FROM laboratories WHERE id = $1", [input.lab_id]);
        if (!lab.rowCount) return fail("NOT_FOUND", "laboratory not found");

        let targetIds: string[];
        if (input.workstation_ids !== undefined) {
          const uniqueIds = [...new Set(input.workstation_ids)];
          const found = await c.query<{ id: string }>(
            "SELECT id FROM workstations WHERE lab_id = $1 AND id = ANY($2::uuid[]) ORDER BY id FOR UPDATE",
            [input.lab_id, uniqueIds],
          );
          if (found.rows.length !== uniqueIds.length) {
            return fail("NOT_FOUND", "one or more workstations not found in this laboratory");
          }
          targetIds = found.rows.map((r) => r.id);
        } else {
          const found = await c.query<{ id: string }>(
            "SELECT id FROM workstations WHERE lab_id = $1 ORDER BY id FOR UPDATE",
            [input.lab_id],
          );
          targetIds = found.rows.map((r) => r.id);
        }

        if (targetIds.length === 0) return ok({ items: [] as Workstation[], rotated: 0 });

        const tokens = targetIds.map(() => newToken());
        const { rows } = await c.query<Workstation & { qr_token: string }>(
          `UPDATE workstations w
           SET qr_token = v.token
           FROM unnest($1::uuid[], $2::text[]) AS v(id, token)
           WHERE w.id = v.id
           RETURNING w.id, w.lab_id, w.pc_number, w.status, w.qr_token`,
          [targetIds, tokens],
        );
        const items = rows.sort((a, b) => a.pc_number - b.pc_number).map((r) => publicShape(r, true));
        return ok({ items, rotated: items.length });
      });
      if (result.ok) {
        for (const w of result.value.items) announce(w, { qr_rotated: true });
      }
      return result;
    },
  };
}
