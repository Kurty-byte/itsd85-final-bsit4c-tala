import { parse } from "csv-parse/sync";
import type { Db } from "../db/pool.js";
import { tx } from "../db/tx.js";
import { hashUid, normalizeUid } from "./rfid.js";
import { generateTemporaryPassword, hashPassword } from "./passwords.js";
import type { ImportError } from "./types.js";

export const MAX_IMPORT_ROWS = 500;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const REQUIRED = ["full_name", "email", "student_id"];

export type ImportResult =
  | { ok: true; created: { email: string; temporary_password: string }[] }
  | { ok: false; errors: ImportError[] };

/**
 * All-or-nothing student import. `row` in errors is the line in the file, header = row 1,
 * so the first data row is row 2 (what a spreadsheet shows).
 */
export async function importStudents(db: Db, rfidSecret: string, csv: string): Promise<ImportResult> {
  let records: Record<string, string>[];
  try {
    records = parse(csv, { columns: (h: string[]) => h.map((x) => x.trim().toLowerCase()), skip_empty_lines: true, trim: true, bom: true });
  } catch (err) {
    return { ok: false, errors: [{ row: 1, field: "file", message: `cannot parse CSV: ${(err as Error).message}` }] };
  }
  const header = records[0] ? Object.keys(records[0]) : [];
  const missing = REQUIRED.filter((c) => records.length && !header.includes(c));
  if (missing.length) return { ok: false, errors: [{ row: 1, field: "header", message: `missing column: ${missing.join(", ")}` }] };
  if (!records.length) return { ok: false, errors: [{ row: 1, field: "file", message: "no data rows" }] };
  if (records.length > MAX_IMPORT_ROWS) return { ok: false, errors: [{ row: 1, field: "file", message: `at most ${MAX_IMPORT_ROWS} rows per import` }] };

  const errors: ImportError[] = [];
  const rows = records.map((r, i) => {
    const row = i + 2;
    const err = (field: string, message: string) => errors.push({ row, field, message });
    const full_name = r.full_name ?? "";
    const email = (r.email ?? "").toLowerCase();
    const student_id = r.student_id ?? "";
    const rawUid = r.rfid_uid ?? "";
    const uid = rawUid ? normalizeUid(rawUid) : null;
    if (!full_name || full_name.length > 150) err("full_name", "required, at most 150 characters");
    if (!EMAIL.test(email) || email.length > 255) err("email", "not a valid email");
    if (!student_id || student_id.length > 50) err("student_id", "required, at most 50 characters");
    if (rawUid && !uid) err("rfid_uid", "not a valid card UID");
    return { row, full_name, email, student_id, uid };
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

  // Hash UIDs once; compare against the database in three round trips, not per row.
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

  const created = await Promise.all(
    rows.map(async (r) => {
      const temporary_password = generateTemporaryPassword();
      return { ...r, temporary_password, password_hash: await hashPassword(temporary_password) };
    }),
  );
  try {
    await tx(db, async (c) => {
      for (const [i, r] of created.entries()) {
        await c.query(
          `INSERT INTO users (full_name, email, password_hash, role, student_id, rfid_uid_hash, must_change_password)
           VALUES ($1, $2, $3, 'STUDENT', $4, $5, TRUE)`,
          [r.full_name, r.email, r.password_hash, r.student_id, hashes[i]],
        );
      }
    });
  } catch (err) {
    // A concurrent insert beat the pre-check: report it as a file error, nothing was imported.
    if ((err as { code?: string }).code === "23505") return { ok: false, errors: [{ row: 1, field: "file", message: "a value conflicts with an account created meanwhile; retry" }] };
    throw err;
  }
  return { ok: true, created: created.map((r) => ({ email: r.email, temporary_password: r.temporary_password })) };
}
