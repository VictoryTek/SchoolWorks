import { prisma } from '../lib/prisma';
import { createLogger } from '../lib/logger';
import { NotFoundError } from '../utils/errors';
import { gradeLevelSortIndex } from '../constants/gradeLevel';
import { isDistrictWideDashboardViewer, isTechAssistant, isLibrarian } from '../utils/groupAuth';

const log = createLogger('CheckoutReportService');

export interface DashboardData {
  activeCheckoutsCount:    number;
  devicesInRepairCount:    number;
  devicesInRepairAvgDays:  number;
  damageIncidentsThisYear: { month: string; count: number }[];
  outstandingInvoiceTotal: string;
  topDamagedModels:        { modelName: string; brandName: string | null; incidentCount: number; deviceCount: number }[];
  /** Incidents that are not closed (workflowStep set and not CLOSED). */
  openIncidentsCount:        number;
  /** Open incidents that will be invoiced (not "Not User-Caused") and have no invoice yet. */
  incidentsAwaitingInvoice:  number;
  /** Invoices still owed: draft + sent + collections. */
  outstandingInvoiceCount:   number;
  /** Sent / in-collections invoices past their due date. */
  overdueInvoiceCount:       number;
  /** Devices returned in the last 30 days. */
  recentReturnsCount:        number;
  /** Mean days sent-for-repair → returned for repairs completed this academic year; null when none. */
  avgRepairTurnaroundDays:   number | null;
  damageByType:              { type: string; count: number }[];
  damageBySeverity:          { severity: string; count: number }[];
  /** Trailing 8 weeks, oldest first; weekStart is the local Monday as YYYY-MM-DD. */
  checkoutActivity:          { weekStart: string; checkedOut: number; returned: number }[];
  /** Invoices raised this academic year, split by status (decimal strings). */
  invoiceRecovery:           { billed: string; collected: string; outstanding: string; waived: string };
  scopeStatus:             'all' | 'scoped' | 'unresolved';
  scopedLocationNames:     string[];
}

// ---------------------------------------------------------------------------
// Date helpers (all local time — the server's calendar, like the rest of this file)
// ---------------------------------------------------------------------------

const ACTIVITY_WEEKS = 8;
const OUTSTANDING_INVOICE_STATUSES = ['draft', 'sent', 'collections'];
const OVERDUE_INVOICE_STATUSES     = ['sent', 'collections'];
const SEVERITY_ORDER               = ['minor', 'moderate', 'severe', 'total_loss'];

/** August 1 of the current academic year (Aug 1 → Jul 31). */
export function academicYearStart(now: Date = new Date()): Date {
  return new Date(
    now.getMonth() >= 7 ? now.getFullYear() : now.getFullYear() - 1,
    7, // August (0-indexed)
    1,
  );
}

function monthKey(year: number, monthIndex: number): string {
  return `${year}-${String(monthIndex + 1).padStart(2, '0')}`;
}

/** YYYY-MM-DD from the LOCAL date parts. toISOString() converts to UTC first, which shifts a
 *  local-midnight date onto the previous day under a positive UTC offset. */
function localDateKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Local Monday 00:00 of the week containing d. */
function weekStart(d: Date): Date {
  const daysSinceMonday = (d.getDay() + 6) % 7;
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - daysSinceMonday);
}

// ---------------------------------------------------------------------------
// resolveDashboardScope
// ---------------------------------------------------------------------------

export type DashboardScope =
  | { kind: 'all' }
  | { kind: 'scoped'; locationIds: string[] }; // empty array => unresolved school, zero-state

/**
 * Server-derived (never client-supplied) location scope for the Device Management Dashboard.
 * Admin/DOS/Asst DOS see everything; Tech Assistants are scoped to every school they supervise
 * (LocationSupervisor rows); Librarians are scoped to their single Entra-synced officeLocation.
 */
