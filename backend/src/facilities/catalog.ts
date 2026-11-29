import { parse } from "csv-parse/sync";
import { recordAudit } from "../audit/record.js";
import type { AuditAction, AuditTargetType } from "../audit/types.js";
import { bulk } from "../db/bulk.js";
import { orderBy } from "../db/order.js";
import type { Conn, Db } from "../db/pool.js";
import { isUniqueViolation, tx } from "../db/tx.js";
import { MAX_IMPORT_ROWS } from "../identity/csv-import.js";
import type { ImportError } from "../identity/types.js";
import { normalizeHeader } from "../shared/csv-headers.js";
import type { Principal } from "../shared/principal.js";
import { fail, ok, type Failure, type Result } from "../shared/result.js";
import type { RosterStudent, Section, Subject } from "./types.js";

type Import<T> = { ok: true; created: T[] } | { ok: false; errors: ImportError[] };
type Field = { name: string; column: string; max: number }; // `name` is the key in the record, `column` the DB column

const CATALOG_HEADER_ALIASES: Record<string, string> = {
  subject_code: "code",
  subject_title: "title",
  section_name: "name",
};

/**
 * Subjects and sections are the same shape: a unique (case-insensitive) first field plus optional extras.
 * `key` is the unique field, `fields` lists every editable field in the order of the INSERT.
 */
