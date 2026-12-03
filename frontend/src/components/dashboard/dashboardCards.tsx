/**
 * Registry of the dashboard's module cards: title, description, where the button goes,
 * and which summary numbers each card shows. The To-Do card and the Field Trip calendar are
 * not module cards (they have their own components) and are not listed here.
 *
 * "Primary" numbers are what a 1x1 card shows (at most 3); "extra" numbers join them when
 * the card is made wider or taller. "Details" are the titled lists tall cards show.
 */

import type { ReactNode } from 'react';
import type { DashboardCardId, DashboardDetailGroup, DashboardDetailRow, DashboardSummaryDto } from '@mgspe/shared-types';
import {
  BuildingIcon,
  InventoryIcon,
  PurchaseIcon,
  ReferenceIcon,
  RoomIcon,
  UsersIcon,
  WorkOrderIcon,
} from './dashboardIcons';

export type ModuleCardId = Exclude<DashboardCardId, 'todo' | 'fieldTrips'>;

export interface StatTile {
  label: string;
  value: number;
  /** 'usd' formats the tile as money; omitted = a plain count. */
  unit?: 'usd';
}

export interface CardStats {
  primary: StatTile[];
  extra: StatTile[];
  details: DashboardDetailGroup[];
}

export interface ModuleCardConfig {
  id: ModuleCardId;
  title: string;
  description: string;
  route: string;
  buttonLabel: string;
  /** Existing `.feature-icon` colour class (inventory, purchase, maintenance, ...). */
  iconClass: string;
  icon: ReactNode;
  /**
   * undefined = the caller gets no numbers for this module (the card still launches the page);
   * null = the numbers failed to load.
   */
  getStats: (summary: DashboardSummaryDto) => CardStats | null | undefined;
}

