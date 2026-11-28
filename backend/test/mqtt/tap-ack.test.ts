import assert from "node:assert/strict";
import { test } from "node:test";
import { handleEnrollMessage, handleStatusMessage, handleTapMessage, modePayload, type EnrollDeps } from "../../src/adapters/mqtt/plugin.js";
import type { Attendance } from "../../src/attendance/index.js";
import type { PublicUser } from "../../src/identity/index.js";
import { createKioskPresence } from "../../src/shared/kiosk-presence.js";
import { fail, ok } from "../../src/shared/result.js";

const calls: unknown[] = [];
const attendance = {
  tap: async (input: unknown) => {
    calls.push(input);
    return { status: "CHECKED_IN", student_name: "X", lcd_line_1: "a", lcd_line_2: "b", beep_pattern: "SHORT_DOUBLE" };
  },
} as unknown as Attendance;

const payload = (o: object) => JSON.stringify({ kiosk_id: "lab-1", rfid_uid: "04A1B2C3", recorded_at_ms: 1763164800125, ...o });

test("a valid tap is passed to attendance and its ack goes to the kiosk's ack topic", async () => {
  calls.length = 0;
  const out = await handleTapMessage(attendance, "tala/kiosk/lab-1/tap", payload({}));
  assert.equal(out?.topic, "tala/kiosk/lab-1/ack");
  assert.equal(out?.ack.status, "CHECKED_IN");
  assert.deepEqual(calls, [{ kioskId: "lab-1", rawUid: "04A1B2C3", recordedAtMs: 1763164800125 }]);
});

test("a payload kiosk_id that differs from the topic is rejected with an ack, never processed", async () => {
  calls.length = 0;
  const out = await handleTapMessage(attendance, "tala/kiosk/lab-1/tap", payload({ kiosk_id: "lab-2" }));
  assert.equal(out?.ack.status, "INVALID_CARD");
  assert.equal(calls.length, 0);
});

test("malformed JSON or fields still get an ack so the kiosk does not queue the tap", async () => {
  for (const bad of ["not json", payload({ recorded_at_ms: "soon" }), JSON.stringify({ kiosk_id: "lab-1" })]) {
    const out = await handleTapMessage(attendance, "tala/kiosk/lab-1/tap", bad);
    assert.equal(out?.ack.status, "INVALID_CARD");
  }
  assert.equal(calls.length, 0);
});

test("topics that are not a kiosk tap topic are ignored", async () => {
  assert.equal(await handleTapMessage(attendance, "tala/kiosk/lab-1/ack", payload({})), null);
  assert.equal(await handleTapMessage(attendance, "other/topic", payload({})), null);
});

const custP = { id: "c1", role: "CUSTODIAN" as const };
const enrollCalls: unknown[][] = [];
const enrollDeps = (
  owner: { id: string; f_name: string; l_name: string; full_name: string } | null,
  status: "UID_SENT" | "ALREADY_BOUND" | "NOT_LISTENING",
  overrides: Partial<EnrollDeps> = {},
): EnrollDeps => ({
  findOwner: async () => owner,
  getUser: async () => null,
  bindRfid: async () => fail("NOT_FOUND", "not mocked"),
  getArmed: () => (status === "NOT_LISTENING" ? undefined : { by: custP, mode: "SINGLE" }),
  read: (...args) => (enrollCalls.push(args), status),
  sendCardTapped: () => {},
  slideTimer: () => {},
  notifyBound: () => {},
  ...overrides,
});

test("an enroll read is answered on enroll-ack, never on ack, and never reaches attendance", async () => {
  calls.length = 0;
  enrollCalls.length = 0;
  const out = await handleEnrollMessage(enrollDeps(null, "UID_SENT"), "tala/kiosk/lab-1/enroll", payload({}));
  assert.equal(out?.topic, "tala/kiosk/lab-1/enroll-ack");
  assert.equal(out?.ack.status, "UID_SENT");
  assert.deepEqual(enrollCalls, [["lab-1", "04A1B2C3", 1763164800125, null]]);
  assert.equal(calls.length, 0);
});

test("an enroll read of a bound card names the owner; no armed socket says NOT_LISTENING", async () => {
  const bound = await handleEnrollMessage(
    enrollDeps({ id: "u1", f_name: "Ana", l_name: "Reyes", full_name: "Ana Reyes" }, "ALREADY_BOUND"),
    "tala/kiosk/lab-1/enroll",
    payload({}),
  );
  assert.equal(bound?.ack.status, "ALREADY_BOUND");
  assert.equal(bound?.ack.lcd_line_2, "Reyes, A.");
  const idle = await handleEnrollMessage(enrollDeps(null, "NOT_LISTENING"), "tala/kiosk/lab-1/enroll", payload({}));
  assert.equal(idle?.ack.status, "NOT_LISTENING");
});

