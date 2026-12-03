/**
 * Reports service — the numbers behind the Reports page (Overview, Work Orders, Device Incidents).
 *
 * One set of definitions, used by every report so cards, tables, trends and exports agree:
 *  - ACTIVE backlog = OPEN + IN_PROGRESS + ON_HOLD, as of right now. LONG_TERM is reported
 *    separately (it is never silently folded in or dropped).
 *  - OPENED in a period = created in it. CLOSED in a period = `closedAt` in it, whenever the
 *    ticket was created. A reopened ticket has no `closedAt`, so it isn't counted as closed
 *    until it closes again.
 *  - RESOLUTION time = created -> (resolvedAt ?? closedAt) for tickets closed in the period,
 *    reported as median AND average; null (never 0) when nothing was completed.
 *  - AGED = active tickets created more than 14 days ago. Aged, unassigned and urgent-over-7-days
 *    describe the queue right now and ignore the selected period.
 *  - A period is a range of calendar days in the district time zone; the end day is included in
 *    full (see utils/reportingPeriod.ts). Weekly trends use Monday weeks.
 *
 * REPORTS access is district-wide (Admin, Director of Schools, Asst. Director), so nothing is
 * scoped per user; the optional school/department filters narrow the data.
 */

import { Prisma, type TicketStatus } from '@prisma/client';
import type {
  AssigneeWorkloadRow,
  BacklogAgeBand,
  DeviceIncidentsReportDto,
  IncidentCountRow,
  IncidentSchoolRow,
  PriorityCountRow,
  ReportDepartment,
  ReportMetaDto,
  ReportsOverviewDto,
  ReportsQuery,
  RepeatEquipmentRow,
  ResolutionStats,
  SchoolWorkOrderRow,
  TurnaroundRow,
  WorkOrdersReportDto,
} from '@mgspe/shared-types';
import { prisma } from '../lib/prisma';
import { createLogger } from '../lib/logger';
import { NotFoundError } from '../utils/errors';
import {
  average,
  hoursBetween,
  median,
  resolvePeriod,
  weekStartOf,
  weeklyBuckets,
  ymdInZone,
  type PeriodWindow,
  type ResolvedPeriod,
} from '../utils/reportingPeriod';

const log = createLogger('ReportsService');

const DAY_MS = 86_400_000;
const ACTIVE_STATUSES: TicketStatus[] = ['OPEN', 'IN_PROGRESS', 'ON_HOLD'];
const BACKLOG_STATUSES: TicketStatus[] = [...ACTIVE_STATUSES, 'LONG_TERM'];
const PRIORITY_ORDER: PriorityCountRow['priority'][] = ['URGENT', 'HIGH', 'MEDIUM', 'LOW'];
const SEVERITY_ORDER = ['minor', 'moderate', 'severe', 'total_loss'];
const INCIDENT_STATUS_ORDER = ['reported', 'invoiced', 'in_repair', 'resolved', 'waived'];
const DEPARTMENT_LABELS: Record<string, string> = { TECHNOLOGY: 'Technology', MAINTENANCE: 'Maintenance' };

// ---------------------------------------------------------------------------
// Context shared by every report
// ---------------------------------------------------------------------------

interface ReportContext {
  now: Date;
  period: ResolvedPeriod;
  locationId: string | null;
  locationName: string | null;
  department: ReportDepartment | null;
}

/** Resolves the period (including the admin-set school year) and checks the school exists. */
async function buildContext(query: ReportsQuery, departmentApplies: boolean): Promise<ReportContext> {
  const now = new Date();
  const settings = await prisma.systemSettings.findUnique({ where: { id: 'singleton' } });
  const schoolYear =
    settings?.fiscalYearStart && settings.fiscalYearEnd
      ? { startYmd: ymdInZone(settings.fiscalYearStart), endYmd: ymdInZone(settings.fiscalYearEnd) }
      : null;

  const period = resolvePeriod(
    { range: query.range, startDate: query.startDate, endDate: query.endDate },
    { now, schoolYear },
  );

  let locationName: string | null = null;
  if (query.locationId) {
    const location = await prisma.officeLocation.findUnique({
      where: { id: query.locationId },
      select: { name: true },
    });
    if (!location) throw new NotFoundError('Location', query.locationId);
    locationName = location.name;
  }

  return {
    now,
    period,
    locationId: query.locationId ?? null,
    locationName,
    department: departmentApplies ? (query.department ?? null) : null,
  };
}

