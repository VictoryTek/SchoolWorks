/**
 * TanStack Query v5 hooks for the unified work order system.
 *
 * Patterns:
 * - placeholderData: keepPreviousData  →  no flash-of-empty between page changes
 * - enabled: !!id                     →  skip queries for undefined IDs
 */

import { useQuery, type UseQueryOptions, keepPreviousData } from '@tanstack/react-query';
import workOrderService from '@/services/work-order.service';
import { queryKeys } from '@/lib/queryKeys';
import type { WorkOrderDetail, WorkOrderListResponse, WorkOrderQuery } from '@/types/work-order.types';

// ---------------------------------------------------------------------------
// useWorkOrderList
// ---------------------------------------------------------------------------

export function useWorkOrderList(
  filters: WorkOrderQuery = {},
  options?: Omit<UseQueryOptions<WorkOrderListResponse>, 'queryKey' | 'queryFn'>,
) {
  return useQuery({
    queryKey: queryKeys.workOrders.list(filters as Record<string, unknown>),
    queryFn:  () => workOrderService.getAll(filters),
    placeholderData: keepPreviousData,
    ...options,
  });
}

// ---------------------------------------------------------------------------
// useWorkOrder (single detail)
// ---------------------------------------------------------------------------

export function useWorkOrder(
  id: string | undefined,
  options?: Omit<UseQueryOptions<WorkOrderDetail>, 'queryKey' | 'queryFn'>,
) {
  return useQuery({
    queryKey: queryKeys.workOrders.detail(id ?? ''),
    queryFn:  () => workOrderService.getById(id!),
    enabled:  !!id,
    ...options,
  });
}

// ---------------------------------------------------------------------------
// useWorkOrderIdByNumber (TECH-2026-0001 → id)
// ---------------------------------------------------------------------------

export function useWorkOrderIdByNumber(number: string | undefined) {
  return useQuery({
    queryKey: queryKeys.workOrders.byNumber(number ?? ''),
    queryFn:  () => workOrderService.resolveNumber(number!),
    enabled:  !!number,
    // The app-wide default retries failures 3 times with backoff; a 404 (unknown
    // number) or 400 would just sit on the spinner for several seconds.
    retry: false,
  });
}

// ---------------------------------------------------------------------------
// Work order groups
// ---------------------------------------------------------------------------

/** Active groups (the groups panel). `enabled` keeps level < 3 users from calling the level-3 endpoint. */
export function useWorkOrderGroups(enabled = true, includeClosed = false) {
  return useQuery({
    queryKey: queryKeys.workOrders.groupList(includeClosed),
    queryFn:  () => workOrderService.getGroups(includeClosed),
    enabled,
    // Groups change when work orders do; the work order list polls, so poll alongside it.
    refetchInterval: 60_000,
  });
}

// ---------------------------------------------------------------------------
// useWorkOrderStats
// ---------------------------------------------------------------------------

export function useWorkOrderStats(params?: { officeLocationId?: string; department?: string; fiscalYear?: string }) {
  return useQuery({
    queryKey: queryKeys.workOrders.stats(params as Record<string, unknown> | undefined),
    queryFn:  () => workOrderService.getStats(params),
    staleTime: 60_000,
  });
}

// ---------------------------------------------------------------------------
// useMyInputRequests
// ---------------------------------------------------------------------------

export function useMyInputRequests() {
  return useQuery({
    queryKey: queryKeys.inputRequests.mine(),
    queryFn:  () => workOrderService.getMyInputRequests(),
  });
}
