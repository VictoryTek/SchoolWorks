/**
 * Reporting periods for the Fuel report. Pure (no database), so the date rules can be tested.
 *
 * Fuel entries are saved at server-local midnight and `reportingMonth` is the server-local
 * month, so a fuel period is a range of calendar days in the SERVER's own time zone (both
 * compose files set it to America/Chicago). The end day is included in full.
 *
 * The comparison period is always the one a reader expects:
 *  - This month (month to date): the same days of last month, cut to that month's length
 *    (Mar 1-31 compares with Feb 1-28).
 *  - Last month: the month before it.
 *  - Last 30 days / Custom: the equal-length period immediately before.
 *  - School year: the same dates one year earlier.
 */

import type { FuelReportQuery, FuelReportRange } from '@mgspe/shared-types';
import {
  addDaysYmd,
  formatYmd,
  makeWindow,
  resolvePeriod,
  todayYmd,
  type PeriodWindow,
  type SchoolYearBounds,
} from './reportingPeriod';

/** The zone the server runs in; fuel entries are stored in it. */
export const FUEL_TIMEZONE = Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/Chicago';

export interface FuelResolvedPeriod extends PeriodWindow {
  range: FuelReportRange;
  isPartial: boolean;
  previous: PeriodWindow;
}

export interface FuelPeriodOptions {
  now?: Date;
  timeZone?: string;
  /** Admin-set school/fiscal year, when configured */
  schoolYear?: SchoolYearBounds | null;
}

interface YearMonth {
  y: number;
  m: number;
}

const pad2 = (n: number): string => String(n).padStart(2, '0');

function parseYearMonth(ymd: string): YearMonth {
  return { y: Number(ymd.slice(0, 4)), m: Number(ymd.slice(5, 7)) };
}

function addMonths({ y, m }: YearMonth, delta: number): YearMonth {
  const index = y * 12 + (m - 1) + delta;
  return { y: Math.floor(index / 12), m: (index % 12) + 1 };
}

