import type { Db } from "../db/pool.js";
import type { ImportError } from "./types.js";

export const STUDENT_EMAIL_DOMAIN = "tala.cisc.edu";

/** Lowercase, accents stripped (ñ → n), only a-z kept. */
const slug = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z]/g, "");

/** `s.<lastname>.<first-name initials><suffix>`, e.g. `s.delacruz.jjr`; null when the name has no a-z letters left. */
export function emailLocalBase(n: { f_name: string; l_name: string; suffix: string | null }): string | null {
  const last = slug(n.l_name);
  const initials = n.f_name.split(/[\s-]+/).map((w) => slug(w).charAt(0)).join("");
  if (!last || !initials) return null;
  return `s.${last}.${initials}${slug(n.suffix ?? "")}`;
}

/** Instructor `f.<first name>.<lastname>`, e.g. `f.maria.santos`; null when either part has no a-z letters left. */
export function instructorEmailLocalBase(n: { f_name: string; l_name: string }): string | null {
  const first = slug(n.f_name);
  const last = slug(n.l_name);
  return first && last ? `f.${first}.${last}` : null;
}

/** First free `<base>@domain`, then `<base>2@…`, `<base>3@…`; adds the pick to `taken`. */
export function pickFreeEmail(base: string, taken: Set<string>): string {
  let email = `${base}@${STUDENT_EMAIL_DOMAIN}`;
  for (let k = 2; taken.has(email); k++) email = `${base}${k}@${STUDENT_EMAIL_DOMAIN}`;
  taken.add(email);
  return email;
}

/** Fills every null `email` (student format by default) with a generated unique address (against the DB and the file), or adds a row error. */
export async function fillGeneratedEmails(
  db: Db,
  rows: { row: number; f_name: string; l_name: string; suffix: string | null; email: string | null }[],
  errors: ImportError[],
  localBase: (n: { f_name: string; l_name: string; suffix: string | null }) => string | null = emailLocalBase,
): Promise<void> {
  const pending = rows.filter((r) => r.email === null).map((r) => ({ r, base: localBase(r) }));
  if (!pending.length) return;
  for (const p of pending) {
    if (!p.base) errors.push({ row: p.r.row, field: "email", message: "cannot generate an email from this name; fill in Email" });
  }
  const bases = [...new Set(pending.map((p) => p.base).filter((b): b is string => b !== null))];
  // Bases are [a-z.] only, so they need no LIKE escaping.
  const { rows: existing } = await db.query<{ email: string }>("SELECT email FROM users WHERE email LIKE ANY($1::text[])", [
    bases.map((b) => `${b}%@${STUDENT_EMAIL_DOMAIN}`),
  ]);
  const taken = new Set([...existing.map((u) => u.email), ...rows.flatMap((r) => (r.email ? [r.email] : []))]);
  for (const p of pending) if (p.base) p.r.email = pickFreeEmail(p.base, taken);
}
