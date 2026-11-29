/**
 * Runs reset / seed commands inside the running `tala` Docker backend container.
 * - `live:seed` / `live:seed:rich` / `live:fresh` / `live:fresh:rich` use `SEED_PASSWORD` (demo data).
 * - `live:seed:staff` uses `ADMIN_EMAIL` + `ADMIN_PASSWORD` for admin and `CUSTODIAN_EMAIL` + `SEED_PASSWORD` for custodian.
 */
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const mode = process.argv[2] ?? "seed";

function runInContainer(distScript: string, envVars: Record<string, string> = {}) {
  const args = ["compose", "-p", "tala", "exec", "-T"];
  for (const [k, v] of Object.entries(envVars)) args.push("-e", `${k}=${v}`);
  args.push("backend", "node", distScript);

  const res = spawnSync("docker", args, { cwd: ROOT, stdio: "inherit" });
  if (res.error) {
    console.error(`Failed to run docker: ${res.error.message}`);
    process.exit(1);
  }
  if (res.status !== 0) process.exit(res.status ?? 1);
}

function requireSeedPassword(): string {
  const pw = process.env.SEED_PASSWORD;
  if (!pw || pw.length < 8) {
    console.error("Error: set SEED_PASSWORD (8+ characters) in .env or backend/.env first.");
    process.exit(1);
  }
  return pw;
}

switch (mode) {
  case "reset":
    runInContainer("dist/db/reset.js", { NODE_ENV: "development" });
    break;

  case "seed":
    runInContainer("dist/seed.js", { NODE_ENV: "development", SEED_PASSWORD: requireSeedPassword() });
    break;

  case "seed:rich":
    runInContainer("dist/seed-rich.js", { NODE_ENV: "development", SEED_PASSWORD: requireSeedPassword() });
    break;

  case "seed:staff": {
    const keys = ["ADMIN_EMAIL", "ADMIN_PASSWORD", "CUSTODIAN_EMAIL", "SEED_PASSWORD"] as const;
    const missing = keys.filter((k) => !process.env[k]?.trim());
    if (missing.length) {
      console.error(`Error: set ${missing.join(", ")} in .env or backend/.env first.`);
      process.exit(1);
    }
    const adminEmail = process.env.ADMIN_EMAIL!.trim().toLowerCase();
    const adminPassword = process.env.ADMIN_PASSWORD!;
    const custodianEmail = process.env.CUSTODIAN_EMAIL!.trim().toLowerCase();
    const custodianPassword = process.env.SEED_PASSWORD!;

    if (adminPassword.length < 8 || custodianPassword.length < 8) {
      console.error("Error: ADMIN_PASSWORD and SEED_PASSWORD must each be at least 8 characters.");
      process.exit(1);
    }
    if (adminEmail === custodianEmail) {
      console.error("Error: ADMIN_EMAIL and CUSTODIAN_EMAIL must be different email addresses.");
      process.exit(1);
    }

    // Runs in the container's native production NODE_ENV.
    runInContainer("dist/seed-staff.js", {
      ADMIN_EMAIL: adminEmail,
      ADMIN_PASSWORD: adminPassword,
      CUSTODIAN_EMAIL: custodianEmail,
      SEED_PASSWORD: custodianPassword,
    });
    break;
  }

  case "fresh": {
    const pw = requireSeedPassword();
    runInContainer("dist/db/reset.js", { NODE_ENV: "development" });
    runInContainer("dist/seed.js", { NODE_ENV: "development", SEED_PASSWORD: pw });
    break;
  }

  case "fresh:rich": {
    const pw = requireSeedPassword();
    runInContainer("dist/db/reset.js", { NODE_ENV: "development" });
    runInContainer("dist/seed-rich.js", { NODE_ENV: "development", SEED_PASSWORD: pw });
    break;
  }

  default:
    console.error(`Unknown mode "${mode}". Use: seed | seed:rich | seed:staff | reset | fresh | fresh:rich`);
    process.exit(2);
}
