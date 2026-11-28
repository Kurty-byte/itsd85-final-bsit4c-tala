import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeHeader } from "../../src/shared/csv-headers.js";

test("normalizeHeader ignores * markers and fill-in hints from the CSV templates", () => {
  const aliases = { first_name: "f_name", geofence_radius: "geofence_radius_m", active: "is_active" };
  assert.equal(normalizeHeader("First Name *", aliases), "f_name");
  assert.equal(normalizeHeader("Email (optional - leave blank to auto-generate)"), "email");
  assert.equal(normalizeHeader("Section (optional - separate several with ;)"), "section");
  assert.equal(normalizeHeader("Student ID * (or use an Email column instead)"), "student_id");
  assert.equal(normalizeHeader("Geofence Radius (m)", aliases), "geofence_radius_m");
  assert.equal(normalizeHeader("Active (optional - true or false; default true)", aliases), "is_active");
  assert.equal(normalizeHeader("Kiosk ID [device]"), "kiosk_id");
  assert.equal(normalizeHeader("rfid_uid"), "rfid_uid");
});
