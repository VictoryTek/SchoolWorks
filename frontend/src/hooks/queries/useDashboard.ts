/**
 * TanStack Query v5 hooks for the dashboard.
 *
 * The summary polls every minute and refetches on focus so the card numbers stay fresh
 * without a reload. The layout changes only when this user changes it, so it is cached longer.
 */

import { useQuery } from '@tanstack/react-query';
import dashboardService from '@/services/dashboard.service';
import { queryKeys } from '@/lib/queryKeys';

export function useDashboardSummary() {
  return useQuery({
    queryKey: queryKeys.dashboard.summary(),
    queryFn:  () => dashboardService.getSummary(),
    staleTime: 30_000,
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
  });
}

export function useDashboardLayout() {
  return useQuery({
    queryKey: queryKeys.dashboard.layout(),
    queryFn:  () => dashboardService.getLayout(),
    staleTime: 5 * 60_000,
  });
}
