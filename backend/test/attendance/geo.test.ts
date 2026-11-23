import assert from "node:assert/strict";
import { test } from "node:test";
import { shortName } from "../../src/attendance/acks.js";
import { haversineMeters, round2 } from "../../src/attendance/geo.js";

test("haversine: same point is 0, 0.001 degree of latitude is ~111 m", () => {
  assert.equal(haversineMeters(7.8596, 125.0515, 7.8596, 125.0515), 0);
  const d = haversineMeters(7.8596, 125.0515, 7.8606, 125.0515);
  assert.ok(d > 110 && d < 112, `got ${d}`);
});

test("haversine: ~40 m is inside a 50 m fence, ~60 m is outside", () => {
  const lat = 7.8596;
  assert.ok(haversineMeters(lat, 125.0515, lat + 40 / 111_195, 125.0515) < 50);
  assert.ok(haversineMeters(lat, 125.0515, lat + 60 / 111_195, 125.0515) > 50);
});

test("round2 keeps two decimals", () => assert.equal(round2(12.34567), 12.35));

test("shortName fits an LCD using structured l_name and f_name initial", () => {
  assert.equal(shortName({ l_name: "Velasco", f_name: "Kurt" }), "Velasco, K.");
  assert.equal(shortName({ l_name: "Dela Cruz", f_name: "Juan" }), "Dela Cruz, J.");
  assert.equal(shortName({ l_name: "Prince", f_name: "" }), "Prince");
});