function lastDayOfMonth({ y, m }: YearMonth): number {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

export const monthKey = ({ y, m }: YearMonth): string => `${y}-${pad2(m)}`;
const firstOf = (ym: YearMonth): string => `${monthKey(ym)}-01`;
const lastOf = (ym: YearMonth): string => `${monthKey(ym)}-${pad2(lastDayOfMonth(ym))}`;

export function resolveFuelPeriod(query: FuelReportQuery, options: FuelPeriodOptions = {}): FuelResolvedPeriod {
  const timeZone = options.timeZone ?? FUEL_TIMEZONE;
  const now = options.now ?? new Date();
  const today = todayYmd(now, timeZone);
  const thisMonth = parseYearMonth(today);

  if (query.range === 'thisMonth') {
    const previousMonth = addMonths(thisMonth, -1);
    const dayOfMonth = Number(today.slice(8, 10));
    const previousEnd = `${monthKey(previousMonth)}-${pad2(Math.min(dayOfMonth, lastDayOfMonth(previousMonth)))}`;
    return {
      range: 'thisMonth',
      isPartial: dayOfMonth < lastDayOfMonth(thisMonth),
      ...makeWindow(firstOf(thisMonth), today, timeZone),
      previous: makeWindow(firstOf(previousMonth), previousEnd, timeZone),
    };
  }

  if (query.range === 'lastMonth') {
    const month = addMonths(thisMonth, -1);
    const before = addMonths(thisMonth, -2);
    return {
      range: 'lastMonth',
      isPartial: false,
      ...makeWindow(firstOf(month), lastOf(month), timeZone),
      previous: makeWindow(firstOf(before), lastOf(before), timeZone),
    };
  }

  // last30, schoolYear and custom follow the same rules as the Reports page.
  const resolved = resolvePeriod(
    { range: query.range, startDate: query.startDate, endDate: query.endDate },
    { now, timeZone, schoolYear: options.schoolYear },
  );
  return {
    range: query.range,
    isPartial: resolved.isPartial,
    startYmd: resolved.startYmd,
    endYmd: resolved.endYmd,
    start: resolved.start,
    endExclusive: resolved.endExclusive,
    label: resolved.label,
    previous: resolved.previous,
  };
}

/** "2026-11" when the period is exactly one calendar month (so the monthly email applies), otherwise null. */
export function emailMonthFor(period: Pick<FuelResolvedPeriod, 'range' | 'startYmd'>): string | null {
  return period.range === 'thisMonth' || period.range === 'lastMonth' ? period.startYmd.slice(0, 7) : null;
}

// ---------------------------------------------------------------------------
// 7-day blocks counted from the start of the period
// ---------------------------------------------------------------------------

export interface DayBlock {
  fromYmd: string;
  toYmd: string;
  label: string;
}

/** Blocks of `size` days from startYmd; the last one is cut short at endYmd. */
export function dayBlocks(startYmd: string, endYmd: string, size = 7): DayBlock[] {
  const blocks: DayBlock[] = [];
  for (let from = startYmd; from <= endYmd; from = addDaysYmd(from, size)) {
    const lastDay = addDaysYmd(from, size - 1);
    const to = lastDay > endYmd ? endYmd : lastDay;
    const sameMonth = from.slice(0, 7) === to.slice(0, 7);
    const label =
      from === to
        ? formatYmd(from, false)
        : sameMonth
          ? `${formatYmd(from, false)}–${Number(to.slice(8, 10))}`
          : `${formatYmd(from, false)}–${formatYmd(to, false)}`;
    blocks.push({ fromYmd: from, toYmd: to, label });
  }
  return blocks;
}

export interface TrendWindow {
  startYmd: string;
  endYmd: string;
}

export interface TrendFill {
  ymd: string;
  gallons: number;
}

export interface FuelTrend {
  labels: string[];
  current: (number | null)[];
  previous: (number | null)[];
}

const round3 = (value: number): number => Math.round(value * 1000) / 1000;

/**
 * Gallons per 7-day block for the period and for the one before it, lined up by position.
 * There are as many points as the longer of the two periods (February vs January, a leap year),
 * so no fill-up is dropped from either line; the shorter period has null where it has no block.
 */
export function buildTrend(
  period: TrendWindow,
  previousPeriod: TrendWindow,
  currentFills: TrendFill[],
  previousFills: TrendFill[],
): FuelTrend {
  const currentBlocks = dayBlocks(period.startYmd, period.endYmd);
  const previousBlockCount = dayBlocks(previousPeriod.startYmd, previousPeriod.endYmd).length;
  const blockCount = Math.max(currentBlocks.length, previousBlockCount);

  const sumByBlock = (fills: TrendFill[], startYmd: string, blocksInPeriod: number): (number | null)[] => {
    const sums: (number | null)[] = Array.from({ length: blockCount }, (_, i) => (i < blocksInPeriod ? 0 : null));
    for (const { ymd, gallons } of fills) {
      const index = Math.floor((Date.parse(`${ymd}T00:00:00Z`) - Date.parse(`${startYmd}T00:00:00Z`)) / (7 * 86_400_000));
      const slot = sums[index];
      if (index >= 0 && index < blocksInPeriod && slot !== null) sums[index] = slot + gallons;
    }
    return sums.map((sum) => (sum === null ? null : round3(sum)));
  };

  const labels = currentBlocks.map((b) => b.label);
  // Blocks past the current period's end carry only the previous line, so they are labelled by position.
  for (let i = labels.length; i < blockCount; i += 1) labels.push(`Week ${i + 1}`);

  return {
    labels,
    current: sumByBlock(currentFills, period.startYmd, currentBlocks.length),
    previous: sumByBlock(previousFills, previousPeriod.startYmd, previousBlockCount),
  };
}
