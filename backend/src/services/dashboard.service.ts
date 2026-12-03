/**
 * Dashboard service — the numbers on the dashboard cards and each user's saved card layout.
 *
 * Summary: one section per module. A section is OMITTED when the caller has no access to
 * it, and is `null` when its queries fail (logged), so one failing section never blanks the
 * whole dashboard. Work order and purchase order numbers come from the same scope code the
 * real lists use, so a card always equals the list total the caller would see. Nothing from
 * Microsoft Graph and no Entra group id is returned.
 *
 * Layout: one row per card (order + size), private to the user. No rows = default layout.
 */

import { Prisma } from '@prisma/client';
import type {
  DashboardCount,
  DashboardLayoutDto,
  DashboardSummaryDto,
  InventorySummary,
  ReferenceDataSummary,
  RoomsSummary,
  SaveDashboardLayoutInput,
  SupervisorsSummary,
  UsersSummary,
} from '@mgspe/shared-types';
import { prisma } from '../lib/prisma';
import { loggers } from '../lib/logger';
import {
  derivePermLevelFromGroups,
  getMaintenanceRole,
  type PermissionModuleType,
} from '../utils/groupAuth';
import { WorkOrderService } from './work-orders.service';
import { PurchaseOrderService } from './purchaseOrder.service';

const log = loggers.dashboard;

const workOrderService = new WorkOrderService(prisma);
const purchaseOrderService = new PurchaseOrderService(prisma);

const DAY_MS = 24 * 60 * 60 * 1000;
/** How many entries a "top N" breakdown shows. */
const TOP_N = 3;

/** The caller, as read from the verified token (never from the request body). */
export interface DashboardUser {
  id: string;
  roles: string[];
  groups: string[];
}

/**
 * The caller's level for a module, or null when it is below `minLevel`. Mirrors
 * requireModule: an ADMIN always gets in, at max(derived, minLevel).
 */
function levelFor(user: DashboardUser, module: PermissionModuleType, minLevel: number): number | null {
  const derived = derivePermLevelFromGroups(user.groups, module);
  if (user.roles.includes('ADMIN')) return Math.max(derived, minLevel);
  return derived >= minLevel ? derived : null;
}

/** Runs one section; on failure logs it and returns null so the others still load. */
async function safe<T>(section: string, fn: () => Promise<T>): Promise<T | null> {
  try {
    return await fn();
  } catch (error) {
    log.error(`Dashboard ${section} summary failed`, {
      error: error instanceof Error ? error.message : String(error),
    });
    return null;
  }
}

const label = (value: string | null | undefined, fallback: string) => value?.trim() || fallback;

// ---------------------------------------------------------------------------
// Sections
// ---------------------------------------------------------------------------

async function inventorySummary(): Promise<InventorySummary> {
  const since30 = new Date(Date.now() - 30 * DAY_MS);
  const [total, disposed, valueAgg, statusGroups, locationGroups, addedLast30Days] = await Promise.all([
    prisma.equipment.count(),
    prisma.equipment.count({ where: { isDisposed: true } }),
    prisma.equipment.aggregate({ where: { isDisposed: false }, _sum: { purchasePrice: true } }),
    prisma.equipment.groupBy({
      by: ['status'],
      where: { isDisposed: false },
      _count: { _all: true },
      orderBy: { _count: { status: 'desc' } },
      take: TOP_N,
    }),
    prisma.equipment.groupBy({
      by: ['officeLocationId'],
      where: { isDisposed: false, officeLocationId: { not: null } },
      _count: { _all: true },
      orderBy: { _count: { officeLocationId: 'desc' } },
      take: TOP_N,
    }),
    prisma.equipment.count({ where: { createdAt: { gte: since30 } } }),
  ]);

  const locationIds = locationGroups.flatMap((g) => (g.officeLocationId ? [g.officeLocationId] : []));
  const locations = locationIds.length
    ? await prisma.officeLocation.findMany({ where: { id: { in: locationIds } }, select: { id: true, name: true } })
    : [];
  const locationName = new Map(locations.map((l) => [l.id, l.name]));

  return {
    total,
    active: total - disposed,
    disposed,
    totalValue: Number(valueAgg._sum.purchasePrice ?? 0),
    topStatuses: statusGroups.map((g) => ({ label: label(g.status, 'Unspecified'), value: g._count._all })),
    details: [
      {
        title: 'Top locations',
        rows: locationGroups.map((g) => ({
          label: label(g.officeLocationId ? locationName.get(g.officeLocationId) : null, 'Unspecified'),
          value: g._count._all,
        })),
      },
      { title: 'Recently added', rows: [{ label: 'Added (30 days)', value: addedLast30Days }] },
    ],
  };
}

