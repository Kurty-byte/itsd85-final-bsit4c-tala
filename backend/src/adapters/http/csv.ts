// Cells that start with these are read as formulas by spreadsheet apps: prefix a quote (CSV injection).
const FORMULA_START = /^[=+\-@\t\r]/;

const cell = (v: unknown): string => {
  if (v === null || v === undefined) return "";
  let s = String(v);
  if (FORMULA_START.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
};

export function toCsv<T extends object>(columns: (keyof T & string)[], rows: T[]): string {
  return [columns.join(","), ...rows.map((r) => columns.map((c) => cell(r[c])).join(","))].join("\r\n") + "\r\n";
}
