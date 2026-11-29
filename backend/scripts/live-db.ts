/**
 * Runs reset / seed commands inside the running `tala` Docker backend container using SEED_PASSWORD from .env.
 * Usage:
 *   npm run live:seed
 *   npm run live:seed:rich
 *   npm run live:reset
 *   npm run live:fresh
 *   npm run live:fresh:rich
 */
import { spawnSync } from "node:child_process";

const mode = process.argv[2] ?? "seed";
const password = process.env.SEED_PASSWORD;

const needsPassword = mode !== "reset";
if (needsPassword && (!password || password.length < 8)) {
  console.error("Error: set SEED_PASSWORD (8+ characters) in .env or backend/.env first.");
  process.exit(1);
}

function runInContainer(distScript: string) {
  const args = ["compose", "-p", "tala", "exec", "-e", "NODE_ENV=development"];
  if (password) args.push("-e", `SEED_PASSWORD=${password}`);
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
  case "fresh":
    runInContainer("dist/db/reset.js");
    runInContainer("dist/seed.js");
    break;
  case "fresh:rich":
    runInContainer("dist/db/reset.js");
    runInContainer("dist/seed-rich.js");
    break;
  default:
    console.error(`Unknown mode "${mode}". Use: seed | seed:rich | reset | fresh | fresh:rich`);
    process.exit(2);
}