export const MODULE_CARDS: Record<ModuleCardId, ModuleCardConfig> = {
  inventory: {
    id: 'inventory',
    title: 'Inventory',
    description: 'Manage equipment and assets',
    route: '/inventory',
    buttonLabel: 'Manage Inventory',
    iconClass: 'inventory',
    icon: <InventoryIcon />,
    getStats: ({ inventory }) =>
      inventory && {
        primary: [
          { label: 'Items', value: inventory.total },
          { label: 'Active', value: inventory.active },
          { label: 'Disposed', value: inventory.disposed },
        ],
        extra: [{ label: 'Value', value: inventory.totalValue, unit: 'usd' }],
        details: [{ title: 'Top statuses', rows: inventory.topStatuses }, ...inventory.details],
      },
  },
  purchaseOrders: {
    id: 'purchaseOrders',
    title: 'Purchase Orders',
    description: 'Create and track purchase orders',
    route: '/purchase-orders',
    buttonLabel: 'Manage Purchase Orders',
    iconClass: 'purchase',
    icon: <PurchaseIcon />,
    getStats: ({ purchaseOrders }) =>
      purchaseOrders && {
        primary: [
          { label: 'Drafts', value: purchaseOrders.drafts },
          { label: 'In approval', value: purchaseOrders.inApproval },
          { label: 'Issued', value: purchaseOrders.issued },
        ],
        extra: [
          { label: 'Denied', value: purchaseOrders.denied },
          { label: 'In approval $', value: purchaseOrders.inApprovalAmount, unit: 'usd' },
        ],
        details: purchaseOrders.details,
      },
  },
  workOrders: {
    id: 'workOrders',
    title: 'Work Orders',
    description: 'Submit and manage work orders',
    route: '/work-orders',
    buttonLabel: 'Manage Work Orders',
    iconClass: 'maintenance',
    icon: <WorkOrderIcon />,
    getStats: ({ workOrders }) =>
      workOrders && {
        primary: [
          { label: 'Open', value: workOrders.open },
          { label: 'Long-term', value: workOrders.longTerm },
          { label: 'Closed (30d)', value: workOrders.closedLast30Days },
        ],
        extra: [
          { label: 'In progress', value: workOrders.inProgress },
          { label: 'On hold', value: workOrders.onHold },
          { label: 'Assigned to me', value: workOrders.assignedToMe },
        ],
        details: workOrders.details,
      },
  },
  users: {
    id: 'users',
    title: 'Users',
    description: 'Manage users and permissions',
    route: '/users',
    buttonLabel: 'Manage Users',
    iconClass: 'users',
    icon: <UsersIcon />,
    getStats: ({ users }) =>
      users && {
        primary: [
          { label: 'Active', value: users.active },
          { label: 'Inactive', value: users.inactive },
          { label: 'Admins', value: users.admins },
        ],
        extra: [{ label: 'Email alerts on', value: users.emailNotificationsOn }],
        details: users.details,
      },
  },
  supervisors: {
    id: 'supervisors',
    title: 'Supervisors',
    description: 'Manage locations and supervisor assignments',
    route: '/supervisors',
    buttonLabel: 'Manage Supervisors',
    iconClass: 'settings',
    icon: <BuildingIcon />,
    getStats: ({ supervisors }) =>
      supervisors && {
        primary: [
          { label: 'Locations', value: supervisors.locations },
          { label: 'With supervisor', value: supervisors.withSupervisor },
          { label: 'Without', value: supervisors.withoutSupervisor },
        ],
        extra: supervisors.byType.map((t) => ({ label: t.label, value: t.value })),
        details: supervisors.details,
      },
  },
  rooms: {
    id: 'rooms',
    title: 'Rooms',
    description: 'Manage rooms and spaces across locations',
    route: '/rooms',
    buttonLabel: 'Manage Rooms',
    iconClass: 'rooms',
    icon: <RoomIcon />,
    getStats: ({ rooms }) =>
      rooms && {
        primary: [
          { label: 'Rooms', value: rooms.rooms },
          { label: 'Locations', value: rooms.locationsWithRooms },
        ],
        extra: rooms.topTypes.map((t) => ({ label: t.label, value: t.value })),
        details: rooms.details,
      },
  },
  referenceData: {
    id: 'referenceData',
    title: 'Reference Data',
    description: 'Manage brands, vendors, categories, models & funding sources',
    route: '/reference-data',
    buttonLabel: 'Manage Reference Data',
    iconClass: 'settings',
    icon: <ReferenceIcon />,
    getStats: ({ referenceData }) =>
      referenceData && {
        primary: [
          { label: 'Brands', value: referenceData.brands },
          { label: 'Vendors', value: referenceData.vendors },
          { label: 'Models', value: referenceData.models },
        ],
        extra: [
          { label: 'Categories', value: referenceData.categories },
          { label: 'Funding sources', value: referenceData.fundingSources },
          { label: 'Vendors pending', value: referenceData.vendorsPending },
        ],
        details: referenceData.details,
      },
  },
};

// ---------------------------------------------------------------------------
// Formatting
// ---------------------------------------------------------------------------

const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 0 });
const compactUsd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', notation: 'compact', maximumFractionDigits: 0 });
const full = new Intl.NumberFormat('en-US');
const fullUsd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });

/** Big numbers on a tile: plain up to 9,999, then compact ("12K", "$1M") so they never wrap. */
export function formatTileValue(value: number, unit?: 'usd'): string {
  if (unit === 'usd') return value >= 10_000 ? compactUsd.format(value) : fullUsd.format(value);
  return value >= 10_000 ? compact.format(value) : full.format(value);
}

/** Numbers in the breakdown lists keep their full value. */
export function formatDetailValue(row: DashboardDetailRow): string {
  if (row.unit === 'usd') return fullUsd.format(row.value);
  if (row.unit === 'days') return `${full.format(row.value)} ${row.value === 1 ? 'day' : 'days'}`;
  return full.format(row.value);
}
