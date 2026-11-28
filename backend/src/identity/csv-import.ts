import { parse } from "csv-parse/sync";
import { recordAudit } from "../audit/record.js";
import type { Db } from "../db/pool.js";
import { tx } from "../db/tx.js";
import { normalizeHeader } from "../shared/csv-headers.js";
import type { Principal } from "../shared/principal.js";
import { hashUid, normalizeUid } from "./rfid.js";
import { generateTemporaryPassword, hashPassword } from "./passwords.js";
import { fillGeneratedEmails, instructorEmailLocalBase } from "./student-email.js";
import type { ImportError } from "./types.js";

export const MAX_IMPORT_ROWS = 500;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const REQUIRED_STUDENT = ["f_name", "l_name", "student_id"];
const REQUIRED_INSTRUCTOR = ["f_name", "l_name"];

export const USER_HEADER_ALIASES: Record<string, string> = {
  first_name: "f_name",
  middle_name: "m_name",
  last_name: "l_name",
  sections: "section",
};

export interface ParsedStudentRow {
  row: number;
  f_name: string;
  m_name: string | null;
  l_name: string;
  suffix: string | null;
  /** null when the cell is blank: a `s.<last>.<initials>@tala.cisc.edu` address is generated on create. */
  email: string | null;
  student_id: string;
  uid: string | null;
  sections: string[];
}

export interface ParsedInstructorRow {
  row: number;
  f_name: string;
  m_name: string | null;
  l_name: string;
  suffix: string | null;
  email: string | null;
}

export type ParseCsvResult =
  | { ok: true; rows: ParsedStudentRow[]; errors: ImportError[] }
  | { ok: false; errors: ImportError[] };

function parseSectionNames(raw: string | undefined): string[] {
  if (!raw) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(";")) {
    const t = part.trim();
    if (!t) continue;
    const key = t.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(t);
    }
  }
  return out;
}

/**
 * Parses and validates student CSV rows (accepts plain readable headers like `First Name, Student ID, Section, RFID UID`
 * and legacy `f_name,m_name,l_name,suffix,email,student_id[,section][,rfid_uid]`). `row` in errors counts the header as row 1.
 */
export function parseStudentCsv(csv: string): ParseCsvResult {
  let records: Record<string, string>[];
  try {
    records = parse(csv, {
      columns: (h: string[]) => h.map((x) => normalizeHeader(x, USER_HEADER_ALIASES)),
      skip_empty_lines: true,
      trim: true,
      bom: true,
    });
  } catch (err) {
    return { ok: false, errors: [{ row: 1, field: "file", message: `cannot parse CSV: ${(err as Error).message}` }] };
  }
  const header = records[0] ? Object.keys(records[0]) : [];
  const missing = REQUIRED_STUDENT.filter((c) => records.length && !header.includes(c));
  if (missing.length) return { ok: false, errors: [{ row: 1, field: "header", message: `missing column: ${missing.join(", ")}` }] };
  if (!records.length) return { ok: false, errors: [{ row: 1, field: "file", message: "no data rows" }] };
  if (records.length > MAX_IMPORT_ROWS) return { ok: false, errors: [{ row: 1, field: "file", message: `at most ${MAX_IMPORT_ROWS} rows per import` }] };

  const errors: ImportError[] = [];
  const rows: ParsedStudentRow[] = records.map((r, i) => {
    const row = i + 2;
    const err = (field: string, message: string) => errors.push({ row, field, message });
    const f_name = (r.f_name ?? "").trim();
    const m_name = (r.m_name ?? "").trim() || null;
    const l_name = (r.l_name ?? "").trim();
    const suffix = (r.suffix ?? "").trim() || null;
    const email = (r.email ?? "").trim().toLowerCase() || null;
    const student_id = (r.student_id ?? "").trim();
    const rawUid = (r.rfid_uid ?? "").trim();
    const uid = rawUid ? normalizeUid(rawUid) : null;
    const sections = parseSectionNames(r.section);
    if (!f_name || f_name.length > 80) err("f_name", "required, at most 80 characters");
    if (m_name && m_name.length > 80) err("m_name", "at most 80 characters");
    if (!l_name || l_name.length > 80) err("l_name", "required, at most 80 characters");
    if (suffix && suffix.length > 20) err("suffix", "at most 20 characters");
    if (email !== null && (!EMAIL.test(email) || email.length > 255)) err("email", "not a valid email");
    if (!student_id || student_id.length > 50) err("student_id", "required, at most 50 characters");
    if (rawUid && !uid) err("rfid_uid", "not a valid card UID");
    return { row, f_name, m_name, l_name, suffix, email, student_id, uid, sections };
  });

  const dup = (field: "email" | "student_id" | "uid", label: string) => {
    const seen = new Map<string, number>();
    for (const r of rows) {
      const v = r[field];
      if (!v) continue;
      const first = seen.get(v);
      if (first) errors.push({ row: r.row, field: label, message: `duplicate of row ${first} in this file` });
      else seen.set(v, r.row);
    }
  };
  dup("email", "email");
  dup("student_id", "student_id");
  dup("uid", "rfid_uid");

  return { ok: true, rows, errors };
}

