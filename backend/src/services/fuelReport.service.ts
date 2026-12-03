/**
 * Fuel report service — the numbers behind the Fuel Reports page (Overview, Tanks & supply,
 * Units & drivers).
 *
 * One set of definitions for every card, table, trend and export:
 *  - DISTRICT fill-ups are entries made at a district fuel station. Outside-station (trip)
 *    fill-ups are reported separately under `trips` and never added to district totals.
 *  - GALLONS: liters are converted to gallons. Electric (kWh) is reported apart and never
 *    added to gallons.
 *  - COST is only what was recorded. Price per gallon uses only fill-ups that have a cost.
 *  - MILES PER GALLON is an estimate from consecutive odometer readings (utils/fuelEfficiency.ts);
 *    trip fill-ups with a known amount count, because their miles and gallons are real.
 *  - A period is a range of calendar days in the server's time zone (utils/fuelPeriod.ts), the
 *    same zone fuel entries are saved in; the end day is included in full.
 *  - The GAS LIMIT card is always the current calendar month and follows the same rule as the
 *    monthly email: district fill-ups for gasoline units.
 *
 * Access is TRANSPORTATION level 2 (route-level); the report is district-wide.
 */

import type {
  FuelDataIssuesDto,
  FuelDeliveryDto,
  FuelDriverRowDto,
  FuelEfficiencyDto,
  FuelGasLimitDto,
  FuelIdleUnitDto,
  FuelReportDto,
  FuelReportQuery,
  FuelTankReportDto,
  FuelTotalsDto,
  FuelTripsDto,
  FuelUnitRowDto,
} from '@mgspe/shared-types';
import { prisma } from '../lib/prisma';
import { createLogger } from '../lib/logger';
import { FuelTankService } from './fuelTank.service';
import { addDaysYmd, todayYmd, ymdInZone, zonedStartOfDay } from '../utils/reportingPeriod';
import { buildTrend, emailMonthFor, FUEL_TIMEZONE, resolveFuelPeriod } from '../utils/fuelPeriod';
import {
  buildSegments,
  chainKeyFor,
  fleetEfficiency,
  flagLowMpg,
  gasLimitPace,
  unitEfficiency,
  type FillRecord,
} from '../utils/fuelEfficiency';

const log = createLogger('FuelReportService');

const LITERS_TO_GALLONS = 0.264172; // same factor the tank levels use
const LOOKBACK_DAYS = 90; // how far before a period to look for the reading its first fill-up is measured from
const IDLE_DAYS = 30;
const USE_WINDOW_DAYS = 30; // a tank's daily use is averaged over this many days
const MAX_MISSING_COST_ROWS = 50;
const MAX_DELIVERY_ROWS = 200;

const round = (value: number, places: number): number => {
  const factor = 10 ** places;
  return Math.round(value * factor) / factor;
};
const gal = (value: number): number => round(value, 3);
const money = (value: number): number => round(value, 2);

interface EntryRow {
  id: string;
  transportationUnitId: string;
  enteredById: string;
  entryDate: Date;
  createdAt: Date;
  fuelAmount: unknown;
  fuelUnit: string;
  mileageAtFueling: number;
  totalCost: unknown;
  isOutsideStation: boolean;
  unit: { unitNumber: string; type: string; fuelType: string; isCountyWide: boolean };
  enteredBy: { displayName: string | null; firstName: string; lastName: string };
}

/** Gallons put in; null when the amount is unknown or the fill-up is electric (kWh). */
function gallonsOf(entry: Pick<EntryRow, 'fuelAmount' | 'fuelUnit'>): number | null {
  if (entry.fuelAmount === null || entry.fuelAmount === undefined || entry.fuelUnit === 'kWh') return null;
  const amount = Number(entry.fuelAmount);
  return entry.fuelUnit === 'liters' ? amount * LITERS_TO_GALLONS : amount;
}

const kwhOf = (entry: Pick<EntryRow, 'fuelAmount' | 'fuelUnit'>): number =>
  entry.fuelUnit === 'kWh' && entry.fuelAmount !== null && entry.fuelAmount !== undefined ? Number(entry.fuelAmount) : 0;