export async function resolveDashboardScope(userId: string, groups: string[]): Promise<DashboardScope> {
  if (isDistrictWideDashboardViewer(groups)) return { kind: 'all' };

  if (isTechAssistant(groups)) {
    const rows = await prisma.locationSupervisor.findMany({
      where: { userId, supervisorType: 'TECHNOLOGY_ASSISTANT' },
      select: { locationId: true },
    });
    return { kind: 'scoped', locationIds: rows.map(r => r.locationId) };
  }

  if (isLibrarian(groups)) {
    const user = await prisma.user.findUnique({ where: { id: userId }, select: { officeLocation: true } });
    if (!user?.officeLocation) return { kind: 'scoped', locationIds: [] };
    const location = await prisma.officeLocation.findFirst({
      where: { name: { equals: user.officeLocation, mode: 'insensitive' }, isActive: true },
      select: { id: true },
    });
    return { kind: 'scoped', locationIds: location ? [location.id] : [] };
  }

  // Route is gated to exactly {Admin, DOS, Asst DOS, Tech Assistant, Librarian} — unreachable,
  // but fail closed (zero-state) rather than open if it ever is.
  return { kind: 'scoped', locationIds: [] };
}

const ZERO_DASHBOARD_DATA: DashboardData = {
  activeCheckoutsCount:    0,
  devicesInRepairCount:    0,
  devicesInRepairAvgDays:  0,
  damageIncidentsThisYear: [],
  outstandingInvoiceTotal: '0.00',
  topDamagedModels:        [],
  openIncidentsCount:       0,
  incidentsAwaitingInvoice: 0,
  outstandingInvoiceCount:  0,
  overdueInvoiceCount:      0,
  recentReturnsCount:       0,
  avgRepairTurnaroundDays:  null,
  damageByType:             [],
  damageBySeverity:         [],
  checkoutActivity:         [],
  invoiceRecovery:          { billed: '0.00', collected: '0.00', outstanding: '0.00', waived: '0.00' },
  scopeStatus:             'unresolved',
  scopedLocationNames:     [],
};

// ---------------------------------------------------------------------------
// getDashboard
// ---------------------------------------------------------------------------

