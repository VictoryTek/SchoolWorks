/**
 * CSV writer for the Reports page exports.
 *
 *  - RFC 4180: every text cell is double-quoted with inner quotes doubled; rows end in CRLF.
 *  - A UTF-8 byte-order mark is written first so Excel reads accents and symbols correctly.
 *  - Text that starts with = + - @ tab or carriage return could be run as a formula when the
 *    file is opened in a spreadsheet (CSV injection), so it is prefixed with an apostrophe.
 *    Numbers are written as numbers and are never altered, so negatives stay negative.
 *    (OWASP notes the prefix isn't reliable after a spreadsheet re-saves the file.)
 */

export type CsvCell = string | number | null | undefined;

const FORMULA_START = /^[=+\-@\t\r]/;

function csvCell(cell: CsvCell): string {
  if (cell === null || cell === undefined) return '';
  if (typeof cell === 'number') return Number.isFinite(cell) ? String(cell) : '';
  const safe = FORMULA_START.test(cell) ? `'${cell}` : cell;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function toCsv(rows: CsvCell[][]): string {
  return '﻿' + rows.map((row) => row.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

export function downloadCsv(filename: string, rows: CsvCell[][]): void {
  const blob = new Blob([toCsv(rows)], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
