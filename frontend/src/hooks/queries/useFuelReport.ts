/**
 * TanStack Query v5 hook for the Fuel Reports page. One request serves all three tabs.
 * Changing the period keeps the previous numbers on screen until the new ones arrive
 * (`keepPreviousData`), so the page doesn't flash empty.
 */

import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { reportApi } from '@/services/transportation.service';
import { queryKeys } from '@/lib/queryKeys';
import type { FuelReportParams } from '@/types/fuelReport.types';

export function useFuelReport(params: FuelReportParams, enabled: boolean) {
  return useQuery({
    queryKey: queryKeys.fuelReport.report(params),
    queryFn: () => reportApi.getFuelReport(params),
    enabled,
    placeholderData: keepPreviousData,
    staleTime: 60_000,
  });
}
