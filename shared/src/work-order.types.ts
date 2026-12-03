/**
 * Shared work order types for the unified work order system.
 * Used by both frontend and backend for consistency.
 */

export type WorkOrderDepartment = 'TECHNOLOGY' | 'MAINTENANCE';
export type WorkOrderStatus = 'OPEN' | 'IN_PROGRESS' | 'ON_HOLD' | 'LONG_TERM' | 'CLOSED';
export type WorkOrderPriority = 'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT';
export type WorkOrderSortField = 'createdAt' | 'location' | 'category' | 'status';

export type TechWorkOrderCategory =
  | 'HARDWARE_FAILURE'
  | 'SOFTWARE_ISSUE'
  | 'NETWORK_CONNECTIVITY'
  | 'PRINTING'
  | 'PROJECTOR_DISPLAY'
  | 'CHROMEBOOK'
  | 'DEVICE_SETUP'
  | 'PASSWORD_RESET'
  | 'ACCOUNT_ACCESS'
  | 'OTHER';

export type MaintWorkOrderCategory =
  | 'PLUMBING'
  | 'ELECTRICAL'
  | 'HVAC_HEATING'
  | 'HVAC_COOLING'
  | 'CARPENTRY'
  | 'PAINTING'
  | 'FLOORING'
  | 'PEST_CONTROL'
  | 'CLEANING'
  | 'DOOR_LOCK'
  | 'WINDOW'
  | 'ROOF'
  | 'GROUNDS'
  | 'OTHER';

export const TECH_CATEGORIES: { value: TechWorkOrderCategory; label: string }[] = [
  { value: 'HARDWARE_FAILURE',      label: 'Hardware Failure' },
  { value: 'SOFTWARE_ISSUE',        label: 'Software Issue' },
  { value: 'NETWORK_CONNECTIVITY',  label: 'Network / Connectivity' },
  { value: 'PRINTING',              label: 'Printing' },
  { value: 'PROJECTOR_DISPLAY',     label: 'Projector / Display' },
  { value: 'CHROMEBOOK',            label: 'Chromebook' },
  { value: 'DEVICE_SETUP',          label: 'Device Setup' },
  { value: 'PASSWORD_RESET',        label: 'Password Reset' },
  { value: 'ACCOUNT_ACCESS',        label: 'Account Access' },
  { value: 'OTHER',                 label: 'Other' },
];

export const MAINT_CATEGORIES: { value: MaintWorkOrderCategory; label: string }[] = [
  { value: 'PLUMBING',      label: 'Plumbing' },
  { value: 'ELECTRICAL',    label: 'Electrical' },
  { value: 'HVAC_HEATING',  label: 'HVAC — Heating' },
  { value: 'HVAC_COOLING',  label: 'HVAC — Cooling' },
  { value: 'CARPENTRY',     label: 'Carpentry' },
  { value: 'PAINTING',      label: 'Painting' },
  { value: 'FLOORING',      label: 'Flooring' },
  { value: 'PEST_CONTROL',  label: 'Pest Control' },
  { value: 'CLEANING',      label: 'Cleaning' },
  { value: 'DOOR_LOCK',     label: 'Door / Lock' },
  { value: 'WINDOW',        label: 'Window' },
  { value: 'ROOF',          label: 'Roof' },
  { value: 'GROUNDS',       label: 'Grounds' },
  { value: 'OTHER',         label: 'Other' },
];

export interface WorkOrderUser {
  id: string;
  displayName: string | null;
  email: string;
}

export interface WorkOrderLocation {
  id: string;
  name: string;
}

export interface WorkOrderRoom {
  id: string;
  name: string;
}

export interface WorkOrderEquipment {
  id: string;
  assetTag: string;
  name: string;
}

export interface WorkOrderComment {
  id: string;
  workOrderId: string;
  body: string;
  isInternal: boolean;
  /** True when this comment was the action that answered a round of an input request. */
  isInputRequestResponse: boolean;
  createdAt: string;
  updatedAt: string;
  author: WorkOrderUser;
}

export interface WorkOrderStatusHistory {
  id: string;
  fromStatus: WorkOrderStatus | null;
  toStatus: WorkOrderStatus;
  changedAt: string;
  notes: string | null;
  /** True when this status change answered a round of an input request. */
  isInputRequestResponse: boolean;
  changedBy: WorkOrderUser;
}

export interface WorkOrderSummary {
  id: string;
  workOrderNumber: string;
  department: WorkOrderDepartment;
  status: WorkOrderStatus;
  priority: WorkOrderPriority;
  title: string | null;
  category: string | null;
  fiscalYear: string;
  reportedBy: WorkOrderUser;
  assignedTo: WorkOrderUser | null;
  officeLocation: WorkOrderLocation | null;
  room: WorkOrderRoom | null;
  departmentLocation: WorkOrderLocation | null;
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
  officeLocation: WorkOrderLocation | null;
  reportedBy: WorkOrderUser;
  workOrderCategory: { id: string; name: string } | null;
}

export interface WorkOrderGroup extends WorkOrderGroupRef {
  fiscalYear: string;
  createdById: string;
  createdBy: WorkOrderUser;
  officeLocation: WorkOrderLocation | null;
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
  moved: number;
}

export interface GroupStatusResult {
  group: WorkOrderGroup;
  changed: number;
  skipped: number;
}

export interface WorkOrderInputRequestSummary {
  id: string;
  message: string | null;
  createdAt: string;
  /** First time the person answered (never reset): "has answered at least once". */
  respondedAt: string | null;
  /** Set while they have clicked Respond for the CURRENT round; null means locked for them. */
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
    officeLocation: WorkOrderLocation | null;
    room: WorkOrderRoom | null;
  };
}

export interface WorkOrderDetail extends WorkOrderSummary {
  description: string;
  // Technology
  equipmentId: string | null;
  equipment: WorkOrderEquipment | null;
  notInInventoryTag: string | null;
  // Maintenance
  equipmentMfg: string | null;
  equipmentModel: string | null;
  equipmentSerial: string | null;
  resolvedAt: string | null;
  closedAt: string | null;
  comments: WorkOrderComment[];
  statusHistory: WorkOrderStatusHistory[];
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
  // Technology
  equipmentId?: string | null;
  notInInventory?: boolean;
  notInInventoryTag?: string | null;
  // Maintenance
  equipmentMfg?: string | null;
  equipmentModel?: string | null;
  equipmentSerial?: string | null;
}

export interface UpdateWorkOrderDto {
  description?: string;
  priority?: WorkOrderPriority;
  category?: string | null;
  equipmentId?: string | null;
  equipmentMfg?: string | null;
  equipmentModel?: string | null;
  equipmentSerial?: string | null;
  roomId?: string | null;
  officeLocationId?: string | null;
  departmentLocationId?: string | null;
}

export interface WorkOrderQuery {
  page?: number;
  limit?: number;
  department?: WorkOrderDepartment;
  status?: WorkOrderStatus;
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

export interface WorkOrderStatsSummary {
  OPEN: number;
  IN_PROGRESS: number;
  ON_HOLD: number;
  LONG_TERM: number;
  CLOSED: number;
}