/** Resolves all referenced section names case-insensitively; appends row errors for any unknown section. */
export async function resolveSectionNames(db: Db, rows: { row: number; sections: string[] }[], errors: ImportError[]) {
  const allNames = [...new Set(rows.flatMap((r) => r.sections.map((s) => s.toLowerCase())))];
  const sectionMap = new Map<string, string>();
  if (allNames.length) {
    const found = await db.query<{ id: string; k: string }>(
      "SELECT id, lower(name) AS k FROM sections WHERE lower(name) = ANY($1::text[])",
      [allNames],
    );
    for (const s of found.rows) sectionMap.set(s.k, s.id);
    for (const r of rows) {
      const unknown = r.sections.filter((s) => !sectionMap.has(s.toLowerCase()));
      if (unknown.length) {
        errors.push({ row: r.row, field: "section", message: `section not found: ${unknown.join(", ")}` });
      }
    }
  }
  return sectionMap;
}

export type ImportResult =
  | { ok: true; created: { id: string; full_name: string; student_id: string | null; email: string; temporary_password: string }[] }
  | { ok: false; errors: ImportError[] };

/**
 * All-or-nothing student import. `row` in errors is the line in the file, header = row 1,
 * so the first data row is row 2 (what a spreadsheet shows).
 */
export async function importStudents(who: Principal, db: Db, rfidSecret: string, csv: string): Promise<ImportResult> {
  const parsed = parseStudentCsv(csv);
  if (!parsed.ok) return parsed;
  const rows = parsed.rows;

  const errors: ImportError[] = [...parsed.errors];
  const sectionMap = await resolveSectionNames(db, rows, errors);
  await fillGeneratedEmails(db, rows, errors);

  // Hash UIDs once; compare against the database in one round trip, not per row.
  const hashes = await Promise.all(rows.map((r) => (r.uid ? hashUid(r.uid, rfidSecret) : Promise.resolve(null))));
  const existing = await db.query<{ email: string; student_id: string | null; rfid_uid_hash: string | null }>(
    "SELECT email, student_id, rfid_uid_hash FROM users WHERE email = ANY($1) OR student_id = ANY($2) OR rfid_uid_hash = ANY($3)",
    [rows.map((r) => r.email), rows.map((r) => r.student_id), hashes.filter(Boolean)],
  );
  const emails = new Set(existing.rows.map((r) => r.email));
  const ids = new Set(existing.rows.map((r) => r.student_id));
  const cards = new Set(existing.rows.map((r) => r.rfid_uid_hash));
  rows.forEach((r, i) => {
    if (r.email && emails.has(r.email)) errors.push({ row: r.row, field: "email", message: "email already in use" });
    if (ids.has(r.student_id)) errors.push({ row: r.row, field: "student_id", message: "student_id already in use" });
    if (hashes[i] && cards.has(hashes[i])) errors.push({ row: r.row, field: "rfid_uid", message: "card is already bound to another user" });
  });
  if (errors.length) return { ok: false, errors: errors.sort((a, b) => a.row - b.row) };

  const prepared = await Promise.all(
    rows.map(async (r, i) => {
      const temporary_password = generateTemporaryPassword();
      const sectionIds = r.sections.map((s) => sectionMap.get(s.toLowerCase())!);
      return { ...r, hash: hashes[i], sectionIds, temporary_password, password_hash: await hashPassword(temporary_password) };
    }),
  );
  const created: { id: string; full_name: string; student_id: string | null; email: string; temporary_password: string }[] = [];
  try {
    await tx(db, async (c) => {
      for (const r of prepared) {
        const { rows: ins } = await c.query<{ id: string; full_name: string }>(
          `INSERT INTO users (f_name, m_name, l_name, suffix, email, password_hash, role, student_id, rfid_uid_hash, must_change_password)
           VALUES ($1, $2, $3, $4, $5, $6, 'STUDENT', $7, $8, TRUE)
           RETURNING id, full_name`,
          [r.f_name, r.m_name, r.l_name, r.suffix, r.email, r.password_hash, r.student_id, r.hash],
        );
        if (r.sectionIds.length) {
          await c.query("INSERT INTO section_members (section_id, user_id) SELECT unnest($1::uuid[]), $2::uuid ON CONFLICT DO NOTHING", [r.sectionIds, ins[0].id]);
        }
        created.push({ id: ins[0].id, full_name: ins[0].full_name, student_id: r.student_id, email: r.email!, temporary_password: r.temporary_password });
      }
      await recordAudit(c, who, { action: "USERS_IMPORTED", details: { role: "STUDENT", count: created.length } });
    });
  } catch (err) {
    // A concurrent insert beat the pre-check: report it as a file error, nothing was imported.
    if ((err as { code?: string }).code === "23505") return { ok: false, errors: [{ row: 1, field: "file", message: "a value conflicts with an account created meanwhile; retry" }] };
    throw err;
  }
  return { ok: true, created };
}