const costOf = (entry: Pick<EntryRow, 'totalCost'>): number | null =>
  entry.totalCost === null || entry.totalCost === undefined ? null : Number(entry.totalCost);

const driverName = (entry: EntryRow): string =>
  entry.enteredBy.displayName ?? `${entry.enteredBy.firstName} ${entry.enteredBy.lastName}`.trim();

// ---------------------------------------------------------------------------
// Totals
// ---------------------------------------------------------------------------

interface TotalsAccumulator {
  fillUps: number;
  diesel: number;
  gasoline: number;
  other: number;
  kwh: number;
  cost: number;
  withCost: number;
  /** For price per gallon: cost and gallons of the fill-ups that have both */
  pricedCost: number;
  pricedGallons: number;
}

const emptyAccumulator = (): TotalsAccumulator => ({
  fillUps: 0, diesel: 0, gasoline: 0, other: 0, kwh: 0, cost: 0, withCost: 0, pricedCost: 0, pricedGallons: 0,
});

function addToTotals(acc: TotalsAccumulator, entry: EntryRow): void {
  acc.fillUps += 1;
  const gallons = gallonsOf(entry);
  if (gallons !== null) {
    if (entry.unit.fuelType === 'DIESEL') acc.diesel += gallons;
    else if (entry.unit.fuelType === 'GASOLINE') acc.gasoline += gallons;
    else acc.other += gallons;
  }
  acc.kwh += kwhOf(entry);
  const cost = costOf(entry);
  if (cost !== null) {
    acc.cost += cost;
    acc.withCost += 1;
    if (gallons !== null) {
      acc.pricedCost += cost;
      acc.pricedGallons += gallons;
    }
  }
}

function finishTotals(acc: TotalsAccumulator): FuelTotalsDto {
  return {
    fillUps: acc.fillUps,
    gallons: gal(acc.diesel + acc.gasoline + acc.other),
    dieselGallons: gal(acc.diesel),
    gasolineGallons: gal(acc.gasoline),
    otherGallons: gal(acc.other),
    kwh: gal(acc.kwh),
    cost: money(acc.cost),
    fillUpsWithCost: acc.withCost,
    fillUpsMissingCost: acc.fillUps - acc.withCost,
    costPerGallon: acc.pricedGallons > 0 ? round(acc.pricedCost / acc.pricedGallons, 4) : null,
  };
}

// ---------------------------------------------------------------------------
// The report
// ---------------------------------------------------------------------------

