/**
 * Runs reset / seed commands inside the running `tala` Docker backend container using env vars from .env.
 * Usage:
 *   npm run live:seed
 *   npm run live:seed:rich
 *   npm run live:seed:staff
 *   npm run live:reset
 *   npm run live:fresh
 *   npm run live:fresh:rich
 */
import { spawnSync } from "node:child_process";

const mode = process.argv[2] ?? "seed";
const password = process.env.SEED_PASSWORD;

const needsSeedPassword = ["seed", "seed:rich", "fresh", "fresh:rich"].includes(mode);
if (needsSeedPassword && (!password || password.length < 8)) {
  console.error("Error: set SEED_PASSWORD (8+ characters) in .env or backend/.env first.");
  process.exit(1);
}

function runInContainer(distScript: string, extraEnv: Record<string, string> = {}) {
  const args = ["compose", "-p", "tala", "exec", "-e", "NODE_ENV=development"];
  if (password && needsSeedPassword) args.push("-e", `SEED_PASSWORD=${password}`);
  for (const [k, v] of Object.entries(extraEnv)) args.push("-e", `${k}=${v}`);
  args.push("backend", "node", distScript);
  const res = spawnSync("docker", args, { stdio: "inherit" });
  if (res.status !== 0) process.exit(res.status ?? 1);
}

switch (mode) {
  case "reset":
    runInContainer("dist/db/reset.js");
    break;
  case "seed":
    runInContainer("dist/seed.js");
    break;
  case "seed:rich":
    runInContainer("dist/seed-rich.js");
    break;
  case "seed:staff": {
    const keys = ["ADMIN_EMAIL", "ADMIN_PASSWORD", "CUSTODIAN_EMAIL", "CUSTODIAN_PASSWORD"] as const;
    const missing = keys.filter((k) => !process.env[k]);
    if (missing.length) {
      console.error(`Error: set ${missing.join(", ")} in .env or backend/.env first.`);
      process.exit(1);
    }
    runInContainer("dist/seed-staff.js", Object.fromEntries(keys.map((k) => [k, process.env[k]!])));
    break;
  }
  case "fresh":
    runInContainer("dist/db/reset.js");
    runInContainer("dist/seed.js");
    break;
  case "fresh:rich":
    runInContainer("dist/db/reset.js");
    runInContainer("dist/seed-rich.js");
    break;
  default:
    console.error(`Unknown mode "${mode}". Use: seed | seed:rich | seed:staff | reset | fresh | fresh:rich`);
    process.exit(2);
}
