/**
 * Response contract of GET /api/transportation/reports/fuel (the Fuel Reports page).
 *
 * Definitions, shared by every number on the page:
 *  - A period is a range of calendar days in the server's time zone; the end day is included.
 *  - "Fill-ups" are district fill-ups (outside-station trip fill-ups are reported separately
 *    under `trips` and never added to the district totals).
 *  - Gallons: liters are converted to gallons; electric (kWh) is reported apart and is never
 *    added to gallons.
 *  - Cost is only what was recorded. Price per gallon uses only fill-ups that have a cost.
 *  - Miles per gallon is an ESTIMATE from consecutive odometer readings, assuming each fill-up
 *    fills the tank.
 */

import type { FuelReportRange } from './schemas/fuelReport.schema';

export interface FuelPeriodDto {
  startYmd: string;
  endYmd: string;
  label: string;
}

export interface FuelReportMetaDto {
  range: FuelReportRange;
  period: FuelPeriodDto & { isPartial: boolean };
  /** The comparison period */
  previous: FuelPeriodDto;
  /** Today's date in the server's time zone */
  todayYmd: string;
  /** ISO timestamp */
  generatedAt: string;
  /** YYYY-MM when the period is exactly one calendar month (the monthly email can be sent) */
  emailMonth: string | null;
}

export interface FuelTotalsDto {
  /** District fill-ups in the period */
  fillUps: number;
  /** All fuel measured in gallons (liters converted); excludes electric */
  gallons: number;
  dieselGallons: number;
  gasolineGallons: number;
  /** Propane, CNG and other */
  otherGallons: number;
  kwh: number;
  /** Sum of the recorded costs */
  cost: number;
  fillUpsWithCost: number;
  fillUpsMissingCost: number;
  /** Cost over the gallons of fill-ups that have a cost; null when none do */
  costPerGallon: number | null;
}

export interface FuelTrendDto {
  /** One label per 7-day block, counted from the start of the period */
  labels: string[];
  /** Gallons per block; null where that period is shorter and has no such block (labels cover the longer of the two) */
  current: (number | null)[];
  previous: (number | null)[];
}

export interface FuelEfficiencyDto {
  fuelType: 'DIESEL' | 'GASOLINE';
  miles: number;
  gallons: number;
  /** null with no measured units */
  mpg: number | null;
  previousMpg: number | null;
  /** Units with at least 2 usable fill-ups */
  unitsMeasured: number;
}

/** Month-to-date gasoline against the limit set in Transportation Settings (always the current month). */
export interface FuelGasLimitDto {
  /** YYYY-MM */
  month: string;
  limitGallons: number;
  usedGallons: number;
  projectedGallons: number;
  percentUsed: number;
  percentProjected: number;
  daysElapsed: number;
  daysInMonth: number;
}

export interface FuelTripsDto {
  count: number;
  previousCount: number;
  /** Trips where the gallons are known */
  withGallons: number;
  gallons: number;
  missingGallons: number;
  cost: number;
}

export interface FuelTankReportDto {
  tankId: string;
  stationName: string;
  label: string | null;
  fuelType: string;
  capacityGallons: number;
  currentGallons: number;
  percentFull: number;
  alertThresholdPercent: number;
  alertEnabled: boolean;
  belowAlert: boolean;
  /** Average gallons dispensed per day over the last 30 days; null when nothing was dispensed */
  usePerDay: number | null;
  daysLeft: number | null;
  runOutYmd: string | null;
  lastDeliveryYmd: string | null;
  lastDeliveryGallons: number | null;
}

export interface FuelDeliveryDto {
  id: string;
  deliveryYmd: string;
  stationName: string;
  tankLabel: string;
  fuelType: string;
  gallons: number;
  pricePerGallon: number | null;
  totalCost: number | null;
  vendorName: string | null;
}

export interface FuelUnitRowDto {
  unitId: string;
  unitNumber: string;
  unitType: string;
  fuelType: string;
  fillUps: number;
  gallons: number;
  kwh: number;
  cost: number;
  previousGallons: number;
  /** Usable fill-ups behind the mpg figure */
  segmentCount: number;
  miles: number;
  /** null when fewer than 2 usable fill-ups */
  mpg: number | null;
  lowMpg: boolean;
  /** Median mpg of units of the same type and fuel, when there are enough to compare */
  peerMedianMpg: number | null;
}

export interface FuelDriverRowDto {
  userId: string;
  displayName: string;
  fillUps: number;
  gallons: number;
  gasolineGallons: number;
  cost: number;
}

export interface FuelOdometerDropDto {
  entryId: string;
  unitId: string;
  unitNumber: string;
  driverName: string;
  entryYmd: string;
  mileage: number;
  previousMileage: number;
}

export interface FuelMissingCostDto {
  entryId: string;
  unitId: string;
  unitNumber: string;
  driverName: string;
  entryYmd: string;
  gallons: number | null;
}

export interface FuelIdleUnitDto {
  unitId: string;
  unitNumber: string;
  unitType: string;
  /** null when the unit has never been fueled */
  lastFillYmd: string | null;
}

export interface FuelDataIssuesDto {
  odometerDrops: FuelOdometerDropDto[];
  /** Total fill-ups with no cost, and the first few of them */
  missingCostCount: number;
  missingCost: FuelMissingCostDto[];
  /** Active units with no fill-up in the last 30 days (judged on today, not on the period) */
  idleUnits: FuelIdleUnitDto[];
}

export interface FuelReportDto {
  meta: FuelReportMetaDto;
  totals: FuelTotalsDto;
  /** null when the previous period has no fill-ups to compare with */
  previousTotals: FuelTotalsDto | null;
  trend: FuelTrendDto;
  efficiency: FuelEfficiencyDto[];
  /** null when no gas limit is set in Transportation Settings */
  gasLimit: FuelGasLimitDto | null;
  trips: FuelTripsDto;
  tanks: FuelTankReportDto[];
  deliveries: FuelDeliveryDto[];
  units: FuelUnitRowDto[];
  drivers: FuelDriverRowDto[];
  dataIssues: FuelDataIssuesDto;
}