function metaOf(ctx: ReportContext): ReportMetaDto {
  const { period } = ctx;
  return {
    generatedAt: ctx.now.toISOString(),
    period: {
      range: period.range,
      startDate: period.startYmd,
      endDate: period.endYmd,
      label: period.label,
      isPartial: period.isPartial,
      previous: { startDate: period.previous.startYmd, endDate: period.previous.endYmd, label: period.previous.label },
    },
    filters: { locationId: ctx.locationId, locationName: ctx.locationName, department: ctx.department },
  };
}

const ticketScope = (ctx: ReportContext): Prisma.TicketWhereInput => ({
  ...(ctx.locationId ? { officeLocationId: ctx.locationId } : {}),
  ...(ctx.department ? { department: ctx.department } : {}),
});

const inWindow = (window: PeriodWindow) => ({ gte: window.start, lt: window.endExclusive });

// ---------------------------------------------------------------------------
// Tickets closed in a window
// ---------------------------------------------------------------------------

interface ClosedTicket {
  createdAt: Date;
  closedAt: Date;
  hours: number;
  department: string;
  categoryId: string | null;
  categoryName: string;
  officeLocationId: string | null;
}

/**
 * Resolution time uses resolvedAt ?? closedAt: resolvedAt is only set on tickets resolved
 * before the RESOLVED status was removed, so closedAt is the fallback for every other ticket.
 */
async function loadClosedTickets(scope: Prisma.TicketWhereInput, window: PeriodWindow): Promise<ClosedTicket[]> {
  const rows = await prisma.ticket.findMany({
    where: { ...scope, status: 'CLOSED', closedAt: inWindow(window) },
    select: {
      createdAt: true,
      resolvedAt: true,
      closedAt: true,
      department: true,
      officeLocationId: true,
      categoryId: true,
      workOrderCategory: { select: { name: true } },
    },
  });
  return rows.map((t) => ({
    createdAt: t.createdAt,
    closedAt: t.closedAt!,
    hours: hoursBetween(t.createdAt, t.resolvedAt ?? t.closedAt!),
    department: t.department,
    categoryId: t.categoryId,
    categoryName: t.workOrderCategory?.name ?? 'Uncategorized',
    officeLocationId: t.officeLocationId,
  }));
}

const resolutionStats = (tickets: { hours: number }[]): ResolutionStats => {
  const hours = tickets.map((t) => t.hours);
  return { medianHours: median(hours), averageHours: average(hours), completedCount: hours.length };
};

async function locationNames(ids: (string | null)[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids.filter((id): id is string => id !== null))];
  if (unique.length === 0) return new Map();
  const rows = await prisma.officeLocation.findMany({ where: { id: { in: unique } }, select: { id: true, name: true } });
  return new Map(rows.map((l) => [l.id, l.name]));
}

// ---------------------------------------------------------------------------
// Overview
// ---------------------------------------------------------------------------

