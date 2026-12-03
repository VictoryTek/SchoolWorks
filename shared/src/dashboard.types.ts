/**
 * Shared types for the dashboard: the saved layout and the per-module summary numbers.
 * The API returns these shapes.
 */

import type { DashboardCardLayout } from './schemas/dashboard.schema';

/** A user's saved layout, in display order. An empty list means "use the default layout". */
export interface DashboardLayoutDto {
  cards: DashboardCardLayout[];
}

/** `unit` tells the UI how to format the number: money, or a count of days. Omitted = a plain count. */
export interface DashboardDetailRow {
  label: string;
  value: number;
  unit?: 'usd' | 'days';
}

/** A titled list of extra numbers, shown by taller cards. */
export interface DashboardDetailGroup {
  title: string;
  rows: DashboardDetailRow[];
}

/** A labelled count, used for short "top N" breakdowns. */
export interface DashboardCount {
  label: string;
  value: number;
}

export interface WorkOrdersSummary {
  /** OPEN + IN_PROGRESS + ON_HOLD */
  open: number;
  inProgress: number;
  onHold: number;
  longTerm: number;
  /** Closed in the last 30 days (an all-time total is not useful) */
  closedLast30Days: number;
  /** Assigned to the caller and not closed */
  assignedToMe: number;
  details: DashboardDetailGroup[];
}

export interface PurchaseOrdersSummary {
  drafts: number;
  /** submitted, supervisor_approved, finance_director_approved, dos_approved */
  inApproval: number;
  issued: number;
  denied: number;
  inApprovalAmount: number;
  details: DashboardDetailGroup[];
}

export interface InventorySummary {
  total: number;
  active: number;
  disposed: number;
  /** Purchase price of items that are not disposed */
  totalValue: number;
  topStatuses: DashboardCount[];
  details: DashboardDetailGroup[];
}

export interface UsersSummary {
  active: number;
  inactive: number;
  admins: number;
  emailNotificationsOn: number;
  details: DashboardDetailGroup[];
}

export interface SupervisorsSummary {
  locations: number;
  withSupervisor: number;
  withoutSupervisor: number;
  byType: DashboardCount[];
  details: DashboardDetailGroup[];
}

export interface RoomsSummary {
  rooms: number;
  locationsWithRooms: number;
  topTypes: DashboardCount[];
  details: DashboardDetailGroup[];
}

export interface ReferenceDataSummary {
  brands: number;
  vendors: number;
  models: number;
  categories: number;
  fundingSources: number;
  vendorsPending: number;
  details: DashboardDetailGroup[];
}

/**
 * Every section is optional on purpose: a section that is ABSENT means the caller has no
 * access to it; `null` means its queries failed (logged server-side) so one failure never
 * blanks the whole dashboard.
 */
export interface DashboardSummaryDto {
  workOrders?: WorkOrdersSummary | null;
  purchaseOrders?: PurchaseOrdersSummary | null;
  inventory?: InventorySummary | null;
  users?: UsersSummary | null;
  supervisors?: SupervisorsSummary | null;
  rooms?: RoomsSummary | null;
  referenceData?: ReferenceDataSummary | null;
}
