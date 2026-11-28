import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { afterEach, describe, test } from "node:test";
import type { WebSocket } from "ws";
import { createHub, type Hub, type KioskMode } from "../../src/adapters/ws/plugin.js";
import { fakeClock } from "../helpers/clock.js";
import { at } from "../helpers/world.js";

class FakeSocket extends EventEmitter {
  OPEN = 1;
  readyState = 1;
  sent: { event: string; payload: Record<string, unknown> }[] = [];
  send(s: string) {
    this.sent.push(JSON.parse(s));
  }
  ping() {}
  terminate() {}
  close() {
    this.emit("close");
  }
  arm(kioskId: string, enabled = true, extra: object = {}) {
    this.emit("message", Buffer.from(JSON.stringify({ event: "ENROLL_LISTEN", payload: { kiosk_id: kioskId, enabled, ...extra } })));
  }
}

const settle = () => new Promise((r) => setImmediate(r));

describe("hub kiosk enrollment mode", () => {
  const hubs: Hub[] = [];
  afterEach(() => hubs.splice(0).forEach((h) => h.closeAll()));

  const setup = (opts: { listenMs?: number; known?: string[] } = {}) => {
    const clock = fakeClock(at("08:00"));
    const hub = createHub({ clock, enrollListenMs: opts.listenMs, isKnownKiosk: async (id) => (opts.known ?? ["lab-1", "lab-2"]).includes(id) });
    hubs.push(hub);
    const modes: [string, KioskMode][] = [];
    hub.setModeListener((id, m) => modes.push([id, m]));
    const sock = () => {
      const s = new FakeSocket();
      hub.add(s as unknown as WebSocket, { id: "c1", role: "CUSTODIAN" });
      return s;
    };
    return { hub, clock, modes, sock };
  };

  test("arming puts the kiosk in ENROLL until now + 60 s", async () => {
    const { clock, modes, sock } = setup();
    sock().arm("lab-1");
    await settle();
    assert.deepEqual(modes, [["lab-1", { mode: "ENROLL", untilMs: clock.now().getTime() + 60_000 }]]);
  });

  test("disable, socket close and timeout each return the kiosk to ATTENDANCE", async () => {
    const a = setup();
    const s1 = a.sock();
    s1.arm("lab-1");
    await settle();
    s1.arm("lab-1", false);
    assert.deepEqual(a.modes.at(-1), ["lab-1", { mode: "ATTENDANCE" }]);

    const b = setup();
    const s2 = b.sock();
    s2.arm("lab-1");
    await settle();
    s2.close();
    assert.deepEqual(b.modes.at(-1), ["lab-1", { mode: "ATTENDANCE" }]);

    const c = setup({ listenMs: 20 });
    c.sock().arm("lab-1");
    await settle();
    await new Promise((r) => setTimeout(r, 50));
    assert.deepEqual(c.modes.at(-1), ["lab-1", { mode: "ATTENDANCE" }]);
  });

  test("an unknown kiosk is ignored", async () => {
    const { modes, sock } = setup();
    sock().arm("nope");
    await settle();
    assert.equal(modes.length, 0);
  });

  test("a second socket arming the same kiosk replaces the first", async () => {
    const { hub, sock } = setup();
    const s1 = sock();
    const s2 = sock();
    s1.arm("lab-1");
    await settle();
    s2.arm("lab-1");
    await settle();
    assert.equal(hub.enrollRead("lab-1", "04A1B2C3", 1, null), "UID_SENT");
    assert.equal(s1.sent.length, 0);
    assert.equal(s2.sent.length, 1);
  });

  test("CARD_TAPPED goes only to the armed socket; no armed socket means NOT_LISTENING", async () => {
    const { hub, sock } = setup();
    const armed = sock();
    const idle = sock();
    assert.equal(hub.enrollRead("lab-1", "04A1B2C3", 1, null), "NOT_LISTENING");
    armed.arm("lab-1");
    await settle();
    assert.equal(hub.enrollRead("lab-1", "04A1B2C3", 1, { id: "u1", full_name: "Reyes, Ana" }), "ALREADY_BOUND");
    assert.equal(armed.sent[0].event, "CARD_TAPPED");
    assert.deepEqual(armed.sent[0].payload.bound_to, { id: "u1", full_name: "Reyes, Ana" });
    assert.equal(idle.sent.length, 0);
    assert.equal(hub.enrollRead("lab-2", "04A1B2C3", 1, null), "NOT_LISTENING");
  });

  test("BULK mode arms for 180 s, slides timer on scan, and emits ENROLLMENT_BOUND only to armed socket", async () => {
    const { hub, clock, modes, sock } = setup();
    const armed = sock();
    const other = sock();
    armed.arm("lab-1", true, { mode: "BULK", target_user_id: "00000000-0000-4000-8000-000000000001" });
    await settle();
    assert.deepEqual(modes.at(-1), ["lab-1", { mode: "ENROLL", untilMs: clock.now().getTime() + 180_000 }]);
    assert.deepEqual(hub.getArmed("lab-1"), { by: { id: "c1", role: "CUSTODIAN" }, mode: "BULK", targetUserId: "00000000-0000-4000-8000-000000000001", replace: undefined });

    clock.set(new Date(clock.now().getTime() + 30_000));
    hub.slideTimer("lab-1");
    assert.deepEqual(modes.at(-1), ["lab-1", { mode: "ENROLL", untilMs: clock.now().getTime() + 180_000 }]);

    hub.notifyBound("lab-1", { kiosk_id: "lab-1", user_id: "u1", full_name: "Ana Reyes", student_name: "Reyes, A." });
    assert.equal(armed.sent.at(-1)?.event, "ENROLLMENT_BOUND");
    assert.equal(other.sent.length, 0);
  });
});
