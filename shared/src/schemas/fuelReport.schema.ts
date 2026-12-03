/**
 * Shared Zod schema for the Fuel report query (period only).
 *
 * Dates are calendar days (YYYY-MM-DD) in the server's time zone, and the end day is
 * INCLUDED in full. A custom range follows the same limits as the Reports page.
 */

import { z } from 'zod';
import { addCustomRangeIssues } from './reports.schema';

export const FUEL_REPORT_RANGES = ['thisMonth', 'lastMonth', 'last30', 'schoolYear', 'custom'] as const;

export const FuelReportQuerySchema = z
  .object({
    range:     z.enum(FUEL_REPORT_RANGES).default('thisMonth'),
    startDate: z.iso.date().optional(),
    endDate:   z.iso.date().optional(),
  })
  .superRefine((query, ctx) => {
    // The dates only matter for a custom range; other presets ignore them.
    if (query.range !== 'custom') return;
    addCustomRangeIssues(query, ctx);
  });

export type FuelReportRange = (typeof FUEL_REPORT_RANGES)[number];
export type FuelReportQuery = z.infer<typeof FuelReportQuerySchema>;