export async function getOverviewReport(query: ReportsQuery): Promise<ReportsOverviewDto> {
  const ctx = await buildContext(query, true);
  log.info('getOverviewReport', { range: ctx.period.range, locationId: ctx.locationId, department: ctx.department });

  const { period, now } = ctx;
  const scope = ticketScope(ctx);
  const activeWhere: Prisma.TicketWhereInput = { ...scope, status: { in: ACTIVE_STATUSES } };
  const sevenDaysAgo = new Date(now.getTime() - 7 * DAY_MS);
  const fourteenDaysAgo = new Date(now.getTime() - 14 * DAY_MS);

  const [
    statusGroups,
    band0to7,
    band8to14,
    unassigned,
    urgentOver7Days,
    schoolStatusGroups,
    schoolAgedGroups,
    openedRows,
    previousOpened,
    closedTickets,
    previousClosedTickets,
  ] = await Promise.all([
    prisma.ticket.groupBy({ by: ['status'], where: { ...scope, status: { in: BACKLOG_STATUSES } }, _count: { _all: true } }),
    prisma.ticket.count({ where: { ...activeWhere, createdAt: { gte: sevenDaysAgo } } }),
    prisma.ticket.count({ where: { ...activeWhere, createdAt: { gte: fourteenDaysAgo, lt: sevenDaysAgo } } }),
    prisma.ticket.count({ where: { ...activeWhere, assignedToId: null } }),
    prisma.ticket.count({ where: { ...activeWhere, priority: 'URGENT', createdAt: { lt: sevenDaysAgo } } }),
    prisma.ticket.groupBy({
      by: ['officeLocationId', 'status'],
      where: { ...scope, status: { in: BACKLOG_STATUSES } },
      _count: { _all: true },
    }),
    prisma.ticket.groupBy({
      by: ['officeLocationId'],
      where: { ...activeWhere, createdAt: { lt: fourteenDaysAgo } },
      _count: { _all: true },
    }),
    prisma.ticket.findMany({ where: { ...scope, createdAt: inWindow(period) }, select: { createdAt: true } }),
    prisma.ticket.count({ where: { ...scope, createdAt: inWindow(period.previous) } }),
    loadClosedTickets(scope, period),
    loadClosedTickets(scope, period.previous),
  ]);

  // ---- Backlog (right now) ----
  const statusCount = (status: TicketStatus) => statusGroups.find((g) => g.status === status)?._count._all ?? 0;
  const open = statusCount('OPEN');
  const inProgress = statusCount('IN_PROGRESS');
  const onHold = statusCount('ON_HOLD');
  const agedOver14Days = schoolAgedGroups.reduce((sum, g) => sum + g._count._all, 0);
  const ageBands: BacklogAgeBand[] = [
    { key: '0-7d', label: '0–7 days', count: band0to7 },
    { key: '8-14d', label: '8–14 days', count: band8to14 },
    { key: '15+d', label: '15+ days', count: agedOver14Days },
  ];

  // ---- Weekly opened vs closed ----
  const buckets = weeklyBuckets(period.startYmd, period.endYmd);
  const bucketIndex = new Map(buckets.map((b, i) => [b.weekStart, i]));
  const weekly = buckets.map((b) => ({ weekStart: b.weekStart, label: b.label, opened: 0, closed: 0 }));
  for (const row of openedRows) {
    const i = bucketIndex.get(weekStartOf(row.createdAt));
    if (i !== undefined) weekly[i].opened++;
  }
  for (const ticket of closedTickets) {
    const i = bucketIndex.get(weekStartOf(ticket.closedAt));
    if (i !== undefined) weekly[i].closed++;
  }

  // ---- Schools ----
  type SchoolAcc = { active: number; longTerm: number; aged: number; closedHours: number[] };
  const schools = new Map<string, SchoolAcc>();
  const school = (id: string | null): SchoolAcc => {
    const key = id ?? 'none';
    let acc = schools.get(key);
    if (!acc) schools.set(key, (acc = { active: 0, longTerm: 0, aged: 0, closedHours: [] }));
    return acc;
  };
  for (const g of schoolStatusGroups) {
    if (g.status === 'LONG_TERM') school(g.officeLocationId).longTerm += g._count._all;
    else school(g.officeLocationId).active += g._count._all;
  }
  for (const g of schoolAgedGroups) school(g.officeLocationId).aged += g._count._all;
  for (const t of closedTickets) school(t.officeLocationId).closedHours.push(t.hours);

  const names = await locationNames([...schools.keys()].map((k) => (k === 'none' ? null : k)));
  const schoolRows: SchoolWorkOrderRow[] = [...schools.entries()]
    .map(([key, acc]) => ({
      locationId: key === 'none' ? null : key,
      name: key === 'none' ? 'No school assigned' : (names.get(key) ?? 'Unknown location'),
      active: acc.active,
      longTerm: acc.longTerm,
      agedOver14Days: acc.aged,
      closed: acc.closedHours.length,
      medianHours: median(acc.closedHours),
      averageHours: average(acc.closedHours),
    }))
    .sort((a, b) => b.active - a.active || b.closed - a.closed || a.name.localeCompare(b.name));

  const previousStats = resolutionStats(previousClosedTickets);

  return {
    ...metaOf(ctx),
    backlog: {
      active: open + inProgress + onHold,
      open,
      inProgress,
      onHold,
      longTerm: statusCount('LONG_TERM'),
      agedOver14Days,
      unassigned,
      urgentOver7Days,
      ageBands,
    },
    activity: {
      opened: openedRows.length,
      closed: closedTickets.length,
      previousOpened,
      previousClosed: previousClosedTickets.length,
      weekly,
    },
    resolution: {
      ...resolutionStats(closedTickets),
      previousMedianHours: previousStats.medianHours,
      previousCompletedCount: previousStats.completedCount,
    },
    schools: schoolRows,
  };
}

