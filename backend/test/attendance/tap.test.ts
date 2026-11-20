import assert from "node:assert/strict";
import { after, before, beforeEach, describe, test } from "node:test";
import type pg from "pg";
import { closeDb, dbSkip, resetDb, testDb } from "../helpers/db.js";
import { at, makeWorld, ms, UIDS, type World } from "../helpers/world.js";

describe("tap (SPEC section 2, rules 1 and 7 to 14)", { skip: dbSkip }, () => {
  let db: pg.Pool;
  let w: World;
  before(async () => void (db = await testDb()));
  after(closeDb);
  beforeEach(async () => {
    await resetDb(db);
    w = await makeWorld(db);
  });

  const claim = async (userId: string, pc = w.pcs[0]) => {
    const [s] = (await w.sessionsOf(userId)).slice(-1);
    return w.attendance.claimSeat(w.principal(userId, "STUDENT"), s.id, { qrToken: pc.token, lat: 7.8596, lng: 125.0515 });
  };

  test("tap-in on time creates a PENDING_SEAT session marked PRESENT", async () => {
    const ack = await w.tapAt(UIDS.ana, "08:05");
    assert.deepEqual(ack, { status: "CHECKED_IN", student_name: "Reyes, A.", lcd_line_1: "CHECKED IN", lcd_line_2: "SCAN PC QR CODE", beep_pattern: "SHORT_DOUBLE" });
    const [s] = await w.sessionsOf(w.ids.ana);
    assert.equal(s.status, "PENDING_SEAT");
    assert.equal(s.result, "PRESENT");
    assert.equal(s.schedule_id, w.ids.cs101);
    assert.equal(w.events.of("SESSION_UPDATED").length, 1);
  });

  test("late and absent classification: +10 PRESENT, +30 LATE, after that ABSENT but still checked in", async () => {
    assert.equal((await w.tapAt(UIDS.ana, "08:10")).lcd_line_2, "SCAN PC QR CODE");
    assert.equal((await w.tapAt(UIDS.ben, "08:11")).lcd_line_2, "LATE");
    assert.equal((await w.tapAt(UIDS.carla, "08:31")).lcd_line_2, "MARKED ABSENT");
    assert.equal((await w.sessionsOf(w.ids.ben))[0].result, "LATE");
    const absent = (await w.sessionsOf(w.ids.carla))[0];
    assert.equal(absent.result, "ABSENT");
    assert.equal(absent.status, "PENDING_SEAT"); // an ABSENT tap still gets a normal session
  });

  test("class window opens 15 minutes early and closes at end_time", async () => {
    assert.equal((await w.tapAt(UIDS.ana, "07:40")).status, "NO_SCHEDULE");
    assert.equal((await w.tapAt(UIDS.ana, "07:45")).status, "CHECKED_IN");
    assert.equal((await w.tapAt(UIDS.ben, "12:00")).status, "NO_SCHEDULE");
    assert.equal((await w.sessionsOf(w.ids.ben)).length, 0);
  });

  test("a second tap within 10 minutes re-confirms and changes nothing", async () => {
    await w.tapAt(UIDS.ana, "08:00");
    const ack = await w.tapAt(UIDS.ana, "08:05");
    assert.equal(ack.status, "ALREADY_CHECKED_IN");
    assert.equal((await w.sessionsOf(w.ids.ana)).length, 1);
  });

  test("rule 9: a duplicate delivery returns the stored ack and writes nothing", async () => {
    const first = await w.tapAt(UIDS.ana, "08:00");
    const events = w.events.all.length;
    const again = await w.tapAt(UIDS.ana, "08:00"); // same kiosk, uid and recorded_at_ms
    assert.deepEqual(again, first);
    assert.equal((await w.sessionsOf(w.ids.ana)).length, 1);
    assert.equal(w.events.all.length, events);
    const logs = await db.query("SELECT uid_hash, ack, payload FROM telemetry_logs WHERE event_type = 'LIVE_TAP'");
    assert.equal(logs.rowCount, 1);
    assert.deepEqual(logs.rows[0].ack, first);
    assert.ok(!JSON.stringify(logs.rows[0].payload).includes(UIDS.ana), "raw UID must never be stored");
  });

  test("rule 9: concurrent duplicates create exactly one session", async () => {
    const acks = await Promise.all(Array.from({ length: 5 }, () => w.tapAt(UIDS.ana, "08:00")));
    assert.ok(acks.every((a) => a.status === "CHECKED_IN"));
    assert.equal((await w.sessionsOf(w.ids.ana)).length, 1);
  });

  test("rejected cards: unknown, inactive, blocked, non-student. All logged, none create a session", async () => {
    assert.equal((await w.tapAt(UIDS.stranger, "08:00")).lcd_line_2, "UNKNOWN CARD");
    await db.query("UPDATE users SET is_active = FALSE WHERE id = $1", [w.ids.ana]);
    assert.equal((await w.tapAt(UIDS.ana, "08:00")).lcd_line_2, "ACCOUNT INACTIVE");
    await db.query("UPDATE users SET rfid_blocked_at = NOW() WHERE id = $1", [w.ids.ben]);
    assert.equal((await w.tapAt(UIDS.ben, "08:00")).lcd_line_2, "CARD BLOCKED");
    const prof = await w.tapAt(UIDS.prof, "08:00");
    assert.deepEqual([prof.status, prof.lcd_line_2], ["INVALID_CARD", "NOT A STUDENT"]);
    assert.equal((await db.query("SELECT 1 FROM attendance_sessions")).rowCount, 0);
    assert.equal((await db.query("SELECT 1 FROM telemetry_logs WHERE ack IS NOT NULL")).rowCount, 4);
  });

  test("a blocked card stays bound and unblocking restores check-in", async () => {
    await db.query("UPDATE users SET rfid_blocked_at = NOW() WHERE id = $1", [w.ids.ana]);
    assert.equal((await w.tapAt(UIDS.ana, "08:00")).status, "INVALID_CARD");
    await db.query("UPDATE users SET rfid_blocked_at = NULL WHERE id = $1", [w.ids.ana]);
    assert.equal((await w.tapAt(UIDS.ana, "08:01")).status, "CHECKED_IN");
  });

  test("unknown kiosk is rejected; inactive laboratory is rejected and logged", async () => {
    const unknown = await w.attendance.tap({ kioskId: "nope", rawUid: UIDS.ana, recordedAtMs: ms("08:00") });
    assert.equal(unknown.lcd_line_2, "UNKNOWN KIOSK");
    await db.query("UPDATE laboratories SET is_active = FALSE");
    assert.equal((await w.tapAt(UIDS.ana, "08:00")).lcd_line_2, "LAB INACTIVE");
    assert.equal((await w.sessionsOf(w.ids.ana)).length, 0);
  });

  test("rule 8: a student who is not on the roster is rejected with NOT ON ROSTER and gets no session", async () => {
    await w.facilities.rosters.replace(w.ids.cs101, w.principal(w.ids.custodian, "CUSTODIAN"), [w.ids.ana]);
    const ack = await w.tapAt(UIDS.carla, "08:00");
    assert.deepEqual([ack.status, ack.lcd_line_2], ["NO_SCHEDULE", "NOT ON ROSTER"]);
    assert.equal((await w.sessionsOf(w.ids.carla)).length, 0);
    assert.equal((await w.db.query("SELECT 1 FROM telemetry_logs WHERE uid_hash IS NOT NULL AND ack->>'lcd_line_2' = 'NOT ON ROSTER'")).rowCount, 1); // still logged
    assert.equal((await w.tapAt(UIDS.ana, "08:00")).status, "CHECKED_IN");
  });

  test("rule 8: an offline batch scan of a student off the roster is rejected the same way", async () => {
    await w.facilities.rosters.replace(w.ids.cs101, w.principal(w.ids.custodian, "CUSTODIAN"), [w.ids.ana]);
    w.clock.set(at("08:05"));
    const acks = await w.attendance.ingestBatch("lab-1", [{ rfidUid: UIDS.carla, recordedAtMs: at("08:00").getTime() }]);
    assert.equal(acks[0].lcd_line_2, "NOT ON ROSTER");
    assert.equal((await w.sessionsOf(w.ids.carla)).length, 0);
  });

  test("rule 10: a live tap more than 5 minutes off server time is processed at server time with CLOCK_SKEW", async () => {
    w.clock.set(at("08:00"));
    await w.attendance.tap({ kioskId: "lab-1", rawUid: UIDS.ana, recordedAtMs: ms("08:20") });
    const [s] = await w.sessionsOf(w.ids.ana);
    assert.deepEqual(s.notes, ["CLOCK_SKEW"]);
    assert.equal(s.time_in.getTime(), at("08:00").getTime());
    // within tolerance: recorded time is kept
    await w.attendance.tap({ kioskId: "lab-1", rawUid: UIDS.ben, recordedAtMs: ms("08:04") });
    assert.equal((await w.sessionsOf(w.ids.ben))[0].time_in.getTime(), at("08:04").getTime());
  });

  test("overlapping windows: the roster that has the student wins, otherwise the later class", async () => {
    const cust = w.principal(w.ids.custodian, "CUSTODIAN");
    await w.facilities.rosters.replace(w.ids.cs101, cust, [w.ids.ana, w.ids.ben]);
    await w.facilities.rosters.replace(w.ids.cs102, cust, [w.ids.ben, w.ids.carla]);
    await w.tapAt(UIDS.ana, "09:50"); // CS101 ends 10:00, CS102 opens 09:45; only CS101 lists Ana
    assert.equal((await w.sessionsOf(w.ids.ana))[0].schedule_id, w.ids.cs101);
    await w.tapAt(UIDS.carla, "09:50"); // only CS102 lists Carla
    assert.equal((await w.sessionsOf(w.ids.carla))[0].schedule_id, w.ids.cs102);
    await w.tapAt(UIDS.ben, "09:50"); // both list Ben -> the later class
    assert.equal((await w.sessionsOf(w.ids.ben))[0].schedule_id, w.ids.cs102);
  });

  test("full cycle: tap-in, claim a PC, tap-out completes the session and frees the PC", async () => {
    await w.tapAt(UIDS.ana, "08:00");
    assert.equal((await claim(w.ids.ana)).ok, true);
    w.clock.set(at("09:00"));
    const ack = await w.tapAt(UIDS.ana, "09:00");
    assert.equal(ack.status, "CHECKED_OUT");
    const [s] = await w.sessionsOf(w.ids.ana);
    assert.equal(s.status, "COMPLETED");
    assert.equal(s.time_out.getTime(), at("09:00").getTime());
    assert.equal((await db.query("SELECT status FROM workstations WHERE id = $1", [w.pcs[0].id])).rows[0].status, "AVAILABLE");
  });

  test("A2: an expired seat is turned into an UNVERIFIED_EXIT by the next door tap, then a tap checks in again", async () => {
    await w.tapAt(UIDS.ana, "08:00");
    await w.attendance.tick(at("08:11"));
    assert.equal((await w.sessionsOf(w.ids.ana))[0].status, "EXPIRED");

    const exit = await w.tapAt(UIDS.ana, "08:20");
    assert.deepEqual([exit.status, exit.lcd_line_2], ["CHECKED_OUT", "NO PC CLAIMED"]);
    const [s] = await w.sessionsOf(w.ids.ana);
    assert.deepEqual([s.status, s.review_status, s.notes], ["UNVERIFIED_EXIT", "PENDING_REVIEW", ["UNCLAIMED_SEAT_EXIT"]]);

    const again = await w.tapAt(UIDS.ana, "08:21"); // A3: re-entry
    assert.equal(again.status, "CHECKED_IN");
    const all = await w.sessionsOf(w.ids.ana);
    assert.equal(all.length, 2);
    assert.equal(all[1].result, "PRESENT", "re-entry keeps the first session's result");
  });

  test("A3: re-entry after a break copies the day's first result instead of turning LATE or ABSENT", async () => {
    await w.tapAt(UIDS.ana, "08:00");
    await claim(w.ids.ana);
    w.clock.set(at("09:00"));
    await w.tapAt(UIDS.ana, "09:00");
    const back = await w.tapAt(UIDS.ana, "09:10"); // 70 minutes after start: would be ABSENT on its own
    assert.equal(back.lcd_line_2, "SCAN PC QR CODE");
    assert.equal((await w.sessionsOf(w.ids.ana))[1].result, "PRESENT");
  });

  test("A4: a door tap during the grace window closes the session; the next tap checks into the next class", async () => {
    await w.tapAt(UIDS.ana, "09:00");
    await claim(w.ids.ana);
    await w.attendance.tick(at("10:00"));
    assert.equal((await w.sessionsOf(w.ids.ana))[0].status, "AWAITING_TIMEOUT");

    w.clock.set(at("10:05"));
    assert.equal((await w.tapAt(UIDS.ana, "10:05")).status, "CHECKED_OUT");
    assert.equal((await w.sessionsOf(w.ids.ana))[0].status, "COMPLETED");
    const next = await w.tapAt(UIDS.ana, "10:06");
    assert.equal(next.status, "CHECKED_IN");
    assert.equal((await w.sessionsOf(w.ids.ana))[1].schedule_id, w.ids.cs102);
  });

  test("a student can be AWAITING_TIMEOUT for one class and in the room for the next", async () => {
    await w.tapAt(UIDS.ana, "09:00");
    await claim(w.ids.ana);
    await w.attendance.tick(at("10:00"));
    // The unique index only covers PENDING_SEAT and OCCUPIED, so the next class's session can open while this grace window is still open.
    await db.query("INSERT INTO attendance_sessions (user_id, schedule_id, time_in, status, result) VALUES ($1, $2, $3, 'PENDING_SEAT', 'PRESENT')", [w.ids.ana, w.ids.cs102, at("10:01")]);
    assert.equal((await w.sessionsOf(w.ids.ana)).length, 2);
  });

  test("rule 14: an offline tap-out recorded before the ticker moved the session completes it and clears the pending review", async () => {
    await w.liveTap(UIDS.ana, "08:00");
    await claim(w.ids.ana);
    await w.attendance.tick(at("10:30")); // outage: nobody saw the 09:50 tap-out
    const [stuck] = await w.sessionsOf(w.ids.ana);
    assert.deepEqual([stuck.status, stuck.review_status], ["UNVERIFIED_EXIT", "PENDING_REVIEW"]);

    w.clock.set(at("11:00"));
    const [ack] = await w.attendance.ingestBatch("lab-1", [{ rfidUid: UIDS.ana, recordedAtMs: ms("09:50") }]);
    assert.equal(ack.status, "CHECKED_OUT");
    const [done] = await w.sessionsOf(w.ids.ana);
    assert.deepEqual([done.status, done.review_status], ["COMPLETED", "NONE"]);
    assert.equal(done.time_out.getTime(), at("09:50").getTime());
    assert.equal((await db.query("SELECT 1 FROM telemetry_logs WHERE event_type = 'OFFLINE_BATCH'")).rowCount, 1);
  });

  test("rule 14: a review already decided stands; only time_out is filled in", async () => {
    await w.liveTap(UIDS.ana, "08:00");
    await claim(w.ids.ana);
    await w.attendance.tick(at("10:30"));
    const [s] = await w.sessionsOf(w.ids.ana);
    await w.attendance.review(w.principal(w.ids.instructor, "INSTRUCTOR"), s.id, "REJECTED");
    w.clock.set(at("11:00"));
    await w.attendance.ingestBatch("lab-1", [{ rfidUid: UIDS.ana, recordedAtMs: ms("09:50") }]);
    const [after] = await w.sessionsOf(w.ids.ana);
    assert.deepEqual([after.status, after.review_status, after.result], ["COMPLETED", "REJECTED", "ABSENT"]);
  });

  test("rule 14: an old offline tap-in is stored as EXPIRED and cannot block the student's live session", async () => {
    w.clock.set(at("11:00"));
    await w.attendance.ingestBatch("lab-1", [{ rfidUid: UIDS.ana, recordedAtMs: ms("08:00") }]);
    const [old] = await w.sessionsOf(w.ids.ana);
    assert.deepEqual([old.status, old.result, old.time_in.getTime()], ["EXPIRED", "PRESENT", at("08:00").getTime()]);
    assert.equal((await w.tapAt(UIDS.ana, "11:00")).status, "CHECKED_IN"); // CS102 is running
  });

  test("a batch applies scans in recorded order, acks each, and one bad scan does not sink the rest", async () => {
    w.clock.set(at("11:00"));
    const acks = await w.attendance.ingestBatch("lab-1", [
      { rfidUid: "not-a-uid", recordedAtMs: ms("08:30") },
      { rfidUid: UIDS.ben, recordedAtMs: ms("08:05") },
      { rfidUid: UIDS.ana, recordedAtMs: ms("08:00") },
    ]);
    assert.deepEqual(acks.map((a) => a.status), ["CHECKED_IN", "CHECKED_IN", "INVALID_CARD"]); // sorted by recorded time
    assert.equal((await w.sessionsOf(w.ids.ana)).length, 1);
    // the same batch replayed is idempotent
    const replay = await w.attendance.ingestBatch("lab-1", [{ rfidUid: UIDS.ana, recordedAtMs: ms("08:00") }]);
    assert.equal(replay[0].status, "CHECKED_IN");
    assert.equal((await w.sessionsOf(w.ids.ana)).length, 1);
  });

  test("CARD_TAPPED is emitted for live taps (known or unknown card) with the raw UID, never for batch taps", async () => {
    await w.tapAt(UIDS.stranger, "08:00");
    await w.tapAt(UIDS.ana, "08:01");
    const tapped = w.events.of("CARD_TAPPED").map((e) => e.payload as { bound_to: { full_name: string } | null; rfid_uid: string });
    assert.deepEqual(tapped.map((t) => t.bound_to?.full_name ?? null), [null, "Reyes, Ana"]);
    w.events.all.length = 0;
    await w.attendance.ingestBatch("lab-1", [{ rfidUid: UIDS.ben, recordedAtMs: ms("08:02") }]);
    assert.equal(w.events.of("CARD_TAPPED").length, 0);
  });
});
