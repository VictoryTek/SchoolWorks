/**
 * Reporting periods and calendar math for the Reports page.
 *
 * A report period is a range of CALENDAR DAYS in the district time zone, and the end day is
 * included in full. Everything here is pure (no database) so it can be tested across
 * daylight-saving changes. Dates are passed around as 'YYYY-MM-DD' strings ("ymd");
 * `zonedStartOfDay` turns one into the exact UTC instant that day begins in the zone.
 */

import type { ReportRange } from '@mgspe/shared-types';

/** Same convention as the schedulers and the To-Do list. */
export const REPORTING_TIMEZONE = process.env.TZ || 'America/Chicago';

const DAY_MS = 86_400_000;

// ---------------------------------------------------------------------------
// Calendar days ('YYYY-MM-DD'), no time zone involved
// ---------------------------------------------------------------------------

function parseYmd(ymd: string): { y: number; m: number; d: number } {
  const [y, m, d] = ymd.split('-').map(Number);
  return { y, m, d };
}

function ymdToUtcMs(ymd: string): number {
  const { y, m, d } = parseYmd(ymd);
  return Date.UTC(y, m - 1, d);
}

function utcMsToYmd(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

export function addDaysYmd(ymd: string, days: number): string {
  return utcMsToYmd(ymdToUtcMs(ymd) + days * DAY_MS);
}

/** Whole days from `a` to `b` (b - a). */
export function daysBetweenYmd(a: string, b: string): number {
  return Math.round((ymdToUtcMs(b) - ymdToUtcMs(a)) / DAY_MS);
}

/** The same calendar date `years` earlier (Feb 29 becomes Feb 28). */
export function subtractYearsYmd(ymd: string, years: number): string {
  const { y, m, d } = parseYmd(ymd);
  const lastDay = new Date(Date.UTC(y - years, m, 0)).getUTCDate();
  return utcMsToYmd(Date.UTC(y - years, m - 1, Math.min(d, lastDay)));
}

/** Monday of the week containing `ymd`. */
export function mondayOf(ymd: string): string {
  const dayOfWeek = new Date(ymdToUtcMs(ymd)).getUTCDay(); // 0 = Sunday
  return addDaysYmd(ymd, -((dayOfWeek + 6) % 7));
}

// ---------------------------------------------------------------------------
// Time zone conversion
// ---------------------------------------------------------------------------

// Building an Intl.DateTimeFormat is comparatively slow and the services call these once per
// ticket, so each zone's formatters are created once.
const wallClockFormatters = new Map<string, Intl.DateTimeFormat>();
const dayFormatters = new Map<string, Intl.DateTimeFormat>();

function wallClockFormatter(timeZone: string): Intl.DateTimeFormat {
  let formatter = wallClockFormatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    wallClockFormatters.set(timeZone, formatter);
  }
  return formatter;
}

/** How far the zone's wall clock is ahead of UTC at this instant (e.g. -6h for CST). */
function zoneOffsetMs(utcMs: number, timeZone: string): number {
  const parts = wallClockFormatter(timeZone).formatToParts(new Date(utcMs));
  const part = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  const wallAsUtc = Date.UTC(part('year'), part('month') - 1, part('day'), part('hour'), part('minute'), part('second'));
  return wallAsUtc - Math.floor(utcMs / 1000) * 1000;
}

/** The calendar day (YYYY-MM-DD) this instant falls on in the zone. */
export function ymdInZone(date: Date, timeZone: string = REPORTING_TIMEZONE): string {
  let formatter = dayFormatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
    dayFormatters.set(timeZone, formatter);
  }
  return formatter.format(date);
}

export function todayYmd(now: Date = new Date(), timeZone: string = REPORTING_TIMEZONE): string {
  return ymdInZone(now, timeZone);
}

/** The UTC instant at which calendar day `ymd` begins in the zone (correct across DST changes). */
export function zonedStartOfDay(ymd: string, timeZone: string = REPORTING_TIMEZONE): Date {
  const guess = ymdToUtcMs(ymd);
  const first = guess - zoneOffsetMs(guess, timeZone);
  // The offset can differ at the moment we landed on (a DST change that day); settle on it once more.
  const second = guess - zoneOffsetMs(first, timeZone);
  return new Date(second);
}

// ---------------------------------------------------------------------------
// Labels
// ---------------------------------------------------------------------------

export function formatYmd(ymd: string, withYear: boolean): string {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'UTC',
    month: 'short',
    day: 'numeric',
    ...(withYear ? { year: 'numeric' } : {}),
  }).format(new Date(ymdToUtcMs(ymd)));
}

/** "Dec 1 – Dec 3, 2026" (a year on each end when the range crosses years). */
export function formatRangeLabel(startYmd: string, endYmd: string): string {
  const sameYear = startYmd.slice(0, 4) === endYmd.slice(0, 4);
  return `${formatYmd(startYmd, !sameYear)} – ${formatYmd(endYmd, true)}`;
}

// ---------------------------------------------------------------------------
// Periods
// ---------------------------------------------------------------------------

export interface SchoolYearBounds {
  startYmd: string;
  endYmd: string;
}

export interface PeriodWindow {
  startYmd: string;
  endYmd: string;
  /** Inclusive start instant */
  start: Date;
  /** Exclusive end instant: the start of the day AFTER endYmd, so the whole end day is in */
  endExclusive: Date;
  label: string;
}

