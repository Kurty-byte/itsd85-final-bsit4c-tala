// `npm run db:seed:staff` (or in the container: node dist/seed-staff.js)
// Seeds only the first ADMIN and CUSTODIAN accounts, nothing else. Idempotent and safe for production:
// emails and passwords come from ADMIN_EMAIL/ADMIN_PASSWORD and CUSTODIAN_EMAIL/CUSTODIAN_PASSWORD (no defaults),
// and both accounts must change their password on first login.
import { loadConfig } from "./config.js";
import { migrate } from "./db/migrate.js";
import { createPool } from "./db/pool.js";
import { seedAdmin } from "./seed-admin.js";
import { seedCustodian } from "./seed-custodian.js";

const admin = { email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD };
const custodian = { email: process.env.CUSTODIAN_EMAIL, password: process.env.CUSTODIAN_PASSWORD };
const missing = [
  !admin.email && "ADMIN_EMAIL",
  !admin.password && "ADMIN_PASSWORD",
  !custodian.email && "CUSTODIAN_EMAIL",
  !custodian.password && "CUSTODIAN_PASSWORD",
].filter(Boolean);
if (missing.length) throw new Error(`${missing.join(", ")} required (nothing was seeded)`);

const db = createPool(loadConfig().databaseUrl);
try {
  await migrate(db);
  await seedAdmin(db, { email: admin.email!, password: admin.password! });
  await seedCustodian(db, { email: custodian.email!, password: custodian.password! });
  console.log(`admin ${admin.email} and custodian ${custodian.email} ensured (existing accounts left unchanged; must change password on first login)`);
} finally {
  await db.end();
}
