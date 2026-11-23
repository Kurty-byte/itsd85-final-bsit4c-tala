import { parse } from "csv-parse/sync";
import type { Db } from "../db/pool.js";
import { tx } from "../db/tx.js";
import { hashUid, normalizeUid } from "./rfid.js";
import { generateTemporaryPassword, hashPassword } from "./passwords.js";
import type { ImportError } from "./types.js";

export const MAX_IMPORT_ROWS = 500;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const REQUIRED = ["f_name", "l_name", "email", "student_id"];

const HEADER_ALIASES: Record<string, string> = {
  first_name: "f_name",
  middle_name: "m_name",
  last_name: "l_name",
};

export interface ParsedStudentRow {
  row: number;
  f_name: string;
  m_name: string | null;
  l_name: string;
  suffix: string | null;
  email: string;
  student_id: string;
  uid: string | null;
}

export type ParseCsvResult =
  | { ok: true; rows: ParsedStudentRow[]; errors: ImportError[] }
  | { ok: false; errors: ImportError[] };

/**
 * Parses and validates student CSV rows (canonical headers: `f_name,m_name,l_name,suffix,email,student_id[,rfid_uid]`,
 * with `first_name`/`middle_name`/`last_name` aliases). `row` in errors counts the header as row 1.
 */
export function parseStudentCsv(csv: string): ParseCsvResult {
  let records: Record<string, string>[];
  try {
    records = parse(csv, {
      columns: (h: string[]) =>
        h.map((x) => {
          const norm = x.trim().toLowerCase();
          return HEADER_ALIASES[norm] ?? norm;
        }),
      skip_empty_lines: true,
      trim: true,
      bom: true,
    });
  } catch (err) {
    return { ok: false, errors: [{ row: 1, field: "file", message: `cannot parse CSV: ${(err as Error).message}` }] };
  }
  const header = records[0] ? Object.keys(records[0]) : [];
  const missing = REQUIRED.filter((c) => records.length && !header.includes(c));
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
    const email = (r.email ?? "").trim().toLowerCase();
    const student_id = (r.student_id ?? "").trim();
    const rawUid = (r.rfid_uid ?? "").trim();
    const uid = rawUid ? normalizeUid(rawUid) : null;
    if (!f_name || f_name.length > 80) err("f_name", "required, at most 80 characters");
    if (m_name && m_name.length > 80) err("m_name", "at most 80 characters");
    if (!l_name || l_name.length > 80) err("l_name", "required, at most 80 characters");
    if (suffix && suffix.length > 20) err("suffix", "at most 20 characters");
    if (!EMAIL.test(email) || email.length > 255) err("email", "not a valid email");
    if (!student_id || student_id.length > 50) err("student_id", "required, at most 50 characters");
    if (rawUid && !uid) err("rfid_uid", "not a valid card UID");
    return { row, f_name, m_name, l_name, suffix, email, student_id, uid };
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

export type ImportResult =
  | { ok: true; created: { id: string; full_name: string; student_id: string | null; email: string; temporary_password: string }[] }
  | { ok: false; errors: ImportError[] };

/**
 * All-or-nothing student import. `row` in errors is the line in the file, header = row 1,
 * so the first data row is row 2 (what a spreadsheet shows).
 */
export async function importStudents(db: Db, rfidSecret: string, csv: string): Promise<ImportResult> {
  const parsed = parseStudentCsv(csv);
  if (!parsed.ok) return parsed;
  const rows = parsed.rows;

  const errors: ImportError[] = [...parsed.errors];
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
    if (emails.has(r.email)) errors.push({ row: r.row, field: "email", message: "email already in use" });
    if (ids.has(r.student_id)) errors.push({ row: r.row, field: "student_id", message: "student_id already in use" });
    if (hashes[i] && cards.has(hashes[i])) errors.push({ row: r.row, field: "rfid_uid", message: "card is already bound to another user" });
  });
  if (errors.length) return { ok: false, errors: errors.sort((a, b) => a.row - b.row) };

  const prepared = await Promise.all(
    rows.map(async (r, i) => {
      const temporary_password = generateTemporaryPassword();
      return { ...r, hash: hashes[i], temporary_password, password_hash: await hashPassword(temporary_password) };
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
        created.push({ id: ins[0].id, full_name: ins[0].full_name, student_id: r.student_id, email: r.email, temporary_password: r.temporary_password });
      }
    });
  } catch (err) {
    // A concurrent insert beat the pre-check: report it as a file error, nothing was imported.
    if ((err as { code?: string }).code === "23505") return { ok: false, errors: [{ row: 1, field: "file", message: "a value conflicts with an account created meanwhile; retry" }] };
    throw err;
  }
  return { ok: true, created };
}