export async function getDashboard(scope: DashboardScope): Promise<DashboardData> {
  log.info('getDashboard', { scope: scope.kind });

  if (scope.kind === 'scoped' && scope.locationIds.length === 0) {
    return ZERO_DASHBOARD_DATA;
  }

  const locationIds = scope.kind === 'scoped' ? scope.locationIds : undefined;
  const equipmentLocationFilter  = locationIds ? { equipment: { officeLocationId: { in: locationIds } } } : {};
  const invoiceLocationFilter    = locationIds ? { damageIncident: { equipment: { officeLocationId: { in: locationIds } } } } : {};
  const assignmentLocationFilter = locationIds ? { locationId: { in: locationIds } } : {};

  const now           = new Date();
  const ayStart       = academicYearStart(now);
  const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
  const firstActivityWeek = weekStart(
    new Date(now.getFullYear(), now.getMonth(), now.getDate() - (ACTIVITY_WEEKS - 1) * 7),
  );

  // Open = still in the workflow. The legacy incident `status` column is never advanced by the
  // wizard (workflowStep is the real lifecycle), so it only honours a manual resolve/waive.
  // The explicit not-null keeps pre-workflow rows out (Prisma's `not` already skips NULL).
  const openIncidentWhere = {
    AND:    [{ workflowStep: { not: null } }, { workflowStep: { not: 'CLOSED' } }],
    status: { notIn: ['resolved', 'waived'] },
    ...equipmentLocationFilter,
  };

  const [
    activeCheckoutsCount,
    devicesInRepairCount,
    activeRepairs,
    incidents,
    outstanding,
    openIncidentsCount,
    incidentsAwaitingInvoice,
    outstandingInvoiceCount,
    overdueInvoiceCount,
    recentReturnsCount,
    academicYearInvoices,
    completedRepairs,
    checkoutsInWindow,
    returnsInWindow,
    scopedLocationNames,
  ] = await Promise.all([
    // 1. Active checkouts count
    prisma.deviceAssignment.count({
      where: { returnedAt: null, ...assignmentLocationFilter },
    }),

    // 2. Devices in repair count
    prisma.repairTicket.count({
      where: { status: { in: ['sent_to_vendor'] }, ...equipmentLocationFilter },
    }),

    // 3. Active repairs for avg days
    prisma.repairTicket.findMany({
      where: { status: { in: ['sent_to_vendor'] }, sentForRepairAt: { not: null }, ...equipmentLocationFilter },
      select: { sentForRepairAt: true },
    }),

    // 4. Every damage incident this academic year — one narrow read feeding the monthly trend,
    //    type mix, severity mix and top-damaged-models panels.
    prisma.damageIncident.findMany({
      where: { reportedAt: { gte: ayStart }, ...equipmentLocationFilter },
      select: {
        reportedAt:  true,
        damageType:  true,
        severity:    true,
        equipmentId: true,
        equipment: {
          select: {
            modelId: true,
            models:  { select: { name: true } },
            brands:  { select: { name: true } },
          },
        },
      },
    }),

    // 5. Outstanding invoice total
    prisma.damageInvoice.aggregate({
      _sum: { amount: true },
      where: { status: { in: OUTSTANDING_INVOICE_STATUSES }, ...invoiceLocationFilter },
    }),

    // 6. Open incidents
    prisma.damageIncident.count({ where: openIncidentWhere }),

    // 7. Open incidents that will be invoiced and have no invoice yet. "Not User-Caused" incidents
    //    are never invoiced; intent is NULL on older rows, hence the explicit OR.
    prisma.damageIncident.count({
      where: {
        ...openIncidentWhere,
        invoices: { none: {} },
        OR: [{ intent: null }, { intent: { not: 'not_user_caused' } }],
      },
    }),

    // 8. Outstanding invoice count
    prisma.damageInvoice.count({
      where: { status: { in: OUTSTANDING_INVOICE_STATUSES }, ...invoiceLocationFilter },
    }),

    // 9. Overdue invoices (a draft has not been sent, so it cannot be overdue)
    prisma.damageInvoice.count({
      where: { status: { in: OVERDUE_INVOICE_STATUSES }, dueDate: { lt: now }, ...invoiceLocationFilter },
    }),

    // 10. Devices returned in the last 30 days
    prisma.deviceAssignment.count({
      where: { returnedAt: { gte: thirtyDaysAgo }, ...assignmentLocationFilter },
    }),

    // 11. Invoices raised this academic year (recovery breakdown)
    prisma.damageInvoice.findMany({
      where:  { createdAt: { gte: ayStart }, ...invoiceLocationFilter },
      select: { amount: true, status: true },
    }),

    // 12. Repairs completed this academic year (turnaround)
    prisma.repairTicket.findMany({
      where: {
        status: 'returned',
        returnedAt: { gte: ayStart },
        sentForRepairAt: { not: null },
        ...equipmentLocationFilter,
      },
      select: { sentForRepairAt: true, returnedAt: true },
    }),

    // 13-14. Checkout / return dates over the trailing weeks
    prisma.deviceAssignment.findMany({
      where:  { checkoutAt: { gte: firstActivityWeek }, ...assignmentLocationFilter },
      select: { checkoutAt: true },
    }),
    prisma.deviceAssignment.findMany({
      where:  { returnedAt: { gte: firstActivityWeek }, ...assignmentLocationFilter },
      select: { returnedAt: true },
    }),

    // 15. Names of the location(s) this dashboard is scoped to (for the frontend caption)
    locationIds
      ? prisma.officeLocation.findMany({ where: { id: { in: locationIds } }, select: { name: true } })
      : Promise.resolve([]),
  ]);

  const DAY_MS = 1000 * 60 * 60 * 24;

  // Avg days in repair (currently at the vendor)
  const devicesInRepairAvgDays =
    activeRepairs.length === 0
      ? 0
      : activeRepairs.reduce((sum, r) => sum + (now.getTime() - r.sentForRepairAt!.getTime()) / DAY_MS, 0) /
        activeRepairs.length;

  // Avg turnaround of repairs completed this academic year
  const avgRepairTurnaroundDays =
    completedRepairs.length === 0
      ? null
      : completedRepairs.reduce(
          (sum, r) => sum + (r.returnedAt!.getTime() - r.sentForRepairAt!.getTime()) / DAY_MS,
          0,
        ) / completedRepairs.length;

  // Monthly trend — all 12 academic-year months, so the chart keeps its shape year-round
  const monthCounts = new Map<string, number>();
  for (let i = 0; i < 12; i++) {
    // Date() rolls month indexes past 11 into the next year (Jan = the 6th bucket)
    const m = new Date(ayStart.getFullYear(), ayStart.getMonth() + i, 1);
    monthCounts.set(monthKey(m.getFullYear(), m.getMonth()), 0);
  }
  const typeCounts     = new Map<string, number>();
  const severityCounts = new Map<string, number>();
  const modelBuckets   = new Map<
    string,
    { modelName: string; brandName: string | null; incidentCount: number; devices: Set<string> }
  >();

  for (const inc of incidents) {
    const key = monthKey(inc.reportedAt.getFullYear(), inc.reportedAt.getMonth());
    if (monthCounts.has(key)) monthCounts.set(key, (monthCounts.get(key) ?? 0) + 1);

    typeCounts.set(inc.damageType, (typeCounts.get(inc.damageType) ?? 0) + 1);
    severityCounts.set(inc.severity, (severityCounts.get(inc.severity) ?? 0) + 1);

    // Top models: group by MODEL (not device). Device-less incidents (e.g. a missing charger) are
    // skipped here only — pooled together they would form a meaningless "Unknown" row that could
    // outrank real models. The same goes for devices with no model recorded.
    if (!inc.equipment || !inc.equipmentId) continue;
    const modelName = inc.equipment.models?.name;
    if (!modelName) continue;
    const brandName = inc.equipment.brands?.name ?? null;
    const bucketKey = inc.equipment.modelId ?? `${brandName ?? ''}|${modelName}`;
    const bucket = modelBuckets.get(bucketKey) ?? {
      modelName, brandName, incidentCount: 0, devices: new Set<string>(),
    };
    bucket.incidentCount++;
    bucket.devices.add(inc.equipmentId);
    modelBuckets.set(bucketKey, bucket);
  }

  const damageIncidentsThisYear = [...monthCounts.entries()].map(([month, count]) => ({ month, count }));
  const damageByType = [...typeCounts.entries()]
    .map(([type, count]) => ({ type, count }))
    .sort((a, b) => b.count - a.count || a.type.localeCompare(b.type));
  const damageBySeverity = [...severityCounts.entries()]
    .map(([severity, count]) => ({ severity, count }))
    .sort((a, b) => SEVERITY_ORDER.indexOf(a.severity) - SEVERITY_ORDER.indexOf(b.severity));
  const topDamagedModels = [...modelBuckets.values()]
    .sort((a, b) => b.incidentCount - a.incidentCount || a.modelName.localeCompare(b.modelName))
    .slice(0, 5)
    .map(b => ({
      modelName:     b.modelName,
      brandName:     b.brandName,
      incidentCount: b.incidentCount,
      deviceCount:   b.devices.size,
    }));

  // Outstanding invoice total
  const outstandingInvoiceTotal = (outstanding._sum.amount ?? 0).toString();

  // Invoice recovery — summed in whole cents so it never drifts
  const cents = { collected: 0, waived: 0, outstanding: 0 };
  for (const inv of academicYearInvoices) {
    const c = Math.round(parseFloat(inv.amount.toString()) * 100);
    if (inv.status === 'paid')        cents.collected   += c;
    else if (inv.status === 'waived') cents.waived      += c;
    else                              cents.outstanding += c; // draft / sent / collections
  }
  const fmt = (c: number) => (c / 100).toFixed(2);
  const invoiceRecovery = {
    billed:      fmt(cents.collected + cents.waived + cents.outstanding),
    collected:   fmt(cents.collected),
    outstanding: fmt(cents.outstanding),
    waived:      fmt(cents.waived),
  };

  // Checkout activity — one bucket per local week, oldest first
  const weeks = new Map<string, { checkedOut: number; returned: number }>();
  for (let i = 0; i < ACTIVITY_WEEKS; i++) {
    const start = new Date(
      firstActivityWeek.getFullYear(), firstActivityWeek.getMonth(), firstActivityWeek.getDate() + i * 7,
    );
    weeks.set(localDateKey(start), { checkedOut: 0, returned: 0 });
  }
  for (const a of checkoutsInWindow) {
    const bucket = weeks.get(localDateKey(weekStart(a.checkoutAt)));
    if (bucket) bucket.checkedOut++;
  }
  for (const a of returnsInWindow) {
    const bucket = weeks.get(localDateKey(weekStart(a.returnedAt!)));
    if (bucket) bucket.returned++;
  }
  const checkoutActivity = [...weeks.entries()].map(([weekStartKey, v]) => ({ weekStart: weekStartKey, ...v }));

  return {
    activeCheckoutsCount,
    devicesInRepairCount,
    devicesInRepairAvgDays,
    damageIncidentsThisYear,
    outstandingInvoiceTotal,
    topDamagedModels,
    openIncidentsCount,
    incidentsAwaitingInvoice,
    outstandingInvoiceCount,
    overdueInvoiceCount,
    recentReturnsCount,
    avgRepairTurnaroundDays,
    damageByType,
    damageBySeverity,
    checkoutActivity,
    invoiceRecovery,
    scopeStatus:         locationIds ? 'scoped' : 'all',
    scopedLocationNames: scopedLocationNames.map(l => l.name),
  };
}

