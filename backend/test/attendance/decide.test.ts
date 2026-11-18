import assert from "node:assert/strict";
import { test } from "node:test";
import { decide, type SessionRow } from "../../src/attendance/decide.js";

const at = (hhmm: string) => new Date(`2026-11-16T${hhmm}:00+08:00`);
const row = (over: Partial<SessionRow> = {}): SessionRow => ({
  id: "s1",
  status: "PENDING_SEAT",
  time_in: at("08:00"),
  class_end: at("10:00"),
  workstation_id: null,
  notes: [],
  review_status: "NONE",
  ...over,
});

test("no sessions: tap-in", () => assert.deepEqual(decide([], at("08:00")), { kind: "TAP_IN" }));
test("completed session: tap-in (re-entry)", () => assert.deepEqual(decide([row({ status: "COMPLETED" })], at("09:00")), { kind: "TAP_IN" }));

test("OCCUPIED during class: tap-out frees the PC", () => {
  const s = row({ status: "OCCUPIED", workstation_id: "pc1" });
  assert.deepEqual(decide([s], at("09:30")), { kind: "CLOSE", session: s, freePc: true });
});

test("AWAITING_TIMEOUT: door tap closes it, PC already released", () => {
  const s = row({ status: "AWAITING_TIMEOUT", workstation_id: "pc1" });
  assert.deepEqual(decide([s], at("10:05")), { kind: "CLOSE", session: s, freePc: false });
});

test("OCCUPIED after class end but before the tick: still closes and frees the PC", () => {
  const s = row({ status: "OCCUPIED", workstation_id: "pc1" });
  assert.deepEqual(decide([s], at("10:00")), { kind: "CLOSE", session: s, freePc: true });
});

test("PENDING_SEAT: re-tap within 10 minutes confirms, after that is an unclaimed exit", () => {
  const s = row();
  assert.equal(decide([s], at("08:10")).kind, "CONFIRM");
  assert.equal(decide([s], at("08:11")).kind, "UNCLAIMED_EXIT");
});

test("EXPIRED: unclaimed exit while the class runs or ended <= 30 min ago, tap-in after", () => {
  const s = row({ status: "EXPIRED" });
  assert.equal(decide([s], at("08:20")).kind, "UNCLAIMED_EXIT");
  assert.equal(decide([s], at("10:30")).kind, "UNCLAIMED_EXIT");
  assert.equal(decide([s], at("10:31")).kind, "TAP_IN");
});

test("EXPIRED session seen by a batch tap recorded inside its 10 minutes: confirm", () => {
  assert.equal(decide([row({ status: "EXPIRED" })], at("08:05")).kind, "CONFIRM");
});

test("rule 14: batch tap-out recorded inside the grace window completes an UNVERIFIED_EXIT", () => {
  const s = row({ status: "UNVERIFIED_EXIT", review_status: "PENDING_REVIEW", workstation_id: "pc1" });
  assert.deepEqual(decide([s], at("09:50")), { kind: "CLOSE", session: s, freePc: false });
  assert.deepEqual(decide([s], at("10:20")), { kind: "CLOSE", session: s, freePc: false });
});

test("UNVERIFIED_EXIT recorded after the grace window, or an unclaimed exit, is final", () => {
  assert.equal(decide([row({ status: "UNVERIFIED_EXIT" })], at("10:31")).kind, "TAP_IN");
  assert.equal(decide([row({ status: "UNVERIFIED_EXIT", notes: ["UNCLAIMED_SEAT_EXIT"] })], at("09:00")).kind, "TAP_IN");
});

test("back-to-back classes: an OCCUPIED session beats an AWAITING_TIMEOUT one", () => {
  const next = row({ id: "s2", status: "OCCUPIED", time_in: at("10:00"), class_end: at("12:00"), workstation_id: "pc2" });
  const prev = row({ id: "s1", status: "AWAITING_TIMEOUT" });
  const d = decide([next, prev], at("10:05"));
  assert.equal(d.kind === "CLOSE" && d.session.id, "s2");
});
