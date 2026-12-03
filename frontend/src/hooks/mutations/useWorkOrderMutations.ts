/**
 * TanStack Query v5 mutation hooks for the unified work order system.
 *
 * Cache invalidation strategy:
 *   - Create / delete: invalidate workOrders.all (affects list + stats)
 *   - Status / assign / comment updates: invalidate detail(id) + lists
 */

import { useMutation, useQueryClient } from '@tanstack/react-query';
import workOrderService from '@/services/work-order.service';
import { queryKeys } from '@/lib/queryKeys';
import type {
  CreateWorkOrderDto,
  UpdateWorkOrderDto,
  UpdateWorkOrderDetailsDto,
  WorkOrderPriority,
  CreateWorkOrderGroupDto,
  GroupStatusDto,
} from '@/types/work-order.types';

// ---------------------------------------------------------------------------
// useCreateWorkOrder
// ---------------------------------------------------------------------------

export function useCreateWorkOrder() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (data: CreateWorkOrderDto) => workOrderService.create(data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.workOrders.all });
    },
  });
}

// ---------------------------------------------------------------------------
// useQuickFix
// ---------------------------------------------------------------------------

export function useQuickFix(options?: { retry?: false }) {
  const queryClient = useQueryClient();

  return useMutation({
    // Opt-out of the app-wide mutation retry for callers that cannot afford a
    // duplicate work order if a response is lost. Omitted = the global default.
    ...(options && { retry: options.retry }),
    mutationFn: (data: { reportedByUserId: string; equipmentId?: string | null; chargerId?: string | null; categoryId: string; issue: string; notes: string }) =>
      workOrderService.quickFix(data),
    onSuccess: () => {
      // Work orders only — Quick Fix does not modify the checkout assignment,
      // so the checkouts list must not be refetched.
      queryClient.invalidateQueries({ queryKey: queryKeys.workOrders.all });
    },
  });
}

// ---------------------------------------------------------------------------
// useUpdateWorkOrder
// ---------------------------------------------------------------------------

export function useUpdateWorkOrder() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: UpdateWorkOrderDto }) =>
      workOrderService.update(id, data),
    onSuccess: (_, { id }) => {
      queryClient.invalidateQueries({ queryKey: queryKeys.workOrders.all });
      queryClient.invalidateQueries({ queryKey: queryKeys.workOrders.detail(id) });
    },
  });
}

// ---------------------------------------------------------------------------
// useUpdateWorkOrderStatus
// ---------------------------------------------------------------------------

export function useUpdateWorkOrderStatus() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ id, status, notes, notifySubmitter }: { id: string; status: string; notes?: string; notifySubmitter?: boolean }) =>
      workOrderService.updateStatus(id, status, notes, notifySubmitter),
    onSuccess: (_, { id }) => {
      queryClient.invalidateQueries({ queryKey: queryKeys.workOrders.all });
      queryClient.invalidateQueries({ queryKey: queryKeys.workOrders.detail(id) });
      // Taking an action can answer an input request addressed to the caller
      queryClient.invalidateQueries({ queryKey: queryKeys.inputRequests.mine() });
    },
  });
}

// ---------------------------------------------------------------------------
// useUpdateWorkOrderPriority
// ---------------------------------------------------------------------------

export function useUpdateWorkOrderPriority() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ id, priority, notes }: { id: string; priority: WorkOrderPriority; notes?: string }) =>
      workOrderService.updatePriority(id, priority, notes),
    onSuccess: (_, { id }) => {
      queryClient.invalidateQueries({ queryKey: queryKeys.workOrders.all });
      queryClient.invalidateQueries({ queryKey: queryKeys.workOrders.detail(id) });
      queryClient.invalidateQueries({ queryKey: queryKeys.inputRequests.mine() });
    },
  });
}

// ---------------------------------------------------------------------------
// useAssignWorkOrder
// ---------------------------------------------------------------------------

export function useAssignWorkOrder() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ id, assignedToId }: { id: string; assignedToId: string | null }) =>
      workOrderService.assign(id, assignedToId),
    onSuccess: (_, { id }) => {
      queryClient.invalidateQueries({ queryKey: queryKeys.workOrders.all });
      queryClient.invalidateQueries({ queryKey: queryKeys.workOrders.detail(id) });
      queryClient.invalidateQueries({ queryKey: queryKeys.inputRequests.mine() });
    },
  });
}

