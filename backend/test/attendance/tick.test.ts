import assert from "node:assert/strict";
import { after, before, beforeEach, describe, test } from "node:test";
import type pg from "pg";
import { closeDb, dbSkip, resetDb, testDb } from "../helpers/db.js";
import { at, makeWorld, UIDS, type World } from "../helpers/world.js";

describe("tick (rules 4 to 6)", { skip: dbSkip }, () => {
  let db: pg.Pool;
  let w: World;
  before(async () => void (db = await testDb()));
  after(closeDb);
  beforeEach(async () => {
    await resetDb(db);
    w = await makeWorld(db);
  });

  const occupy = async (uid: string, userId: string, hhmm: string, pc = w.pcs[0]) => {
    await w.tapAt(uid, hhmm);
    const [s] = (await w.sessionsOf(userId)).slice(-1);
    await w.attendance.claimSeat(w.principal(userId, "STUDENT"), s.id, { qrToken: pc.token, lat: 7.8596, lng: 125.0515 });
    return s.id as string;
  };
  const status = async (userId: string) => (await w.sessionsOf(userId))[0].status;

  test("PENDING_SEAT expires only after MORE than 10 minutes", async () => {
    await w.tapAt(UIDS.ana, "08:00");
    assert.deepEqual(await w.attendance.tick(at("08:10")), { expired: 0, awaiting: 0, unverified: 0 });
    assert.equal(await status(w.ids.ana), "PENDING_SEAT");
    assert.equal((await w.attendance.tick(at("08:11"))).expired, 1);
    assert.equal(await status(w.ids.ana), "EXPIRED");
  });

  test("a claimed PC is never expired by the seat rule", async () => {
    await occupy(UIDS.ana, w.ids.ana, "08:00");
    await w.attendance.tick(at("08:30"));
    assert.equal(await status(w.ids.ana), "OCCUPIED");
  });

  test("class end: OCCUPIED becomes AWAITING_TIMEOUT, the PC is released at once and the grace deadline is end + 30 min", async () => {
    await occupy(UIDS.ana, w.ids.ana, "08:00");
    assert.equal((await w.attendance.tick(at("09:59"))).awaiting, 0);
    w.events.all.length = 0;
    assert.equal((await w.attendance.tick(at("10:00"))).awaiting, 1);
    assert.equal(await status(w.ids.ana), "AWAITING_TIMEOUT");
    assert.equal((await db.query("SELECT status FROM workstations WHERE id = $1", [w.pcs[0].id])).rows[0].status, "AVAILABLE");
    assert.equal(w.events.of("WORKSTATION_UPDATED").length, 1);

    const list = await w.attendance.listSessions(w.principal(w.ids.ana, "STUDENT"), { limit: 10, offset: 0 });
    assert.equal(list.items[0].grace_expires_at?.getTime(), at("10:30").getTime());
  });

  test("the freed PC can be claimed by the next class straight away", async () => {
    await occupy(UIDS.ana, w.ids.ana, "08:00");
    await w.attendance.tick(at("10:00"));
    const id = await occupy(UIDS.ben, w.ids.ben, "10:01");
    assert.ok(id);
    assert.equal(await status(w.ids.ben), "OCCUPIED");
  });

  test("grace expiry: AWAITING_TIMEOUT becomes UNVERIFIED_EXIT with PENDING_REVIEW at end + 30 min", async () => {
    await occupy(UIDS.ana, w.ids.ana, "08:00");
    await w.attendance.tick(at("10:00"));
    assert.equal((await w.attendance.tick(at("10:29"))).unverified, 0);
    assert.equal((await w.attendance.tick(at("10:30"))).unverified, 1);
    const [s] = await w.sessionsOf(w.ids.ana);
    assert.deepEqual([s.status, s.review_status, s.result], ["UNVERIFIED_EXIT", "PENDING_REVIEW", "PRESENT"]);
    assert.equal(s.time_out, null);
  });

  test("a late tick catches up: OCCUPIED goes through both transitions in one run", async () => {
    await occupy(UIDS.ana, w.ids.ana, "08:00");
    assert.deepEqual(await w.attendance.tick(at("11:00")), { expired: 0, awaiting: 1, unverified: 1 });
    assert.equal(await status(w.ids.ana), "UNVERIFIED_EXIT");
  });

  test("ticking again changes nothing", async () => {
    await occupy(UIDS.ana, w.ids.ana, "08:00");
    await w.attendance.tick(at("10:31"));
    w.events.all.length = 0;
    assert.deepEqual(await w.attendance.tick(at("10:32")), { expired: 0, awaiting: 0, unverified: 0 });
    assert.equal(w.events.all.length, 0);
  });

  test("a session is judged against its own class's end, not another class's", async () => {
    await occupy(UIDS.ana, w.ids.ana, "10:05"); // CS102 runs 10:00-12:00
    await w.attendance.tick(at("11:00"));
    assert.equal(await status(w.ids.ana), "OCCUPIED");
    await w.attendance.tick(at("12:00"));
    assert.equal(await status(w.ids.ana), "AWAITING_TIMEOUT");
  });
});