async function usersSummary(): Promise<UsersSummary> {
  const now = Date.now();
  const [active, inactive, admins, emailNotificationsOn, signedInLast7Days, newLast30Days] = await Promise.all([
    prisma.user.count({ where: { isActive: true } }),
    prisma.user.count({ where: { isActive: false } }),
    prisma.user.count({ where: { isActive: true, role: 'ADMIN' } }),
    prisma.user.count({ where: { isActive: true, emailNotificationsEnabled: true } }),
    prisma.user.count({ where: { lastLogin: { gte: new Date(now - 7 * DAY_MS) } } }),
    prisma.user.count({ where: { createdAt: { gte: new Date(now - 30 * DAY_MS) } } }),
  ]);

  return {
    active,
    inactive,
    admins,
    emailNotificationsOn,
    details: [
      {
        title: 'Recent activity',
        rows: [
          { label: 'Signed in (7 days)', value: signedInLast7Days },
          { label: 'New users (30 days)', value: newLast30Days },
        ],
      },
    ],
  };
}

async function supervisorsSummary(): Promise<SupervisorsSummary> {
  const [locations, withSupervisor, typeGroups] = await Promise.all([
    prisma.officeLocation.count({ where: { isActive: true } }),
    prisma.officeLocation.count({ where: { isActive: true, supervisors: { some: { isPrimary: true } } } }),
    prisma.officeLocation.groupBy({
      by: ['type'],
      where: { isActive: true },
      _count: { _all: true },
      orderBy: { _count: { type: 'desc' } },
    }),
  ]);

  const byType: DashboardCount[] = typeGroups.map((g) => ({ label: label(g.type, 'Unspecified'), value: g._count._all }));
  return {
    locations,
    withSupervisor,
    withoutSupervisor: locations - withSupervisor,
    byType: byType.slice(0, TOP_N),
    details: [{ title: 'Locations by type', rows: byType }],
  };
}

async function roomsSummary(): Promise<RoomsSummary> {
  const [rooms, locationGroups, typeGroups] = await Promise.all([
    prisma.room.count({ where: { isActive: true } }),
    prisma.room.groupBy({
      by: ['locationId'],
      where: { isActive: true },
      _count: { _all: true },
      orderBy: { _count: { locationId: 'desc' } },
    }),
    // Order by rows (id), not by the nullable `type` column: COUNT(type) is 0 for the
    // "no type" group, which would sort the biggest group last.
    prisma.room.groupBy({
      by: ['type'],
      where: { isActive: true },
      _count: { _all: true },
      orderBy: { _count: { id: 'desc' } },
    }),
  ]);

  const topLocations = locationGroups.slice(0, TOP_N);
  const locations = topLocations.length
    ? await prisma.officeLocation.findMany({
        where: { id: { in: topLocations.map((g) => g.locationId) } },
        select: { id: true, name: true },
      })
    : [];
  const locationName = new Map(locations.map((l) => [l.id, l.name]));
  const byType: DashboardCount[] = typeGroups.map((g) => ({ label: label(g.type, 'Unspecified'), value: g._count._all }));

  return {
    rooms,
    locationsWithRooms: locationGroups.length,
    topTypes: byType.slice(0, TOP_N),
    details: [
      { title: 'Rooms by type', rows: byType },
      {
        title: 'Locations with the most rooms',
        rows: topLocations.map((g) => ({ label: label(locationName.get(g.locationId), 'Unspecified'), value: g._count._all })),
      },
    ],
  };
}

