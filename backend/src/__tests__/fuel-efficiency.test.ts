/**
 * Estimated miles per gallon and the gas-limit pace (pure, no database).
 */

import { describe, it, expect } from 'vitest';
import {
  buildSegments,
  chainKeyFor,
  fleetEfficiency,
  flagLowMpg,
  gasLimitPace,
  unitEfficiency,
  type FillRecord,
} from '../utils/fuelEfficiency';

const WINDOW = { startYmd: '2026-11-01', endYmd: '2026-11-30' };

let counter = 0;
function fill(partial: Partial<FillRecord> & { ymd: string; mileage: number }): FillRecord {
  counter += 1;
  return {
    id: `f${counter}`,
    unitId: 'u1',
    chainKey: 'u1:driverA',
    dateMs: Date.parse(`${partial.ymd}T12:00:00Z`),
    createdMs: counter,
    gallons: 10,
    ...partial,
  };
}

describe('chainKeyFor', () => {
  it('shares one odometer across drivers of a county-wide unit, otherwise one per driver', () => {
    expect(chainKeyFor('u1', 'a', true)).toBe(chainKeyFor('u1', 'b', true));
    expect(chainKeyFor('u1', 'a', false)).not.toBe(chainKeyFor('u1', 'b', false));
  });
});

describe('buildSegments', () => {
  it('turns consecutive readings into miles and gallons', () => {
    const { segments, drops } = buildSegments(
      [fill({ ymd: '2026-11-02', mileage: 1000 }), fill({ ymd: '2026-11-09', mileage: 1070, gallons: 10 }), fill({ ymd: '2026-11-16', mileage: 1150, gallons: 10 })],
      WINDOW,
    );
    // The first reading has nothing before it, so it makes no segment.
    expect(segments.map((s) => [s.miles, s.gallons])).toEqual([[70, 10], [80, 10]]);
    expect(drops).toEqual([]);
  });

  it('uses a reading before the window as the starting point for the first fill-up inside it', () => {
    const { segments } = buildSegments(
      [fill({ ymd: '2026-10-28', mileage: 5000 }), fill({ ymd: '2026-11-03', mileage: 5070, gallons: 10 })],
      WINDOW,
    );
    expect(segments).toHaveLength(1);
    expect(segments[0].miles).toBe(70);
  });

  it('does not count fill-ups outside the window', () => {
    const { segments } = buildSegments(
      [fill({ ymd: '2026-10-10', mileage: 100 }), fill({ ymd: '2026-10-20', mileage: 200 }), fill({ ymd: '2026-12-02', mileage: 300 })],
      WINDOW,
    );
    expect(segments).toEqual([]);
  });

  it('keeps separate odometers apart (two drivers of a regular unit)', () => {
    const { segments } = buildSegments(
      [
        fill({ ymd: '2026-11-02', mileage: 1000, chainKey: 'u1:a' }),
        fill({ ymd: '2026-11-03', mileage: 9000, chainKey: 'u1:b' }),
        fill({ ymd: '2026-11-09', mileage: 1070, chainKey: 'u1:a' }),
        fill({ ymd: '2026-11-10', mileage: 9100, chainKey: 'u1:b' }),
      ],
      WINDOW,
    );
    expect(segments.map((s) => s.miles).sort((a, b) => a - b)).toEqual([70, 100]);
  });

  it('skips a segment with unknown gallons but still moves the odometer on', () => {
    const { segments } = buildSegments(
      [
        fill({ ymd: '2026-11-02', mileage: 1000 }),
        fill({ ymd: '2026-11-09', mileage: 1100, gallons: null }), // trip fill-up, amount not recorded
        fill({ ymd: '2026-11-16', mileage: 1160, gallons: 10 }),
      ],
      WINDOW,
    );
    // The third fill-up measures from 1100, not from 1000.
    expect(segments.map((s) => s.miles)).toEqual([60]);
  });

  it('skips a segment with no miles', () => {
    const { segments } = buildSegments(
      [fill({ ymd: '2026-11-02', mileage: 1000 }), fill({ ymd: '2026-11-09', mileage: 1000, gallons: 5 })],
      WINDOW,
    );
    expect(segments).toEqual([]);
  });

  it('reports an odometer drop and keeps going from the newer reading', () => {
    const { segments, drops } = buildSegments(
      [
        fill({ ymd: '2026-11-02', mileage: 1000 }),
        fill({ ymd: '2026-11-09', mileage: 900, gallons: 10 }),
        fill({ ymd: '2026-11-16', mileage: 980, gallons: 10 }),
      ],
      WINDOW,
    );
    expect(drops).toHaveLength(1);
    expect(drops[0].record.mileage).toBe(900);
    expect(drops[0].previousMileage).toBe(1000);
    expect(segments.map((s) => s.miles)).toEqual([80]);
  });

  it('orders same-day fill-ups by when they were created', () => {
    const a = fill({ ymd: '2026-11-05', mileage: 1000, createdMs: 1 });
    const b = fill({ ymd: '2026-11-05', mileage: 1040, createdMs: 2, gallons: 4 });
    const { segments, drops } = buildSegments([b, a], WINDOW);
    expect(drops).toEqual([]);
    expect(segments.map((s) => s.miles)).toEqual([40]);
  });
});

