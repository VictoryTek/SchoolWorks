/**
 * TanStack Query v5 hooks for the Reports page: one query per tab, only run for the tab
 * that is open (`enabled`). Changing a filter keeps the previous numbers on screen until the
 * new ones arrive (`keepPreviousData`), so the page doesn't flash empty.
 */

import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { reportsService } from '@/services/reports.service';
import { queryKeys } from '@/lib/queryKeys';
import type { ReportsParams } from '@/types/reports.types';

const queryDefaults = {
  placeholderData: keepPreviousData,
  staleTime: 60_000,
} as const;

export function useReportsOverview(params: ReportsParams, enabled: boolean) {
  return useQuery({
    queryKey: queryKeys.reports.overview(params),
    queryFn: () => reportsService.getOverview(params),
    enabled,
    ...queryDefaults,
  });
}

export function useWorkOrdersReport(params: ReportsParams, enabled: boolean) {
  return useQuery({
    queryKey: queryKeys.reports.workOrders(params),
    queryFn: () => reportsService.getWorkOrders(params),
    enabled,
    ...queryDefaults,
  });
}

export function useDeviceIncidentsReport(params: ReportsParams, enabled: boolean) {
  return useQuery({
    queryKey: queryKeys.reports.deviceIncidents(params),
    queryFn: () => reportsService.getDeviceIncidents(params),
    enabled,
    ...queryDefaults,
  });
}
