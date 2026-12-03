/**
 * Frontend work order types — mirrors shared/src/work-order.types.ts
 * Kept local so the frontend bundle doesn't depend on the shared package at runtime.
 */

export type WorkOrderDepartment = 'TECHNOLOGY' | 'MAINTENANCE';
export type WorkOrderStatus     = 'OPEN' | 'IN_PROGRESS' | 'ON_HOLD' | 'LONG_TERM' | 'CLOSED';
export type WorkOrderPriority   = 'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT';
export type WorkOrderSortField  = 'createdAt' | 'location' | 'category' | 'status';

export const TECH_CATEGORIES: { value: string; label: string }[] = [
  { value: 'HARDWARE_FAILURE',     label: 'Hardware Failure' },
  { value: 'SOFTWARE_ISSUE',       label: 'Software Issue' },
  { value: 'NETWORK_CONNECTIVITY', label: 'Network / Connectivity' },
  { value: 'PRINTING',             label: 'Printing' },
  { value: 'PROJECTOR_DISPLAY',    label: 'Projector / Display' },
  { value: 'CHROMEBOOK',           label: 'Chromebook' },
  { value: 'DEVICE_SETUP',         label: 'Device Setup' },
  { value: 'PASSWORD_RESET',       label: 'Password Reset' },
  { value: 'ACCOUNT_ACCESS',       label: 'Account Access' },
  { value: 'OTHER',                label: 'Other' },
];

export const MAINT_CATEGORIES: { value: string; label: string }[] = [
  { value: 'PLUMBING',     label: 'Plumbing' },
  { value: 'ELECTRICAL',   label: 'Electrical' },
  { value: 'HVAC_HEATING', label: 'HVAC — Heating' },
  { value: 'HVAC_COOLING', label: 'HVAC — Cooling' },
  { value: 'CARPENTRY',    label: 'Carpentry' },
  { value: 'PAINTING',     label: 'Painting' },
  { value: 'FLOORING',     label: 'Flooring' },
  { value: 'PEST_CONTROL', label: 'Pest Control' },
  { value: 'CLEANING',     label: 'Cleaning' },
  { value: 'DOOR_LOCK',    label: 'Door / Lock' },
  { value: 'WINDOW',       label: 'Window' },
  { value: 'ROOF',         label: 'Roof' },
  { value: 'GROUNDS',      label: 'Grounds' },
  { value: 'OTHER',        label: 'Other' },
];

export interface WorkOrderUser {
  id: string;
  displayName: string | null;
  email: string;
}

export interface WorkOrderSummary {
  id: string;
  workOrderNumber: string;
  department: WorkOrderDepartment;
  status: WorkOrderStatus;
  priority: WorkOrderPriority;
  title: string | null;
  category: string | null;
  categoryId: string | null;
  workOrderCategory: { id: string; name: string; module: string } | null;
  fiscalYear: string;
  reportedBy: WorkOrderUser;
  assignedTo: WorkOrderUser | null;
  officeLocation: { id: string; name: string } | null;
  room: { id: string; name: string } | null;
  departmentLocation: { id: string; name: string } | null;
  group: WorkOrderGroupRef | null;
  createdAt: string;
  updatedAt: string;
  notInInventory: boolean;
  description: string;
  _count?: { comments: number };
  hasUnreadComments: boolean;
  /** The viewer sent an input request on this work order that nobody has answered yet. */
  hasOutgoingInputRequest: boolean;
}

// ── Work order groups: named bundles of related work orders ──────────────────

export type WorkOrderGroupType = 'CATEGORY' | 'SUBMITTER' | 'MANUAL';

export interface WorkOrderGroupRef {
  id: string;
  name: string;
  groupType: WorkOrderGroupType;
}

/** A member as the groups endpoints return it (only members the viewer may see). */
export interface WorkOrderGroupMember {
  id: string;
  groupId: string | null;
  workOrderNumber: string;
  status: WorkOrderStatus;
  priority: WorkOrderPriority;
  department: WorkOrderDepartment;
  description: string;
  officeLocation: { id: string; name: string } | null;
  reportedBy: WorkOrderUser;
  workOrderCategory: { id: string; name: string } | null;
}

export interface WorkOrderGroup extends WorkOrderGroupRef {
  fiscalYear: string;
  createdById: string;
  createdBy: WorkOrderUser;
  officeLocation: { id: string; name: string } | null;
  createdAt: string;
  updatedAt: string;
  closedAt: string | null;
  /** Counts cover the full membership; `tickets` only what the viewer may see. */
  memberCount: number;
  statusCounts: Partial<Record<WorkOrderStatus, number>>;
  tickets: WorkOrderGroupMember[];
}

export interface CreateWorkOrderGroupDto {
  name: string;
  groupType: WorkOrderGroupType;
  ticketIds: string[];
}

export interface GroupStatusDto {
  status: WorkOrderStatus;
  notes: string;
  notifySubmitter?: boolean;
}

export interface GroupMoveResult {
  group: WorkOrderGroup;
  /** How many of the selected work orders were already in another group. */
  moved: number;
}

export interface GroupStatusResult {
  group: WorkOrderGroup;
  changed: number;
  skipped: number;
}

