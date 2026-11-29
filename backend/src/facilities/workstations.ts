import { randomBytes } from "node:crypto";
import { recordAudit } from "../audit/record.js";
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

  /** Adds PCs start..start+count-1 to one lab, each with its own QR token. All or nothing: any taken number fails the batch. */
  async function createMany(who: Principal, input: { lab_id: string; start: number; count: number }): Promise<Result<{ items: Workstation[] }, Failure>> {
    const numbers = Array.from({ length: input.count }, (_, i) => input.start + i);
    try {
      const result = await tx(db, async (c) => {
        const lab = (await c.query<{ room_name: string }>("SELECT room_name FROM laboratories WHERE id = $1", [input.lab_id])).rows[0];
        if (!lab) return fail("NOT_FOUND", "laboratory not found");
        const taken = (
          await c.query<{ pc_number: number }>("SELECT pc_number FROM workstations WHERE lab_id = $1 AND pc_number = ANY($2::int[]) ORDER BY pc_number", [input.lab_id, numbers])
        ).rows.map((r) => r.pc_number);
        if (taken.length) return fail("PC_NUMBER_TAKEN", `PC number${taken.length > 1 ? "s" : ""} ${taken.join(", ")} already exist${taken.length > 1 ? "" : "s"} in this laboratory`, { taken });
        const { rows } = await c.query<Workstation & { qr_token: string }>(
          `INSERT INTO workstations (lab_id, pc_number, qr_token)
           SELECT $1, n, t FROM unnest($2::int[], $3::text[]) AS v(n, t)
           RETURNING id, lab_id, pc_number, status, qr_token`,
          [input.lab_id, numbers, numbers.map(() => newToken())],
        );
        rows.sort((a, b) => a.pc_number - b.pc_number);
        for (const w of rows) {
          await recordAudit(c, who, {
            action: "WORKSTATION_CREATED",
            target_type: "workstation",
            target_id: w.id,
            target_label: `${lab.room_name} · PC ${w.pc_number}`,
            details: { after: { pc_number: w.pc_number, status: w.status } },
          });
        }
        return ok(rows);
      });
      if (!result.ok) return result;
      result.value.forEach((w) => announce(w));
      return ok({ items: result.value.map((w) => publicShape(w, true)) });
    } catch (err) {
      // A concurrent add can still win the unique index between the check and the insert.
      if (isUniqueViolation(err)) return fail("PC_NUMBER_TAKEN", "one of these PC numbers was just added in this laboratory; refresh and try again");
      throw err;
    }
  }

  return {
    async list(f: { lab_id?: string; status?: string; principal: Principal; limit: number; offset: number }) {
      if (f.principal.role === "ADMIN") return { items: [], total: 0 };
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

    async getById(id: string, principal: Principal): Promise<Result<Workstation, Failure>> {
      if (principal.role === "ADMIN") return fail("FORBIDDEN", "your role cannot do this");
      const row = (await db.query<Workstation & { qr_token: string }>("SELECT id, lab_id, pc_number, status, qr_token FROM workstations WHERE id = $1", [id])).rows[0];
      if (!row) return fail("NOT_FOUND", "workstation not found");
      let includeQr = principal.role === "CUSTODIAN";
      if (principal.role === "INSTRUCTOR") {
        const owns = await db.query(
          `SELECT 1 FROM class_schedules cs JOIN semesters sem ON sem.id = cs.semester_id
           WHERE cs.instructor_id = $1 AND cs.lab_id = $2 AND sem.is_active = TRUE LIMIT 1`,
          [principal.id, row.lab_id],
        );
        includeQr = Boolean(owns.rowCount);
      }
      return ok(publicShape(row, includeQr));
    },

    async create(who: Principal, input: { lab_id: string; pc_number: number }): Promise<Result<Workstation, Failure>> {
      const r = await createMany(who, { lab_id: input.lab_id, start: input.pc_number, count: 1 });
      return r.ok ? ok(r.value.items[0]) : r;
    },

    createMany,

    async update(who: Principal, id: string, patch: WorkstationPatch): Promise<Result<Workstation, Failure>> {
      try {
        const result = await tx(db, async (c) => {
          const cur = (
            await c.query<Workstation & { room_name: string }>(
              "SELECT w.id, w.lab_id, w.pc_number, w.status, l.room_name FROM workstations w JOIN laboratories l ON l.id = w.lab_id WHERE w.id = $1 FOR UPDATE OF w",
              [id],
            )
          ).rows[0];
          if (!cur) return fail("NOT_FOUND", "workstation not found");
          // Flipping an OCCUPIED PC by hand would strand the student's session on a PC marked free.
          if (patch.status !== undefined && cur.status === "OCCUPIED") return fail("WORKSTATION_IN_USE", "PC is occupied");
          const sets: string[] = [];
          const params: unknown[] = [];
          if (patch.status !== undefined) sets.push(`status = $${params.push(patch.status)}`);
          if (patch.pc_number !== undefined) sets.push(`pc_number = $${params.push(patch.pc_number)}`);
          if (patch.regenerate_qr) sets.push(`qr_token = $${params.push(newToken())}`);
          if (!sets.length) return ok({ id: cur.id, lab_id: cur.lab_id, pc_number: cur.pc_number, status: cur.status } as Workstation);
          const { rows } = await c.query<Workstation & { qr_token: string }>(
            `UPDATE workstations SET ${sets.join(", ")} WHERE id = $${params.push(id)} RETURNING id, lab_id, pc_number, status, qr_token`,
            params,
          );
          const after = rows[0];
          const label = `${cur.room_name} · PC ${after.pc_number}`;
          if (patch.regenerate_qr && patch.status === undefined && patch.pc_number === undefined) {
            await recordAudit(c, who, {
              action: "QR_ROTATED",
              target_type: "workstation",
              target_id: id,
              target_label: label,
              details: { rotated: 1 },
            });
          } else {
            const beforeObj: Record<string, unknown> = {};
            const afterObj: Record<string, unknown> = {};
            if (patch.status !== undefined && cur.status !== after.status) { beforeObj.status = cur.status; afterObj.status = after.status; }
            if (patch.pc_number !== undefined && cur.pc_number !== after.pc_number) { beforeObj.pc_number = cur.pc_number; afterObj.pc_number = after.pc_number; }
            await recordAudit(c, who, {
              action: "WORKSTATION_UPDATED",
              target_type: "workstation",
              target_id: id,
              target_label: label,
              details: { before: beforeObj, after: afterObj, ...(patch.regenerate_qr ? { rotated: 1 } : {}) },
            });
          }
          return ok(publicShape(after, true));
        });
        if (result.ok) announce(result.value, { qr_rotated: Boolean(patch.regenerate_qr) });
        return result;
      } catch (err) {
        if (isUniqueViolation(err)) return fail("PC_NUMBER_TAKEN", "pc_number already exists in this laboratory");
        throw err;
      }
    },

    async remove(who: Principal, id: string): Promise<Result<null, Failure>> {
      try {
        return await tx(db, async (c) => {
          const cur = (
            await c.query<{ status: string; pc_number: number; room_name: string }>(
              "SELECT w.status, w.pc_number, l.room_name FROM workstations w JOIN laboratories l ON l.id = w.lab_id WHERE w.id = $1 FOR UPDATE OF w",
              [id],
            )
          ).rows[0];
          if (!cur) return fail("NOT_FOUND", "workstation not found");
          if (cur.status === "OCCUPIED") return fail("WORKSTATION_IN_USE", "PC is occupied");
          await c.query("DELETE FROM workstations WHERE id = $1", [id]);
          await recordAudit(c, who, {
            action: "WORKSTATION_DELETED",
            target_type: "workstation",
            target_id: id,
            target_label: `${cur.room_name} · PC ${cur.pc_number}`,
          });
          return ok(null);
        });
      } catch (err) {
        if ((err as { code?: string }).code === "23503") return fail("HAS_HISTORY", "PC has attendance history; set it to MAINTENANCE instead");
        throw err;
      }
    },

    async bulkRotateQr(who: Principal, input: { lab_id: string; workstation_ids?: string[] }): Promise<Result<{ items: Workstation[]; rotated: number }, Failure>> {
      const result = await tx(db, async (c) => {
        const lab = (await c.query<{ room_name: string }>("SELECT room_name FROM laboratories WHERE id = $1", [input.lab_id])).rows[0];
        if (!lab) return fail("NOT_FOUND", "laboratory not found");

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
        await recordAudit(c, who, {
          action: "QR_ROTATED",
          target_type: "laboratory",
          target_id: input.lab_id,
          target_label: lab.room_name,
          details: { rotated: items.length },
        });
        return ok({ items, rotated: items.length });
      });
      if (result.ok) {
        for (const w of result.value.items) announce(w, { qr_rotated: true });
      }
      return result;
    },
  };
}
