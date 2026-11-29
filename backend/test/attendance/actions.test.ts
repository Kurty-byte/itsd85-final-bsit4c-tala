import assert from "node:assert/strict";
import { after, before, beforeEach, describe, test } from "node:test";
import type pg from "pg";
import { closeDb, dbSkip, resetDb, testDb } from "../helpers/db.js";
import { at, makeWorld, UIDS, type World } from "../helpers/world.js";

const LAB = { lat: 7.8596, lng: 125.0515 };
const FAR = { lat: 7.8596 + 0.001, lng: 125.0515 }; // ~111 m north, outside the 50 m fence

describe("claimSeat, remoteTimeout, review, setResult", { skip: dbSkip }, () => {
  let db: pg.Pool;
  let w: World;
  before(async () => void (db = await testDb()));
  after(closeDb);
  beforeEach(async () => {
    await resetDb(db);
    w = await makeWorld(db);
  });

  const student = (id: string) => w.principal(id, "STUDENT");
  const checkIn = async (uid: string, userId: string, hhmm = "08:00") => {
    await w.tapAt(uid, hhmm);
    return (await w.sessionsOf(userId)).at(-1)!.id as string;
  };
  const claim = (who: string, sessionId: string, token = w.pcs[0].token, pos: { lat: number; lng: number } = LAB) =>
    w.attendance.claimSeat(student(who), sessionId, { qrToken: token, ...pos });
  /** An UNVERIFIED_EXIT: claimed, then the grace window ran out. */
  const unverified = async () => {
    const id = await checkIn(UIDS.ana, w.ids.ana);
    await claim(w.ids.ana, id);
    await w.attendance.tick(at("10:31"));
    return id;
  };

  describe("claimSeat (rule 2)", () => {
    test("moves the session to OCCUPIED, marks the PC, stores the GPS fix and announces both", async () => {
      const id = await checkIn(UIDS.ana, w.ids.ana);
      const r = await claim(w.ids.ana, id);
      assert.equal(r.ok && r.value.status, "OCCUPIED");
      assert.equal(r.ok && r.value.pc_number, 1);
      const [s] = await w.sessionsOf(w.ids.ana);
      assert.equal(Number(s.claim_lat), LAB.lat);
      assert.equal((await db.query("SELECT status FROM workstations WHERE id = $1", [w.pcs[0].id])).rows[0].status, "OCCUPIED");
      assert.equal(w.events.of("WORKSTATION_UPDATED").length, 1);
      assert.equal((w.events.of("SESSION_UPDATED").at(-1)?.payload as { status: string } | undefined)?.status, "OCCUPIED");
    });

    test("a claim from the other side of the planet is still a clean 422 (distance column must not overflow)", async () => {
      const id = await checkIn(UIDS.ana, w.ids.ana);
      const r = await claim(w.ids.ana, id, w.pcs[0].token, { lat: -LAB.lat, lng: LAB.lng + 180 });
      assert.ok(!r.ok && r.error.code === "OUT_OF_GEOFENCE");
    });

    test("outside the geofence: 422 OUT_OF_GEOFENCE with the distance, nothing changes, the attempt is logged without coordinates", async () => {
      const id = await checkIn(UIDS.ana, w.ids.ana);
      const r = await claim(w.ids.ana, id, w.pcs[0].token, FAR);
      assert.ok(!r.ok && r.error.code === "OUT_OF_GEOFENCE");
      assert.ok(!r.ok && Number(r.error.details?.distance_m) > 100);
      assert.equal((await w.sessionsOf(w.ids.ana))[0].status, "PENDING_SEAT");
      assert.equal((await db.query("SELECT status FROM workstations WHERE id = $1", [w.pcs[0].id])).rows[0].status, "AVAILABLE");
      const log = (await db.query("SELECT payload, distance_m FROM telemetry_logs WHERE event_type = 'QR_CLAIM'")).rows;
      assert.equal(log.length, 1);
      assert.equal(log[0].payload.outcome, "BLOCKED");
      assert.ok(Number(log[0].distance_m) > 100);
      assert.ok(!JSON.stringify(log[0].payload).includes("7.85"), "blocked attempts must not store coordinates");
      assert.equal((await claim(w.ids.ana, id)).ok, true, "the student may retry from inside the fence");
    });

    test("rejects an unknown QR, a PC in maintenance, someone else's session and a session in the wrong state", async () => {
      const id = await checkIn(UIDS.ana, w.ids.ana);
      const code = async (r: ReturnType<typeof claim>) => {
        const x = await r;
        return x.ok ? "OK" : x.error.code;
      };
      assert.equal(await code(claim(w.ids.ana, id, "no-such-token")), "INVALID_QR");
      await db.query("UPDATE workstations SET status = 'MAINTENANCE' WHERE id = $1", [w.pcs[0].id]);
      assert.equal(await code(claim(w.ids.ana, id)), "WORKSTATION_UNAVAILABLE");
      assert.equal(await code(claim(w.ids.ben, id, w.pcs[1].token)), "FORBIDDEN");
      assert.equal(await code(claim(w.ids.ana, id, w.pcs[1].token)), "OK");
      assert.equal(await code(claim(w.ids.ana, id, w.pcs[2].token)), "INVALID_STATE"); // already OCCUPIED
    });

    test("two students racing for one PC: exactly one wins, the other gets WORKSTATION_UNAVAILABLE", async () => {
      const a = await checkIn(UIDS.ana, w.ids.ana);
      const b = await checkIn(UIDS.ben, w.ids.ben);
      const results = await Promise.all([claim(w.ids.ana, a), claim(w.ids.ben, b)]);
      assert.equal(results.filter((r) => r.ok).length, 1);
      const loser = results.find((r) => !r.ok);
      assert.ok(loser && !loser.ok && loser.error.code === "WORKSTATION_UNAVAILABLE");
      assert.equal((await db.query("SELECT 1 FROM attendance_sessions WHERE status = 'OCCUPIED'")).rowCount, 1);
    });
  });

  describe("remoteTimeout (rule 6)", () => {
    const awaiting = async () => {
      const id = await checkIn(UIDS.ana, w.ids.ana, "09:00");
      await claim(w.ids.ana, id);
      await w.attendance.tick(at("10:00"));
      w.clock.set(at("10:10"));
      return id;
    };

    test("completes an AWAITING_TIMEOUT session from inside the fence", async () => {
      const id = await awaiting();
      const r = await w.attendance.remoteTimeout(student(w.ids.ana), id, LAB);
      assert.equal(r.ok && r.value.status, "COMPLETED");
      const [s] = await w.sessionsOf(w.ids.ana);
      assert.equal(s.time_out.getTime(), at("10:10").getTime());
      assert.equal(Number(s.timeout_lat), LAB.lat);
    });

    test("outside the fence it is blocked and logged, the session stays AWAITING_TIMEOUT and a retry works", async () => {
      const id = await awaiting();
      const r = await w.attendance.remoteTimeout(student(w.ids.ana), id, FAR);
      assert.ok(!r.ok && r.error.code === "OUT_OF_GEOFENCE");
      assert.equal((await w.sessionsOf(w.ids.ana))[0].status, "AWAITING_TIMEOUT");
      const log = (await db.query("SELECT payload FROM telemetry_logs WHERE event_type = 'REMOTE_TIMEOUT'")).rows;
      assert.equal(log[0].payload.outcome, "BLOCKED");
      assert.equal((await w.attendance.remoteTimeout(student(w.ids.ana), id, LAB)).ok, true);
    });

    test("only for an AWAITING_TIMEOUT session of your own", async () => {
      const id = await checkIn(UIDS.ana, w.ids.ana);
      const early = await w.attendance.remoteTimeout(student(w.ids.ana), id, LAB);
      assert.ok(!early.ok && early.error.code === "INVALID_STATE");
      const other = await w.attendance.remoteTimeout(student(w.ids.ben), id, LAB);
      assert.ok(!other.ok && other.error.code === "FORBIDDEN");
    });
  });

  describe("review and setResult (rules 6 and 12, SPEC section 5 scoping)", () => {
    test("the owning instructor approves: review_status APPROVED, result untouched", async () => {
      const id = await unverified();
      const r = await w.attendance.review(w.principal(w.ids.instructor, "INSTRUCTOR"), id, "APPROVED");
      assert.ok(r.ok);
      assert.deepEqual([r.value.review_status, r.value.result], ["APPROVED", "PRESENT"]);
    });

    test("rejecting sets result ABSENT", async () => {
      const id = await unverified();
      const r = await w.attendance.review(w.principal(w.ids.instructor, "INSTRUCTOR"), id, "REJECTED");
      assert.ok(r.ok);
      assert.deepEqual([r.value.review_status, r.value.result], ["REJECTED", "ABSENT"]);
    });

    test("a custodian may review any session; another instructor may not", async () => {
      const id = await unverified();
      const other = await w.attendance.review(w.principal(w.ids.otherInstructor, "INSTRUCTOR"), id, "APPROVED");
      assert.ok(!other.ok && other.error.code === "FORBIDDEN");
      assert.equal((await w.attendance.review(w.principal(w.ids.custodian, "CUSTODIAN"), id, "APPROVED")).ok, true);
    });

    test("only an UNVERIFIED_EXIT can be reviewed", async () => {
      const id = await checkIn(UIDS.ben, w.ids.ben);
      const r = await w.attendance.review(w.principal(w.ids.instructor, "INSTRUCTOR"), id, "APPROVED");
      assert.ok(!r.ok && r.error.code === "INVALID_STATE");
    });

    test("set_result: the owning instructor can override at any time; custodians and other instructors cannot", async () => {
      const id = await checkIn(UIDS.ben, w.ids.ben);
      const ok = await w.attendance.setResult(w.principal(w.ids.instructor, "INSTRUCTOR"), id, "ABSENT");
      assert.equal(ok.ok && ok.value.result, "ABSENT");
      for (const who of [w.principal(w.ids.custodian, "CUSTODIAN"), w.principal(w.ids.otherInstructor, "INSTRUCTOR")]) {
        const r = await w.attendance.setResult(who, id, "PRESENT");
        assert.ok(!r.ok && r.error.code === "FORBIDDEN");
      }
      assert.equal((await w.sessionsOf(w.ids.ben))[0].result, "ABSENT");
    });

    test("an unknown session is NOT_FOUND", async () => {
      const r = await w.attendance.setResult(w.principal(w.ids.instructor, "INSTRUCTOR"), "00000000-0000-0000-0000-000000000000", "PRESENT");
      assert.ok(!r.ok && r.error.code === "NOT_FOUND");
    });
  });
});