export interface WorkOrderComment {
  id: string;
  workOrderId: string;
  body: string;
  isInternal: boolean;
  /** System-generated (assignment, input request) — never editable or deletable. */
  isSystem: boolean;
  createdAt: string;
  updatedAt: string;
  /** Non-null once the author has edited the body. */
  editedAt: string | null;
  /** True when this comment was the action that answered a round of an input request. */
  isInputRequestResponse: boolean;
  author: WorkOrderUser;
}

export interface WorkOrderStatusHistoryEntry {
  id: string;
  fromStatus: WorkOrderStatus | null;
  toStatus: WorkOrderStatus;
  changedAt: string;
  notes: string | null;
  notesEditedAt: string | null;
  isInputRequestResponse: boolean;
  changedBy: WorkOrderUser;
}

export interface WorkOrderPriorityHistoryEntry {
  id: string;
  fromPriority: WorkOrderPriority | null;
  toPriority: WorkOrderPriority;
  changedAt: string;
  notes: string | null;
  notesEditedAt: string | null;
  isInputRequestResponse: boolean;
  changedBy: WorkOrderUser;
}

export interface WorkOrderInputRequestSummary {
  id: string;
  message: string | null;
  createdAt: string;
  /** First time the person answered (never reset): "has answered at least once". */
  respondedAt: string | null;
  /** Set while they have clicked Respond for the CURRENT round; null means the work order is locked for them. */
  acknowledgedAt: string | null;
  /** Declined requests (and their reason) appear on the work order detail only. */
  declinedAt?: string | null;
  declineReason?: string | null;
  requestedBy: WorkOrderUser;
  requestedOf: WorkOrderUser;
}

export interface WorkOrderInputRequest extends WorkOrderInputRequestSummary {
  workOrderId: string;
}

export interface MyInputRequest extends WorkOrderInputRequest {
  hasUnreadComment: boolean;
  workOrder: {
    id: string;
    workOrderNumber: string;
    title: string | null;
    status: WorkOrderStatus;
    priority: WorkOrderPriority;
    department: WorkOrderDepartment;
    officeLocation: { id: string; name: string } | null;
    room: { id: string; name: string } | null;
  };
}

export interface WorkOrderDetail extends WorkOrderSummary {
  description: string;
  /** Non-null once the reporter has edited the description. */
  descriptionEditedAt: string | null;
  equipmentId: string | null;
  equipment: { id: string; assetTag: string; name: string } | null;
  notInInventoryTag: string | null;
  equipmentMfg: string | null;
  equipmentModel: string | null;
  equipmentSerial: string | null;
  resolvedAt: string | null;
  closedAt: string | null;
  comments: WorkOrderComment[];
  statusHistory: WorkOrderStatusHistoryEntry[];
  priorityHistory: WorkOrderPriorityHistoryEntry[];
  inputRequests: WorkOrderInputRequestSummary[];
}

export interface CreateWorkOrderDto {
  department: WorkOrderDepartment;
  priority?: WorkOrderPriority;
  officeLocationId?: string;
  roomId?: string;
  departmentLocationId?: string | null;
  description: string;
  category?: string;
  categoryId?: string | null;
  equipmentId?: string | null;
  assetTag?: string | null;
  notInInventory?: boolean;
  notInInventoryTag?: string | null;
  equipmentMfg?: string | null;
  equipmentModel?: string | null;
  equipmentSerial?: string | null;
}

export interface UpdateWorkOrderDto {
  description?: string;
  category?: string | null;
  categoryId?: string | null;
  equipmentId?: string | null;
  equipmentMfg?: string | null;
  equipmentModel?: string | null;
  equipmentSerial?: string | null;
  roomId?: string | null;
  officeLocationId?: string | null;
  departmentLocationId?: string | null;
}

// Reporter-only edit (PUT /work-orders/:id/details). Omitted = untouched, null = clear.
export interface UpdateWorkOrderDetailsDto {
  officeLocationId?: string | null;
  roomId?: string | null;
  departmentLocationId?: string | null;
  category?: string | null;
  categoryId?: string | null;
}

export interface UpdatePriorityDto {
  priority: WorkOrderPriority;
  notes?: string;
}

export interface WorkOrderQuery {
  page?: number;
  limit?: number;
  department?: WorkOrderDepartment;
  status?: WorkOrderStatus;
  statuses?: WorkOrderStatus[];
  priority?: WorkOrderPriority;
  officeLocationId?: string;
  roomId?: string;
  departmentLocationId?: string;
  assignedToId?: string;
  reportedById?: string;
  fiscalYear?: string;
  groupId?: string;
  ungroupedOnly?: boolean;
  search?: string;
  sortBy?: WorkOrderSortField;
  sortOrder?: 'asc' | 'desc';
}

export interface WorkOrderListResponse {
  items: WorkOrderSummary[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export const WORK_ORDER_STATUS_LABELS: Record<WorkOrderStatus, string> = {
  OPEN:        'Open',
  IN_PROGRESS: 'In Progress',
  ON_HOLD:     'On Hold',
  LONG_TERM:   'Long Term',
  CLOSED:      'Closed',
};

export const WORK_ORDER_PRIORITY_LABELS: Record<WorkOrderPriority, string> = {
  LOW:    'Low',
  MEDIUM: 'Medium',
  HIGH:   'High',
  URGENT: 'Urgent',
};
