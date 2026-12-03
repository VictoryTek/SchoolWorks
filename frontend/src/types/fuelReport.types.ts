export type {
  FuelDataIssuesDto,
  FuelDeliveryDto,
  FuelDriverRowDto,
  FuelEfficiencyDto,
  FuelGasLimitDto,
  FuelIdleUnitDto,
  FuelMissingCostDto,
  FuelOdometerDropDto,
  FuelPeriodDto,
  FuelReportDto,
  FuelReportMetaDto,
  FuelReportRange,
  FuelTankReportDto,
  FuelTotalsDto,
  FuelTrendDto,
  FuelTripsDto,
  FuelUnitRowDto,
} from '@mgspe/shared-types';

import type { FuelReportRange } from '@mgspe/shared-types';

/** What the page sends: a preset, or custom dates. */
export interface FuelReportParams {
  range: FuelReportRange;
  /** YYYY-MM-DD, custom range only */
  startDate?: string;
  endDate?: string;
}