export async function getFuelReport(query: FuelReportQuery, now: Date = new Date()): Promise<FuelReportDto> {
  const settings = await prisma.systemSettings.findUnique({ where: { id: 'singleton' } });
  const schoolYear =
    settings?.fiscalYearStart && settings.fiscalYearEnd
      ? { startYmd: ymdInZone(settings.fiscalYearStart), endYmd: ymdInZone(settings.fiscalYearEnd) }
      : null;
  const period = resolveFuelPeriod(query, { now, schoolYear });
  const today = todayYmd(now, FUEL_TIMEZONE);

  // Everything from the lookback before the previous period to the end of this one, in one read.
  const lookbackStart = zonedStartOfDay(addDaysYmd(period.previous.startYmd, -LOOKBACK_DAYS), FUEL_TIMEZONE);
  const entries: EntryRow[] = await prisma.fuelConsumptionEntry.findMany({
    where: { entryDate: { gte: lookbackStart, lt: period.endExclusive } },
    select: {
      id: true,
      transportationUnitId: true,
      enteredById: true,
      entryDate: true,
      createdAt: true,
      fuelAmount: true,
      fuelUnit: true,
      mileageAtFueling: true,
      totalCost: true,
      isOutsideStation: true,
      unit: { select: { unitNumber: true, type: true, fuelType: true, isCountyWide: true } },
      enteredBy: { select: { displayName: true, firstName: true, lastName: true } },
    },
    orderBy: [{ entryDate: 'asc' }, { createdAt: 'asc' }],
  });

  const ymdOf = (entry: EntryRow): string => ymdInZone(entry.entryDate, FUEL_TIMEZONE);
  const inWindow = (ymd: string, w: { startYmd: string; endYmd: string }): boolean => ymd >= w.startYmd && ymd <= w.endYmd;

  // ---- split into the two periods
  const current: Array<{ entry: EntryRow; ymd: string }> = [];
  const previous: Array<{ entry: EntryRow; ymd: string }> = [];
  for (const entry of entries) {
    const ymd = ymdOf(entry);
    if (inWindow(ymd, period)) current.push({ entry, ymd });
    else if (inWindow(ymd, period.previous)) previous.push({ entry, ymd });
  }
  const district = (rows: typeof current) => rows.filter((r) => !r.entry.isOutsideStation);
  const trips = (rows: typeof current) => rows.filter((r) => r.entry.isOutsideStation);

  // ---- totals
  const totalsFor = (rows: typeof current): FuelTotalsDto => {
    const acc = emptyAccumulator();
    for (const { entry } of district(rows)) addToTotals(acc, entry);
    return finishTotals(acc);
  };
  const totals = totalsFor(current);
  const previousTotals = totalsFor(previous);

  // ---- trend (7-day blocks from the period start; the previous period's blocks line up by position)
  const trendFills = (rows: typeof current) =>
    district(rows).flatMap(({ entry, ymd }) => {
      const gallons = gallonsOf(entry);
      return gallons === null ? [] : [{ ymd, gallons }];
    });
  const trend = buildTrend(period, period.previous, trendFills(current), trendFills(previous));

  // ---- trips
  const currentTrips = trips(current);
  const tripSummary: FuelTripsDto = {
    count: currentTrips.length,
    previousCount: trips(previous).length,
    withGallons: 0,
    gallons: 0,
    missingGallons: 0,
    cost: 0,
  };
  for (const { entry } of currentTrips) {
    const gallons = gallonsOf(entry);
    if (gallons === null) tripSummary.missingGallons += 1;
    else {
      tripSummary.withGallons += 1;
      tripSummary.gallons += gallons;
    }
    tripSummary.cost += costOf(entry) ?? 0;
  }
  tripSummary.gallons = gal(tripSummary.gallons);
  tripSummary.cost = money(tripSummary.cost);

  // ---- miles per gallon (district AND trip fill-ups: their miles and gallons are real)
  const records: FillRecord[] = entries.map((entry) => ({
    id: entry.id,
    unitId: entry.transportationUnitId,
    chainKey: chainKeyFor(entry.transportationUnitId, entry.enteredById, entry.unit.isCountyWide),
    ymd: ymdOf(entry),
    dateMs: entry.entryDate.getTime(),
    createdMs: entry.createdAt.getTime(),
    mileage: entry.mileageAtFueling,
    gallons: gallonsOf(entry),
  }));
  const currentSegments = buildSegments(records, period);
  const previousSegments = buildSegments(records, period.previous);
  const unitMpg = unitEfficiency(currentSegments.segments);
  const previousUnitMpg = unitEfficiency(previousSegments.segments);

  const unitInfo = new Map<string, EntryRow['unit']>();
  for (const entry of entries) unitInfo.set(entry.transportationUnitId, entry.unit);

  const fuelTypeOf = (unitId: string): string | undefined => unitInfo.get(unitId)?.fuelType;
  const efficiency: FuelEfficiencyDto[] = (['DIESEL', 'GASOLINE'] as const).map((fuelType) => {
    const fleet = (map: typeof unitMpg) => fleetEfficiency([...map.values()].filter((u) => fuelTypeOf(u.unitId) === fuelType));
    const thisPeriod = fleet(unitMpg);
    const before = fleet(previousUnitMpg);
    return {
      fuelType,
      miles: thisPeriod.miles,
      gallons: gal(thisPeriod.gallons),
      mpg: thisPeriod.mpg,
      previousMpg: before.mpg,
      unitsMeasured: thisPeriod.unitsMeasured,
    };
  });

  // ---- units
  interface UnitAccumulator {
    unitId: string;
    acc: TotalsAccumulator;
  }
  const unitAccs = new Map<string, UnitAccumulator>();
  for (const { entry } of district(current)) {
    const row = unitAccs.get(entry.transportationUnitId) ?? { unitId: entry.transportationUnitId, acc: emptyAccumulator() };
    addToTotals(row.acc, entry);
    unitAccs.set(entry.transportationUnitId, row);
  }
  const previousGallonsByUnit = new Map<string, number>();
  for (const { entry } of district(previous)) {
    previousGallonsByUnit.set(entry.transportationUnitId, (previousGallonsByUnit.get(entry.transportationUnitId) ?? 0) + (gallonsOf(entry) ?? 0));
  }
  const peerFlags = flagLowMpg(
    [...unitAccs.keys()].map((unitId) => ({
      unitId,
      peerKey: `${unitInfo.get(unitId)?.type}|${unitInfo.get(unitId)?.fuelType}`,
      mpg: unitMpg.get(unitId)?.mpg ?? null,
      segmentCount: unitMpg.get(unitId)?.segmentCount ?? 0,
    })),
  );
  const units: FuelUnitRowDto[] = [...unitAccs.values()]
    .map(({ unitId, acc }) => {
      const info = unitInfo.get(unitId)!;
      const eff = unitMpg.get(unitId);
      const flag = peerFlags.get(unitId);
      return {
        unitId,
        unitNumber: info.unitNumber,
        unitType: info.type,
        fuelType: info.fuelType,
        fillUps: acc.fillUps,
        gallons: gal(acc.diesel + acc.gasoline + acc.other),
        kwh: gal(acc.kwh),
        cost: money(acc.cost),
        previousGallons: gal(previousGallonsByUnit.get(unitId) ?? 0),
        segmentCount: eff?.segmentCount ?? 0,
        miles: eff?.miles ?? 0,
        mpg: eff?.mpg ?? null,
        lowMpg: flag?.lowMpg ?? false,
        peerMedianMpg: flag?.peerMedianMpg ?? null,
      };
    })
    .sort((a, b) => b.gallons - a.gallons || a.unitNumber.localeCompare(b.unitNumber));

  // ---- drivers
  const driverAccs = new Map<string, { name: string; acc: TotalsAccumulator }>();
  for (const { entry } of district(current)) {
    const row = driverAccs.get(entry.enteredById) ?? { name: driverName(entry), acc: emptyAccumulator() };
    addToTotals(row.acc, entry);
    driverAccs.set(entry.enteredById, row);
  }
  const drivers: FuelDriverRowDto[] = [...driverAccs.entries()]
    .map(([userId, { name, acc }]) => ({
      userId,
      displayName: name,
      fillUps: acc.fillUps,
      gallons: gal(acc.diesel + acc.gasoline + acc.other),
      gasolineGallons: gal(acc.gasoline),
      cost: money(acc.cost),
    }))
    .sort((a, b) => b.gallons - a.gallons || a.displayName.localeCompare(b.displayName));

  // ---- data issues
  const entryById = new Map(entries.map((e) => [e.id, e]));
  const odometerDrops = currentSegments.drops
    .map(({ record, previousMileage }) => {
      const entry = entryById.get(record.id)!;
      return {
        entryId: entry.id,
        unitId: entry.transportationUnitId,
        unitNumber: entry.unit.unitNumber,
        driverName: driverName(entry),
        entryYmd: record.ymd,
        mileage: record.mileage,
        previousMileage,
      };
    })
    .sort((a, b) => a.entryYmd.localeCompare(b.entryYmd));

  const missingCostAll = district(current).filter(({ entry }) => costOf(entry) === null);
  const missingCost = missingCostAll.slice(0, MAX_MISSING_COST_ROWS).map(({ entry, ymd }) => ({
    entryId: entry.id,
    unitId: entry.transportationUnitId,
    unitNumber: entry.unit.unitNumber,
    driverName: driverName(entry),
    entryYmd: ymd,
    gallons: gallonsOf(entry) === null ? null : gal(gallonsOf(entry)!),
  }));

  const dataIssues: FuelDataIssuesDto = {
    odometerDrops,
    missingCostCount: missingCostAll.length,
    missingCost,
    idleUnits: await findIdleUnits(today),
  };

  const [gasLimit, tanks, deliveries] = await Promise.all([
    getGasLimit(today),
    getTankReports(today),
    getDeliveries(period.startYmd, period.endYmd),
  ]);

  log.info('Fuel report built', { range: period.range, start: period.startYmd, end: period.endYmd, fillUps: totals.fillUps });

  return {
    meta: {
      range: period.range,
      period: { startYmd: period.startYmd, endYmd: period.endYmd, label: period.label, isPartial: period.isPartial },
      previous: { startYmd: period.previous.startYmd, endYmd: period.previous.endYmd, label: period.previous.label },
      todayYmd: today,
      generatedAt: now.toISOString(),
      emailMonth: emailMonthFor(period),
    },
    totals,
    previousTotals: previousTotals.fillUps > 0 ? previousTotals : null,
    trend,
    efficiency,
    gasLimit,
    trips: tripSummary,
    tanks,
    deliveries,
    units,
    drivers,
    dataIssues,
  };
}

