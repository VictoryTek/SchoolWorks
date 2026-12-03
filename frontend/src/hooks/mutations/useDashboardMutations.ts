/**
 * TanStack Query v5 mutation hooks for the dashboard layout (save, reset).
 *
 * Both share one mutationKey and one `scope`, so layout writes run one after another: the
 * server replaces every row on each save, and two overlapping saves would collide on the
 * (user, card) unique key. Updates are optimistic with rollback (a drag or resize should
 * feel instant), and the refetch only happens once the last queued write has settled, so a
 * stale response can't overwrite a newer optimistic layout.
 */

import { useMutation, useQueryClient } from '@tanstack/react-query';
import dashboardService from '@/services/dashboard.service';
import { queryKeys } from '@/lib/queryKeys';
import type { DashboardCardLayout, DashboardLayoutDto } from '@mgspe/shared-types';

const LAYOUT_MUTATION_KEY = ['dashboard', 'layout-write'] as const;
const LAYOUT_SCOPE = { id: 'dashboard-layout' } as const;

function useLayoutWrite<TVars>(
  mutationFn: (vars: TVars) => Promise<DashboardLayoutDto>,
  optimistic: (vars: TVars) => DashboardLayoutDto,
) {
  const queryClient = useQueryClient();
  const layoutKey = queryKeys.dashboard.layout();

  return useMutation({
    mutationKey: LAYOUT_MUTATION_KEY,
    scope: LAYOUT_SCOPE,
    mutationFn,

    onMutate: async (vars: TVars) => {
      await queryClient.cancelQueries({ queryKey: layoutKey });
      const previous = queryClient.getQueryData<DashboardLayoutDto>(layoutKey);
      queryClient.setQueryData<DashboardLayoutDto>(layoutKey, optimistic(vars));
      return { previous };
    },

    onError: (_err, _vars, context) => {
      if (context?.previous) queryClient.setQueryData(layoutKey, context.previous);
    },

    onSettled: () => {
      // Another write is still queued: let it finish first, it will refetch.
      if (queryClient.isMutating({ mutationKey: LAYOUT_MUTATION_KEY }) <= 1) {
        queryClient.invalidateQueries({ queryKey: layoutKey });
      }
    },
  });
}

/** Saves the whole layout (cards in display order with their chosen sizes). */
export function useSaveDashboardLayout() {
  return useLayoutWrite<DashboardCardLayout[]>(
    (cards) => dashboardService.saveLayout(cards),
    (cards) => ({ cards }),
  );
}

/** Clears the saved layout, which brings back the default. */
export function useResetDashboardLayout() {
  return useLayoutWrite<void>(
    () => dashboardService.resetLayout(),
    () => ({ cards: [] }),
  );
}
