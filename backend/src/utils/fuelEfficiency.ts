/**
 * Estimated miles per gallon and the gas-limit pace, from fuel entries. Pure (no database).
 *
 * Miles per gallon here is an ESTIMATE: a fill-up's miles are its odometer reading minus the
 * previous reading in the same mileage chain, and its gallons are the amount put in, which
 * assumes every fill-up fills the tank. A chain is one odometer: every driver of a
 * county-wide vehicle share one, otherwise it is one driver in one vehicle (the same rule the
 * odometer checks use when fuel is logged).
 */

import { median } from './reportingPeriod';

/** A unit needs at least this many usable fill-ups before its mpg is shown. */
export const MIN_SEGMENTS_FOR_MPG = 2;
/** ...and this many before it can be flagged as low. */
export const MIN_SEGMENTS_FOR_LOW_FLAG = 3;
/** Units of the same type and fuel needed to compare against. */
export const MIN_PEERS_FOR_LOW_FLAG = 3;
/** A unit is "low" below this share of its peers' median mpg (more than 25% under). */
export const LOW_MPG_RATIO = 0.75;

/** One fill-up, reduced to what the mpg maths needs. */
export interface FillRecord {
  id: string;
  unitId: string;
  /** The odometer this reading belongs to */
  chainKey: string;
  /** Calendar day (YYYY-MM-DD) in the reporting zone */
  ymd: string;
  /** Sort keys: the entry date, then when it was created (same-day entries) */
  dateMs: number;
  createdMs: number;
  mileage: number;
  /** Gallons put in; null when unknown or not measured in gallons (electric) */
  gallons: number | null;
}

export interface MpgSegment {
  recordId: string;
  unitId: string;
  miles: number;
  gallons: number;
  ymd: string;
}

export interface OdometerDrop {
  record: FillRecord;
  previousMileage: number;
}

export interface Window {
  startYmd: string;
  endYmd: string;
}

export const chainKeyFor = (unitId: string, userId: string, isCountyWide: boolean): string =>
  isCountyWide ? unitId : `${unitId}:${userId}`;

/**
 * Walks every chain in order and returns the usable segments and odometer drops for fill-ups
 * INSIDE the window. Earlier records (a lookback before the window) only supply the previous
 * reading for the first fill-up in the window.
 *
 *  - Unknown gallons (some trip fill-ups) or electric: no segment, but the odometer moves on.
 *  - Zero miles: no segment.
 *  - A reading lower than the previous one is an odometer drop; the newer reading is still
 *    used as the next starting point.
 */
export function buildSegments(records: FillRecord[], window: Window): { segments: MpgSegment[]; drops: OdometerDrop[] } {
  const chains = new Map<string, FillRecord[]>();
  for (const record of records) {
    const chain = chains.get(record.chainKey);
    if (chain) chain.push(record);
    else chains.set(record.chainKey, [record]);
  }

  const segments: MpgSegment[] = [];
  const drops: OdometerDrop[] = [];

  for (const chain of chains.values()) {
    chain.sort((a, b) => a.dateMs - b.dateMs || a.createdMs - b.createdMs);
    let previous: FillRecord | null = null;
    for (const record of chain) {
      const inWindow = record.ymd >= window.startYmd && record.ymd <= window.endYmd;
      if (previous && inWindow) {
        const miles = record.mileage - previous.mileage;
        if (miles < 0) {
          drops.push({ record, previousMileage: previous.mileage });
        } else if (miles > 0 && record.gallons !== null && record.gallons > 0) {
          segments.push({ recordId: record.id, unitId: record.unitId, miles, gallons: record.gallons, ymd: record.ymd });
        }
      }
      previous = record;
    }
  }

  return { segments, drops };
}

export interface UnitEfficiency {
  unitId: string;
  segmentCount: number;
  miles: number;
  gallons: number;
  /** null with fewer than MIN_SEGMENTS_FOR_MPG usable fill-ups */
  mpg: number | null;
}

export function unitEfficiency(segments: MpgSegment[]): Map<string, UnitEfficiency> {
  const byUnit = new Map<string, UnitEfficiency>();
  for (const segment of segments) {
    const row = byUnit.get(segment.unitId) ?? { unitId: segment.unitId, segmentCount: 0, miles: 0, gallons: 0, mpg: null };
    row.segmentCount += 1;
    row.miles += segment.miles;
    row.gallons += segment.gallons;
    byUnit.set(segment.unitId, row);
  }
  for (const row of byUnit.values()) {
    row.mpg = row.segmentCount >= MIN_SEGMENTS_FOR_MPG && row.gallons > 0 ? row.miles / row.gallons : null;
  }
  return byUnit;
}

export interface FleetEfficiency {
  miles: number;
  gallons: number;
  mpg: number | null;
  unitsMeasured: number;
}

/** Total miles over total gallons across units that have an mpg (not an average of the units' mpg). */
export function fleetEfficiency(units: UnitEfficiency[]): FleetEfficiency {
  let miles = 0;
  let gallons = 0;
  let unitsMeasured = 0;
  for (const unit of units) {
    if (unit.mpg === null) continue;
    miles += unit.miles;
    gallons += unit.gallons;
    unitsMeasured += 1;
  }
  return { miles, gallons, mpg: gallons > 0 ? miles / gallons : null, unitsMeasured };
}

export interface PeerInput {
  unitId: string;
  /** Units are only compared with the same kind: unit type and fuel type together */
  peerKey: string;
  mpg: number | null;
  segmentCount: number;
}

export interface PeerResult {
  lowMpg: boolean;
  peerMedianMpg: number | null;
}

/** Flags units more than 25% below the median of their peers; too little data means no flag. */
export function flagLowMpg(units: PeerInput[]): Map<string, PeerResult> {
  const groups = new Map<string, PeerInput[]>();
  for (const unit of units) {
    if (unit.mpg === null) continue;
    const group = groups.get(unit.peerKey);
    if (group) group.push(unit);
    else groups.set(unit.peerKey, [unit]);
  }

  const results = new Map<string, PeerResult>();
  for (const group of groups.values()) {
    const peerMedian = group.length >= MIN_PEERS_FOR_LOW_FLAG ? median(group.map((u) => u.mpg as number)) : null;
    for (const unit of group) {
      results.set(unit.unitId, {
        peerMedianMpg: peerMedian,
        lowMpg:
          peerMedian !== null &&
          unit.segmentCount >= MIN_SEGMENTS_FOR_LOW_FLAG &&
          (unit.mpg as number) < peerMedian * LOW_MPG_RATIO,
      });
    }
  }
  return results;
}

export interface GasLimitPace {
  daysElapsed: number;
  daysInMonth: number;
  projectedGallons: number;
  percentUsed: number;
  percentProjected: number;
}

/** Month-to-date gallons projected to month end at the same daily rate. `todayYmd` is in the month. */
export function gasLimitPace(usedGallons: number, limitGallons: number, todayYmd: string): GasLimitPace {
  const year = Number(todayYmd.slice(0, 4));
  const month = Number(todayYmd.slice(5, 7));
  const daysElapsed = Number(todayYmd.slice(8, 10));
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const projectedGallons = (usedGallons / daysElapsed) * daysInMonth;
  const percentOf = (gallons: number): number => (limitGallons > 0 ? (gallons / limitGallons) * 100 : 0);
  return {
    daysElapsed,
    daysInMonth,
    projectedGallons,
    percentUsed: percentOf(usedGallons),
    percentProjected: percentOf(projectedGallons),
  };
}