export interface ResolvedPeriod extends PeriodWindow {
  range: ReportRange;
  isPartial: boolean;
  previous: PeriodWindow;
}

export interface ResolvePeriodInput {
  range: ReportRange;
  startDate?: string;
  endDate?: string;
}

export interface ResolvePeriodOptions {
  now?: Date;
  timeZone?: string;
  /** Admin-set school/fiscal year, when configured. Otherwise July 1 to June 30. */
  schoolYear?: SchoolYearBounds | null;
}

export function makeWindow(startYmd: string, endYmd: string, timeZone: string): PeriodWindow {
  return {
    startYmd,
    endYmd,
    start: zonedStartOfDay(startYmd, timeZone),
    endExclusive: zonedStartOfDay(addDaysYmd(endYmd, 1), timeZone),
    label: formatRangeLabel(startYmd, endYmd),
  };
}

/** July 1 to June 30 around `today`. */
function defaultSchoolYear(today: string): SchoolYearBounds {
  const { y, m } = parseYmd(today);
  const startYear = m >= 7 ? y : y - 1;
  return { startYmd: `${startYear}-07-01`, endYmd: `${startYear + 1}-06-30` };
}

export function resolvePeriod(input: ResolvePeriodInput, options: ResolvePeriodOptions = {}): ResolvedPeriod {
  const timeZone = options.timeZone ?? REPORTING_TIMEZONE;
  const today = todayYmd(options.now ?? new Date(), timeZone);
  const { y, m } = parseYmd(today);

  let startYmd: string;
  let endYmd: string;
  let isPartial = false;
  let previousStart: string;
  let previousEnd: string;

  if (input.range === 'custom') {
    if (!input.startDate || !input.endDate) throw new Error('A custom range needs a start and an end date');
    if (input.startDate > input.endDate) throw new Error('The end date must be on or after the start date');
    startYmd = input.startDate;
    endYmd = input.endDate;
  } else if (input.range === 'thisMonth') {
    startYmd = `${y}-${String(m).padStart(2, '0')}-01`;
    endYmd = today;
    const lastDayOfMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
    isPartial = parseYmd(today).d < lastDayOfMonth;
  } else if (input.range === 'schoolYear') {
    let bounds = options.schoolYear ?? defaultSchoolYear(today);
    // A configured year that hasn't started yet (or whose dates are inverted) is no use for "this school year".
    // A year that has already finished is still shown: between its end and the admin's rollover, "this school
    // year" is the one just completed, up to its end date and not marked as partial.
    if (bounds.startYmd > today || bounds.endYmd < bounds.startYmd) bounds = defaultSchoolYear(today);
    startYmd = bounds.startYmd;
    endYmd = bounds.endYmd < today ? bounds.endYmd : today;
    isPartial = endYmd < bounds.endYmd;
  } else {
    // last30: today and the 29 days before it
    endYmd = today;
    startYmd = addDaysYmd(today, -29);
  }

  if (input.range === 'schoolYear') {
    // Compare with the same dates one school year earlier.
    previousStart = subtractYearsYmd(startYmd, 1);
    previousEnd = subtractYearsYmd(endYmd, 1);
  } else {
    // Compare with the equal-length period immediately before.
    const length = daysBetweenYmd(startYmd, endYmd) + 1;
    previousEnd = addDaysYmd(startYmd, -1);
    previousStart = addDaysYmd(previousEnd, -(length - 1));
  }

  return {
    range: input.range,
    isPartial,
    ...makeWindow(startYmd, endYmd, timeZone),
    previous: makeWindow(previousStart, previousEnd, timeZone),
  };
}

// ---------------------------------------------------------------------------
// Weekly buckets (Monday to Sunday), clipped to the period
// ---------------------------------------------------------------------------

export interface WeekBucket {
  /** Monday of the week */
  weekStart: string;
  /** First and last day of the week that fall inside the period */
  fromYmd: string;
  toYmd: string;
  label: string;
}

export function weeklyBuckets(startYmd: string, endYmd: string): WeekBucket[] {
  const buckets: WeekBucket[] = [];
  for (let monday = mondayOf(startYmd); monday <= endYmd; monday = addDaysYmd(monday, 7)) {
    const fromYmd = monday < startYmd ? startYmd : monday;
    const sunday = addDaysYmd(monday, 6);
    const toYmd = sunday > endYmd ? endYmd : sunday;
    const sameMonth = fromYmd.slice(0, 7) === toYmd.slice(0, 7);
    const label =
      fromYmd === toYmd
        ? formatYmd(fromYmd, false)
        : sameMonth
          ? `${formatYmd(fromYmd, false)}–${parseYmd(toYmd).d}`
          : `${formatYmd(fromYmd, false)}–${formatYmd(toYmd, false)}`;
    buckets.push({ weekStart: monday, fromYmd, toYmd, label });
  }
  return buckets;
}

/** Monday (YYYY-MM-DD) of the week an instant falls in, as seen in the zone. */
export function weekStartOf(date: Date, timeZone: string = REPORTING_TIMEZONE): string {
  return mondayOf(ymdInZone(date, timeZone));
}

// ---------------------------------------------------------------------------
// Statistics
// ---------------------------------------------------------------------------

export const hoursBetween = (from: Date, to: Date): number => (to.getTime() - from.getTime()) / 3_600_000;

export function average(values: number[]): number | null {
  return values.length === 0 ? null : values.reduce((sum, v) => sum + v, 0) / values.length;
}

export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}
