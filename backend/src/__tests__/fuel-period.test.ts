/**
 * Fuel report periods (pure, no database): the period each preset resolves to, the
 * comparison period, the month the email applies to, and the 7-day trend blocks.
 *
 * Every case passes the time zone explicitly so it doesn't depend on the container's TZ.
 */

import { describe, it, expect } from 'vitest';
import { buildTrend, dayBlocks, emailMonthFor, resolveFuelPeriod } from '../utils/fuelPeriod';

const TZ = 'America/Chicago';
// Noon UTC is the same calendar day in Chicago all year.
const at = (ymd: string) => new Date(`${ymd}T12:00:00Z`);
const resolve = (query: Parameters<typeof resolveFuelPeriod>[0], now: string, extra = {}) =>
  resolveFuelPeriod(query, { now: at(now), timeZone: TZ, ...extra });

describe('resolveFuelPeriod: this month', () => {
  it('is month to date, compared with the same days of last month', () => {
    const p = resolve({ range: 'thisMonth' }, '2026-11-28');
    expect([p.startYmd, p.endYmd, p.isPartial]).toEqual(['2026-11-01', '2026-11-28', true]);
    expect([p.previous.startYmd, p.previous.endYmd]).toEqual(['2026-10-01', '2026-10-28']);
  });

  it('on the 1st compares day 1 with day 1', () => {
    const p = resolve({ range: 'thisMonth' }, '2026-12-01');
    expect([p.startYmd, p.endYmd]).toEqual(['2026-12-01', '2026-12-01']);
    expect([p.previous.startYmd, p.previous.endYmd]).toEqual(['2026-11-01', '2026-11-01']);
  });

  it('on the last day of the month is complete, not partial', () => {
    const p = resolve({ range: 'thisMonth' }, '2026-11-30');
    expect(p.isPartial).toBe(false);
    expect([p.previous.startYmd, p.previous.endYmd]).toEqual(['2026-10-01', '2026-10-30']);
  });

  it('cuts the previous period to a shorter month (Mar 31 compares with Feb 1-28)', () => {
    const p = resolve({ range: 'thisMonth' }, '2027-03-31');
    expect([p.previous.startYmd, p.previous.endYmd]).toEqual(['2027-02-01', '2027-02-28']);
  });

  it('crosses the year boundary', () => {
    const p = resolve({ range: 'thisMonth' }, '2027-01-15');
    expect([p.previous.startYmd, p.previous.endYmd]).toEqual(['2026-12-01', '2026-12-15']);
  });

  it('includes the whole end day (the window ends at the start of the next day in the zone)', () => {
    const p = resolve({ range: 'thisMonth' }, '2026-11-28');
    expect(p.start.toISOString()).toBe('2026-11-01T05:00:00.000Z'); // CDT until Nov 1 02:00, so midnight is still -5
    expect(p.endExclusive.toISOString()).toBe('2026-11-29T06:00:00.000Z');
  });
});

describe('resolveFuelPeriod: last month', () => {
  it('is the whole previous month, compared with the month before it', () => {
    const p = resolve({ range: 'lastMonth' }, '2026-11-28');
    expect([p.startYmd, p.endYmd, p.isPartial]).toEqual(['2026-10-01', '2026-10-31', false]);
    expect([p.previous.startYmd, p.previous.endYmd]).toEqual(['2026-09-01', '2026-09-30']);
  });

  it('crosses the year boundary', () => {
    const p = resolve({ range: 'lastMonth' }, '2027-01-10');
    expect([p.startYmd, p.endYmd]).toEqual(['2026-12-01', '2026-12-31']);
    expect([p.previous.startYmd, p.previous.endYmd]).toEqual(['2026-11-01', '2026-11-30']);
  });

  it('handles a leap-year February', () => {
    const p = resolve({ range: 'lastMonth' }, '2028-03-05');
    expect([p.startYmd, p.endYmd]).toEqual(['2028-02-01', '2028-02-29']);
  });
});