test("BULK enroll mode auto-binds atomically, slides timer, and rejects duplicates or unconfirmed replacements", async () => {
  const target: PublicUser = {
    id: "u2",
    f_name: "Ben",
    m_name: null,
    l_name: "Santos",
    suffix: null,
    full_name: "Ben Santos",
    email: "ben@t.test",
    role: "STUDENT",
    student_id: "S-2",
    has_rfid: false,
    rfid_blocked_at: null,
    is_active: true,
    must_change_password: false,
    created_at: new Date().toISOString(),
    sections: [],
  };
  let slid = 0;
  const boundEvents: unknown[] = [];
  const res = await handleEnrollMessage(
    enrollDeps(null, "UID_SENT", {
      getArmed: () => ({ by: custP, mode: "BULK", targetUserId: "u2", replace: false }),
      getUser: async () => target,
      bindRfid: async () => ok({ ...target, has_rfid: true }),
      slideTimer: () => { slid++; },
      notifyBound: (_k, p) => boundEvents.push(p),
    }),
    "tala/kiosk/lab-1/enroll",
    payload({}),
  );
  assert.equal(res?.ack.status, "BOUND");
  assert.equal(res?.ack.lcd_line_1, "BOUND");
  assert.equal(res?.ack.lcd_line_2, "Santos, B.");
  assert.equal(slid, 1);
  assert.equal(boundEvents.length, 1);

  const dup = await handleEnrollMessage(
    enrollDeps({ id: "u1", f_name: "Ana", l_name: "Reyes", full_name: "Ana Reyes" }, "UID_SENT", {
      getArmed: () => ({ by: custP, mode: "BULK", targetUserId: "u2" }),
    }),
    "tala/kiosk/lab-1/enroll",
    payload({}),
  );
  assert.equal(dup?.ack.status, "ALREADY_BOUND");

  const confirm = await handleEnrollMessage(
    enrollDeps(null, "UID_SENT", {
      getArmed: () => ({ by: custP, mode: "BULK", targetUserId: "u2", replace: false }),
      getUser: async () => ({ ...target, has_rfid: true }),
    }),
    "tala/kiosk/lab-1/enroll",
    payload({}),
  );
  assert.equal(confirm?.ack.status, "CONFIRM_REPLACE");
});

test("an enroll payload kiosk_id that differs from the topic, or bad data, is rejected without a lookup", async () => {
  enrollCalls.length = 0;
  for (const bad of [payload({ kiosk_id: "lab-2" }), "not json", payload({ recorded_at_ms: "soon" })]) {
    const out = await handleEnrollMessage(enrollDeps(null, "UID_SENT"), "tala/kiosk/lab-1/enroll", bad);
    assert.equal(out?.ack.status, "NOT_LISTENING");
    assert.equal(out?.ack.lcd_line_2, "BAD DATA");
  }
  assert.equal(enrollCalls.length, 0);
  assert.equal(await handleEnrollMessage(enrollDeps(null, "UID_SENT"), "tala/kiosk/lab-1/tap", payload({})), null);
});

test("an internal failure still answers the kiosk", async () => {
  const deps = enrollDeps(null, "UID_SENT", { findOwner: async () => Promise.reject(new Error("db down")) });
  const out = await handleEnrollMessage(deps, "tala/kiosk/lab-1/enroll", payload({}));
  assert.equal(out?.ack.lcd_line_2, "SYSTEM ERROR");
});

test("handleStatusMessage updates kiosk presence and emits KIOSK_STATUS_UPDATED", async () => {
  const presence = createKioskPresence();
  const emitted: unknown[] = [];
  const deps = {
    presence,
    upsertKiosk: async () => ({ kiosk_id: "lab-1", name: "Lab 1 – Entrance", lab_id: "lab-uuid-1" }),
    emit: (e: { event: "KIOSK_STATUS_UPDATED"; payload: Record<string, unknown> }) => emitted.push(e),
  };

  assert.equal(
    await handleStatusMessage(deps, "tala/kiosk/lab-1/status", JSON.stringify({ kiosk_id: "lab-1", online: true, offline_queue_count: 3, recorded_at_ms: 1763164800125 })),
    true,
  );
  assert.equal(presence.get("lab-1")?.online, true);
  assert.equal(presence.get("lab-1")?.offlineQueueCount, 3);
  assert.equal(emitted.length, 1);

  assert.equal(await handleStatusMessage(deps, "tala/kiosk/lab-1/status", JSON.stringify({ kiosk_id: "lab-1", online: false })), true);
  assert.equal(presence.get("lab-1")?.online, false);
  assert.equal(await handleStatusMessage(deps, "tala/kiosk/lab-1/status", JSON.stringify({ kiosk_id: "other", online: true })), false);
});

test("mode payloads match the contract", () => {
  assert.deepEqual(JSON.parse(modePayload({ mode: "ENROLL", untilMs: 5 })), { mode: "ENROLL", until_ms: 5 });
  assert.deepEqual(JSON.parse(modePayload({ mode: "ATTENDANCE" })), { mode: "ATTENDANCE" });
});
