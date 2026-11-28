import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { emailLocalBase, instructorEmailLocalBase, pickFreeEmail } from "../../src/identity/student-email.js";

describe("student email generator", () => {
  test("builds s.<last>.<initials><suffix>", () => {
    assert.equal(emailLocalBase({ f_name: "Kurt Vincent", l_name: "Velasco", suffix: null }), "s.velasco.kv");
    assert.equal(emailLocalBase({ f_name: "Juan", l_name: "Dela Cruz", suffix: "Jr." }), "s.delacruz.jjr");
    assert.equal(emailLocalBase({ f_name: "Sertin Jay", l_name: "Jumao-as", suffix: null }), "s.jumaoas.sj");
    assert.equal(emailLocalBase({ f_name: "King Jan  Paul", l_name: "Jugos", suffix: "III" }), "s.jugos.kjpiii");
    assert.equal(emailLocalBase({ f_name: "Niño", l_name: "Peña", suffix: null }), "s.pena.n");
    assert.equal(emailLocalBase({ f_name: "Mary-Ann", l_name: "O'Neil", suffix: null }), "s.oneil.ma");
    assert.equal(emailLocalBase({ f_name: "李", l_name: "王", suffix: null }), null);
  });

  test("builds instructor f.<first>.<last>", () => {
    assert.equal(instructorEmailLocalBase({ f_name: "Maria Clara", l_name: "Dela Cruz" }), "f.mariaclara.delacruz");
    assert.equal(instructorEmailLocalBase({ f_name: "Niño", l_name: "Peña" }), "f.nino.pena");
    assert.equal(instructorEmailLocalBase({ f_name: "李", l_name: "Santos" }), null);
  });

  test("pickFreeEmail tie-breaks with 2, 3, … and records what it took", () => {
    const taken = new Set(["s.cruz.j@tala.cisc.edu", "s.cruz.j2@tala.cisc.edu", "s.cruz.jjr@tala.cisc.edu"]);
    assert.equal(pickFreeEmail("s.cruz.j", taken), "s.cruz.j3@tala.cisc.edu");
    assert.equal(pickFreeEmail("s.cruz.j", taken), "s.cruz.j4@tala.cisc.edu");
    assert.equal(pickFreeEmail("s.lim.l", taken), "s.lim.l@tala.cisc.edu");
  });
});
