/**
 * Reporting period math (pure, no database): calendar days in the district time zone,
 * whole-end-day inclusion across daylight-saving changes, presets, the previous period,
 * weekly buckets and the median/average helpers.
 *
 * All cases pass the time zone explicitly so they don't depend on the container's TZ.
 * 2026 US daylight-saving changes: spring forward Sun Mar 8, fall back Sun Nov 1.
 */

import { describe, it, expect } from 'vitest';
import {
  addDaysYmd,
  average,
  daysBetweenYmd,
  mondayOf,
  median,
  resolvePeriod,
  subtractYearsYmd,
  weekStartOf,
  weeklyBuckets,
  ymdInZone,
  zonedStartOfDay,
} from '../utils/reportingPeriod';

const TZ = 'America/Chicago';
const iso = (d: Date) => d.toISOString();

describe('zonedStartOfDay', () => {
  it('uses CST (UTC-6) in winter and CDT (UTC-5) in summer', () => {
    expect(iso(zonedStartOfDay('2026-01-15', TZ))).toBe('2026-01-15T06:00:00.000Z');
    expect(iso(zonedStartOfDay('2026-07-15', TZ))).toBe('2026-07-15T05:00:00.000Z');
  });

  it('is right on the spring-forward day and the days around it', () => {
    expect(iso(zonedStartOfDay('2026-03-07', TZ))).toBe('2026-03-07T06:00:00.000Z');
    expect(iso(zonedStartOfDay('2026-03-08', TZ))).toBe('2026-03-08T06:00:00.000Z'); // midnight is still CST
    expect(iso(zonedStartOfDay('2026-03-09', TZ))).toBe('2026-03-09T05:00:00.000Z'); // now CDT
  });

  it('is right on the fall-back day and the days around it', () => {
    expect(iso(zonedStartOfDay('2026-10-31', TZ))).toBe('2026-10-31T05:00:00.000Z');
    expect(iso(zonedStartOfDay('2026-11-01', TZ))).toBe('2026-11-01T05:00:00.000Z'); // midnight is still CDT
    expect(iso(zonedStartOfDay('2026-11-02', TZ))).toBe('2026-11-02T06:00:00.000Z'); // now CST
  });

  it('the day of the DST changes is 23 and 25 hours long', () => {
    const hours = (day: string) =>
      (zonedStartOfDay(addDaysYmd(day, 1), TZ).getTime() - zonedStartOfDay(day, TZ).getTime()) / 3_600_000;
    expect(hours('2026-03-08')).toBe(23);
    expect(hours('2026-11-01')).toBe(25);
    expect(hours('2026-12-03')).toBe(24);
  });
});

describe('calendar helpers', () => {
  it('ymdInZone reads the calendar day in the zone, not in UTC', () => {
    // 04:30 UTC on the 4th is 10:30 pm on the 3rd in Chicago
    expect(ymdInZone(new Date('2026-12-04T04:30:00Z'), TZ)).toBe('2026-12-03');
    expect(ymdInZone(new Date('2026-12-04T06:00:00Z'), TZ)).toBe('2026-12-04');
  });

  it('adds days across month and year ends and counts days between', () => {
    expect(addDaysYmd('2026-12-30', 3)).toBe('2027-01-02');
    expect(addDaysYmd('2026-03-01', -1)).toBe('2026-02-28');
    expect(daysBetweenYmd('2026-12-01', '2026-12-03')).toBe(2);
  });

  it('moves a date back whole years (Feb 29 becomes Feb 28)', () => {
    expect(subtractYearsYmd('2026-12-03', 1)).toBe('2025-12-03');
    expect(subtractYearsYmd('2028-02-29', 1)).toBe('2027-02-28');
  });

  it('finds the Monday of a week', () => {
    expect(mondayOf('2026-12-03')).toBe('2026-11-30'); // Thursday
    expect(mondayOf('2026-11-30')).toBe('2026-11-30'); // Monday
    expect(mondayOf('2026-12-06')).toBe('2026-11-30'); // Sunday belongs to the week before
  });
});

