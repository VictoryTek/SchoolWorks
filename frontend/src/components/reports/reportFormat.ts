/** Formatting helpers for the Reports page. */

/** Hours as "7.5h" up to two days, then days as "2.4d". A missing value is "—" (never 0). */
export function formatDuration(hours: number | null | undefined): string {
  if (hours === null || hours === undefined) return '—';
  // Round first, then choose the unit, so 47.96 h reads "48h" and 48 h reads "2d" consistently.
  const rounded = Math.round(hours * 10) / 10;
  if (rounded < 48) return `${rounded}h`;
  return `${Math.round((hours / 24) * 10) / 10}d`;
}

/** Hours rounded to one decimal, as a NUMBER for exports (so a spreadsheet can sort and sum it). */
export function roundHours(hours: number | null | undefined): number | null {
  return hours === null || hours === undefined ? null : Math.round(hours * 10) / 10;
}

export const formatNumber = (n: number): string => n.toLocaleString('en-US');

export const formatMoney = (n: number): string =>
  n.toLocaleString('en-US', { style: 'currency', currency: 'USD' });

/** Whole-number percentage, or null when there is nothing to divide by. */
export function percent(part: number, whole: number): number | null {
  return whole === 0 ? null : Math.round((part / whole) * 100);
}

/** Today as YYYY-MM-DD in the browser's time zone (never via toISOString, which is UTC). */
export function localYmd(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** YYYY-MM-DD n days from a YYYY-MM-DD, as a calendar date. */
export function addDaysLocal(ymd: string, days: number): string {
  const [y, m, d] = ymd.split('-').map(Number);
  return localYmd(new Date(y, m - 1, d + days));
}

export function formatUpdated(iso: string): string {
  return new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

/** 'minor' → 'Minor', 'in_repair' → 'In repair' */
export function humanize(key: string): string {
  const text = key.replace(/_/g, ' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}
