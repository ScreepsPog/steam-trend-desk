/** CSV helpers. Category and tag names come from research output (untrusted web text). */

/** Quotes a cell when needed and defuses spreadsheet formulas (a leading = + - @ tab or CR). */
export function csvCell(v: string | number | null | undefined): string {
  if (v == null) return "";
  if (typeof v === "number") return String(v);
  let s = v;
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Rows to CSV text with CRLF line ends and a BOM, so Excel opens it as UTF-8. */
export const toCsv = (rows: (string | number | null | undefined)[][]) => "﻿" + rows.map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
