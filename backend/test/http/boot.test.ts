import assert from "node:assert/strict";
import { test } from "node:test";
import type { Db } from "../../src/db/pool.js";
import { buildApp } from "../../src/app.js";
import { loadConfig } from "../../src/config.js";

// No database: a stub answers only the per-request principal lookup. These tests cover wiring
// (plugins, schemas, auth gates, error envelope) that must hold before any SQL runs.
let principal = { id: "11111111-1111-1111-1111-111111111111", role: "STUDENT", must_change_password: false };
const db = {
  query: async (sql: string) => {
    if (/FROM users WHERE id = \$1 AND is_active/.test(sql)) return { rows: [principal], rowCount: 1 };
    throw new Error("db down");
  },
  end: async () => {},
} as unknown as Db;

const config = loadConfig({ NODE_ENV: "test", JWT_SECRET: "j", KIOSK_SECRET: "k" });
const boot = () => buildApp({ config, db, logger: false, mqtt: false, ticker: false });
const bearer = (app: Awaited<ReturnType<typeof boot>>) => ({ authorization: `Bearer ${app.jwt.sign({ sub: principal.id })}` });

test("app boots with every plugin and route registered", async () => {
  const app = await boot();
  await app.ready();
  await app.close();
});

test("health reports 503 degraded when the database is down", async () => {
  const app = await boot();
  const res = await app.inject("/api/health");
  assert.equal(res.statusCode, 503);
  assert.deepEqual(res.json(), { status: "degraded", db: "down", commit: "dev" });
  await app.close();
});

test("errors share one envelope: unknown route, bad body, missing token", async () => {
  const app = await boot();
  assert.equal((await app.inject("/api/v1/nope")).json().error.code, "NOT_FOUND");
  const bad = await app.inject({ method: "POST", url: "/api/v1/auth/login", payload: { email: "a@b.c" } });
  assert.equal(bad.statusCode, 400);
  assert.equal(bad.json().error.code, "BAD_REQUEST");
  const noToken = await app.inject("/api/v1/users");
  assert.equal(noToken.statusCode, 401);
  assert.equal(noToken.json().error.code, "UNAUTHENTICATED");
  await app.close();
});

test("roles are enforced: a student cannot reach custodian routes or the live socket", async () => {
  principal = { ...principal, role: "STUDENT", must_change_password: false };
  const app = await boot();
  const users = await app.inject({ url: "/api/v1/users", headers: bearer(app) });
  assert.equal(users.statusCode, 403);
  assert.equal(users.json().error.code, "FORBIDDEN");
  const token = app.jwt.sign({ sub: principal.id });
  assert.equal((await app.inject(`/api/v1/iot/live?token=${token}`)).statusCode, 403);
  assert.equal((await app.inject("/api/v1/iot/live")).statusCode, 401);
  await app.close();
});

test("a student cannot run an instructor action, and a bad token is rejected", async () => {
  principal = { ...principal, role: "STUDENT", must_change_password: false };
  const app = await boot();
  const res = await app.inject({
    method: "PATCH",
    url: "/api/v1/attendance-sessions/22222222-2222-2222-2222-222222222222",
    headers: bearer(app),
    payload: { action: "set_result", result: "PRESENT" },
  });
  assert.equal(res.statusCode, 403);
  const forged = await app.inject({ url: "/api/v1/users", headers: { authorization: "Bearer not.a.jwt" } });
  assert.equal(forged.statusCode, 401);
  await app.close();
});

test("must_change_password locks every route except change-password", async () => {
  principal = { ...principal, role: "CUSTODIAN", must_change_password: true };
  const app = await boot();
  const res = await app.inject({ url: "/api/v1/users", headers: bearer(app) });
  assert.equal(res.statusCode, 403);
  assert.equal(res.json().error.code, "PASSWORD_CHANGE_REQUIRED");
  const live = await app.inject(`/api/v1/iot/live?token=${app.jwt.sign({ sub: principal.id })}`);
  assert.equal(live.json().error.code, "PASSWORD_CHANGE_REQUIRED");
  // change-password passes the gate (it then fails in the stub database, not at auth)
  const change = await app.inject({ method: "POST", url: "/api/v1/auth/change-password", headers: bearer(app), payload: { current_password: "x", new_password: "longenough1" } });
  assert.notEqual(change.json().error?.code, "PASSWORD_CHANGE_REQUIRED");
  await app.close();
});

test("kiosk telemetry needs the shared secret", async () => {
  const app = await boot();
  const payload = { kiosk_id: "lab-1", is_offline_batch: true, scans: [] };
  assert.equal((await app.inject({ method: "POST", url: "/api/v1/iot/telemetry", payload })).statusCode, 401);
  assert.equal((await app.inject({ method: "POST", url: "/api/v1/iot/telemetry", payload, headers: { "x-kiosk-secret": "wrong" } })).statusCode, 401);
  await app.close();
});

test("login is rate limited to 10 per minute per IP", async () => {
  const app = await boot();
  const codes: number[] = [];
  for (let i = 0; i < 11; i++) codes.push((await app.inject({ method: "POST", url: "/api/v1/auth/login", payload: { email: "a@b.c", password: "x" } })).statusCode);
  assert.equal(codes.at(-1), 429);
  assert.ok(codes.slice(0, 10).every((c) => c !== 429));
  await app.close();
});
