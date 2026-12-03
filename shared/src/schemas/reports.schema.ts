/**
 * Shared Zod schema and constants for the Reports page query (date range, school,
 * department). The backend validates with it; the frontend uses the same option lists.
 *
 * Dates are calendar days (YYYY-MM-DD) in the district reporting time zone, and the
 * end day is INCLUDED in full.
 */

import { z } from 'zod';

/** Date presets. `schoolYear` is derived on the server from the admin-set fiscal year. */
export const REPORT_RANGES = ['thisMonth', 'last30', 'schoolYear', 'custom'] as const;

export const REPORT_DEPARTMENTS = ['TECHNOLOGY', 'MAINTENANCE'] as const;

/** Longest custom range, in days (keeps the weekly trend and queries bounded). */
export const MAX_REPORT_SPAN_DAYS = 400;

/** Earliest and latest dates a report may ask for (the date math doesn't support other years). */
export const MIN_REPORT_DATE = '2000-01-01';
export const MAX_REPORT_DATE = '2100-12-31';

const DAY_MS = 86_400_000;

/**
 * The checks for a custom date range, shared by every report query (Reports and Fuel):
 * both dates present, inside the supported years, start on or before end, and at most
 * MAX_REPORT_SPAN_DAYS long.
 */
export function addCustomRangeIssues(
  query: { startDate?: string; endDate?: string },
  ctx: { addIssue: (issue: { code: 'custom'; path: string[]; message: string }) => void },
): void {
  if (!query.startDate) {
    ctx.addIssue({ code: 'custom', path: ['startDate'], message: 'Start date is required for a custom range' });
  }
  if (!query.endDate) {
    ctx.addIssue({ code: 'custom', path: ['endDate'], message: 'End date is required for a custom range' });
  }
  if (!query.startDate || !query.endDate) return;

  // Real reporting dates only: years outside this window can't be handled by the date math.
  if (query.startDate < MIN_REPORT_DATE || query.endDate > MAX_REPORT_DATE) {
    ctx.addIssue({
      code: 'custom',
      path: ['startDate'],
      message: `Choose dates between ${MIN_REPORT_DATE.slice(0, 4)} and ${MAX_REPORT_DATE.slice(0, 4)}`,
    });
    return;
  }
  if (query.startDate > query.endDate) {
    ctx.addIssue({ code: 'custom', path: ['endDate'], message: 'End date must be on or after the start date' });
    return;
  }
  // YYYY-MM-DD strings parse as UTC midnight, so the difference is a whole number of days.
  const spanDays = (Date.parse(query.endDate) - Date.parse(query.startDate)) / DAY_MS + 1;
  if (spanDays > MAX_REPORT_SPAN_DAYS) {
    ctx.addIssue({
      code: 'custom',
      path: ['endDate'],
      message: `Choose a range of ${MAX_REPORT_SPAN_DAYS} days or fewer`,
    });
  }
}

export const ReportsQuerySchema = z
  .object({
    range:      z.enum(REPORT_RANGES).default('last30'),
    startDate:  z.iso.date().optional(),
    endDate:    z.iso.date().optional(),
    locationId: z.uuid().optional(),
    // Applies to work orders only; device incidents are not split by department.
    department: z.enum(REPORT_DEPARTMENTS).optional(),
  })
  .superRefine((query, ctx) => {
    // The dates only matter for a custom range; other presets ignore them.
    if (query.range !== 'custom') return;
    addCustomRangeIssues(query, ctx);
  });

export type ReportRange = (typeof REPORT_RANGES)[number];
export type ReportDepartment = (typeof REPORT_DEPARTMENTS)[number];
export type ReportsQuery = z.infer<typeof ReportsQuerySchema>;