// ---------------------------------------------------------------------------
// Parts that look at "now", not at the selected period
// ---------------------------------------------------------------------------

/** Active units with no fill-up in the last 30 days (judged on today). */
async function findIdleUnits(today: string): Promise<FuelIdleUnitDto[]> {
  const [units, lastFills] = await Promise.all([
    prisma.transportationUnit.findMany({
      where: { isActive: true },
      select: { id: true, unitNumber: true, type: true },
    }),
    prisma.fuelConsumptionEntry.groupBy({ by: ['transportationUnitId'], _max: { entryDate: true } }),
  ]);
  const lastByUnit = new Map(lastFills.map((r) => [r.transportationUnitId, r._max.entryDate]));
  const cutoff = addDaysYmd(today, -(IDLE_DAYS - 1)); // the 30 days ending today

  return units
    .map((unit) => {
      const last = lastByUnit.get(unit.id);
      return {
        unitId: unit.id,
        unitNumber: unit.unitNumber,
        unitType: unit.type,
        lastFillYmd: last ? ymdInZone(last, FUEL_TIMEZONE) : null,
      };
    })
    .filter((unit) => unit.lastFillYmd === null || unit.lastFillYmd < cutoff)
    // Longest idle first; units never fueled last.
    .sort((a, b) => {
      if (a.lastFillYmd === null && b.lastFillYmd === null) return a.unitNumber.localeCompare(b.unitNumber);
      if (a.lastFillYmd === null) return 1;
      if (b.lastFillYmd === null) return -1;
      return a.lastFillYmd.localeCompare(b.lastFillYmd) || a.unitNumber.localeCompare(b.unitNumber);
    });
}