// ---------------------------------------------------------------------------
// getActiveCheckoutsByCampus
// ---------------------------------------------------------------------------

export async function getActiveCheckoutsByCampus(
  locationId?: string,
  startDate?: Date,
  endDate?: Date,
  take = 500,
  skip = 0,
) {
  log.info('getActiveCheckoutsByCampus', { locationId, startDate, endDate, take, skip });

  // Default lower bound: last 90 days. Active checkouts (returnedAt: null) are
  // always included regardless of age so no in-progress checkout is ever hidden.
  const ninetyDaysAgo = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000);
  const effectiveStart = startDate ?? ninetyDaysAgo;

  const where = {
    ...(locationId ? { locationId } : {}),
    OR: [
      { returnedAt: null },
      {
        checkoutAt: {
          gte: effectiveStart,
          ...(endDate ? { lte: endDate } : {}),
        },
      },
    ],
  };

  const assignments = await prisma.deviceAssignment.findMany({
    where,
    include: {
      user:      { select: { id: true, firstName: true, lastName: true, email: true, officeLocation: true } },
      equipment: { select: { id: true, assetTag: true, name: true } },
      location:  { select: { id: true, name: true } },
    },
    orderBy: [{ location: { name: 'asc' } }, { checkoutAt: 'desc' }],
    take,
    skip,
  });

  // Group by OfficeLocation name (from the FK relation, not user.officeLocation)
  const grouped: Record<string, typeof assignments> = {};
  for (const a of assignments) {
    const loc = a.location?.name ?? 'Unknown';
    if (!grouped[loc]) grouped[loc] = [];
    grouped[loc].push(a);
  }

  return Object.entries(grouped).map(([loc, items]) => ({
    campus:     loc,
    locationId: items[0]?.location?.id ?? null,
    count:      items.length,
    items: items.map(a => ({
      ...a,
      status:       a.returnedAt ? ('Checked In' as const) : ('Checked Out' as const),
      locationId:   a.location?.id   ?? null,
      locationName: a.location?.name ?? null,
    })),
  }));
}