/** All-or-nothing instructor CSV import (`First Name, Middle Name, Last Name, Suffix, Email`; blank Email generated). */
export async function importInstructors(who: Principal, db: Db, csv: string): Promise<ImportResult> {
  let records: Record<string, string>[];
  try {
    records = parse(csv, {
      columns: (h: string[]) => h.map((x) => normalizeHeader(x, USER_HEADER_ALIASES)),
      skip_empty_lines: true,
      trim: true,
      bom: true,
    });
  } catch (err) {
    return { ok: false, errors: [{ row: 1, field: "file", message: `cannot parse CSV: ${(err as Error).message}` }] };
  }
  const header = records[0] ? Object.keys(records[0]) : [];
  const missing = REQUIRED_INSTRUCTOR.filter((c) => records.length && !header.includes(c));
  if (missing.length) return { ok: false, errors: [{ row: 1, field: "header", message: `missing column: ${missing.join(", ")}` }] };
  if (!records.length) return { ok: false, errors: [{ row: 1, field: "file", message: "no data rows" }] };
  if (records.length > MAX_IMPORT_ROWS) return { ok: false, errors: [{ row: 1, field: "file", message: `at most ${MAX_IMPORT_ROWS} rows per import` }] };

  const errors: ImportError[] = [];
  const rows: ParsedInstructorRow[] = records.map((r, i) => {
    const row = i + 2;
    const err = (field: string, message: string) => errors.push({ row, field, message });
    const f_name = (r.f_name ?? "").trim();
    const m_name = (r.m_name ?? "").trim() || null;
    const l_name = (r.l_name ?? "").trim();
    const suffix = (r.suffix ?? "").trim() || null;
    const email = (r.email ?? "").trim().toLowerCase() || null;
    if (!f_name || f_name.length > 80) err("f_name", "required, at most 80 characters");
    if (m_name && m_name.length > 80) err("m_name", "at most 80 characters");
    if (!l_name || l_name.length > 80) err("l_name", "required, at most 80 characters");
    if (suffix && suffix.length > 20) err("suffix", "at most 20 characters");
    if (email !== null && (!EMAIL.test(email) || email.length > 255)) err("email", "not a valid email");
    return { row, f_name, m_name, l_name, suffix, email };
  });

  const seenEmails = new Map<string, number>();
  for (const r of rows) {
    if (!r.email) continue;
    const prev = seenEmails.get(r.email);
    if (prev) errors.push({ row: r.row, field: "email", message: `duplicate of row ${prev} in this file` });
    else seenEmails.set(r.email, r.row);
  }
  await fillGeneratedEmails(db, rows, errors, instructorEmailLocalBase);
  const existing = await db.query<{ email: string }>("SELECT email FROM users WHERE email = ANY($1)", [rows.map((r) => r.email)]);
  const taken = new Set(existing.rows.map((x) => x.email));
  for (const r of rows) {
    if (r.email && taken.has(r.email)) errors.push({ row: r.row, field: "email", message: "email already in use" });
  }
  if (errors.length) return { ok: false, errors: errors.sort((a, b) => a.row - b.row) };

  const prepared = await Promise.all(
    rows.map(async (r) => {
      const temporary_password = generateTemporaryPassword();
      return { ...r, temporary_password, password_hash: await hashPassword(temporary_password) };
    }),
  );
  const created: { id: string; full_name: string; student_id: string | null; email: string; temporary_password: string }[] = [];
  try {
    await tx(db, async (c) => {
      for (const r of prepared) {
        const { rows: ins } = await c.query<{ id: string; full_name: string }>(
          `INSERT INTO users (f_name, m_name, l_name, suffix, email, password_hash, role, must_change_password)
           VALUES ($1, $2, $3, $4, $5, $6, 'INSTRUCTOR', TRUE)
           RETURNING id, full_name`,
          [r.f_name, r.m_name, r.l_name, r.suffix, r.email, r.password_hash],
        );
        created.push({ id: ins[0].id, full_name: ins[0].full_name, student_id: null, email: r.email!, temporary_password: r.temporary_password });
      }
      await recordAudit(c, who, { action: "USERS_IMPORTED", details: { role: "INSTRUCTOR", count: created.length } });
    });
  } catch (err) {
    if ((err as { code?: string }).code === "23505") return { ok: false, errors: [{ row: 1, field: "file", message: "a value conflicts with an account created meanwhile; retry" }] };
    throw err;
  }
  return { ok: true, created };
}