async function referenceDataSummary(): Promise<ReferenceDataSummary> {
  const [brands, vendors, models, categories, fundingSources, vendorsPending, modelsPerBrand] = await Promise.all([
    prisma.brands.count({ where: { isActive: true } }),
    prisma.vendors.count({ where: { isActive: true } }),
    prisma.models.count({ where: { isActive: true } }),
    prisma.categories.count(),
    prisma.fundingSource.count({ where: { isActive: true } }),
    prisma.vendors.count({ where: { pendingApproval: true } }),
    prisma.models.groupBy({
      by: ['brandId'],
      where: { isActive: true },
      _count: { _all: true },
      orderBy: { _count: { brandId: 'desc' } },
      take: TOP_N,
    }),
  ]);

  const brandRows = modelsPerBrand.length
    ? await prisma.brands.findMany({ where: { id: { in: modelsPerBrand.map((g) => g.brandId) } }, select: { id: true, name: true } })
    : [];
  const brandName = new Map(brandRows.map((b) => [b.id, b.name]));

  return {
    brands,
    vendors,
    models,
    categories,
    fundingSources,
    vendorsPending,
    details: [
      {
        title: 'Brands with the most models',
        rows: modelsPerBrand.map((g) => ({ label: label(brandName.get(g.brandId), 'Unspecified'), value: g._count._all })),
      },
    ],
  };
}

// ---------------------------------------------------------------------------
// Summary
// ---------------------------------------------------------------------------

/**
 * Access (same rules as the routes behind each card): work orders WORK_ORDERS >= 1,
 * purchase orders REQUISITIONS >= 1, inventory TECHNOLOGY >= 2; users, supervisors, rooms
 * and reference data are admin only.
 */
export async function getSummary(user: DashboardUser): Promise<DashboardSummaryDto> {
  const isAdmin = user.roles.includes('ADMIN');
  const workOrdersLevel = levelFor(user, 'WORK_ORDERS', 1);
  const purchaseOrdersLevel = levelFor(user, 'REQUISITIONS', 1);
  const hasInventory = levelFor(user, 'TECHNOLOGY', 2) !== null;
  const maintenanceRole = getMaintenanceRole(user.groups);

  const summary: DashboardSummaryDto = {};
  const jobs: Array<Promise<void>> = [];
  const run = <K extends keyof DashboardSummaryDto>(key: K, fn: () => Promise<NonNullable<DashboardSummaryDto[K]>>) => {
    jobs.push(safe(String(key), fn).then((value) => { summary[key] = value as DashboardSummaryDto[K]; }));
  };

  if (workOrdersLevel !== null) {
    run('workOrders', () => workOrderService.getDashboardCounts(user.id, workOrdersLevel, maintenanceRole));
  }
  if (purchaseOrdersLevel !== null) {
    run('purchaseOrders', () => purchaseOrderService.getDashboardCounts(user.id, purchaseOrdersLevel, user.groups));
  }
  if (hasInventory) run('inventory', inventorySummary);
  if (isAdmin) {
    run('users', usersSummary);
    run('supervisors', supervisorsSummary);
    run('rooms', roomsSummary);
    run('referenceData', referenceDataSummary);
  }

  await Promise.all(jobs);
  return summary;
}

// ---------------------------------------------------------------------------
// Layout
// ---------------------------------------------------------------------------

export async function getLayout(userId: string): Promise<DashboardLayoutDto> {
  const rows = await prisma.dashboardCardLayout.findMany({
    where: { userId },
    orderBy: { position: 'asc' },
    select: { cardId: true, colSpan: true, rowSpan: true },
  });
  // cardId was validated against the allow-list when it was saved
  return { cards: rows.map((r) => ({ id: r.cardId as DashboardLayoutDto['cards'][number]['id'], w: r.colSpan, h: r.rowSpan })) };
}

/** Replaces the whole layout in one transaction and returns what was saved. */
export async function saveLayout(userId: string, input: SaveDashboardLayoutInput): Promise<DashboardLayoutDto> {
  const replace = () =>
    prisma.$transaction([
      prisma.dashboardCardLayout.deleteMany({ where: { userId } }),
      prisma.dashboardCardLayout.createMany({
        data: input.cards.map((c, position) => ({ userId, cardId: c.id, position, colSpan: c.w, rowSpan: c.h })),
      }),
    ]);

  try {
    await replace();
  } catch (error) {
    // Two saves racing (e.g. two tabs): the second can hit the (userId, cardId) unique key
    // after the first committed. Its delete now sees those rows, so one retry succeeds.
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      await replace();
    } else {
      throw error;
    }
  }
  return getLayout(userId);
}

export async function resetLayout(userId: string): Promise<DashboardLayoutDto> {
  await prisma.dashboardCardLayout.deleteMany({ where: { userId } });
  return { cards: [] };
}