// ---------------------------------------------------------------------------
// getDamageSummary
// ---------------------------------------------------------------------------

export async function getDamageSummary(startDate?: string, endDate?: string) {
  log.info('getDamageSummary', { startDate, endDate });

  const where = {
    reportedAt: {
      ...(startDate ? { gte: new Date(startDate) } : {}),
      ...(endDate   ? { lte: new Date(endDate) }   : {}),
    },
  };

  const results = await prisma.damageIncident.groupBy({
    by:      ['damageType', 'severity'],
    _count:  { id: true },
    where,
    orderBy: { _count: { id: 'desc' } },
  });

  return results.map(r => ({
    damageType: r.damageType,
    severity:   r.severity,
    count:      r._count.id,
  }));
}

// ---------------------------------------------------------------------------
// getRepairCostsByVendor
// ---------------------------------------------------------------------------

export async function getRepairCostsByVendor(startDate?: string, endDate?: string) {
  log.info('getRepairCostsByVendor', { startDate, endDate });

  const where = {
    repairCost: { not: null },
    ...(startDate || endDate ? {
      sentForRepairAt: {
        ...(startDate ? { gte: new Date(startDate) } : {}),
        ...(endDate   ? { lte: new Date(endDate) }   : {}),
      },
    } : {}),
  };

  const tickets = await prisma.repairTicket.findMany({
    where,
    include: { vendor: { select: { id: true, name: true } } },
  });

  const map: Record<string, { vendorName: string; totalCost: number; ticketCount: number }> = {};
  for (const t of tickets) {
    const key  = t.vendor?.id ?? 'no_vendor';
    const name = t.vendor?.name ?? 'No Vendor';
    if (!map[key]) map[key] = { vendorName: name, totalCost: 0, ticketCount: 0 };
    map[key].totalCost  += parseFloat((t.repairCost ?? 0).toString());
    map[key].ticketCount++;
  }

  return Object.values(map).sort((a, b) => b.totalCost - a.totalCost);
}

