/** Formatting and link helpers for the Fuel Reports page. */

import {
  FUEL_TYPE_LABELS,
  TANK_FUEL_TYPE_LABELS,
  UNIT_TYPE_LABELS,
} from '@/types/transportation.types';

/** Gallons with at most one decimal place and thousands separators. */
export const formatGallons = (n: number): string => n.toLocaleString('en-US', { maximumFractionDigits: 1 });

/** Miles per gallon to one decimal; a unit without enough fill-ups is "—". */
export const formatMpg = (n: number | null | undefined): string => (n === null || n === undefined ? '—' : n.toFixed(1));

/** Dollars per gallon to three decimals (fuel is priced to a tenth of a cent). */
export const formatPrice = (n: number | null | undefined): string => (n === null || n === undefined ? '—' : `$${n.toFixed(3)}`);

/** "Dec 11" or, with the year, "Dec 11, 2026". Built from the parts so no time zone shifts the day. */
export function formatYmdDate(ymd: string, withYear = false): string {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    ...(withYear ? { year: 'numeric' } : {}),
  });
}

/** "about 13 days (Dec 11)", or "More than a year" for a very long supply. */
export function daysLeftText(daysLeft: number | null, runOutYmd: string | null): string {
  if (daysLeft === null || runOutYmd === null) return 'No recent use';
  if (daysLeft > 365) return 'More than a year';
  if (daysLeft === 0) return 'Today';
  return `About ${daysLeft} day${daysLeft === 1 ? '' : 's'} (${formatYmdDate(runOutYmd)})`;
}

export const unitTypeLabel = (type: string): string => (UNIT_TYPE_LABELS as Record<string, string>)[type] ?? type;
export const unitFuelLabel = (fuelType: string): string => (FUEL_TYPE_LABELS as Record<string, string>)[fuelType] ?? fuelType;
export const tankFuelLabel = (fuelType: string): string => (TANK_FUEL_TYPE_LABELS as Record<string, string>)[fuelType] ?? fuelType;

/** The fuel log for one unit in the month of a date (level 2 and above can filter by unit). */
export const fuelHistoryLink = (unitId: string, ymd: string): string =>
  `/transportation/my-fuel-history?month=${ymd.slice(0, 7)}&unit=${unitId}`;