// ---------------------------------------------------------------------------
// Work Orders tab
// ---------------------------------------------------------------------------

function turnaroundRows(
  tickets: ClosedTicket[],
  keyOf: (t: ClosedTicket) => string,
  labelOf: (t: ClosedTicket) => string,
): TurnaroundRow[] {
  const groups = new Map<string, { label: string; hours: number[] }>();
  for (const t of tickets) {
    const key = keyOf(t);
    const group = groups.get(key) ?? { label: labelOf(t), hours: [] };
    group.hours.push(t.hours);
    groups.set(key, group);
  }
  return [...groups.entries()]
    .map(([key, g]) => ({
      key,
      label: g.label,
      closed: g.hours.length,
      medianHours: median(g.hours),
      averageHours: average(g.hours),
    }))
    .sort((a, b) => b.closed - a.closed || a.label.localeCompare(b.label));
}

export async function getWorkOrdersReport(query: ReportsQuery): Promise<WorkOrdersReportDto> {
  const ctx = await buildContext(query, true);
  log.info('getWorkOrdersReport', { range: ctx.period.range, locationId: ctx.locationId, department: ctx.department });

  const scope = ticketScope(ctx);
  const activeWhere: Prisma.TicketWhereInput = { ...scope, status: { in: ACTIVE_STATUSES } };

  const [priorityGroups, assigneeGroups, closedTickets] = await Promise.all([
    prisma.ticket.groupBy({ by: ['priority'], where: activeWhere, _count: { _all: true } }),
    prisma.ticket.groupBy({ by: ['assignedToId'], where: activeWhere, _count: { _all: true } }),
    loadClosedTickets(scope, ctx.period),
  ]);

  const activeByPriority: PriorityCountRow[] = PRIORITY_ORDER.map((priority) => ({
    priority,
    count: priorityGroups.find((g) => g.priority === priority)?._count._all ?? 0,
  }));

  const assigneeIds = assigneeGroups.map((g) => g.assignedToId).filter((id): id is string => id !== null);
  const users = assigneeIds.length
    ? await prisma.user.findMany({ where: { id: { in: assigneeIds } }, select: { id: true, firstName: true, lastName: true } })
    : [];
  const userNames = new Map(users.map((u) => [u.id, `${u.firstName} ${u.lastName}`.trim()]));
  const assigneeWorkload: AssigneeWorkloadRow[] = assigneeGroups
    .map((g) => ({
      assignedToId: g.assignedToId,
      name: g.assignedToId === null ? 'Unassigned' : (userNames.get(g.assignedToId) ?? 'Unknown user'),
      active: g._count._all,
    }))
    .sort((a, b) => b.active - a.active || a.name.localeCompare(b.name));

  return {
    ...metaOf(ctx),
    resolution: resolutionStats(closedTickets),
    activeByPriority,
    assigneeWorkload,
    turnaroundByCategory: turnaroundRows(
      closedTickets,
      (t) => t.categoryId ?? 'uncategorized',
      (t) => t.categoryName,
    ),
    turnaroundByDepartment: turnaroundRows(
      closedTickets,
      (t) => t.department,
      (t) => DEPARTMENT_LABELS[t.department] ?? t.department,
    ),
  };
}

// ---------------------------------------------------------------------------
// Device Incidents tab
// ---------------------------------------------------------------------------

/**
 * An incident's school is where the device was checked out (assignment.locationId); only when
 * that is unknown does it fall back to the device's own location.
 */
const incidentLocationWhere = (locationId: string | null): Prisma.DamageIncidentWhereInput =>
  locationId
    ? {
        OR: [
          { assignment: { locationId } },
          {
            AND: [
              { OR: [{ assignmentId: null }, { assignment: { locationId: null } }] },
              { equipment: { officeLocationId: locationId } },
            ],
          },
        ],
      }
    : {};

const countRows = (counts: Map<string, number>, order: string[]): IncidentCountRow[] => {
  const known = order.filter((key) => counts.has(key)).map((key) => ({ key, count: counts.get(key)! }));
  const other = [...counts.entries()]
    .filter(([key]) => !order.includes(key))
    .map(([key, count]) => ({ key, count }))
    .sort((a, b) => b.count - a.count);
  return [...known, ...other];
};