// ---------------------------------------------------------------------------
// getInvoiceAging
// ---------------------------------------------------------------------------

export async function getInvoiceAging() {
  log.info('getInvoiceAging');

  const unpaid = await prisma.damageInvoice.findMany({
    where: { status: { notIn: ['paid', 'waived'] } },
    select: {
      id:             true,
      invoiceNumber:  true,
      amount:         true,
      dueDate:        true,
      status:         true,
      recipientEmail: true,
    },
  });

  const now3 = Date.now();
  const buckets = {
    current: [] as typeof unpaid,
    days30:  [] as typeof unpaid,
    days60:  [] as typeof unpaid,
    days90:  [] as typeof unpaid,
    over90:  [] as typeof unpaid,
  };

  for (const inv of unpaid) {
    const daysOverdue = Math.floor((now3 - inv.dueDate.getTime()) / (1000 * 60 * 60 * 24));
    if (daysOverdue <= 0)       buckets.current.push(inv);
    else if (daysOverdue <= 30) buckets.days30.push(inv);
    else if (daysOverdue <= 60) buckets.days60.push(inv);
    else if (daysOverdue <= 90) buckets.days90.push(inv);
    else                        buckets.over90.push(inv);
  }

  const toSummary = (items: typeof unpaid) => ({
    count: items.length,
    total: items.reduce((s, i) => s + parseFloat(i.amount.toString()), 0).toFixed(2),
    items: items.map(i => ({
      id:             i.id,
      invoiceNumber:  i.invoiceNumber,
      amount:         i.amount.toString(),
      dueDate:        i.dueDate.toISOString(),
      status:         i.status,
      recipientEmail: i.recipientEmail,
    })),
  });

  return {
    current: toSummary(buckets.current),
    days30:  toSummary(buckets.days30),
    days60:  toSummary(buckets.days60),
    days90:  toSummary(buckets.days90),
    over90:  toSummary(buckets.over90),
  };
}

// ---------------------------------------------------------------------------
// getUserDeviceHistory
// ---------------------------------------------------------------------------

export async function getUserDeviceHistory(userId: string) {
  log.info('getUserDeviceHistory', { userId });

  const [user, assignments] = await Promise.all([
    prisma.user.findUnique({
      where:  { id: userId },
      select: { id: true, firstName: true, lastName: true, email: true, jobTitle: true, officeLocation: true },
    }),
    prisma.deviceAssignment.findMany({
      where:   { userId },
      include: {
        equipment: {
          select: {
            id:      true,
            assetTag: true,
            name:    true,
            brands:  { select: { name: true } },
            models:  { select: { name: true } },
          },
        },
        damageIncidents: {
          select: {
            id:         true,
            damageType: true,
            severity:   true,
            status:     true,
            reportedAt: true,
          },
        },
      },
      orderBy: { checkoutAt: 'desc' },
    }),
  ]);

  if (!user) throw new NotFoundError('User not found');

  return { user, assignments };
}

// ---------------------------------------------------------------------------
// getDamageByGrade
// ---------------------------------------------------------------------------