// ---------------------------------------------------------------------------
// useAddWorkOrderComment
// ---------------------------------------------------------------------------

export function useAddWorkOrderComment() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ id, body, isInternal, notify }: { id: string; body: string; isInternal?: boolean; notify?: boolean }) =>
      workOrderService.addComment(id, body, isInternal ?? false, notify),
    onSuccess: (_, { id }) => {
      queryClient.invalidateQueries({ queryKey: queryKeys.workOrders.detail(id) });
      queryClient.invalidateQueries({ queryKey: queryKeys.workOrders.lists() });
      queryClient.invalidateQueries({ queryKey: queryKeys.inputRequests.mine() });
    },
  });
}

// ---------------------------------------------------------------------------
// useUpdateWorkOrderComment / useDeleteWorkOrderComment
//
// Also invalidate lists() — the list row carries a comment count and the
// unread flag, both of which an edit or delete can affect.
// ---------------------------------------------------------------------------

export function useUpdateWorkOrderComment() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ id, commentId, body }: { id: string; commentId: string; body: string }) =>
      workOrderService.updateComment(id, commentId, body),
    onSuccess: (_, { id }) => {
      queryClient.invalidateQueries({ queryKey: queryKeys.workOrders.detail(id) });
      queryClient.invalidateQueries({ queryKey: queryKeys.workOrders.lists() });
    },
  });
}

export function useDeleteWorkOrderComment() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ id, commentId }: { id: string; commentId: string }) =>
      workOrderService.deleteComment(id, commentId),
    onSuccess: (_, { id }) => {
      queryClient.invalidateQueries({ queryKey: queryKeys.workOrders.detail(id) });
      queryClient.invalidateQueries({ queryKey: queryKeys.workOrders.lists() });
    },
  });
}

// ---------------------------------------------------------------------------
// useUpdateStatusHistoryNotes / useUpdatePriorityHistoryNotes
//
// Note edits only affect the detail view — no list-visible field changes.
// ---------------------------------------------------------------------------

export function useUpdateStatusHistoryNotes() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ id, entryId, notes }: { id: string; entryId: string; notes: string | null }) =>
      workOrderService.updateStatusHistoryNotes(id, entryId, notes),
    onSuccess: (_, { id }) => {
      queryClient.invalidateQueries({ queryKey: queryKeys.workOrders.detail(id) });
    },
  });
}

export function useUpdatePriorityHistoryNotes() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ id, entryId, notes }: { id: string; entryId: string; notes: string | null }) =>
      workOrderService.updatePriorityHistoryNotes(id, entryId, notes),
    onSuccess: (_, { id }) => {
      queryClient.invalidateQueries({ queryKey: queryKeys.workOrders.detail(id) });
    },
  });
}

// ---------------------------------------------------------------------------
// useUpdateWorkOrderDescription
// ---------------------------------------------------------------------------

export function useUpdateWorkOrderDescription() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ id, description }: { id: string; description: string }) =>
      workOrderService.updateDescription(id, description),
    onSuccess: (_, { id }) => {
      queryClient.invalidateQueries({ queryKey: queryKeys.workOrders.detail(id) });
      queryClient.invalidateQueries({ queryKey: queryKeys.workOrders.lists() });
    },
  });
}

// ---------------------------------------------------------------------------
// useUpdateWorkOrderDetails (reporter edits location / room / program / category)
// ---------------------------------------------------------------------------

export function useUpdateWorkOrderDetails() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: UpdateWorkOrderDetailsDto }) =>
      workOrderService.updateDetails(id, data),
    onSuccess: (_, { id }) => {
      // List rows show the location, so both caches go stale.
      queryClient.invalidateQueries({ queryKey: queryKeys.workOrders.detail(id) });
      queryClient.invalidateQueries({ queryKey: queryKeys.workOrders.lists() });
    },
  });
}

// ---------------------------------------------------------------------------
// Work order groups — each change touches the list rows and the groups panel,
// so they invalidate the whole workOrders root (the existing broad convention).
// ---------------------------------------------------------------------------

export function useCreateWorkOrderGroup() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: CreateWorkOrderGroupDto) => workOrderService.createGroup(data),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: queryKeys.workOrders.all }); },
  });
}

export function useRenameWorkOrderGroup() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ groupId, name }: { groupId: string; name: string }) =>
      workOrderService.renameGroup(groupId, name),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: queryKeys.workOrders.all }); },
  });
}

