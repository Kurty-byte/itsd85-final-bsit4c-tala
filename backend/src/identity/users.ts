import { parse } from "csv-parse/sync";
import type pg from "pg";
import { bulk } from "../db/bulk.js";
import { orderBy } from "../db/order.js";
import type { Conn, Db } from "../db/pool.js";
import { isUniqueViolation, tx } from "../db/tx.js";
import { normalizeHeader } from "../shared/csv-headers.js";
import { fail, ok, type Failure, type Result } from "../shared/result.js";
import { hashUid, normalizeUid } from "./rfid.js";
import { generateTemporaryPassword, hashPassword } from "./passwords.js";
import type { PublicUser, ResolveStudentsResult, StudentDirectoryEntry, UserInput, UserPatch } from "./types.js";

const SECTIONS_AGG = `
  COALESCE(
    (SELECT json_agg(json_build_object('id', s.id, 'name', s.name) ORDER BY lower(s.name))
     FROM section_members sm JOIN sections s ON s.id = sm.section_id
     WHERE sm.user_id = users.id),
    '[]'::json
  ) AS sections`;

export const USER_COLUMNS = `id, f_name, m_name, l_name, suffix, full_name, email, role, student_id, (rfid_uid_hash IS NOT NULL) AS has_rfid,
  rfid_blocked_at, is_active, must_change_password, created_at, ${SECTIONS_AGG}`;

export const DIRECTORY_COLUMNS = `id, f_name, m_name, l_name, suffix, full_name, student_id, email, ${SECTIONS_AGG}`;

export const NAME_ORDER = "lower(l_name), lower(f_name), lower(coalesce(m_name, ''))";

type R<T> = Promise<Result<T, Failure>>;

interface UserDeps {
  db: Db;
  rfidSecret: string;
}

const UNIQUE_MESSAGES: Record<string, [string, string]> = {
  users_email_key: ["EMAIL_TAKEN", "email already in use"],
  users_student_id_key: ["STUDENT_ID_TAKEN", "student_id already in use"],
  users_rfid_uid_hash_key: ["CARD_TAKEN", "card is already bound to another user"],
};

/** Maps a unique violation on users to a typed 409; rethrows anything else. */
export function mapUserConflict(err: unknown) {
  if (isUniqueViolation(err)) {
    const [code, message] = UNIQUE_MESSAGES[(err as { constraint?: string }).constraint ?? ""] ?? ["CONFLICT", "duplicate value"];
    return fail(code, message);
  }
  throw err;
}

const USER_SORT: Record<string, string> = {
  full_name: "lower(l_name || ', ' || f_name || ' ' || coalesce(m_name, ''))",
  email: "lower(email)",
  student_id: "student_id",
  is_active: "is_active",
};

const optTrim = (v: string | null | undefined) => {
  const s = v?.trim();
  return s ? s : null;
};

const escapeLike = (q: string) => `%${q.replace(/[\\%_]/g, "\\$&")}%`;

const RESOLVE_ALIASES: Record<string, string> = {
  id: "student_id",
  student_no: "student_id",
  student_number: "student_id",
  email_address: "email",
};