/** Gasoline used so far this month against the limit in Transportation Settings; null with no limit. */
async function getGasLimit(today: string): Promise<FuelGasLimitDto | null> {
  const settings = await prisma.transportationSettings.findUnique({ where: { id: 'singleton' } });
  if (!settings?.gasFuelThresholdEnabled || settings.gasFuelThresholdGallons === null) return null;
  const limitGallons = Number(settings.gasFuelThresholdGallons);

  const month = today.slice(0, 7);
  const rows = await prisma.fuelConsumptionEntry.findMany({
    where: { reportingMonth: month, isOutsideStation: false, unit: { fuelType: 'GASOLINE' } },
    select: { fuelAmount: true, fuelUnit: true },
  });
  const used = rows.reduce((sum, row) => sum + (gallonsOf(row) ?? 0), 0);

  const pace = gasLimitPace(used, limitGallons, today);
  return {
    month,
    limitGallons,
    usedGallons: gal(used),
    projectedGallons: gal(pace.projectedGallons),
    percentUsed: round(pace.percentUsed, 1),
    percentProjected: round(pace.percentProjected, 1),
    daysElapsed: pace.daysElapsed,
    daysInMonth: pace.daysInMonth,
  };
}

/** Every active tank: live level, daily use over the last 30 days, and the estimated run-out date. */
async function getTankReports(today: string): Promise<FuelTankReportDto[]> {
  const tanks = await prisma.fuelTank.findMany({
    where: { isActive: true },
    include: {
      station: { select: { officeLocation: { select: { name: true } } } },
      deliveries: { orderBy: { deliveryDate: 'desc' }, take: 1, select: { deliveryDate: true, gallonsDelivered: true } },
    },
    orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
  });
  if (tanks.length === 0) return [];

  const live = await new FuelTankService(prisma).withLiveFill(tanks);

  const since = zonedStartOfDay(addDaysYmd(today, -(USE_WINDOW_DAYS - 1)), FUEL_TIMEZONE);
  const until = zonedStartOfDay(addDaysYmd(today, 1), FUEL_TIMEZONE);
  const used = await prisma.fuelConsumptionEntry.groupBy({
    by: ['tankId', 'fuelUnit'],
    where: { tankId: { in: tanks.map((t) => t.id) }, entryDate: { gte: since, lt: until } },
    _sum: { fuelAmount: true },
  });
  const usedByTank = new Map<string, number>();
  for (const row of used) {
    const amount = Number(row._sum.fuelAmount ?? 0);
    usedByTank.set(row.tankId!, (usedByTank.get(row.tankId!) ?? 0) + (row.fuelUnit === 'liters' ? amount * LITERS_TO_GALLONS : amount));
  }

  return live.map((tank) => {
    const capacity = Number(tank.capacityGallons);
    const current = Number(tank.currentFillGallons);
    const percentFull = capacity > 0 ? (current / capacity) * 100 : 0;
    const dispensed = usedByTank.get(tank.id) ?? 0;
    const usePerDay = dispensed > 0 ? dispensed / USE_WINDOW_DAYS : null;
    const daysLeft = usePerDay !== null ? Math.floor(current / usePerDay) : null;
    const lastDelivery = tank.deliveries[0];
    return {
      tankId: tank.id,
      stationName: tank.station.officeLocation.name,
      label: tank.label,
      fuelType: tank.fuelType,
      capacityGallons: gal(capacity),
      currentGallons: gal(current),
      percentFull: round(percentFull, 1),
      alertThresholdPercent: tank.alertThresholdPercent,
      alertEnabled: tank.alertEnabled,
      belowAlert: tank.alertEnabled && percentFull <= tank.alertThresholdPercent,
      usePerDay: usePerDay === null ? null : round(usePerDay, 2),
      daysLeft,
      runOutYmd: daysLeft === null ? null : addDaysYmd(today, daysLeft),
      lastDeliveryYmd: lastDelivery ? lastDelivery.deliveryDate.toISOString().slice(0, 10) : null,
      lastDeliveryGallons: lastDelivery ? gal(Number(lastDelivery.gallonsDelivered)) : null,
    };
  });
}

