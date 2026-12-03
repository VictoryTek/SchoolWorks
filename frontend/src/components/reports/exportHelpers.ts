/**
 * CSV exports for the Reports page. Every file starts with the same short header (what the
 * report is, the period, school, department, when it was generated) so a file still makes
 * sense when it is opened weeks later, then a blank row and the table. Durations are numeric
 * hours in their own columns.
 */

import { downloadCsv, type CsvCell } from '../../utils/csv';
import type { ReportMetaDto } from '../../types/reports.types';

const DEPARTMENT_LABELS = { TECHNOLOGY: 'Technology', MAINTENANCE: 'Maintenance' } as const;

interface ExportOptions {
  /** Report name written at the top, e.g. "Work orders by school" */
  title: string;
  /** File name without extension, e.g. "work-orders-by-school" */
  fileSlug: string;
  meta: ReportMetaDto;
  /** False for device incidents: the department filter is a work-order filter. */
  departmentApplies: boolean;
  headers: string[];
  rows: CsvCell[][];
}

export function exportReportTable({ title, fileSlug, meta, departmentApplies, headers, rows }: ExportOptions): void {
  const { period, filters } = meta;
  const department = !departmentApplies
    ? 'Not applicable (work orders only)'
    : filters.department
      ? DEPARTMENT_LABELS[filters.department]
      : 'All departments';

  const header: CsvCell[][] = [
    ['Report', title],
    ['Period', `${period.label}${period.isPartial ? ' (to date)' : ''}`],
    ['Compared with', period.previous.label],
    ['School', filters.locationName ?? 'All schools'],
    ['Department', department],
    ['Generated', new Date(meta.generatedAt).toLocaleString('en-US')],
    [],
  ];

  downloadCsv(`${fileSlug}-${period.endDate}.csv`, [...header, headers, ...rows]);
}
