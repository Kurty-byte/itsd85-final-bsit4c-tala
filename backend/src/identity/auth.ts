import type { Db } from "../db/pool.js";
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
      if (!user || !valid || !user.is_active) return fail("INVALID_CREDENTIALS", "invalid email or password");
      const { password_hash: _omit, ...publicUser } = user;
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

    async changePassword(userId: string, current: string, next: string): R<null> {
      if (next.length < MIN_PASSWORD_LENGTH) return fail("WEAK_PASSWORD", `password needs at least ${MIN_PASSWORD_LENGTH} characters`);
      const { rows } = await db.query<{ password_hash: string }>("SELECT password_hash FROM users WHERE id = $1", [userId]);
      if (!rows[0] || !(await verifyPassword(rows[0].password_hash, current))) return fail("INVALID_CREDENTIALS", "current password is wrong");
      if (next === current) return fail("WEAK_PASSWORD", "new password must differ from the current one");
      await db.query("UPDATE users SET password_hash = $1, must_change_password = FALSE WHERE id = $2", [await hashPassword(next), userId]);
      return ok(null);
    },
  };
}
