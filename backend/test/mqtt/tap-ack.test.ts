import assert from "node:assert/strict";
import { test } from "node:test";
import { handleTapMessage } from "../../src/adapters/mqtt/plugin.js";
import type { Attendance } from "../../src/attendance/index.js";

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
  const out = await handleTapMessage(attendance, "smartlab/kiosk/lab-1/tap", payload({}));
  assert.equal(out?.topic, "smartlab/kiosk/lab-1/ack");
  assert.equal(out?.ack.status, "CHECKED_IN");
  assert.deepEqual(calls, [{ kioskId: "lab-1", rawUid: "04A1B2C3", recordedAtMs: 1763164800125 }]);
});

test("a payload kiosk_id that differs from the topic is rejected with an ack, never processed", async () => {
  calls.length = 0;
  const out = await handleTapMessage(attendance, "smartlab/kiosk/lab-1/tap", payload({ kiosk_id: "lab-2" }));
  assert.equal(out?.ack.status, "INVALID_CARD");
  assert.equal(calls.length, 0);
});

test("malformed JSON or fields still get an ack so the kiosk does not queue the tap", async () => {
  for (const bad of ["not json", payload({ recorded_at_ms: "soon" }), JSON.stringify({ kiosk_id: "lab-1" })]) {
    const out = await handleTapMessage(attendance, "smartlab/kiosk/lab-1/tap", bad);
    assert.equal(out?.ack.status, "INVALID_CARD");
  }
  assert.equal(calls.length, 0);
});

test("topics that are not a kiosk tap topic are ignored", async () => {
  assert.equal(await handleTapMessage(attendance, "smartlab/kiosk/lab-1/ack", payload({})), null);
  assert.equal(await handleTapMessage(attendance, "other/topic", payload({})), null);
});
