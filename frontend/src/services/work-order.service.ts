/**
 * Work Order Service
 *
 * Handles all API calls for the unified work order system.
 * Follows the purchaseOrder.service.ts object-literal pattern exactly.
 *
 * Base path: /api/work-orders
 * Authentication: HttpOnly JWT cookie (handled by api.ts interceptors)
 * CSRF: Injected automatically for POST/PUT/PATCH/DELETE by api.ts
 */

import { api } from './api';
import type {
  WorkOrderDetail,
  WorkOrderListResponse,
  WorkOrderQuery,
  CreateWorkOrderDto,
  UpdateWorkOrderDto,
  UpdateWorkOrderDetailsDto,
  WorkOrderGroup,
  CreateWorkOrderGroupDto,
  GroupMoveResult,
  GroupStatusDto,
  GroupStatusResult,
  WorkOrderPriority,
  WorkOrderComment,
  WorkOrderStatusHistoryEntry,
  WorkOrderPriorityHistoryEntry,
  MyInputRequest,
  WorkOrderInputRequest,
} from '../types/work-order.types';

const BASE = '/work-orders';

const workOrderService = {
  // -------------------------------------------------------------------------
  // List
  // -------------------------------------------------------------------------

  getAll: async (filters: WorkOrderQuery = {}): Promise<WorkOrderListResponse> => {
    const q = new URLSearchParams();
    if (filters.page !== undefined)        q.append('page',             String(filters.page));
    if (filters.limit !== undefined)       q.append('limit',            String(filters.limit));
    if (filters.department)                q.append('department',       filters.department);
    if (filters.status)                    q.append('status',           filters.status);
    if (filters.statuses && filters.statuses.length > 0)
      filters.statuses.forEach((s) => q.append('statuses', s));
    if (filters.priority)                  q.append('priority',         filters.priority);
    if (filters.officeLocationId)          q.append('officeLocationId', filters.officeLocationId);
    if (filters.roomId)                    q.append('roomId',           filters.roomId);
    if (filters.assignedToId)              q.append('assignedToId',     filters.assignedToId);
    if (filters.reportedById)              q.append('reportedById',     filters.reportedById);
    if (filters.fiscalYear)                q.append('fiscalYear',       filters.fiscalYear);
    if (filters.groupId)                   q.append('groupId',          filters.groupId);
    if (filters.ungroupedOnly)             q.append('ungroupedOnly',    'true');
    if (filters.search)                    q.append('search',           filters.search);
    if (filters.sortBy)                    q.append('sortBy',           filters.sortBy);
    if (filters.sortOrder)                 q.append('sortOrder',        filters.sortOrder);

    const qs = q.toString();
    const res = await api.get<WorkOrderListResponse>(`${BASE}${qs ? `?${qs}` : ''}`);
    return res.data;
  },

  // -------------------------------------------------------------------------
  // Single Work Order Detail
  // -------------------------------------------------------------------------

  getById: async (id: string): Promise<WorkOrderDetail> => {
    const res = await api.get<WorkOrderDetail>(`${BASE}/${id}`);
    return res.data;
  },

  // Work order number (TECH-2026-0001) → id. Same access rules as getById.
  resolveNumber: async (number: string): Promise<{ id: string }> => {
    const res = await api.get<{ id: string }>(`${BASE}/by-number/${encodeURIComponent(number)}`);
    return res.data;
  },

  // -------------------------------------------------------------------------
  // Create
  // -------------------------------------------------------------------------

  create: async (data: CreateWorkOrderDto): Promise<WorkOrderDetail> => {
    const res = await api.post<WorkOrderDetail>(BASE, data);
    return res.data;
  },

  // -------------------------------------------------------------------------
  // Quick Fix — create and immediately close a low-priority Technology
  // work order for a device already identified on the Checkouts page.
  // -------------------------------------------------------------------------

  quickFix: async (data: { reportedByUserId: string; equipmentId?: string | null; chargerId?: string | null; categoryId: string; issue: string; notes: string }): Promise<WorkOrderDetail> => {
    const res = await api.post<WorkOrderDetail>(`${BASE}/quick-fix`, data);
    return res.data;
  },

  // -------------------------------------------------------------------------
  // Update
  // -------------------------------------------------------------------------

  update: async (id: string, data: UpdateWorkOrderDto): Promise<WorkOrderDetail> => {
    const res = await api.put<WorkOrderDetail>(`${BASE}/${id}`, data);
    return res.data;
  },

  // -------------------------------------------------------------------------
  // Status Transition
  // -------------------------------------------------------------------------

  updateStatus: async (id: string, status: string, notes?: string, notifySubmitter?: boolean): Promise<WorkOrderDetail> => {
    const res = await api.put<WorkOrderDetail>(`${BASE}/${id}/status`, {
      status,
      notes,
      ...(notifySubmitter !== undefined && { notifySubmitter }),
    });
    return res.data;
  },

  // -------------------------------------------------------------------------
  // Priority Change
  // -------------------------------------------------------------------------

  updatePriority: async (id: string, priority: WorkOrderPriority, notes?: string): Promise<WorkOrderDetail> => {
    const res = await api.put<WorkOrderDetail>(`${BASE}/${id}/priority`, { priority, notes });
    return res.data;
  },

  // -------------------------------------------------------------------------
  // Assign
  // -------------------------------------------------------------------------

  assign: async (id: string, assignedToId: string | null): Promise<WorkOrderDetail> => {
    const res = await api.put<WorkOrderDetail>(`${BASE}/${id}/assign`, { assignedToId });
    return res.data;
  },

  // -------------------------------------------------------------------------
  // Add Comment
  // -------------------------------------------------------------------------

  addComment: async (id: string, body: string, isInternal = false, notify?: boolean) => {
    const res = await api.post(`${BASE}/${id}/comments`, {
      body,
      isInternal,
      ...(notify !== undefined && { notify }),
    });
    return res.data;
  },

  // -------------------------------------------------------------------------
  // Edit / delete your own posts — author-only, enforced server-side
  // -------------------------------------------------------------------------

  updateComment: async (id: string, commentId: string, body: string): Promise<WorkOrderComment> => {
    const res = await api.put<WorkOrderComment>(`${BASE}/${id}/comments/${commentId}`, { body });
    return res.data;
  },

  deleteComment: async (id: string, commentId: string): Promise<void> => {
    await api.delete(`${BASE}/${id}/comments/${commentId}`);
  },

  updateStatusHistoryNotes: async (id: string, entryId: string, notes: string | null): Promise<WorkOrderStatusHistoryEntry> => {
    const res = await api.put<WorkOrderStatusHistoryEntry>(`${BASE}/${id}/status-history/${entryId}/notes`, { notes });
    return res.data;
  },

  updatePriorityHistoryNotes: async (id: string, entryId: string, notes: string | null): Promise<WorkOrderPriorityHistoryEntry> => {
    const res = await api.put<WorkOrderPriorityHistoryEntry>(`${BASE}/${id}/priority-history/${entryId}/notes`, { notes });
    return res.data;
  },

  updateDescription: async (id: string, description: string): Promise<WorkOrderDetail> => {
    const res = await api.put<WorkOrderDetail>(`${BASE}/${id}/description`, { description });
    return res.data;
  },

  updateDetails: async (id: string, data: UpdateWorkOrderDetailsDto): Promise<WorkOrderDetail> => {
    const res = await api.put<WorkOrderDetail>(`${BASE}/${id}/details`, data);
    return res.data;
  },

  // -------------------------------------------------------------------------
  // Groups — named bundles of related work orders
  // -------------------------------------------------------------------------

  getGroups: async (includeClosed = false): Promise<WorkOrderGroup[]> => {
    const res = await api.get<WorkOrderGroup[]>(`${BASE}/groups${includeClosed ? '?includeClosed=true' : ''}`);
    return res.data;
  },

  getGroup: async (groupId: string): Promise<WorkOrderGroup> => {
    const res = await api.get<WorkOrderGroup>(`${BASE}/groups/${groupId}`);
    return res.data;
  },

  createGroup: async (data: CreateWorkOrderGroupDto): Promise<GroupMoveResult> => {
    const res = await api.post<GroupMoveResult>(`${BASE}/groups`, data);
    return res.data;
  },

  renameGroup: async (groupId: string, name: string): Promise<WorkOrderGroup> => {
    const res = await api.put<WorkOrderGroup>(`${BASE}/groups/${groupId}`, { name });
    return res.data;
  },

  addGroupTickets: async (groupId: string, ticketIds: string[]): Promise<GroupMoveResult> => {
    const res = await api.post<GroupMoveResult>(`${BASE}/groups/${groupId}/tickets`, { ticketIds });
    return res.data;
  },

  removeGroupTicket: async (groupId: string, ticketId: string): Promise<{ groupDeleted: boolean }> => {
    const res = await api.delete<{ groupDeleted: boolean }>(`${BASE}/groups/${groupId}/tickets/${ticketId}`);
    return res.data;
  },

  setGroupStatus: async (groupId: string, data: GroupStatusDto): Promise<GroupStatusResult> => {
    const res = await api.put<GroupStatusResult>(`${BASE}/groups/${groupId}/status`, data);
    return res.data;
  },

  disbandGroup: async (groupId: string): Promise<void> => {
    await api.delete(`${BASE}/groups/${groupId}`);
  },

  // -------------------------------------------------------------------------
  // Delete
  // -------------------------------------------------------------------------

  delete: async (id: string): Promise<void> => {
    await api.delete(`${BASE}/${id}`);
  },

  // -------------------------------------------------------------------------
  // Stats
  // -------------------------------------------------------------------------

  getStats: async (params?: { officeLocationId?: string; department?: string; fiscalYear?: string }) => {
    const q = new URLSearchParams();
    if (params?.officeLocationId) q.append('officeLocationId', params.officeLocationId);
    if (params?.department)       q.append('department',       params.department);
    if (params?.fiscalYear)       q.append('fiscalYear',       params.fiscalYear);
    const qs = q.toString();
    const res = await api.get<Record<string, number>>(`${BASE}/stats/summary${qs ? `?${qs}` : ''}`);
    return res.data;
  },

  // -------------------------------------------------------------------------
  // Input Requests
  // -------------------------------------------------------------------------

  getMyInputRequests: async (): Promise<MyInputRequest[]> => {
    const res = await api.get<MyInputRequest[]>(`${BASE}/input-requests/mine`);
    return res.data;
  },

  requestInput: async (workOrderId: string, requestedOfId: string, message?: string): Promise<WorkOrderInputRequest> => {
    const res = await api.post<WorkOrderInputRequest>(`${BASE}/${workOrderId}/input-requests`, { requestedOfId, message });
    return res.data;
  },

  dismissInputRequest: async (workOrderId: string, requestId: string): Promise<WorkOrderInputRequest> => {
    const res = await api.post<WorkOrderInputRequest>(`${BASE}/${workOrderId}/input-requests/${requestId}/dismiss`);
    return res.data;
  },

  /** "Respond": unlocks the work order for the current round. Submits nothing. */
  acknowledgeInputRequest: async (workOrderId: string, requestId: string): Promise<WorkOrderInputRequest> => {
    const res = await api.post<WorkOrderInputRequest>(`${BASE}/${workOrderId}/input-requests/${requestId}/acknowledge`);
    return res.data;
  },

  declineInputRequest: async (workOrderId: string, requestId: string, reason: string): Promise<WorkOrderInputRequest> => {
    const res = await api.post<WorkOrderInputRequest>(`${BASE}/${workOrderId}/input-requests/${requestId}/decline`, { reason });
    return res.data;
  },

  cancelInputRequest: async (workOrderId: string, requestId: string): Promise<WorkOrderInputRequest> => {
    const res = await api.post<WorkOrderInputRequest>(`${BASE}/${workOrderId}/input-requests/${requestId}/cancel`);
    return res.data;
  },
};

export default workOrderService;
