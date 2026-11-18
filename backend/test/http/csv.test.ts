import assert from "node:assert/strict";
import { test } from "node:test";
import { toCsv } from "../../src/adapters/http/csv.js";

test("toCsv quotes commas, quotes and newlines, and neutralizes spreadsheet formulas", () => {
  const out = toCsv(["a", "b"], [{ a: 'Velasco, "K"', b: "=cmd()" }, { a: null, b: 5 }]);
  assert.equal(out, 'a,b\r\n"Velasco, ""K""",\'=cmd()\r\n,5\r\n');
});