/** Deliveries made inside the period. A delivery date is saved as UTC midnight, so match its UTC day. */
async function getDeliveries(startYmd: string, endYmd: string): Promise<FuelDeliveryDto[]> {
  const rows = await prisma.fuelTankDelivery.findMany({
    where: {
      deliveryDate: {
        gte: new Date(`${startYmd}T00:00:00Z`),
        lt: new Date(`${addDaysYmd(endYmd, 1)}T00:00:00Z`),
      },
    },
    include: { tank: { select: { label: true, fuelType: true, station: { select: { officeLocation: { select: { name: true } } } } } } },
    orderBy: { deliveryDate: 'desc' },
    take: MAX_DELIVERY_ROWS,
  });

  return rows.map((row) => {
    const gallons = Number(row.gallonsDelivered);
    const total = row.totalCost === null ? null : Number(row.totalCost);
    const perGallon = row.costPerGallon !== null ? Number(row.costPerGallon) : total !== null && gallons > 0 ? total / gallons : null;
    return {
      id: row.id,
      deliveryYmd: row.deliveryDate.toISOString().slice(0, 10),
      stationName: row.tank.station.officeLocation.name,
      tankLabel: row.tank.label ?? row.tank.fuelType,
      fuelType: row.tank.fuelType,
      gallons: gal(gallons),
      pricePerGallon: perGallon === null ? null : round(perGallon, 4),
      totalCost: total === null ? null : money(total),
      vendorName: row.vendorName,
    };
  });
}