export async function getDeviceIncidentsReport(query: ReportsQuery): Promise<DeviceIncidentsReportDto> {
  // The department filter is a work-order filter; device incidents aren't split by department.
  const ctx = await buildContext(query, false);
  log.info('getDeviceIncidentsReport', { range: ctx.period.range, locationId: ctx.locationId });

  const { period } = ctx;
  const locationWhere = incidentLocationWhere(ctx.locationId);

  const [incidents, previousTotal] = await Promise.all([
    prisma.damageIncident.findMany({
      where: { ...locationWhere, reportedAt: inWindow(period) },
      select: {
        status: true,
        severity: true,
        estimatedCost: true,
        reportedAt: true,
        resolvedAt: true,
        equipmentId: true,
        equipment: { select: { assetTag: true, name: true, officeLocationId: true } },
        assignment: { select: { locationId: true } },
      },
    }),
    prisma.damageIncident.count({ where: { ...locationWhere, reportedAt: inWindow(period.previous) } }),
  ]);

  // ---- Weekly trend ----
  const buckets = weeklyBuckets(period.startYmd, period.endYmd);
  const bucketIndex = new Map(buckets.map((b, i) => [b.weekStart, i]));
  const weekly = buckets.map((b) => ({ weekStart: b.weekStart, label: b.label, count: 0 }));

  // ---- Walk the incidents once ----
  const severity = new Map<string, number>();
  const status = new Map<string, number>();
  const resolutionHours: number[] = [];
  const costs: number[] = [];
  type SchoolAcc = { incidents: number; resolutionHours: number[]; costs: number[] };
  const schools = new Map<string, SchoolAcc>();
  const equipment = new Map<string, RepeatEquipmentRow>();

  for (const incident of incidents) {
    const i = bucketIndex.get(weekStartOf(incident.reportedAt));
    if (i !== undefined) weekly[i].count++;

    severity.set(incident.severity, (severity.get(incident.severity) ?? 0) + 1);
    status.set(incident.status, (status.get(incident.status) ?? 0) + 1);

    const hours = incident.resolvedAt ? hoursBetween(incident.reportedAt, incident.resolvedAt) : null;
    const cost = incident.estimatedCost === null ? null : Number(incident.estimatedCost);
    if (hours !== null) resolutionHours.push(hours);
    if (cost !== null) costs.push(cost);

    const schoolId = incident.assignment?.locationId ?? incident.equipment?.officeLocationId ?? null;
    const key = schoolId ?? 'none';
    const acc = schools.get(key) ?? { incidents: 0, resolutionHours: [], costs: [] };
    acc.incidents++;
    if (hours !== null) acc.resolutionHours.push(hours);
    if (cost !== null) acc.costs.push(cost);
    schools.set(key, acc);

    if (incident.equipmentId && incident.equipment) {
      const row = equipment.get(incident.equipmentId) ?? {
        equipmentId: incident.equipmentId,
        assetTag: incident.equipment.assetTag,
        name: incident.equipment.name,
        incidentCount: 0,
      };
      row.incidentCount++;
      equipment.set(incident.equipmentId, row);
    }
  }

  const names = await locationNames([...schools.keys()].map((k) => (k === 'none' ? null : k)));
  const bySchool: IncidentSchoolRow[] = [...schools.entries()]
    .map(([key, acc]) => ({
      schoolId: key === 'none' ? null : key,
      name: key === 'none' ? 'No school assigned' : (names.get(key) ?? 'Unknown location'),
      incidents: acc.incidents,
      resolvedCount: acc.resolutionHours.length,
      medianHours: median(acc.resolutionHours),
      knownCostCount: acc.costs.length,
      averageKnownCost: average(acc.costs),
    }))
    .sort((a, b) => b.incidents - a.incidents || a.name.localeCompare(b.name));

  return {
    ...metaOf(ctx),
    total: incidents.length,
    previousTotal,
    weekly,
    severity: countRows(severity, SEVERITY_ORDER),
    status: countRows(status, INCIDENT_STATUS_ORDER),
    resolution: {
      medianHours: median(resolutionHours),
      averageHours: average(resolutionHours),
      resolvedCount: resolutionHours.length,
    },
    cost: {
      knownCount: costs.length,
      unknownCount: incidents.length - costs.length,
      totalKnown: costs.reduce((sum, c) => sum + c, 0),
      averageKnown: average(costs),
    },
    bySchool,
    repeatEquipment: [...equipment.values()]
      .filter((row) => row.incidentCount > 1)
      .sort((a, b) => b.incidentCount - a.incidentCount || a.assetTag.localeCompare(b.assetTag))
      .slice(0, 10),
  };
}