describe('resolvePeriod', () => {
  // Thursday Dec 3, 2026, noon in Chicago
  const now = new Date('2026-12-03T18:00:00Z');

  it('This month runs from the 1st to today and is partial', () => {
    const p = resolvePeriod({ range: 'thisMonth' }, { now, timeZone: TZ });
    expect([p.startYmd, p.endYmd, p.isPartial]).toEqual(['2026-12-01', '2026-12-03', true]);
    expect(p.label).toBe('Dec 1 – Dec 3, 2026');
  });

  it('This month is not partial on the last day of the month', () => {
    const p = resolvePeriod({ range: 'thisMonth' }, { now: new Date('2026-12-31T18:00:00Z'), timeZone: TZ });
    expect(p.isPartial).toBe(false);
  });

  it('Last 30 days is today and the 29 before it, with the 30 days before that as the comparison', () => {
    const p = resolvePeriod({ range: 'last30' }, { now, timeZone: TZ });
    expect([p.startYmd, p.endYmd]).toEqual(['2026-11-04', '2026-12-03']);
    expect([p.previous.startYmd, p.previous.endYmd]).toEqual(['2026-10-05', '2026-11-03']);
    expect(p.isPartial).toBe(false);
  });

  it('includes the WHOLE end day: it ends at the start of the next day', () => {
    const p = resolvePeriod({ range: 'custom', startDate: '2026-12-01', endDate: '2026-12-03' }, { now, timeZone: TZ });
    expect(iso(p.start)).toBe('2026-12-01T06:00:00.000Z');
    expect(iso(p.endExclusive)).toBe('2026-12-04T06:00:00.000Z');
    // 11:30 pm Chicago time on the end day (05:30 UTC on the 4th) is inside; midnight is outside
    expect(new Date('2026-12-04T05:30:00Z') < p.endExclusive).toBe(true);
    expect(new Date('2026-12-04T06:00:00Z') < p.endExclusive).toBe(false);
  });

  it('a custom range compares with the equal-length period just before it', () => {
    const p = resolvePeriod({ range: 'custom', startDate: '2026-12-01', endDate: '2026-12-10' }, { now, timeZone: TZ });
    expect([p.previous.startYmd, p.previous.endYmd]).toEqual(['2026-11-21', '2026-11-30']);
  });

  it('rejects a custom range without dates or with the end before the start', () => {
    expect(() => resolvePeriod({ range: 'custom' }, { now, timeZone: TZ })).toThrow();
    expect(() =>
      resolvePeriod({ range: 'custom', startDate: '2026-12-05', endDate: '2026-12-01' }, { now, timeZone: TZ }),
    ).toThrow();
  });

  it('This school year defaults to July 1 and runs to today, compared with the same dates last year', () => {
    const p = resolvePeriod({ range: 'schoolYear' }, { now, timeZone: TZ });
    expect([p.startYmd, p.endYmd, p.isPartial]).toEqual(['2026-07-01', '2026-12-03', true]);
    expect([p.previous.startYmd, p.previous.endYmd]).toEqual(['2025-07-01', '2025-12-03']);
  });

  it('This school year uses the admin-set dates when there are any', () => {
    const p = resolvePeriod(
      { range: 'schoolYear' },
      { now, timeZone: TZ, schoolYear: { startYmd: '2026-08-01', endYmd: '2027-05-31' } },
    );
    expect([p.startYmd, p.endYmd]).toEqual(['2026-08-01', '2026-12-03']);
  });

  it('a school year that has already finished stops at its end date and is not partial', () => {
    const p = resolvePeriod(
      { range: 'schoolYear' },
      { now, timeZone: TZ, schoolYear: { startYmd: '2026-01-01', endYmd: '2026-06-30' } },
    );
    expect([p.startYmd, p.endYmd, p.isPartial]).toEqual(['2026-01-01', '2026-06-30', false]);
  });

  it('ignores a configured school year that has not started yet', () => {
    const p = resolvePeriod(
      { range: 'schoolYear' },
      { now, timeZone: TZ, schoolYear: { startYmd: '2027-07-01', endYmd: '2028-06-30' } },
    );
    expect(p.startYmd).toBe('2026-07-01');
  });

  it('before July the default school year started the previous July', () => {
    const p = resolvePeriod({ range: 'schoolYear' }, { now: new Date('2026-03-10T18:00:00Z'), timeZone: TZ });
    expect(p.startYmd).toBe('2025-07-01');
  });
});

describe('weeklyBuckets', () => {
  it('uses Monday-to-Sunday weeks clipped to the period, with readable labels', () => {
    const weeks = weeklyBuckets('2026-12-01', '2026-12-10'); // Tue .. Thu
    expect(weeks.map((w) => [w.weekStart, w.fromYmd, w.toYmd, w.label])).toEqual([
      ['2026-11-30', '2026-12-01', '2026-12-06', 'Dec 1–6'],
      ['2026-12-07', '2026-12-07', '2026-12-10', 'Dec 7–10'],
    ]);
  });

  it('labels a week that spans two months with both months', () => {
    const weeks = weeklyBuckets('2026-10-26', '2026-11-08');
    expect(weeks[0].label).toBe('Oct 26–Nov 1');
    expect(weeks[1].label).toBe('Nov 2–8');
  });

  it('a single-day period is one bucket', () => {
    expect(weeklyBuckets('2026-12-03', '2026-12-03')).toHaveLength(1);
  });

  it('assigns an instant to its week as seen in the zone (Sunday night belongs to the old week)', () => {
    expect(weekStartOf(new Date('2026-12-07T05:59:00Z'), TZ)).toBe('2026-11-30'); // Sun 11:59 pm
    expect(weekStartOf(new Date('2026-12-07T06:00:00Z'), TZ)).toBe('2026-12-07'); // Mon 12:00 am
  });
});

describe('median and average', () => {
  it('median handles odd, even, skewed and empty sets', () => {
    expect(median([5, 1, 3])).toBe(3);
    expect(median([1, 2, 3, 4])).toBe(2.5);
    expect(median([1, 2, 3, 1000])).toBe(2.5); // one very long ticket does not move the median
    expect(median([])).toBeNull();
  });

  it('average is null (not 0) when there is nothing to average', () => {
    expect(average([1, 2, 3, 1000])).toBe(251.5);
    expect(average([])).toBeNull();
  });
});
