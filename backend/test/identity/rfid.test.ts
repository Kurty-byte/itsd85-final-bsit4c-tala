import assert from "node:assert/strict";
import { test } from "node:test";
import { hashUid, normalizeUid } from "../../src/identity/rfid.js";
import { generateTemporaryPassword, hashPassword, verifyPassword } from "../../src/identity/passwords.js";

test("normalizeUid uppercases and accepts only 4, 7 or 10 byte UIDs", () => {
  assert.equal(normalizeUid("04a1b2c3"), "04A1B2C3");
  assert.equal(normalizeUid("04A1B2"), null);
  assert.equal(normalizeUid("ZZZZZZZZ"), null);
  assert.equal(normalizeUid(undefined), null);
});

test("hashUid is deterministic, keyed, and 64 hex chars", async () => {
  const a = await hashUid("04A1B2C3", "secret-1");
  assert.match(a, /^[0-9a-f]{64}$/);
  assert.equal(a, await hashUid("04A1B2C3", "secret-1"));
  assert.notEqual(a, await hashUid("04A1B2C3", "secret-2"));
  assert.notEqual(a, await hashUid("04A1B2C4", "secret-1"));
});

test("passwords: argon2id hash verifies, wrong password fails, temporary passwords are 12 readable chars", async () => {
  const h = await hashPassword("correct horse");
  assert.ok(h.startsWith("$argon2id$"));
  assert.equal(await verifyPassword(h, "correct horse"), true);
  assert.equal(await verifyPassword(h, "wrong"), false);
  assert.equal(await verifyPassword("not-a-hash", "x"), false);
  const t = generateTemporaryPassword();
  assert.match(t, /^[A-HJ-NP-Z2-9]{12}$/);
  assert.notEqual(t, generateTemporaryPassword());
});
