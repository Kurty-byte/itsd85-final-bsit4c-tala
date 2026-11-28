import { recordAudit } from "../audit/record.js";
import type { Db } from "../db/pool.js";
import { tx } from "../db/tx.js";
import type { Principal } from "../shared/principal.js";
import { fail, ok, type Failure, type Result } from "../shared/result.js";
import { hashPassword, MIN_PASSWORD_LENGTH, verifyPassword } from "./passwords.js";
import type { PublicUser } from "./types.js";
import { USER_COLUMNS } from "./users.js";

export interface LivePrincipal extends Principal {
  mustChangePassword: boolean;
}

type R<T> = Promise<Result<T, Failure>>;

export function createAuth(db: Db) {
  // Verified against when the email is unknown, so unknown and wrong-password logins cost the same.
  let dummyHash: Promise<string> | undefined;

  return {
    async login(email: string, password: string): R<PublicUser> {
      const { rows } = await db.query<PublicUser & { password_hash: string }>(
        `SELECT ${USER_COLUMNS}, password_hash FROM users WHERE email = $1`,
        [email.trim().toLowerCase()],
      );
      const user = rows[0];
      dummyHash ??= hashPassword("unknown-user-timing-pad");
      const valid = await verifyPassword(user?.password_hash ?? (await dummyHash), password);
      if (!user || !valid || !user.is_active) {
        const reason = !user ? "UNKNOWN_EMAIL" : !valid ? "BAD_PASSWORD" : "INACTIVE";
        await recordAudit(db, null, {
          action: "LOGIN_FAILED",
          target_type: "user",
          ...(user ? { target_id: user.id } : {}),
          target_label: user && user.role !== "STUDENT" ? user.full_name : null,
          details: { reason },
        });
        return fail("INVALID_CREDENTIALS", "invalid email or password");
      }
      const { password_hash: _omit, ...publicUser } = user;
      await recordAudit(db, { id: publicUser.id, role: publicUser.role }, {
        action: "LOGIN_SUCCEEDED",
        target_type: "user",
        target_id: publicUser.id,
        target_label: publicUser.full_name,
      });
      return ok(publicUser);
    },

    /** Read on every request so deactivation and forced password change apply before the JWT expires. */
    async getPrincipal(id: string): Promise<LivePrincipal | null> {
      const { rows } = await db.query<{ id: string; role: Principal["role"]; must_change_password: boolean }>(
        "SELECT id, role, must_change_password FROM users WHERE id = $1 AND is_active",
        [id],
      );
      const u = rows[0];
      return u ? { id: u.id, role: u.role, mustChangePassword: u.must_change_password } : null;
    },

    async changePassword(who: Principal, current: string, next: string): R<null> {
      if (next.length < MIN_PASSWORD_LENGTH) return fail("WEAK_PASSWORD", `password needs at least ${MIN_PASSWORD_LENGTH} characters`);
      const { rows } = await db.query<{ password_hash: string; full_name: string }>("SELECT password_hash, full_name FROM users WHERE id = $1", [who.id]);
      if (!rows[0] || !(await verifyPassword(rows[0].password_hash, current))) return fail("INVALID_CREDENTIALS", "current password is wrong");
      if (next === current) return fail("WEAK_PASSWORD", "new password must differ from the current one");
      const nextHash = await hashPassword(next);
      await tx(db, async (c) => {
        await c.query("UPDATE users SET password_hash = $1, must_change_password = FALSE WHERE id = $2", [nextHash, who.id]);
        await recordAudit(c, who, {
          action: "PASSWORD_CHANGED",
          target_type: "user",
          target_id: who.id,
          target_label: who.role === "STUDENT" ? null : rows[0].full_name,
        });
      });
      return ok(null);
    },
  };
}