describe('resolveFuelPeriod: last 30 days, custom and school year', () => {
  it('last 30 days is today and the 29 days before, compared with the 30 days before that', () => {
    const p = resolve({ range: 'last30' }, '2026-11-28');
    expect([p.startYmd, p.endYmd]).toEqual(['2026-10-30', '2026-11-28']);
    expect([p.previous.startYmd, p.previous.endYmd]).toEqual(['2026-09-30', '2026-10-29']);
  });

  it('a custom range is compared with the equal-length period before it', () => {
    const p = resolve({ range: 'custom', startDate: '2026-11-10', endDate: '2026-11-16' }, '2026-11-28');
    expect([p.startYmd, p.endYmd]).toEqual(['2026-11-10', '2026-11-16']);
    expect([p.previous.startYmd, p.previous.endYmd]).toEqual(['2026-11-03', '2026-11-09']);
  });

  it('school year uses the configured year up to today and compares with the same dates a year earlier', () => {
    const p = resolve({ range: 'schoolYear' }, '2026-11-28', { schoolYear: { startYmd: '2026-08-01', endYmd: '2027-07-31' } });
    expect([p.startYmd, p.endYmd, p.isPartial]).toEqual(['2026-08-01', '2026-11-28', true]);
    expect([p.previous.startYmd, p.previous.endYmd]).toEqual(['2025-08-01', '2025-11-28']);
  });

  it('school year falls back to July 1 when none is configured', () => {
    const p = resolve({ range: 'schoolYear' }, '2026-11-28');
    expect(p.startYmd).toBe('2026-07-01');
  });
});

describe('emailMonthFor', () => {
  it('names the month only for this month and last month', () => {
    expect(emailMonthFor(resolve({ range: 'thisMonth' }, '2026-11-28'))).toBe('2026-11');
    expect(emailMonthFor(resolve({ range: 'lastMonth' }, '2026-11-28'))).toBe('2026-10');
    expect(emailMonthFor(resolve({ range: 'last30' }, '2026-11-28'))).toBeNull();
    expect(emailMonthFor(resolve({ range: 'schoolYear' }, '2026-11-28'))).toBeNull();
  });
});

describe('dayBlocks', () => {
  it('splits a period into 7-day blocks from its start, the last one cut short', () => {
    const blocks = dayBlocks('2026-11-01', '2026-11-30');
    expect(blocks.map((b) => [b.fromYmd, b.toYmd])).toEqual([
      ['2026-11-01', '2026-11-07'],
      ['2026-11-08', '2026-11-14'],
      ['2026-11-15', '2026-11-21'],
      ['2026-11-22', '2026-11-28'],
      ['2026-11-29', '2026-11-30'],
    ]);
    expect(blocks[0].label).toBe('Nov 1–7');
    expect(blocks[4].label).toBe('Nov 29–30');
  });

  it('labels a block that crosses a month, and a one-day block', () => {
    const blocks = dayBlocks('2026-10-28', '2026-11-03');
    expect(blocks).toHaveLength(1);
    expect(blocks[0].label).toBe('Oct 28–Nov 3');
    expect(dayBlocks('2026-11-01', '2026-11-01')[0].label).toBe('Nov 1');
  });

  it('a period of exactly 7 days is one block', () => {
    expect(dayBlocks('2026-11-01', '2026-11-07')).toHaveLength(1);
  });
});

describe('buildTrend', () => {
  it('lines the two periods up by block', () => {
    const trend = buildTrend(
      { startYmd: '2026-11-01', endYmd: '2026-11-14' },
      { startYmd: '2026-10-18', endYmd: '2026-10-31' },
      [{ ymd: '2026-11-02', gallons: 10 }, { ymd: '2026-11-10', gallons: 5.5 }],
      [{ ymd: '2026-10-20', gallons: 4 }],
    );
    expect(trend.labels).toEqual(['Nov 1–7', 'Nov 8–14']);
    expect(trend.current).toEqual([10, 5.5]);
    expect(trend.previous).toEqual([4, 0]);
  });

  it('keeps every fill-up of a longer previous period (last month Feb 1-28 vs January 1-31)', () => {
    const trend = buildTrend(
      { startYmd: '2026-02-01', endYmd: '2026-02-28' },
      { startYmd: '2026-01-01', endYmd: '2026-01-31' },
      [{ ymd: '2026-02-03', gallons: 10 }],
      [{ ymd: '2026-01-03', gallons: 7 }, { ymd: '2026-01-30', gallons: 3 }], // Jan 30 is in the fifth block
    );
    expect(trend.labels).toHaveLength(5);
    expect(trend.current).toEqual([10, 0, 0, 0, null]);
    expect(trend.previous).toEqual([7, 0, 0, 0, 3]);
    // Nothing is lost: the plotted previous line adds up to what the period's total says.
    expect(trend.previous.reduce<number>((a, b) => a + (b ?? 0), 0)).toBe(10);
  });

  it('gives the previous line nulls when it is the shorter period', () => {
    const trend = buildTrend(
      { startYmd: '2026-03-01', endYmd: '2026-03-31' },
      { startYmd: '2026-02-01', endYmd: '2026-02-28' },
      [{ ymd: '2026-03-30', gallons: 2 }],
      [],
    );
    expect(trend.current).toEqual([0, 0, 0, 0, 2]);
    expect(trend.previous).toEqual([0, 0, 0, 0, null]);
  });
});