function createCatalog<T extends { id: string }>(
  db: Db,
  cfg: {
    table: string;
    target: Extract<AuditTargetType, "subject" | "section">;
    actions: { created: AuditAction; updated: AuditAction; deleted: AuditAction; imported: AuditAction };
    takenCode: string;
    label: string;
    fields: Field[];
    search: string[];
  },
) {
  const { table, target, actions, takenCode, label, fields, search } = cfg;
  const key = fields[0];
  const cols = fields.map((f) => f.column).join(", ");
  const fk = table === "subjects" ? "subject_id" : "section_id";
  const activeCountExpr = `(SELECT count(*)::int FROM class_schedules cs JOIN semesters sem ON sem.id = cs.semester_id WHERE cs.${fk} = t.id AND sem.is_active = TRUE)`;
  const totalCountExpr = `(SELECT count(*)::int FROM class_schedules cs WHERE cs.${fk} = t.id)`;
  const studentCountExpr = table === "sections" ? ", (SELECT count(*)::int FROM section_members sm WHERE sm.section_id = t.id) AS student_count" : "";
  const SELECT = `SELECT t.id, ${fields.map((f) => `t.${f.column} AS ${f.name}`).join(", ")},
    ${activeCountExpr} AS schedule_count, ${totalCountExpr} AS total_schedule_count${studentCountExpr}
    FROM ${table} t`;
  const taken = () => fail(takenCode, `${label} ${key.name} already exists`);
  const get = async (id: string, conn: Conn = db) => (await conn.query<T>(`${SELECT} WHERE t.id = $1`, [id])).rows[0] ?? null;
  const labelOf = (row: T) => String((row as Record<string, unknown>)[key.name] ?? "");
  const SORT: Record<string, string> = {
    ...Object.fromEntries(fields.map((f) => [f.name, `lower(t.${f.column})`])),
    schedule_count: activeCountExpr,
  };
  const order = (sort?: string, dir?: "asc" | "desc") => orderBy(SORT, sort, dir, `lower(t.${key.column}), t.id`, "t.id");
  const clean = (v: unknown) => (typeof v === "string" ? v.trim() : "");

  async function removeIn(conn: Conn, who: Principal, id: string): Promise<Result<null, Failure>> {
    try {
      const prev = await get(id, conn);
      if (!prev) return fail("NOT_FOUND", `${label} not found`);
      const used = await conn.query<{ n: number }>(`SELECT count(*)::int AS n FROM class_schedules WHERE ${fk} = $1`, [id]);
      if (used.rows[0].n) return fail("IN_USE", `used by ${used.rows[0].n} schedule(s); edit or delete them first`);
      if (table === "sections") {
        const bound = await conn.query<{ n: number }>("SELECT count(*)::int AS n FROM section_members WHERE section_id = $1", [id]);
        if (bound.rows[0].n) return fail("IN_USE", `has ${bound.rows[0].n} bound student(s); unbind them first`);
      }
      const r = await conn.query(`DELETE FROM ${table} WHERE id = $1`, [id]);
      if (!r.rowCount) return fail("NOT_FOUND", `${label} not found`);
      await recordAudit(conn, who, {
        action: actions.deleted,
        target_type: target,
        target_id: id,
        target_label: labelOf(prev),
      });
      return ok(null);
    } catch (err) {
      if ((err as { code?: string }).code === "23503") return fail("IN_USE", `in use by a schedule or bound student`);
      throw err;
    }
  }

  return {
    async getById(id: string): Promise<Result<T, Failure>> {
      const row = await get(id);
      return row ? ok(row) : fail("NOT_FOUND", `${label} not found`);
    },

    async list(f: { q?: string; sort?: string; order?: "asc" | "desc"; limit: number; offset: number }) {
      const params: unknown[] = [];
      const q = f.q?.trim();
      const where = q ? `WHERE ${search.map((c) => `t.${c} ILIKE $1`).join(" OR ")}` : "";
      if (q) params.push(`%${q.replace(/[\\%_]/g, "\\$&")}%`);
      const items = await db.query<T>(`${SELECT} ${where} ${order(f.sort, f.order)} LIMIT $${params.length + 1} OFFSET $${params.length + 2}`, [...params, f.limit, f.offset]);
      const total = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${table} t ${where}`, params);
      return { items: items.rows, total: total.rows[0].n };
    },

    async create(who: Principal, input: Record<string, string>): Promise<Result<T, Failure>> {
      const values = fields.map((f) => clean(input[f.name]));
      const bad = fields.find((f, i) => !values[i] || values[i].length > f.max);
      if (bad) return fail("VALIDATION_ERROR", `${bad.name} is required, at most ${bad.max} characters`);
      try {
        return await tx(db, async (c) => {
          const r = await c.query<{ id: string }>(`INSERT INTO ${table} (${cols}) VALUES (${fields.map((_, i) => `$${i + 1}`).join(", ")}) RETURNING id`, values);
          const created = (await get(r.rows[0].id, c))!;
          const afterObj = Object.fromEntries(fields.map((f, i) => [f.name, values[i]]));
          await recordAudit(c, who, {
            action: actions.created,
            target_type: target,
            target_id: created.id,
            target_label: labelOf(created),
            details: { after: afterObj },
          });
          return ok(created);
        });
      } catch (err) {
        if (isUniqueViolation(err)) return taken();
        throw err;
      }
    },

    async update(who: Principal, id: string, patch: Record<string, string | undefined>): Promise<Result<T, Failure>> {
      const sets: string[] = [];
      const params: unknown[] = [];
      for (const f of fields) {
        if (patch[f.name] === undefined) continue;
        const v = clean(patch[f.name]);
        if (!v || v.length > f.max) return fail("VALIDATION_ERROR", `${f.name} is required, at most ${f.max} characters`);
        sets.push(`${f.column} = $${params.push(v)}`);
      }
      try {
        return await tx(db, async (c) => {
          const prev = await get(id, c);
          if (!prev) return fail("NOT_FOUND", `${label} not found`);
          if (!sets.length) return ok(prev);
          await c.query(`UPDATE ${table} SET ${sets.join(", ")} WHERE id = $${params.push(id)}`, params);
          const after = (await get(id, c))!;
          const beforeObj: Record<string, unknown> = {};
          const afterObj: Record<string, unknown> = {};
          for (const f of fields) {
            const pVal = (prev as Record<string, unknown>)[f.name];
            const aVal = (after as Record<string, unknown>)[f.name];
            if (pVal !== aVal) { beforeObj[f.name] = pVal; afterObj[f.name] = aVal; }
          }
          await recordAudit(c, who, {
            action: actions.updated,
            target_type: target,
            target_id: id,
            target_label: labelOf(after),
            details: { before: beforeObj, after: afterObj },
          });
          return ok(after);
        });
      } catch (err) {
        if (isUniqueViolation(err)) return taken();
        throw err;
      }
    },

    remove: (who: Principal, id: string) => tx(db, (c) => removeIn(c, who, id)),

    /** All-or-nothing delete of several rows; one in-use row rejects the whole batch. */
    bulkRemove: (who: Principal, ids: string[]) => bulk(db, ids, (c, id) => removeIn(c, who, id)),

    /** All-or-nothing CSV import; `row` in errors is the file line, header = row 1. */
    async import(who: Principal, csv: string): Promise<Import<T>> {
      let records: Record<string, string>[];
      try {
        records = parse(csv, {
          columns: (h: string[]) => h.map((x) => normalizeHeader(x, CATALOG_HEADER_ALIASES)),
          skip_empty_lines: true,
          trim: true,
          bom: true,
        });
      } catch (err) {
        return { ok: false, errors: [{ row: 1, field: "file", message: `cannot parse CSV: ${(err as Error).message}` }] };
      }
      const header = records[0] ? Object.keys(records[0]) : [];
      const missing = fields.map((f) => f.name).filter((c) => records.length && !header.includes(c));
      if (missing.length) return { ok: false, errors: [{ row: 1, field: "header", message: `missing column: ${missing.join(", ")}` }] };
      if (!records.length) return { ok: false, errors: [{ row: 1, field: "file", message: "no data rows" }] };
      if (records.length > MAX_IMPORT_ROWS) return { ok: false, errors: [{ row: 1, field: "file", message: `at most ${MAX_IMPORT_ROWS} rows per import` }] };

      const errors: ImportError[] = [];
      const rows = records.map((r, i) => {
        const values = fields.map((f) => {
          const v = r[f.name] ?? "";
          if (!v || v.length > f.max) errors.push({ row: i + 2, field: f.name, message: `required, at most ${f.max} characters` });
          return v;
        });
        return { row: i + 2, values };
      });
      const seen = new Map<string, number>();
      for (const r of rows) {
        const k = r.values[0].toLowerCase();
        if (!k) continue;
        const first = seen.get(k);
        if (first) errors.push({ row: r.row, field: key.name, message: `duplicate of row ${first} in this file` });
        else seen.set(k, r.row);
      }
      const existing = await db.query<{ k: string }>(`SELECT lower(${key.column}) AS k FROM ${table} WHERE lower(${key.column}) = ANY($1)`, [rows.map((r) => r.values[0].toLowerCase())]);
      const have = new Set(existing.rows.map((r) => r.k));
      for (const r of rows) if (have.has(r.values[0].toLowerCase())) errors.push({ row: r.row, field: key.name, message: "already exists" });
      if (errors.length) return { ok: false, errors: errors.sort((a, b) => a.row - b.row) };

      try {
        const created = await tx(db, async (c) => {
          const out: T[] = [];
          for (const r of rows) {
            const ins = await c.query<{ id: string }>(`INSERT INTO ${table} (${cols}) VALUES (${fields.map((_, i) => `$${i + 1}`).join(", ")}) RETURNING id`, r.values);
            out.push({ id: ins.rows[0].id } as T);
          }
          await recordAudit(c, who, { action: actions.imported, details: { count: out.length } });
          return out;
        });
        const createdIds = created.map((c) => c.id);
        const fetched = (await db.query<T>(`${SELECT} WHERE t.id = ANY($1::uuid[])`, [createdIds])).rows;
        const byId = new Map(fetched.map((row) => [row.id, row]));
        return { ok: true, created: createdIds.map((id) => byId.get(id)!) };
      } catch (err) {
        if (isUniqueViolation(err)) return { ok: false, errors: [{ row: 1, field: "file", message: "a value conflicts with one created meanwhile; retry" }] };
        throw err;
      }
    },
  };
}

export const createSubjects = (db: Db) =>
  createCatalog<Subject>(db, {
    table: "subjects",
    target: "subject",
    actions: { created: "SUBJECT_CREATED", updated: "SUBJECT_UPDATED", deleted: "SUBJECT_DELETED", imported: "SUBJECTS_IMPORTED" },
    takenCode: "SUBJECT_TAKEN",
    label: "subject",
    fields: [{ name: "code", column: "code", max: 50 }, { name: "title", column: "title", max: 150 }],
    search: ["code", "title"],
  });

export const createSections = (db: Db) => {
  const base = createCatalog<Section>(db, {
    table: "sections",
    target: "section",
    actions: { created: "SECTION_CREATED", updated: "SECTION_UPDATED", deleted: "SECTION_DELETED", imported: "SECTIONS_IMPORTED" },
    takenCode: "SECTION_TAKEN",
    label: "section",
    fields: [{ name: "name", column: "name", max: 50 }],
    search: ["name"],
  });

  const readStudents = async (sectionId: string, conn: Conn = db) =>
    (
      await conn.query<RosterStudent>(
        `SELECT u.id, u.f_name, u.m_name, u.l_name, u.suffix, u.full_name, u.student_id, u.email
         FROM section_members sm JOIN users u ON u.id = sm.user_id
         WHERE sm.section_id = $1
         ORDER BY lower(u.l_name), lower(u.f_name), lower(coalesce(u.m_name, '')), u.id`,
        [sectionId],
      )
    ).rows;

  return {
    ...base,

    async listStudents(sectionId: string): Promise<Result<RosterStudent[], Failure>> {
      const exists = await db.query("SELECT 1 FROM sections WHERE id = $1", [sectionId]);
      if (!exists.rowCount) return fail("NOT_FOUND", "section not found");
      return ok(await readStudents(sectionId));
    },

    /** Replaces the students bound to a section (active STUDENT accounts only; empty [] unbinds all). */
    async replaceStudents(who: Principal, sectionId: string, userIds: string[]): Promise<Result<RosterStudent[], Failure>> {
      const ids = [...new Set(userIds)];
      return tx(db, async (c) => {
        const sec = (await c.query<{ name: string }>("SELECT name FROM sections WHERE id = $1 FOR UPDATE", [sectionId])).rows[0];
        if (!sec) return fail("NOT_FOUND", "section not found");
        if (ids.length) {
          const good = await c.query<{ id: string }>("SELECT id FROM users WHERE id = ANY($1::uuid[]) AND role = 'STUDENT' AND is_active", [ids]);
          const goodSet = new Set(good.rows.map((r) => r.id));
          const bad = ids.filter((id) => !goodSet.has(id));
          if (bad.length) return fail("VALIDATION_ERROR", "section bindings accept active students only", { user_ids: bad });
        }
        const prevRows = (await c.query<{ user_id: string }>("SELECT user_id FROM section_members WHERE section_id = $1", [sectionId])).rows;
        const prevSet = new Set(prevRows.map((r) => r.user_id));
        const nextSet = new Set(ids);
        const added = ids.filter((id) => !prevSet.has(id)).sort();
        const removed = [...prevSet].filter((id) => !nextSet.has(id)).sort();

        await c.query("DELETE FROM section_members WHERE section_id = $1", [sectionId]);
        if (ids.length) {
          await c.query("INSERT INTO section_members (section_id, user_id) SELECT $1::uuid, unnest($2::uuid[])", [sectionId, ids]);
        }
        await recordAudit(c, who, {
          action: "SECTION_MEMBERS_REPLACED",
          target_type: "section",
          target_id: sectionId,
          target_label: sec.name,
          details: { added, removed },
        });
        return ok(await readStudents(sectionId, c));
      });
    },
  };
};
