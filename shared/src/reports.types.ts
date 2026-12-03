/**
 * Shared types for the Reports page. The three report endpoints return these shapes.
 *
 * Durations are numbers of HOURS (or null when nothing was completed: a missing value is
 * never 0). Dates are YYYY-MM-DD calendar days in the district reporting time zone.
 */

import type { ReportDepartment, ReportRange } from './schemas/reports.schema';

export interface ReportPeriodRange {
  startDate: string;
  endDate: string;
  /** e.g. "Dec 1 – Dec 3, 2026" */
  label: string;
}

export interface ReportPeriodDto extends ReportPeriodRange {
  range: ReportRange;
  /** True for "to date" periods (this month, this school year) that are still running. */
  isPartial: boolean;
  /** The period the comparison is made against. */
  previous: ReportPeriodRange;
}

export interface ReportFiltersDto {
  locationId: string | null;
  locationName: string | null;
  department: ReportDepartment | null;
}

export interface ReportMetaDto {
  generatedAt: string;
  period: ReportPeriodDto;
  filters: ReportFiltersDto;
}

/** How long tickets took from creation to completion, for tickets closed in the period. */
export interface ResolutionStats {
  medianHours: number | null;
  averageHours: number | null;
  completedCount: number;
}

// ---------------------------------------------------------------------------
// Overview
// ---------------------------------------------------------------------------

export interface BacklogAgeBand {
  key: '0-7d' | '8-14d' | '15+d';
  label: string;
  count: number;
}

/** The queue as it is RIGHT NOW (independent of the selected period). */
export interface OverviewBacklog {
  /** open + inProgress + onHold */
  active: number;
  open: number;
  inProgress: number;
  onHold: number;
  longTerm: number;
  /** Active tickets created more than 14 days ago (= the "15+ days" band). */
  agedOver14Days: number;
  unassigned: number;
  urgentOver7Days: number;
  ageBands: BacklogAgeBand[];
}

export interface WeeklyActivityPoint {
  /** Monday of the week (YYYY-MM-DD) */
  weekStart: string;
  /** e.g. "Dec 1–6" (the first and last week are clipped to the period) */
  label: string;
  opened: number;
  closed: number;
}

export interface OverviewActivity {
  opened: number;
  closed: number;
  previousOpened: number;
  previousClosed: number;
  weekly: WeeklyActivityPoint[];
}

export interface OverviewResolution extends ResolutionStats {
  previousMedianHours: number | null;
  previousCompletedCount: number;
}

export interface SchoolWorkOrderRow {
  locationId: string | null;
  name: string;
  /** Active backlog now (open + in progress + on hold) */
  active: number;
  longTerm: number;
  agedOver14Days: number;
  /** Closed during the period */
  closed: number;
  medianHours: number | null;
  averageHours: number | null;
}

export interface ReportsOverviewDto extends ReportMetaDto {
  backlog: OverviewBacklog;
  activity: OverviewActivity;
  resolution: OverviewResolution;
  schools: SchoolWorkOrderRow[];
}

// ---------------------------------------------------------------------------
// Work Orders tab
// ---------------------------------------------------------------------------

export interface AssigneeWorkloadRow {
  /** null = the "Unassigned" row */
  assignedToId: string | null;
  name: string;
  active: number;
}

export interface TurnaroundRow {
  key: string;
  label: string;
  closed: number;
  medianHours: number | null;
  averageHours: number | null;
}

export interface PriorityCountRow {
  priority: 'URGENT' | 'HIGH' | 'MEDIUM' | 'LOW';
  /** Active tickets right now */
  count: number;
}

export interface WorkOrdersReportDto extends ReportMetaDto {
  resolution: ResolutionStats;
  /** Active tickets by priority; adds up to the active backlog on the Overview. */
  activeByPriority: PriorityCountRow[];
  assigneeWorkload: AssigneeWorkloadRow[];
  turnaroundByCategory: TurnaroundRow[];
  turnaroundByDepartment: TurnaroundRow[];
}

// ---------------------------------------------------------------------------
// Device Incidents tab
// ---------------------------------------------------------------------------

export interface IncidentWeeklyPoint {
  weekStart: string;
  label: string;
  count: number;
}

export interface IncidentCountRow {
  key: string;
  count: number;
}

export interface IncidentSchoolRow {
  schoolId: string | null;
  name: string;
  incidents: number;
  resolvedCount: number;
  medianHours: number | null;
  /** Incidents with an estimate, and their average (null when none have one). */
  knownCostCount: number;
  averageKnownCost: number | null;
}

export interface RepeatEquipmentRow {
  equipmentId: string;
  assetTag: string;
  name: string;
  incidentCount: number;
}

export interface DeviceIncidentsReportDto extends ReportMetaDto {
  total: number;
  previousTotal: number;
  weekly: IncidentWeeklyPoint[];
  severity: IncidentCountRow[];
  status: IncidentCountRow[];
  /** Of the incidents reported in the period, how long the resolved ones took. */
  resolution: { medianHours: number | null; averageHours: number | null; resolvedCount: number };
  cost: {
    knownCount: number;
    unknownCount: number;
    totalKnown: number;
    averageKnown: number | null;
  };
  bySchool: IncidentSchoolRow[];
  repeatEquipment: RepeatEquipmentRow[];
}