export function useAddTicketsToGroup() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ groupId, ticketIds }: { groupId: string; ticketIds: string[] }) =>
      workOrderService.addGroupTickets(groupId, ticketIds),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: queryKeys.workOrders.all }); },
  });
}

export function useRemoveTicketFromGroup() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ groupId, ticketId }: { groupId: string; ticketId: string }) =>
      workOrderService.removeGroupTicket(groupId, ticketId),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: queryKeys.workOrders.all }); },
  });
}

export function useSetWorkOrderGroupStatus() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ groupId, data }: { groupId: string; data: GroupStatusDto }) =>
      workOrderService.setGroupStatus(groupId, data),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: queryKeys.workOrders.all }); },
  });
}

export function useDisbandWorkOrderGroup() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (groupId: string) => workOrderService.disbandGroup(groupId),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: queryKeys.workOrders.all }); },
  });
}

// ---------------------------------------------------------------------------
// useDeleteWorkOrder
// ---------------------------------------------------------------------------

export function useDeleteWorkOrder() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (id: string) => workOrderService.delete(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.workOrders.all });
    },
  });
}

// ---------------------------------------------------------------------------
// useRequestInput
// ---------------------------------------------------------------------------

export function useRequestInput() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ workOrderId, requestedOfId, message }: { workOrderId: string; requestedOfId: string; message?: string }) =>
      workOrderService.requestInput(workOrderId, requestedOfId, message),
    onSuccess: (_, { workOrderId }) => {
      queryClient.invalidateQueries({ queryKey: queryKeys.workOrders.detail(workOrderId) });
      queryClient.invalidateQueries({ queryKey: queryKeys.inputRequests.mine() });
      // The requester's list row is highlighted while they wait for the answer
      queryClient.invalidateQueries({ queryKey: queryKeys.workOrders.lists() });
    },
  });
}

// ---------------------------------------------------------------------------
// useDismissInputRequest
// ---------------------------------------------------------------------------

export function useDismissInputRequest() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ workOrderId, requestId }: { workOrderId: string; requestId: string }) =>
      workOrderService.dismissInputRequest(workOrderId, requestId),
    onSuccess: (_, { workOrderId }) => {
      queryClient.invalidateQueries({ queryKey: queryKeys.workOrders.detail(workOrderId) });
      queryClient.invalidateQueries({ queryKey: queryKeys.inputRequests.mine() });
    },
  });
}

// ---------------------------------------------------------------------------
// Input request lifecycle: Respond (acknowledge), decline, cancel. Each changes what the
// detail page, the recipient's panel and the requester's list highlight show, so they refresh
// all three (in parallel, awaited so isPending stays true until they finish).
// ---------------------------------------------------------------------------

function useInputRequestRefresh() {
  const queryClient = useQueryClient();
  return (workOrderId: string) =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: queryKeys.workOrders.detail(workOrderId) }),
      queryClient.invalidateQueries({ queryKey: queryKeys.workOrders.lists() }),
      queryClient.invalidateQueries({ queryKey: queryKeys.inputRequests.mine() }),
    ]);
}

export function useAcknowledgeInputRequest() {
  const refresh = useInputRequestRefresh();
  return useMutation({
    mutationFn: ({ workOrderId, requestId }: { workOrderId: string; requestId: string }) =>
      workOrderService.acknowledgeInputRequest(workOrderId, requestId),
    onSuccess: (_, { workOrderId }) => refresh(workOrderId),
  });
}

export function useDeclineInputRequest() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ workOrderId, requestId, reason }: { workOrderId: string; requestId: string; reason: string }) =>
      workOrderService.declineInputRequest(workOrderId, requestId, reason),
    onSuccess: (_, { workOrderId }) => {
      // Declining ends the person's access to the work order, so refetching it would only
      // return 403. Drop the cached copy instead and refresh the lists they came from.
      queryClient.removeQueries({ queryKey: queryKeys.workOrders.detail(workOrderId) });
      return Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.workOrders.lists() }),
        queryClient.invalidateQueries({ queryKey: queryKeys.inputRequests.mine() }),
      ]);
    },
  });
}

export function useCancelInputRequest() {
  const refresh = useInputRequestRefresh();
  return useMutation({
    mutationFn: ({ workOrderId, requestId }: { workOrderId: string; requestId: string }) =>
      workOrderService.cancelInputRequest(workOrderId, requestId),
    onSuccess: (_, { workOrderId }) => refresh(workOrderId),
  });
}
