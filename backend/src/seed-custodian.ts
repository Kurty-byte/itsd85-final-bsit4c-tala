import { fileURLToPath } from "node:url";
import path from "node:path";
import { loadConfig } from "./config.js";
import { migrate } from "./db/migrate.js";
import { createPool, type Db } from "./db/pool.js";
import { hashPassword } from "./identity/passwords.js";

/** Idempotent: creates one CUSTODIAN account (forced password change on first login). Safe for production: the password comes from the caller. */
export async function seedCustodian(db: Db, opts: { email: string; password: string; fName?: string; lName?: string }) {
  const email = opts.email.trim().toLowerCase();
  await db.query(
    `INSERT INTO users (f_name, l_name, email, password_hash, role, must_change_password)
     VALUES ($1, $2, $3, $4, 'CUSTODIAN', TRUE) ON CONFLICT (email) DO NOTHING`,
    [opts.fName ?? "Lab", opts.lName ?? "Custodian", email, await hashPassword(opts.password)],
  );
}

// `npm run db:seed:custodian` with CUSTODIAN_EMAIL and CUSTODIAN_PASSWORD set
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const email = process.env.CUSTODIAN_EMAIL;
  if (!email) throw new Error("CUSTODIAN_EMAIL is required");
  const password = process.env.CUSTODIAN_PASSWORD;
  if (!password) throw new Error("CUSTODIAN_PASSWORD is required");
  const config = loadConfig();
  const db = createPool(config.databaseUrl);
  await migrate(db);
  await seedCustodian(db, { email, password });
  console.log(`custodian ${email} ensured (must change password on first login)`);
  await db.end();
}
