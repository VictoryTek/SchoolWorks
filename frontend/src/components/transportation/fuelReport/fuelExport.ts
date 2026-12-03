/**
 * CSV exports for the Fuel Reports page. Every file starts with the same short header (what the
 * report is, the period, when it was generated) so a file still makes sense when it is opened
 * weeks later, then a blank row and the table. Numbers are written as numbers.
 */

import { downloadCsv, type CsvCell } from '@/utils/csv';
import type { FuelReportMetaDto } from '@/types/fuelReport.types';

interface ExportOptions {
  /** Report name written at the top, e.g. "Fuel by unit" */
  title: string;
  /** File name without extension, e.g. "fuel-by-unit" */
  fileSlug: string;
  meta: FuelReportMetaDto;
  headers: string[];
  rows: CsvCell[][];
}

export function exportFuelTable({ title, fileSlug, meta, headers, rows }: ExportOptions): void {
  const { period } = meta;
  const header: CsvCell[][] = [
    ['Report', title],
    ['Period', `${period.label}${period.isPartial ? ' (to date)' : ''}`],
    ['Compared with', meta.previous.label],
    ['Generated', new Date(meta.generatedAt).toLocaleString('en-US')],
    [],
  ];
  downloadCsv(`${fileSlug}-${period.endYmd}.csv`, [...header, headers, ...rows]);
}
