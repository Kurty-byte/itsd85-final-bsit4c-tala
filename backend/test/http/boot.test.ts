import assert from "node:assert/strict";
import { Writable } from "node:stream";
import { test } from "node:test";
import type { Db } from "../../src/db/pool.js";
import { buildApp, redactUrl } from "../../src/app.js";
import { resolvePagination, resolveSort, withPageMeta } from "../../src/adapters/http/schemas.js";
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
  assert.deepEqual(res.json(), { status: "degraded", version: "dev", commit: "dev", db: "down" });
  await app.close();
});

test("health returns 200 ok with APP_VERSION taking precedence over GIT_SHA", async () => {
  const okDb = { query: async () => ({ rows: [{ "?column?": 1 }], rowCount: 1 }), end: async () => {} } as unknown as Db;
  const cfg = loadConfig({ NODE_ENV: "test", JWT_SECRET: "j", KIOSK_SECRET: "k", APP_VERSION: "abc1234", GIT_SHA: "old999" });
  const app = await buildApp({ config: cfg, db: okDb, logger: false, mqtt: false, ticker: false });
  const res = await app.inject("/api/health");
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.json(), { status: "ok", version: "abc1234", commit: "abc1234", db: "up" });
  assert.equal(res.headers["x-content-type-options"], "nosniff");
  assert.equal(res.headers["x-frame-options"], "SAMEORIGIN");
  assert.ok(res.headers["content-security-policy"]);
  assert.ok(res.headers["referrer-policy"]);
  await app.close();
});

test("request logger redacts WebSocket ?token= query param and sensitive fields", async () => {
  assert.equal(redactUrl("/api/v1/iot/live?token=secret.jwt.here"), "/api/v1/iot/live?token=[REDACTED]");
  assert.equal(redactUrl("/api/v1/attendance-sessions?me=true&active=true"), "/api/v1/attendance-sessions?me=true&active=true");

  const lines: string[] = [];
  const stream = new Writable({
    write(chunk, _enc, cb) {
      lines.push(chunk.toString());
      cb();
    },
  });
  const app = await buildApp({ config, db, logger: { stream }, mqtt: false, ticker: false });
  const secretToken = "super-secret-jwt-value";
  try {
    await app.inject(`/api/v1/iot/live?token=${secretToken}`);
    app.log.info({ headers: { authorization: "Bearer another-secret" }, body: { password: "my-password-123" } }, "audit check");
  } finally {
    await app.close();
  }

  const output = lines.join("\n");
  assert.ok(!output.includes(secretToken), "WS token leaked into request logs");
  assert.ok(!output.includes("another-secret"), "Authorization header leaked into logs");
  assert.ok(!output.includes("my-password-123"), "Password leaked into logs");
  assert.ok(output.includes("token=[REDACTED]"), "Redacted WS URL was not logged");
});

test("pagination and sort helpers support Section 6.3 page/meta and -field syntax", () => {
  assert.deepEqual(resolvePagination({ page: 2, limit: 20, offset: 0 }), { limit: 20, offset: 20 });
  assert.deepEqual(resolvePagination({ limit: 50, offset: 100 }), { limit: 50, offset: 100 });
  assert.deepEqual(resolveSort("-created_at"), { sort: "created_at", order: "desc" });
  assert.deepEqual(resolveSort("created_at", "asc"), { sort: "created_at", order: "asc" });
  const wrapped = withPageMeta({ items: [{ id: 41 }], total: 137 }, 20, 20);
  assert.deepEqual(wrapped.meta, { page: 2, limit: 20, total: 137, total_pages: 7 });
  assert.deepEqual(wrapped.data, wrapped.items);
});

test("OpenAPI 3 docs are served at /api/docs and /api/docs/json", async () => {
  const app = await boot();
  try {
    const ui = await app.inject("/api/docs/");
    assert.equal(ui.statusCode, 200);
    assert.match(ui.body, /swagger/i);

    const specRes = await app.inject("/api/docs/json");
    assert.equal(specRes.statusCode, 200);
    const spec = specRes.json();
    assert.equal(spec.openapi, "3.0.3");
    assert.ok(spec.components.securitySchemes.bearerAuth);
    assert.ok(spec.paths["/api/health"]?.get?.summary);
    assert.ok(spec.paths["/api/v1/auth/login"]?.post?.responses["429"]);
    assert.ok(spec.paths["/api/v1/users/{id}"]?.get?.summary);
  } finally {
    await app.close();
  }
});

test("errors share one envelope: unknown route, bad body, missing token", async () => {
  const app = await boot();
  assert.equal((await app.inject("/api/v1/nope")).json().error.code, "NOT_FOUND");
  const bad = await app.inject({ method: "POST", url: "/api/v1/auth/login", payload: { email: "a@b.c" } });
  assert.equal(bad.statusCode, 400);
  assert.equal(bad.json().error.code, "VALIDATION_ERROR");
  assert.ok(Array.isArray(bad.json().error.details));
  assert.equal(bad.json().error.details[0].field, "password");
  assert.equal(typeof bad.json().error.details[0].message, "string");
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
