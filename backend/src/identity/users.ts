import type pg from "pg";
import { bulk } from "../db/bulk.js";
import { orderBy } from "../db/order.js";
import type { Conn, Db } from "../db/pool.js";
import { isUniqueViolation, tx } from "../db/tx.js";
import { fail, ok, type Failure, type Result } from "../shared/result.js";
import { hashUid, normalizeUid } from "./rfid.js";
import { generateTemporaryPassword, hashPassword } from "./passwords.js";
import type { PublicUser, StudentDirectoryEntry, UserInput, UserPatch } from "./types.js";

export const USER_COLUMNS = `id, f_name, m_name, l_name, suffix, full_name, email, role, student_id, (rfid_uid_hash IS NOT NULL) AS has_rfid,
  rfid_blocked_at, is_active, must_change_password, created_at`;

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

    async list(f: { role?: string; q?: string; student_ids?: string[]; is_active?: boolean; has_rfid?: boolean; sort?: string; order?: "asc" | "desc"; limit: number; offset: number }) {
      const where: string[] = [];
      const params: unknown[] = [];
      if (f.role) where.push(`role = $${params.push(f.role)}`);
      if (f.is_active !== undefined) where.push(`is_active = $${params.push(f.is_active)}`);
      if (f.has_rfid !== undefined) where.push(f.has_rfid ? "rfid_uid_hash IS NOT NULL" : "rfid_uid_hash IS NULL");
      if (f.student_ids) where.push(`student_id = ANY($${params.push(f.student_ids)}::text[])`);
      if (f.q) {
        const p = params.push(`%${f.q}%`);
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

    /** Scoped active-student lookup for instructors managing their own rosters. */
    async listDirectory(f: { q?: string; student_ids?: string[]; limit: number; offset: number }) {
      const where: string[] = ["role = 'STUDENT'", "is_active = TRUE"];
      const params: unknown[] = [];
      if (f.student_ids) where.push(`student_id = ANY($${params.push(f.student_ids)}::text[])`);
      if (f.q) {
        const p = params.push(`%${f.q}%`);
        where.push(`(full_name ILIKE $${p} OR f_name ILIKE $${p} OR m_name ILIKE $${p} OR l_name ILIKE $${p} OR email ILIKE $${p} OR student_id ILIKE $${p})`);
      }
      const w = `WHERE ${where.join(" AND ")}`;
      const items = await db.query<StudentDirectoryEntry>(
        `SELECT id, f_name, m_name, l_name, suffix, full_name, student_id, email
         FROM users ${w} ORDER BY ${NAME_ORDER}, id LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
        [...params, f.limit, f.offset],
      );
      const total = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM users ${w}`, params);
      return { items: items.rows, total: total.rows[0].n };
    },

    async create(input: UserInput): R<{ user: PublicUser; temporary_password: string }> {
      const uid = input.rfid_uid ? normalizeUid(input.rfid_uid) : null;
      if (input.rfid_uid && !uid) return fail("INVALID_UID", "rfid_uid is not a valid card UID");
      if (uid && input.role !== "STUDENT") return fail("NOT_A_STUDENT", "cards can only be bound to students");
      const fName = input.f_name.trim();
      const lName = input.l_name.trim();
      if (!fName || !lName) return fail("VALIDATION_ERROR", "f_name and l_name are required");
      const temporary = generateTemporaryPassword();
      try {
        const { rows } = await db.query<PublicUser>(
          `INSERT INTO users (f_name, m_name, l_name, suffix, email, password_hash, role, student_id, rfid_uid_hash, is_active, must_change_password)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, TRUE) RETURNING ${USER_COLUMNS}`,
          [
            fName,
            optTrim(input.m_name),
            lName,
            optTrim(input.suffix),
            input.email.trim().toLowerCase(),
            await hashPassword(temporary),
            input.role,
            optTrim(input.student_id),
            uid ? await hashUid(uid, rfidSecret) : null,
            input.is_active ?? true,
          ],
        );
        return ok({ user: rows[0], temporary_password: temporary });
      } catch (err) {
        return mapUserConflict(err);
      }
    },

    async update(id: string, patch: UserPatch): R<PublicUser> {
      const target = await manageable(id);
      if (!target.ok) return target;
      const role = patch.role ?? target.value.role;
      if (role !== "STUDENT" && (target.value.has_rfid || patch.rfid_uid)) {
        return fail("NOT_A_STUDENT", "unbind the card before changing the role away from STUDENT");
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
      if (!sets.length) return ok(target.value);
      try {
        const { rows } = await db.query<PublicUser>(`UPDATE users SET ${sets.join(", ")} WHERE id = $${params.push(id)} RETURNING ${USER_COLUMNS}`, params);
        return ok(rows[0]);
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
      if (target.value.role !== "STUDENT") return fail("NOT_A_STUDENT", "cards can only be bound to students");
      try {
        // A fresh card starts unblocked: a lost-card block belongs to the old card.
        const { rows } = await db.query<PublicUser>(
          `UPDATE users SET rfid_uid_hash = $1, rfid_blocked_at = NULL WHERE id = $2 RETURNING ${USER_COLUMNS}`,
          [await hashUid(uid, rfidSecret), id],
        );
        return ok(rows[0]);
      } catch (err) {
        return mapUserConflict(err);
      }
    },

    async unbindRfid(id: string): R<PublicUser> {
      const target = await manageable(id);
      if (!target.ok) return target;
      const { rows } = await db.query<PublicUser>(`UPDATE users SET rfid_uid_hash = NULL, rfid_blocked_at = NULL WHERE id = $1 RETURNING ${USER_COLUMNS}`, [id]);
      return ok(rows[0]);
    },

    async setBlocked(id: string, blocked: boolean): R<PublicUser> {
      const target = await manageable(id);
      if (!target.ok) return target;
      if (!target.value.has_rfid) return fail("NO_CARD", "user has no bound card");
      const { rows } = await db.query<PublicUser>(
        `UPDATE users SET rfid_blocked_at = ${blocked ? "COALESCE(rfid_blocked_at, NOW())" : "NULL"} WHERE id = $1 RETURNING ${USER_COLUMNS}`,
        [id],
      );
      return ok(rows[0]);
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