export function createUsers({ db, rfidSecret }: UserDeps) {
  const getUser = async (id: string, conn: Conn = db): Promise<PublicUser | null> =>
    (await conn.query<PublicUser>(`SELECT ${USER_COLUMNS} FROM users WHERE id = $1`, [id])).rows[0] ?? null;

  /** Custodian accounts are not managed through the users API (no self lock-out). */
  const manageable = async (id: string, conn: Conn = db): R<PublicUser> => {
    const user = await getUser(id, conn);
    if (!user) return fail("NOT_FOUND", "user not found");
    if (user.role === "CUSTODIAN") return fail("FORBIDDEN", "custodian accounts are not managed through this API");
    return ok(user);
  };

  async function validateSections(c: Conn, sectionIds: string[]): Promise<Result<string[], Failure>> {
    const ids = [...new Set(sectionIds)];
    if (ids.length) {
      const found = await c.query<{ id: string }>("SELECT id FROM sections WHERE id = ANY($1::uuid[])", [ids]);
      if (found.rowCount !== ids.length) return fail("VALIDATION_ERROR", "one or more section_ids do not exist");
    }
    return ok(ids);
  }

  async function writeSections(c: Conn, userId: string, ids: string[]) {
    await c.query("DELETE FROM section_members WHERE user_id = $1", [userId]);
    if (ids.length) {
      await c.query("INSERT INTO section_members (section_id, user_id) SELECT unnest($1::uuid[]), $2::uuid", [ids, userId]);
    }
  }

  /** Deletes inside the caller's transaction; a foreign-key failure inside a bulk is reported per id. */
  async function removeIn(c: pg.PoolClient, id: string): R<null> {
    const target = await manageable(id, c);
    if (!target.ok) return target;
    await c.query("SAVEPOINT user_delete");
    try {
      await c.query("DELETE FROM class_enrollments WHERE user_id = $1", [id]);
      await c.query("DELETE FROM users WHERE id = $1", [id]);
      await c.query("RELEASE SAVEPOINT user_delete");
      return ok(null);
    } catch (err) {
      await c.query("ROLLBACK TO SAVEPOINT user_delete");
      if ((err as { code?: string }).code === "23503") return fail("HAS_HISTORY", "user is referenced by attendance history or schedules; deactivate instead");
      throw err;
    }
  }

  return {
    getUser,

    async list(f: { role?: string; q?: string; student_ids?: string[]; section_id?: string; is_active?: boolean; has_rfid?: boolean; sort?: string; order?: "asc" | "desc"; limit: number; offset: number }) {
      const where: string[] = [];
      const params: unknown[] = [];
      if (f.role) where.push(`role = $${params.push(f.role)}`);
      if (f.is_active !== undefined) where.push(`is_active = $${params.push(f.is_active)}`);
      if (f.has_rfid !== undefined) where.push(f.has_rfid ? "rfid_uid_hash IS NOT NULL" : "rfid_uid_hash IS NULL");
      if (f.student_ids) where.push(`student_id = ANY($${params.push(f.student_ids)}::text[])`);
      if (f.section_id) where.push(`EXISTS (SELECT 1 FROM section_members sm WHERE sm.user_id = users.id AND sm.section_id = $${params.push(f.section_id)})`);
      if (f.q) {
        const p = params.push(escapeLike(f.q));
        where.push(`(full_name ILIKE $${p} OR f_name ILIKE $${p} OR m_name ILIKE $${p} OR l_name ILIKE $${p} OR email ILIKE $${p} OR student_id ILIKE $${p})`);
      }
      const w = where.length ? `WHERE ${where.join(" AND ")}` : "";
      const items = await db.query<PublicUser>(
        `SELECT ${USER_COLUMNS} FROM users ${w} ${orderBy(USER_SORT, f.sort, f.order, `${NAME_ORDER}, id`, "id")} LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
        [...params, f.limit, f.offset],
      );
      const total = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM users ${w}`, params);
      return { items: items.rows, total: total.rows[0].n };
    },

    /** Scoped active-student lookup for instructors and custodians managing rosters and section auto-fill. */
    async listDirectory(f: { q?: string; student_ids?: string[]; section_id?: string; limit: number; offset: number }) {
      const where: string[] = ["role = 'STUDENT'", "is_active = TRUE"];
      const params: unknown[] = [];
      if (f.student_ids) where.push(`student_id = ANY($${params.push(f.student_ids)}::text[])`);
      if (f.section_id) where.push(`EXISTS (SELECT 1 FROM section_members sm WHERE sm.user_id = users.id AND sm.section_id = $${params.push(f.section_id)})`);
      if (f.q) {
        const p = params.push(escapeLike(f.q));
        where.push(`(full_name ILIKE $${p} OR f_name ILIKE $${p} OR m_name ILIKE $${p} OR l_name ILIKE $${p} OR email ILIKE $${p} OR student_id ILIKE $${p})`);
      }
      const w = `WHERE ${where.join(" AND ")}`;
      const items = await db.query<StudentDirectoryEntry>(
        `SELECT ${DIRECTORY_COLUMNS}
         FROM users ${w} ORDER BY ${NAME_ORDER}, id LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
        [...params, f.limit, f.offset],
      );
      const total = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM users ${w}`, params);
      return { items: items.rows, total: total.rows[0].n };
    },

    /**
     * Bulk resolves existing students by Student ID or Email (from CSV or identifiers[])
     * for Schedule Creation and Roster Drawer CSV/paste upload.
     */
    async resolveStudents(input: { csv?: string; identifiers?: string[] }): Promise<Result<ResolveStudentsResult, Failure>> {
      const tokens: string[] = [];
      if (input.identifiers?.length) {
        for (const id of input.identifiers) {
          const t = id.trim();
          if (t) tokens.push(t);
        }
      } else if (input.csv !== undefined) {
        let records: Record<string, string>[];
        try {
          records = parse(input.csv, {
            columns: (h: string[]) => h.map((x) => normalizeHeader(x, RESOLVE_ALIASES)),
            skip_empty_lines: true,
            trim: true,
            bom: true,
          });
        } catch (err) {
          return fail("VALIDATION_ERROR", `cannot parse CSV: ${(err as Error).message}`);
        }
        if (!records.length) return fail("VALIDATION_ERROR", "no data rows in CSV");
        const header = Object.keys(records[0]);
        if (!header.includes("student_id") && !header.includes("email")) {
          return fail("VALIDATION_ERROR", "CSV must contain a Student ID or Email column");
        }
        for (const r of records) {
          const sid = (r.student_id ?? "").trim();
          const email = (r.email ?? "").trim();
          const val = sid || email;
          if (val) tokens.push(val);
        }
      }

      const uniqueTokens = [...new Set(tokens)].slice(0, 500);
      if (!uniqueTokens.length) return fail("VALIDATION_ERROR", "provide at least one student identifier");

      const lowerTokens = uniqueTokens.map((t) => t.toLowerCase());
      const { rows } = await db.query<StudentDirectoryEntry & { is_active: boolean }>(
        `SELECT ${DIRECTORY_COLUMNS}, is_active
         FROM users
         WHERE role = 'STUDENT' AND (student_id = ANY($1::text[]) OR email = ANY($2::text[]))`,
        [uniqueTokens, lowerTokens],
      );

      const bySid = new Map<string, (typeof rows)[number]>();
      const byEmail = new Map<string, (typeof rows)[number]>();
      for (const u of rows) {
        if (u.student_id) bySid.set(u.student_id, u);
        byEmail.set(u.email.toLowerCase(), u);
      }

      const matched: StudentDirectoryEntry[] = [];
      const seenMatched = new Set<string>();
      const skipped_inactive: ResolveStudentsResult["skipped_inactive"] = [];
      const seenInactive = new Set<string>();
      const failed_not_found: string[] = [];

      for (const tok of uniqueTokens) {
        const u = bySid.get(tok) ?? byEmail.get(tok.toLowerCase());
        if (!u) {
          failed_not_found.push(tok);
          continue;
        }
        if (!u.is_active) {
          if (!seenInactive.has(u.id)) {
            seenInactive.add(u.id);
            skipped_inactive.push({ identifier: tok, user_id: u.id, full_name: u.full_name, student_id: u.student_id, email: u.email });
          }
          continue;
        }
        if (!seenMatched.has(u.id)) {
          seenMatched.add(u.id);
          const { is_active: _, ...entry } = u;
          matched.push(entry);
        }
      }

      return ok({ matched, skipped_inactive, failed_not_found });
    },

    async create(input: UserInput): R<{ user: PublicUser; temporary_password: string }> {
      const uid = input.rfid_uid ? normalizeUid(input.rfid_uid) : null;
      if (input.rfid_uid && !uid) return fail("INVALID_UID", "rfid_uid is not a valid card UID");
      if (uid && input.role !== "STUDENT" && input.role !== "INSTRUCTOR") {
        return fail("NOT_PERMITTED", "cards can only be bound to students or instructors");
      }
      if (input.section_ids?.length && input.role !== "STUDENT") {
        return fail("NOT_A_STUDENT", "only students can be bound to sections");
      }
      const fName = input.f_name.trim();
      const lName = input.l_name.trim();
      if (!fName || !lName) return fail("VALIDATION_ERROR", "f_name and l_name are required");
      const temporary = generateTemporaryPassword();
      const passwordHash = await hashPassword(temporary);
      const rfidHash = uid ? await hashUid(uid, rfidSecret) : null;
      try {
        return await tx(db, async (c) => {
          const checkedSections = input.section_ids?.length ? await validateSections(c, input.section_ids) : null;
          if (checkedSections && !checkedSections.ok) return checkedSections;
          const { rows } = await c.query<{ id: string }>(
            `INSERT INTO users (f_name, m_name, l_name, suffix, email, password_hash, role, student_id, rfid_uid_hash, is_active, must_change_password)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, TRUE) RETURNING id`,
            [
              fName,
              optTrim(input.m_name),
              lName,
              optTrim(input.suffix),
              input.email.trim().toLowerCase(),
              passwordHash,
              input.role,
              optTrim(input.student_id),
              rfidHash,
              input.is_active ?? true,
            ],
          );
          if (checkedSections?.ok) {
            await writeSections(c, rows[0].id, checkedSections.value);
          }
          return ok({ user: (await getUser(rows[0].id, c))!, temporary_password: temporary });
        });
      } catch (err) {
        return mapUserConflict(err);
      }
    },

    async update(id: string, patch: UserPatch): R<PublicUser> {
      const target = await manageable(id);
      if (!target.ok) return target;
      const role = patch.role ?? target.value.role;
      if (role !== "STUDENT" && role !== "INSTRUCTOR" && (target.value.has_rfid || patch.rfid_uid)) {
        return fail("NOT_PERMITTED", "unbind the card before changing to this role");
      }
      if (role !== "STUDENT" && ((patch.section_ids && patch.section_ids.length > 0) || (patch.section_ids === undefined && target.value.sections.length > 0))) {
        return fail("NOT_A_STUDENT", "unbind sections before changing the role away from STUDENT");
      }
      const sets: string[] = [];
      const params: unknown[] = [];
      const set = (col: string, v: unknown) => sets.push(`${col} = $${params.push(v)}`);
      if (patch.f_name !== undefined) {
        const f = patch.f_name.trim();
        if (!f) return fail("VALIDATION_ERROR", "f_name cannot be empty");
        set("f_name", f);
      }
      if (patch.m_name !== undefined) set("m_name", optTrim(patch.m_name));
      if (patch.l_name !== undefined) {
        const l = patch.l_name.trim();
        if (!l) return fail("VALIDATION_ERROR", "l_name cannot be empty");
        set("l_name", l);
      }
      if (patch.suffix !== undefined) set("suffix", optTrim(patch.suffix));
      if (patch.email !== undefined) set("email", patch.email.trim().toLowerCase());
      if (patch.role !== undefined) set("role", patch.role);
      if (patch.student_id !== undefined) set("student_id", optTrim(patch.student_id));
      if (patch.is_active !== undefined) set("is_active", patch.is_active);
      if (patch.rfid_uid !== undefined) {
        const uid = patch.rfid_uid ? normalizeUid(patch.rfid_uid) : null;
        if (patch.rfid_uid && !uid) return fail("INVALID_UID", "rfid_uid is not a valid card UID");
        set("rfid_uid_hash", uid ? await hashUid(uid, rfidSecret) : null);
        sets.push("rfid_blocked_at = NULL");
      }
      if (!sets.length && patch.section_ids === undefined) return ok(target.value);
      try {
        return await tx(db, async (c) => {
          const checkedSections = patch.section_ids !== undefined ? await validateSections(c, patch.section_ids) : null;
          if (checkedSections && !checkedSections.ok) return checkedSections;
          if (sets.length) {
            await c.query(`UPDATE users SET ${sets.join(", ")} WHERE id = $${params.push(id)}`, params);
          }
          if (checkedSections?.ok) {
            await writeSections(c, id, checkedSections.value);
          }
          return ok((await getUser(id, c))!);
        });
      } catch (err) {
        return mapUserConflict(err);
      }
    },

    remove: (id: string) => tx(db, (c) => removeIn(c, id)),

    /** All-or-nothing: `activate` / `deactivate` / `delete` for several users (custodian accounts are rejected like in single calls). */
    bulk: (action: "activate" | "deactivate" | "delete", ids: string[]) =>
      bulk(db, ids, async (c, id) => {
        if (action === "delete") return removeIn(c, id);
        const target = await manageable(id, c);
        if (!target.ok) return target;
        await c.query("UPDATE users SET is_active = $2 WHERE id = $1", [id, action === "activate"]);
        return ok(null);
      }),

    /** Who owns this card, if anyone. Used by kiosk enrollment to tell the custodian a card is taken. */
    async findByRfid(rawUid: string): Promise<{ id: string; f_name: string; l_name: string; full_name: string } | null> {
      const uid = normalizeUid(rawUid);
      if (!uid) return null;
      return (
        await db.query<{ id: string; f_name: string; l_name: string; full_name: string }>(
          "SELECT id, f_name, l_name, full_name FROM users WHERE rfid_uid_hash = $1",
          [await hashUid(uid, rfidSecret)],
        )
      ).rows[0] ?? null;
    },

    async bindRfid(id: string, rawUid: string): R<PublicUser> {
      const uid = normalizeUid(rawUid);
      if (!uid) return fail("INVALID_UID", "rfid_uid is not a valid card UID");
      const target = await manageable(id);
      if (!target.ok) return target;
      if (target.value.role !== "STUDENT" && target.value.role !== "INSTRUCTOR") {
        return fail("NOT_PERMITTED", "cards can only be bound to students or instructors");
      }
      try {
        // A fresh card starts unblocked: a lost-card block belongs to the old card.
        await db.query(
          "UPDATE users SET rfid_uid_hash = $1, rfid_blocked_at = NULL WHERE id = $2",
          [await hashUid(uid, rfidSecret), id],
        );
        return ok((await getUser(id))!);
      } catch (err) {
        return mapUserConflict(err);
      }
    },

    async unbindRfid(id: string): R<PublicUser> {
      const target = await manageable(id);
      if (!target.ok) return target;
      await db.query("UPDATE users SET rfid_uid_hash = NULL, rfid_blocked_at = NULL WHERE id = $1", [id]);
      return ok((await getUser(id))!);
    },

    async setBlocked(id: string, blocked: boolean): R<PublicUser> {
      const target = await manageable(id);
      if (!target.ok) return target;
      if (!target.value.has_rfid) return fail("NO_CARD", "user has no bound card");
      await db.query(
        `UPDATE users SET rfid_blocked_at = ${blocked ? "COALESCE(rfid_blocked_at, NOW())" : "NULL"} WHERE id = $1`,
        [id],
      );
      return ok((await getUser(id))!);
    },

    async resetPassword(id: string): R<{ temporary_password: string }> {
      const target = await manageable(id);
      if (!target.ok) return target;
      const temporary = generateTemporaryPassword();
      await db.query("UPDATE users SET password_hash = $1, must_change_password = TRUE WHERE id = $2", [await hashPassword(temporary), id]);
      return ok({ temporary_password: temporary });
    },
  };
}
