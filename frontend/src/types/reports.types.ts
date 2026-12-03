export type {
  AssigneeWorkloadRow,
  BacklogAgeBand,
  DeviceIncidentsReportDto,
  IncidentCountRow,
  IncidentSchoolRow,
  IncidentWeeklyPoint,
  OverviewActivity,
  OverviewBacklog,
  OverviewResolution,
  PriorityCountRow,
  ReportDepartment,
  ReportFiltersDto,
  ReportMetaDto,
  ReportPeriodDto,
  ReportRange,
  ReportsOverviewDto,
  RepeatEquipmentRow,
  ResolutionStats,
  SchoolWorkOrderRow,
  TurnaroundRow,
  WeeklyActivityPoint,
  WorkOrdersReportDto,
} from '@mgspe/shared-types';

import type { ReportDepartment, ReportRange } from '@mgspe/shared-types';

/** What the page sends: a preset (or custom dates) plus optional school and department. */
export interface ReportsParams {
  range: ReportRange;
  /** YYYY-MM-DD, custom range only */
  startDate?: string;
  endDate?: string;
  locationId?: string;
  /** Work orders only */
  department?: ReportDepartment;
}
