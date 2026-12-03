/**
 * Reports page integration tests (GET /api/reports/overview, /work-orders, /device-incidents).
 *
 * Every report scopes to a fresh school (locationId), so rows from other tests can't change
 * the numbers. Dates are relative to "today" in the district time zone and use times near
 * noon, so the cases don't depend on when the suite runs.
 *
 * Fixture, with P = [today-20 .. today-10] and the previous period [today-31 .. today-21]
 * (T = Technology, M = Maintenance, all at school L):
 *   A  T OPEN        LOW     created 11:30 pm local on today-10 (the LAST evening of P), unassigned
 *   B  T CLOSED      LOW     created today-25, closed today-12      (13 days = 312 h)
 *   C  T CLOSED      LOW     created today-15, closed today-14      (24 h)
 *   K  T CLOSED      LOW     created today-19, closed today-18      (24 h)
 *   D  T OPEN        URGENT  created today-16, unassigned; carries a leftover closedAt inside P (as if it
 *                            had been closed and reopened): an open ticket must never count as closed
 *   E  T CLOSED      LOW     created today-30, closed today-22      (previous period; 192 h)
 *   F  T ON_HOLD     HIGH    created today-5, assigned to X
 *   G  T LONG_TERM   LOW     created today-40
 *   H  T IN_PROGRESS MEDIUM  created today-9, assigned to X
 *   I  M OPEN        LOW     created today-3, assigned to Y
 *   J  (a different school)  OPEN
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import crypto from 'crypto';
import app from '../app';
import {
  getTestPrisma,
  createTestUser,
  createTestLocation,
  cleanupTickets,
  cleanupUsers,
  cleanupLocations,
} from './helpers/db';
import { signTestAccessToken, makeTokenPayload } from './helpers/auth';
import { addDaysYmd, todayYmd, zonedStartOfDay } from '../utils/reportingPeriod';

describe('Reports', () => {
  const prisma = getTestPrisma();

  const staffGroup = process.env.ENTRA_ALL_STAFF_GROUP_ID ?? 'test-allstaff-group-id';
  const dosGroup = process.env.ENTRA_DIRECTOR_OF_SCHOOLS_GROUP_ID ?? 'test-dos-group-id';

  type TestUser = { id: string; entraId: string; email: string };
  let staff: TestUser;
  let admin: TestUser;
  let dos: TestUser;
  let userX: TestUser;
  let userY: TestUser;
  let tokenStaff: string;
  let tokenAdmin: string;
  let tokenDos: string;
  let schoolL: { id: string };
  let schoolOther: { id: string };
  const ticketIds: string[] = [];
  const equipmentIds: string[] = [];
  const assignmentIds: string[] = [];

  const uid = () => crypto.randomUUID().slice(0, 8);
  const today = todayYmd();
  const day = (offset: number) => addDaysYmd(today, offset);
  /** An instant on the calendar day `offset` days from today, at hh:mm local time. */
  const at = (offset: number, hour: number, minute = 0) =>
    new Date(zonedStartOfDay(day(offset)).getTime() + (hour * 60 + minute) * 60_000);

  /** `hours` after an instant. Durations are built this way (not from two local noons) so they stay exact across DST changes. */
  const plus = (date: Date, hours: number) => new Date(date.getTime() + hours * 3_600_000);

  /** The reporting period used by most cases: today-20 .. today-10 (11 days). */
  const P = { range: 'custom', startDate: day(-20), endDate: day(-10) };

  async function report(token: string | null, name: 'overview' | 'work-orders' | 'device-incidents', query: Record<string, string>) {
    const qs = new URLSearchParams(query).toString();
    const req = request(app).get(`/api/reports/${name}?${qs}`);
    return token ? req.set('Cookie', `access_token=${token}`) : req;
  }

  /** A successful report body for school L (plus any extra filters). */
  async function ok(name: 'overview' | 'work-orders' | 'device-incidents', query: Record<string, string> = P, extra: Record<string, string> = {}) {
    const res = await report(tokenAdmin, name, { ...query, locationId: schoolL.id, ...extra });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return res.body;
  }

  async function makeTicket(p: {
    status: 'OPEN' | 'IN_PROGRESS' | 'ON_HOLD' | 'LONG_TERM' | 'CLOSED';
    createdAt: Date;
    closedAt?: Date;
    priority?: 'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT';
    department?: 'TECHNOLOGY' | 'MAINTENANCE';
    assignedToId?: string;
    locationId?: string;
  }) {
    const t = await prisma.ticket.create({
      data: {
        ticketNumber: `TEST-RPT-${Date.now()}-${uid()}`,
        department: p.department ?? 'TECHNOLOGY',
        description: 'Reports test work order',
        priority: p.priority ?? 'LOW',
        status: p.status,
        fiscalYear: '2025-2026',
        reportedById: staff.id,
        officeLocationId: p.locationId ?? schoolL.id,
        assignedToId: p.assignedToId ?? null,
        createdAt: p.createdAt,
        closedAt: p.closedAt ?? null,
      },
      select: { id: true },
    });
    ticketIds.push(t.id);
    return t;
  }

  beforeAll(async () => {
    [staff, admin, dos, userX, userY] = await Promise.all([
      createTestUser({ cachedGroups: [staffGroup] }),
      createTestUser({ role: 'ADMIN', cachedGroups: [] }),
      createTestUser({ cachedGroups: [dosGroup] }),
      createTestUser({ cachedGroups: [staffGroup] }),
      createTestUser({ cachedGroups: [staffGroup] }),
    ]);
    tokenStaff = signTestAccessToken(makeTokenPayload(staff, { groups: [staffGroup] }));
    tokenAdmin = signTestAccessToken(makeTokenPayload(admin, { groups: [], roles: ['ADMIN'], role: 'ADMIN' }));
    tokenDos = signTestAccessToken(makeTokenPayload(dos, { groups: [dosGroup] }));
    schoolL = await createTestLocation();
    schoolOther = await createTestLocation();

    // 11:30 pm local on today-10 = 30 minutes before the start of the next day (not "start of day + 23.5 h",
    // which lands after midnight on a 23-hour spring-forward day)
    await makeTicket({ status: 'OPEN', createdAt: new Date(zonedStartOfDay(day(-9)).getTime() - 30 * 60_000) });          // A
    await makeTicket({ status: 'CLOSED', createdAt: at(-25, 12), closedAt: plus(at(-25, 12), 312) });                     // B
    await makeTicket({ status: 'CLOSED', createdAt: at(-15, 12), closedAt: plus(at(-15, 12), 24) });                      // C
    await makeTicket({ status: 'CLOSED', createdAt: at(-19, 12), closedAt: plus(at(-19, 12), 24) });                      // K
    await makeTicket({ status: 'OPEN', createdAt: at(-16, 12), priority: 'URGENT', closedAt: at(-14, 15) });              // D
    await makeTicket({ status: 'CLOSED', createdAt: at(-30, 12), closedAt: plus(at(-30, 12), 192) });                     // E
    await makeTicket({ status: 'ON_HOLD', createdAt: at(-5, 12), priority: 'HIGH', assignedToId: userX.id });             // F
    await makeTicket({ status: 'LONG_TERM', createdAt: at(-40, 12) });                                                    // G
    await makeTicket({ status: 'IN_PROGRESS', createdAt: at(-9, 12), priority: 'MEDIUM', assignedToId: userX.id });        // H
    await makeTicket({ status: 'OPEN', createdAt: at(-3, 12), department: 'MAINTENANCE', assignedToId: userY.id });       // I
    await makeTicket({ status: 'OPEN', createdAt: at(-12, 12), locationId: schoolOther.id });                             // J

    // ── Device incidents ────────────────────────────────────────────────────
    const equipment = async (name: string, locationId: string) => {
      const e = await prisma.equipment.create({
        data: { assetTag: `RPT-${name}-${uid()}`, name, officeLocationId: locationId },
        select: { id: true },
      });
      equipmentIds.push(e.id);
      return e.id;
    };
    const e1 = await equipment('E1', schoolL.id);
    const e2 = await equipment('E2', schoolOther.id); // device belongs to the other school...
    const e3 = await equipment('E3', schoolL.id);
    const e4 = await equipment('E4', schoolL.id);     // ...device belongs to L but is checked out at the other school
    const e5 = await equipment('E5', schoolL.id);     // ...device belongs to L, checked out with no location recorded

    const assignment = async (equipmentId: string, locationId: string | null) => {
      const a = await prisma.deviceAssignment.create({
        data: { equipmentId, userId: staff.id, assigneeType: 'student', checkoutBy: staff.id, checkoutCondition: 'good', locationId },
        select: { id: true },
      });
      assignmentIds.push(a.id);
      return a.id;
    };
    const assignedToL = await assignment(e2, schoolL.id);
    const assignedToOther = await assignment(e4, schoolOther.id);
    const assignedNowhere = await assignment(e5, null);

    const base = { reportedBy: staff.id, damageType: 'broken_screen', intent: 'accidental' as const };
    // In P at school L: I1 (minor, $100, resolved after 48 h), I2 (moderate, no estimate), I3 (severe, $300, location via checkout),
    // I6 (minor, no estimate: checkout has no location, so the device's own school L applies)
    await prisma.damageIncident.create({ data: { ...base, equipmentId: e1, severity: 'minor', status: 'resolved', estimatedCost: 100, reportedAt: at(-15, 12), resolvedAt: plus(at(-15, 12), 48) } });
    await prisma.damageIncident.create({ data: { ...base, equipmentId: e1, severity: 'moderate', reportedAt: at(-14, 12) } });
    await prisma.damageIncident.create({ data: { ...base, equipmentId: e2, assignmentId: assignedToL, severity: 'severe', estimatedCost: 300, reportedAt: at(-12, 12) } });
    await prisma.damageIncident.create({ data: { ...base, equipmentId: e5, assignmentId: assignedNowhere, severity: 'minor', reportedAt: at(-11, 12) } });
    // Previous period at L
    await prisma.damageIncident.create({ data: { ...base, equipmentId: e3, severity: 'minor', reportedAt: at(-25, 12) } });
    // In P, but the checkout location (the other school) wins over the device's own location
    await prisma.damageIncident.create({ data: { ...base, equipmentId: e4, assignmentId: assignedToOther, severity: 'minor', reportedAt: at(-13, 12) } });
  });

  afterAll(async () => {
    const userIds = [staff.id, admin.id, dos.id, userX.id, userY.id];
    await prisma.damageIncident.deleteMany({ where: { reportedBy: staff.id } });
    await prisma.deviceAssignment.deleteMany({ where: { id: { in: assignmentIds } } });
    await prisma.equipment.deleteMany({ where: { id: { in: equipmentIds } } });
    await cleanupTickets(ticketIds);
    await cleanupUsers(userIds);
    await cleanupLocations([schoolL.id, schoolOther.id]);
  });

  // ── Access ────────────────────────────────────────────────────────────────

  describe('access', () => {
    it.each(['overview', 'work-orders', 'device-incidents'] as const)('401 without a token: %s', async (name) => {
      expect((await report(null, name, { range: 'last30' })).status).toBe(401);
    });

    it.each(['overview', 'work-orders', 'device-incidents'] as const)('403 for a user without the Reports permission: %s', async (name) => {
      expect((await report(tokenStaff, name, { range: 'last30' })).status).toBe(403);
    });

    it('the Director of Schools and an admin can read reports', async () => {
      expect((await report(tokenDos, 'overview', { range: 'last30' })).status).toBe(200);
      expect((await report(tokenAdmin, 'overview', { range: 'last30' })).status).toBe(200);
    });
  });

  // ── Query validation ──────────────────────────────────────────────────────

  describe('query validation', () => {
    it.each([
      ['a custom range without dates', { range: 'custom' }],
      ['a custom range with only a start', { range: 'custom', startDate: '2026-12-01' }],
      ['an end date before the start date', { range: 'custom', startDate: '2026-12-05', endDate: '2026-12-01' }],
      ['an impossible date', { range: 'custom', startDate: '2026-13-45', endDate: '2026-12-01' }],
      ['a date with a time', { range: 'custom', startDate: '2026-12-01T00:00:00Z', endDate: '2026-12-02' }],
      ['a range longer than 400 days', { range: 'custom', startDate: '2024-01-01', endDate: '2026-12-01' }],
      ['a date in the year 9999', { range: 'custom', startDate: '9999-12-01', endDate: '9999-12-30' }],
      ['a date in the year 0050', { range: 'custom', startDate: '0050-01-01', endDate: '0050-01-30' }],
      ['an unknown range', { range: 'forever' }],
      ['a school id that is not a uuid', { range: 'last30', locationId: 'abc' }],
      ['an unknown department', { range: 'last30', department: 'FACILITIES' }],
    ])('400 for %s', async (_name, query) => {
      expect((await report(tokenAdmin, 'overview', query as Record<string, string>)).status).toBe(400);
    });

    it('404 for a school that does not exist', async () => {
      const res = await report(tokenAdmin, 'overview', { range: 'last30', locationId: crypto.randomUUID() });
      expect(res.status).toBe(404);
    });

    it('defaults to the last 30 days', async () => {
      const res = await report(tokenAdmin, 'overview', {});
      expect(res.status).toBe(200);
      expect(res.body.period.range).toBe('last30');
      const todayNow = todayYmd(); // read after the request, so a run that crosses midnight can't fail
      expect([todayNow, addDaysYmd(todayNow, -1)]).toContain(res.body.period.endDate);
      expect(res.body.period.startDate).toBe(addDaysYmd(res.body.period.endDate, -29));
    });
  });

  // ── Overview ──────────────────────────────────────────────────────────────

  describe('overview', () => {
    it('echoes the period, the comparison period and the filters', async () => {
      const body = await ok('overview');
      expect(body.period).toMatchObject({
        range: 'custom',
        startDate: day(-20),
        endDate: day(-10),
        isPartial: false,
        previous: { startDate: day(-31), endDate: day(-21) },
      });
      expect(body.filters).toMatchObject({ locationId: schoolL.id, department: null });
      expect(typeof body.filters.locationName).toBe('string');
      expect(typeof body.generatedAt).toBe('string');
    });

    it('counts the active backlog with ON_HOLD included and LONG_TERM reported separately', async () => {
      const { backlog } = await ok('overview');
      expect(backlog).toMatchObject({ active: 5, open: 3, inProgress: 1, onHold: 1, longTerm: 1 });
    });

    it('opened and closed in the period: the whole end day counts, and tickets from before the period closed in it count as closed', async () => {
      const { activity } = await ok('overview');
      // opened: A (11:30 pm on the last day), C, D, K   closed: B (created before P), C, K
      expect(activity.opened).toBe(4);
      expect(activity.closed).toBe(3);
    });

    it('a ticket created on the end evening disappears when the end date moves one day earlier', async () => {
      const { activity } = await ok('overview', { range: 'custom', startDate: day(-20), endDate: day(-11) });
      expect(activity.opened).toBe(3);
    });

    it('a ticket that is open again is not counted as closed, even with a leftover closing time', async () => {
      // D is OPEN but has a closedAt inside the period: it is active and only counts as opened
      const { backlog, activity } = await ok('overview');
      expect(backlog.active).toBe(5);
      expect(activity.closed).toBe(3);
    });

    it('compares with the equal-length period before it', async () => {
      const { activity, resolution } = await ok('overview');
      expect(activity.previousOpened).toBe(2);  // B (created today-25) and E (today-30)
      expect(activity.previousClosed).toBe(1);  // E
      expect(resolution.previousCompletedCount).toBe(1);
      expect(resolution.previousMedianHours).toBe(192);
    });

    it('median and average resolution differ for a skewed set, and are null (not 0) when nothing completed', async () => {
      const { resolution } = await ok('overview');
      expect(resolution).toMatchObject({ completedCount: 3, medianHours: 24, averageHours: 120 });

      const empty = await ok('overview', { range: 'custom', startDate: '2020-01-01', endDate: '2020-01-07' });
      expect(empty.activity).toMatchObject({ opened: 0, closed: 0, previousOpened: 0, previousClosed: 0 });
      expect(empty.resolution).toMatchObject({ completedCount: 0, medianHours: null, averageHours: null });
      expect(empty.resolution.previousMedianHours).toBeNull();
    });

    it('the weekly trend adds up to the card totals and uses Monday weeks', async () => {
      const { activity } = await ok('overview');
      const opened = activity.weekly.reduce((s: number, w: { opened: number }) => s + w.opened, 0);
      const closed = activity.weekly.reduce((s: number, w: { closed: number }) => s + w.closed, 0);
      expect(opened).toBe(activity.opened);
      expect(closed).toBe(activity.closed);
      for (const week of activity.weekly) {
        expect(new Date(`${week.weekStart}T00:00:00Z`).getUTCDay()).toBe(1);
        expect(typeof week.label).toBe('string');
      }
      expect(activity.weekly.length).toBeGreaterThanOrEqual(2);
    });

    it('the age bands are the current queue and add up to the active backlog', async () => {
      const { backlog } = await ok('overview');
      const byKey = Object.fromEntries(backlog.ageBands.map((b: { key: string; count: number }) => [b.key, b.count]));
      expect(byKey).toEqual({ '0-7d': 2, '8-14d': 2, '15+d': 1 });
      expect(backlog.ageBands.reduce((s: number, b: { count: number }) => s + b.count, 0)).toBe(backlog.active);
      expect(backlog.agedOver14Days).toBe(1);
    });

    it('aged, unassigned and urgent-over-7-days do not depend on the selected period', async () => {
      const old = await ok('overview', { range: 'custom', startDate: '2020-01-01', endDate: '2020-01-07' });
      expect(old.backlog).toMatchObject({ agedOver14Days: 1, unassigned: 2, urgentOver7Days: 1, active: 5 });
    });

    it('the school table matches the cards for the same filters', async () => {
      const { schools, backlog, activity, resolution } = await ok('overview');
      expect(schools).toHaveLength(1);
      expect(schools[0]).toMatchObject({
        locationId: schoolL.id,
        active: backlog.active,
        longTerm: backlog.longTerm,
        agedOver14Days: backlog.agedOver14Days,
        closed: activity.closed,
        medianHours: resolution.medianHours,
        averageHours: resolution.averageHours,
      });
    });

    it('the department filter narrows work orders', async () => {
      const { backlog } = await ok('overview', P, { department: 'MAINTENANCE' });
      expect(backlog.active).toBe(1);
      expect(backlog.longTerm).toBe(0);
    });

    it('without a school it covers every school, including the other one', async () => {
      const res = await report(tokenAdmin, 'overview', P);
      expect(res.status).toBe(200);
      const names: string[] = res.body.schools.map((s: { locationId: string }) => s.locationId);
      expect(names).toContain(schoolL.id);
      expect(names).toContain(schoolOther.id);
    });
  });

  // ── Work Orders tab ───────────────────────────────────────────────────────

  describe('work orders report', () => {
    it('active tickets by priority add up to the active backlog', async () => {
      const wo = await ok('work-orders');
      const overview = await ok('overview');
      const counts = Object.fromEntries(wo.activeByPriority.map((r: { priority: string; count: number }) => [r.priority, r.count]));
      expect(counts).toEqual({ URGENT: 1, HIGH: 1, MEDIUM: 1, LOW: 2 });
      expect(wo.activeByPriority.reduce((s: number, r: { count: number }) => s + r.count, 0)).toBe(overview.backlog.active);
    });

    it('workload by assignee includes an Unassigned row and adds up to the active backlog', async () => {
      const wo = await ok('work-orders');
      const rows = wo.assigneeWorkload as { assignedToId: string | null; active: number }[];
      expect(rows.find((r) => r.assignedToId === null)?.active).toBe(2);
      expect(rows.find((r) => r.assignedToId === userX.id)?.active).toBe(2);
      expect(rows.find((r) => r.assignedToId === userY.id)?.active).toBe(1);
      expect(rows.reduce((s, r) => s + r.active, 0)).toBe(5);
    });

    it('turnaround by category and department shows closed count, median and average', async () => {
      const wo = await ok('work-orders');
      expect(wo.resolution).toMatchObject({ completedCount: 3, medianHours: 24, averageHours: 120 });
      expect(wo.turnaroundByCategory).toEqual([
        { key: 'uncategorized', label: 'Uncategorized', closed: 3, medianHours: 24, averageHours: 120 },
      ]);
      expect(wo.turnaroundByDepartment).toEqual([
        { key: 'TECHNOLOGY', label: 'Technology', closed: 3, medianHours: 24, averageHours: 120 },
      ]);
    });

    it('a period with no completed tickets has empty turnaround, not zeros', async () => {
      const wo = await ok('work-orders', { range: 'custom', startDate: '2020-01-01', endDate: '2020-01-07' });
      expect(wo.turnaroundByCategory).toEqual([]);
      expect(wo.resolution.medianHours).toBeNull();
    });
  });

  // ── Device Incidents tab ──────────────────────────────────────────────────

  describe('device incidents report', () => {
    it('counts incidents reported in the period for the school, using the checkout location first', async () => {
      const inc = await ok('device-incidents');
      // I1, I2 (device at L), I3 (device at the other school, checked out at L), I6 (checkout without a location, device at L);
      // the incident whose device is checked out at the other school is not L's
      expect(inc.total).toBe(4);
      expect(inc.previousTotal).toBe(1);
      expect(inc.bySchool).toHaveLength(1);
      expect(inc.bySchool[0]).toMatchObject({ schoolId: schoolL.id, incidents: 4 });
    });

    it('the department filter does not apply to incidents', async () => {
      const inc = await ok('device-incidents', P, { department: 'MAINTENANCE' });
      expect(inc.total).toBe(4);
    });

    it('severity and status counts add up to the total', async () => {
      const inc = await ok('device-incidents');
      const sev = Object.fromEntries(inc.severity.map((r: { key: string; count: number }) => [r.key, r.count]));
      expect(sev).toMatchObject({ minor: 2, moderate: 1, severe: 1 });
      expect(inc.status.reduce((s: number, r: { count: number }) => s + r.count, 0)).toBe(inc.total);
      expect(inc.severity.reduce((s: number, r: { count: number }) => s + r.count, 0)).toBe(inc.total);
    });

    it('averages the cost over known estimates only and reports how many are known', async () => {
      const { cost, bySchool } = await ok('device-incidents');
      expect(cost).toEqual({ knownCount: 2, unknownCount: 2, totalKnown: 400, averageKnown: 200 });
      expect(bySchool[0]).toMatchObject({ knownCostCount: 2, averageKnownCost: 200 });
    });

    it('resolution time is for resolved incidents only', async () => {
      const { resolution, bySchool } = await ok('device-incidents');
      expect(resolution).toEqual({ medianHours: 48, averageHours: 48, resolvedCount: 1 });
      expect(bySchool[0]).toMatchObject({ resolvedCount: 1, medianHours: 48 });
    });

    it('lists devices with repeat incidents', async () => {
      const { repeatEquipment } = await ok('device-incidents');
      expect(repeatEquipment).toHaveLength(1);
      expect(repeatEquipment[0]).toMatchObject({ name: 'E1', incidentCount: 2 });
    });

    it('the weekly trend adds up to the total', async () => {
      const { weekly, total } = await ok('device-incidents');
      expect(weekly.reduce((s: number, w: { count: number }) => s + w.count, 0)).toBe(total);
    });

    it('an empty period has no cost average and no resolution time (never 0)', async () => {
      const inc = await ok('device-incidents', { range: 'custom', startDate: '2020-01-01', endDate: '2020-01-07' });
      expect(inc.total).toBe(0);
      expect(inc.cost).toEqual({ knownCount: 0, unknownCount: 0, totalKnown: 0, averageKnown: null });
      expect(inc.resolution.medianHours).toBeNull();
      expect(inc.bySchool).toEqual([]);
    });
  });
});