describe('unitEfficiency and fleetEfficiency', () => {
  const segs = (unitId: string, rows: Array<[number, number]>) =>
    rows.map(([miles, gallons], i) => ({ recordId: `${unitId}${i}`, unitId, miles, gallons, ymd: '2026-11-10' }));

  it('shows mpg only from 2 usable fill-ups', () => {
    const result = unitEfficiency([...segs('a', [[70, 10]]), ...segs('b', [[70, 10], [60, 10]])]);
    expect(result.get('a')?.mpg).toBeNull();
    expect(result.get('b')?.mpg).toBeCloseTo(6.5);
  });

  it('fleet mpg is total miles over total gallons, not an average of the units', () => {
    const units = [...unitEfficiency([...segs('a', [[100, 10], [100, 10]]), ...segs('b', [[300, 100], [300, 100]])]).values()];
    // a: 200/20 = 10 mpg, b: 600/200 = 3 mpg. Average of units is 6.5; the ratio of totals is 800/220.
    const fleet = fleetEfficiency(units);
    expect(fleet.mpg).toBeCloseTo(800 / 220);
    expect(fleet.unitsMeasured).toBe(2);
  });

  it('leaves out units that have no mpg, and is null with none measured', () => {
    const units = [...unitEfficiency(segs('a', [[70, 10]])).values()];
    expect(fleetEfficiency(units)).toMatchObject({ mpg: null, unitsMeasured: 0 });
  });
});

describe('flagLowMpg', () => {
  const unit = (unitId: string, mpg: number | null, segmentCount = 4, peerKey = 'REGULAR_BUS|DIESEL') => ({ unitId, peerKey, mpg, segmentCount });

  it('flags a unit more than 25% below the median of its peers', () => {
    const result = flagLowMpg([unit('a', 7.3), unit('b', 7.2), unit('c', 7.1), unit('d', 4.1)]);
    // median of [7.3, 7.2, 7.1, 4.1] = 7.15; 75% of it = 5.36
    expect(result.get('d')?.lowMpg).toBe(true);
    expect(result.get('a')?.lowMpg).toBe(false);
    expect(result.get('d')?.peerMedianMpg).toBeCloseTo(7.15);
  });

  it('does not flag with fewer than 3 peers', () => {
    const result = flagLowMpg([unit('a', 7.3), unit('d', 4.1)]);
    expect(result.get('d')).toEqual({ lowMpg: false, peerMedianMpg: null });
  });

  it('does not flag a unit with fewer than 3 usable fill-ups', () => {
    const result = flagLowMpg([unit('a', 7.3), unit('b', 7.2), unit('c', 7.1), unit('d', 4.1, 2)]);
    expect(result.get('d')?.lowMpg).toBe(false);
  });

  it('only compares units of the same kind', () => {
    const result = flagLowMpg([
      unit('a', 7.3), unit('b', 7.2), unit('c', 7.1),
      unit('t1', 15, 4, 'TRUCK|GASOLINE'), unit('t2', 16, 4, 'TRUCK|GASOLINE'), unit('t3', 4, 4, 'TRUCK|GASOLINE'),
    ]);
    expect(result.get('a')?.lowMpg).toBe(false);
    expect(result.get('t3')?.lowMpg).toBe(true);
  });

  it('ignores units with no mpg', () => {
    const result = flagLowMpg([unit('a', null)]);
    expect(result.has('a')).toBe(false);
  });
});

describe('gasLimitPace', () => {
  it('projects the month-to-date use to the end of the month', () => {
    const pace = gasLimitPace(1720, 2400, '2026-11-28');
    expect(pace.daysElapsed).toBe(28);
    expect(pace.daysInMonth).toBe(30);
    expect(pace.projectedGallons).toBeCloseTo((1720 / 28) * 30);
    expect(pace.percentUsed).toBeCloseTo((1720 / 2400) * 100);
    expect(pace.percentProjected).toBeCloseTo(((1720 / 28) * 30 / 2400) * 100);
  });

  it('on day 1 projects one day to the whole month', () => {
    const pace = gasLimitPace(50, 2400, '2026-12-01');
    expect(pace.projectedGallons).toBeCloseTo(50 * 31);
  });

  it('on the last day the projection is the actual use', () => {
    const pace = gasLimitPace(2000, 2400, '2026-11-30');
    expect(pace.projectedGallons).toBeCloseTo(2000);
  });

  it('copes with a zero limit', () => {
    expect(gasLimitPace(10, 0, '2026-11-10').percentUsed).toBe(0);
  });
});
