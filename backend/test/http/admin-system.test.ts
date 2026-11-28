import assert from "node:assert/strict";
import { after, afterEach, before, beforeEach, describe, test } from "node:test";
import type pg from "pg";
import { buildApp } from "../../src/app.js";
import { createSystemStatus, type SystemStatus } from "../../src/shared/system-status.js";
import { fakeClock } from "../helpers/clock.js";
import { closeDb, dbSkip, resetDb, testDb } from "../helpers/db.js";
import { at, config, makeWorld, UIDS, type World } from "../helpers/world.js";

describe("admin audit-logs and system endpoints", { skip: dbSkip }, () => {
  let db: pg.Pool;
  let w: World;
  let clock: ReturnType<typeof fakeClock>;
  let status: SystemStatus;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let adminToken: string;
  let custToken: string;
  let instrToken: string;

  const login = async (email: string) => {
    const r = await app.inject({ method: "POST", url: "/api/v1/auth/login", payload: { email, password: "password1" } });
    assert.equal(r.statusCode, 200);
    return r.json().token as string;
  };

  before(async () => {
    db = await testDb();
  });

  beforeEach(async () => {
    await resetDb(db);
    w = await makeWorld(db);
    clock = fakeClock(at("08:00"));
    status = createSystemStatus(clock);
    app = await buildApp({ config, db, clock, status, logger: false, mqtt: false, ticker: false });
    await app.ready();
    adminToken = await login("admin@t.test");
    custToken = await login("cust@t.test");
    instrToken = await login("gil@t.test");
  });

  afterEach(async () => {
    await app?.close();
  });

  after(() => closeDb());

  test("GET /api/v1/admin/system returns db up, stale ticker before tick, flips false after markTick and true after 121s", async () => {
    const r1 = await app.inject({ method: "GET", url: "/api/v1/admin/system", headers: { authorization: `Bearer ${adminToken}` } });
    assert.equal(r1.statusCode, 200);
    const b1 = r1.json();
    assert.equal(b1.db.up, true);
    assert.equal(typeof b1.db.latency_ms, "number");
    assert.equal(b1.mqtt.connected, false);
    assert.equal(b1.ticker.stale, true);
    assert.equal(b1.ticker.last_run_at, null);
    assert.ok(Array.isArray(b1.kiosks));
    assert.equal(b1.kiosks[0].room_name, "Lab 25");

    status.markTick(clock.now());
    const r2 = await app.inject({ method: "GET", url: "/api/v1/admin/system", headers: { authorization: `Bearer ${adminToken}` } });
    assert.equal(r2.json().ticker.stale, false);

    clock.set(new Date(clock.now().getTime() + 121_000));
    const r3 = await app.inject({ method: "GET", url: "/api/v1/admin/system", headers: { authorization: `Bearer ${adminToken}` } });
    assert.equal(r3.json().ticker.stale, true);
  });

  test("CUSTODIAN gets 403 on all admin endpoints", async () => {
    for (const url of ["/api/v1/admin/system", "/api/v1/admin/audit-logs", "/api/v1/admin/audit-logs/actors"]) {
      const r = await app.inject({ method: "GET", url, headers: { authorization: `Bearer ${custToken}` } });
      assert.equal(r.statusCode, 403);
    }
  });

  test("audit-logs filters, CSV export, limit validation, and actors includes instructors", async () => {
    await app.inject({
      method: "POST",
      url: "/api/v1/laboratories",
      headers: { authorization: `Bearer ${custToken}` },
      payload: { room_name: "Lab 99", location_lat: 7.86, location_lng: 125.05 },
    });

    await w.tapAt(UIDS.ana, "08:15");
    const [sess] = await w.sessionsOf(w.ids.ana);
    await app.inject({
      method: "PATCH",
      url: `/api/v1/attendance-sessions/${sess.id}`,
      headers: { authorization: `Bearer ${instrToken}` },
      payload: { action: "set_result", result: "PRESENT" },
    });

    const filtered = await app.inject({
      method: "GET",
      url: "/api/v1/admin/audit-logs?action=LAB_CREATED",
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assert.equal(filtered.statusCode, 200);
    assert.equal(filtered.json().total, 1);
    assert.equal(filtered.json().items[0].target_label, "Lab 99");

    const csv = await app.inject({
      method: "GET",
      url: "/api/v1/admin/audit-logs?action=LAB_CREATED&export=csv",
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assert.equal(csv.statusCode, 200);
    assert.match(String(csv.headers["content-type"]), /text\/csv/);
    assert.match(csv.body, /^occurred_at,actor_name,actor_email,actor_role,action,target_type,target_id,target_label,details/);
    assert.match(csv.body, /LAB_CREATED/);

    const tooBig = await app.inject({
      method: "GET",
      url: "/api/v1/admin/audit-logs?limit=201",
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assert.equal(tooBig.statusCode, 400);

    const actors = await app.inject({
      method: "GET",
      url: "/api/v1/admin/audit-logs/actors",
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assert.equal(actors.statusCode, 200);
    const roles = (actors.json().items as { role: string }[]).map((a) => a.role);
    assert.ok(roles.includes("INSTRUCTOR"));
    assert.ok(roles.includes("CUSTODIAN"));
    assert.ok(roles.includes("ADMIN"));
  });
});