export interface DamageByGradeItem {
  gradeLevel:    string | null;
  incidentCount: number;
}

export async function getDamageByGrade(scope: DashboardScope): Promise<DamageByGradeItem[]> {
  log.info('getDamageByGrade', { scope: scope.kind });

  if (scope.kind === 'scoped' && scope.locationIds.length === 0) {
    return [];
  }
  const locationIds = scope.kind === 'scoped' ? scope.locationIds : undefined;

  const incidents = await prisma.damageIncident.findMany({
    where: {
      reportedAt: { gte: academicYearStart() },
      user: { isNot: null },
      ...(locationIds ? { equipment: { officeLocationId: { in: locationIds } } } : {}),
    },
    select: {
      user: { select: { gradeLevel: true } },
    },
  });

  const counts: Record<string, number> = {};
  for (const inc of incidents) {
    const grade = inc.user?.gradeLevel ?? 'Unknown';
    counts[grade] = (counts[grade] ?? 0) + 1;
  }

  return Object.entries(counts)
    .map(([gradeLevel, incidentCount]) => ({ gradeLevel: gradeLevel === 'Unknown' ? null : gradeLevel, incidentCount }))
    .sort((a, b) => gradeLevelSortIndex(a.gradeLevel) - gradeLevelSortIndex(b.gradeLevel));
}

// ---------------------------------------------------------------------------
// getGradeLevelSummary
// ---------------------------------------------------------------------------

export interface GradeLevelSummaryItem {
  gradeLevel:              string | null;
  incidentCount:           number;
  totalRepairCost:         string;
  outstandingInvoiceTotal: string;
  avgCostPerIncident:      string;
}

export async function getGradeLevelSummary(
  startDate?: string,
  endDate?: string,
): Promise<GradeLevelSummaryItem[]> {
  log.info('getGradeLevelSummary', { count: 'aggregated' });

  const reportedAtFilter: Record<string, Date> = {};
  if (startDate) reportedAtFilter['gte'] = new Date(startDate);
  if (endDate)   reportedAtFilter['lte'] = new Date(endDate);

  const incidents = await prisma.damageIncident.findMany({
    where: {
      ...(Object.keys(reportedAtFilter).length ? { reportedAt: reportedAtFilter } : {}),
      user: { isNot: null },
      userId: { not: null },
    },
    select: {
      id:     true,
      userId: true,
      user:   { select: { gradeLevel: true } },
      repairTickets: {
        where:  { repairCost: { not: null } },
        select: { repairCost: true },
      },
      invoices: {
        select: { amount: true, status: true },
      },
    },
  });

  const map: Record<string, {
    incidentCount:           number;
    totalRepairCost:         number;
    outstandingInvoiceTotal: number;
  }> = {};

  for (const inc of incidents) {
    const grade = inc.user?.gradeLevel ?? 'Unknown';
    if (!map[grade]) {
      map[grade] = { incidentCount: 0, totalRepairCost: 0, outstandingInvoiceTotal: 0 };
    }
    map[grade].incidentCount++;

    for (const rt of inc.repairTickets) {
      map[grade].totalRepairCost += parseFloat((rt.repairCost ?? 0).toString());
    }

    for (const inv of inc.invoices) {
      if (['draft', 'sent', 'collections'].includes(inv.status)) {
        map[grade].outstandingInvoiceTotal += parseFloat(inv.amount.toString());
      }
    }
  }

  return Object.entries(map)
    .map(([gradeLevel, agg]) => ({
      gradeLevel: gradeLevel === 'Unknown' ? null : gradeLevel,
      incidentCount:           agg.incidentCount,
      totalRepairCost:         agg.totalRepairCost.toFixed(2),
      outstandingInvoiceTotal: agg.outstandingInvoiceTotal.toFixed(2),
      avgCostPerIncident:      agg.incidentCount > 0
        ? (agg.totalRepairCost / agg.incidentCount).toFixed(2)
        : '0.00',
    }))
    .sort((a, b) => gradeLevelSortIndex(a.gradeLevel) - gradeLevelSortIndex(b.gradeLevel));
}
