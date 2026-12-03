/**
 * Dashboard integration tests.
 *
 * GET /api/dashboard/summary returns per-module numbers that must equal what the same
 * user sees in the real lists (same scope code), omits sections the caller can't access,
 * and never blanks the dashboard. GET/PUT/DELETE /api/dashboard/layout store each user's
 * card order and sizes privately.
 *
 * NOTE: it.each tables are built at collection time, before beforeAll runs, so rows only
 * use literals, never ids created in beforeAll.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import crypto from 'crypto';
import app from '../app';
import {
  getTestPrisma,
  createTestUser,
  createTestLocation,
  assignLocationSupervisor,
  cleanupTickets,
  cleanupUsers,
  cleanupLocations,
} from './helpers/db';
import { signTestAccessToken, makeTokenPayload, csrfPair } from './helpers/auth';

describe('Dashboard', () => {
  const prisma = getTestPrisma();

  const staffGroup = process.env.ENTRA_ALL_STAFF_GROUP_ID ?? 'test-allstaff-group-id';
  const principalGroup = process.env.ENTRA_PRINCIPALS_GROUP_ID ?? 'test-wo-level-3b-group-id';
  const countyGroup = process.env.ENTRA_COUNTY_WIDE_MAINTENANCE_GROUP_ID ?? 'test-wo-county-maint-group-id';
  const techGroup = process.env.ENTRA_TECH_ASSISTANTS_GROUP_ID ?? 'test-wo-level-5-group-id';

  type TestUser = { id: string; entraId: string; email: string };
  let staff: TestUser;
  let other: TestUser;
  let principal: TestUser;
  let county: TestUser;
  let tech: TestUser;
  let admin: TestUser;
  let nobody: TestUser;
  let tokenStaff: string;
  let tokenOther: string;
  let tokenPrincipal: string;
  let tokenCounty: string;
  let tokenTech: string;
  let tokenAdmin: string;
  let tokenNobody: string;
  let location: { id: string };
  let otherLocation: { id: string };
  const ticketIds: string[] = [];

  const uid = () => crypto.randomUUID().slice(0, 8);
  const daysAgo = (n: number) => new Date(Date.now() - n * 24 * 60 * 60 * 1000);

  function get(token: string | null, path: string) {
    const req = request(app).get(path);
    return token ? req.set('Cookie', `access_token=${token}`) : req;
  }

  function write(
    method: 'put' | 'delete',
    token: string,
    path: string,
    body?: unknown,
    withCsrf = true,
  ) {
    let req = request(app)[method](path).set('Cookie', `access_token=${token}`);
    if (withCsrf) {
      const { cookieStr, headerValue } = csrfPair();
      req = req.set('Cookie', `access_token=${token}; ${cookieStr}`).set('x-xsrf-token', headerValue);
    }
    return body === undefined ? req : req.send(body as object);
  }

  async function makeTicket(params: {
    reportedById: string;
    officeLocationId: string;
    status?: 'OPEN' | 'IN_PROGRESS' | 'ON_HOLD' | 'LONG_TERM' | 'CLOSED';
    priority?: 'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT';
    department?: 'TECHNOLOGY' | 'MAINTENANCE';
    assignedToId?: string;
    closedAt?: Date;
  }) {
    const t = await prisma.ticket.create({
      data: {
        ticketNumber: `TEST-DASH-${Date.now()}-${uid()}`,
        department: params.department ?? 'TECHNOLOGY',
        description: 'Dashboard test work order',
        priority: params.priority ?? 'LOW',
        status: params.status ?? 'OPEN',
        fiscalYear: '2025-2026',
        reportedById: params.reportedById,
        officeLocationId: params.officeLocationId,
        assignedToId: params.assignedToId ?? null,
        closedAt: params.closedAt ?? null,
      },
      select: { id: true },
    });
    ticketIds.push(t.id);
    return t;
  }

  async function makePo(requestorId: string, status: string, extra: Record<string, unknown> = {}) {
    return prisma.purchase_orders.create({
      data: { type: 'equipment', requestorId, status, description: 'Dashboard test PO', amount: 100, ...extra },
      select: { id: true },
    });
  }

  async function summary(token: string) {
    const res = await get(token, '/api/dashboard/summary');
    expect(res.status).toBe(200);
    return res.body as Record<string, any>;
  }

  /** Total rows the real list endpoints report for this caller. */
  async function listTotal(token: string, path: string): Promise<number> {
    const res = await get(token, path);
    expect(res.status).toBe(200);
    return res.body.total as number;
  }

  beforeAll(async () => {
    [staff, other, principal, county, tech, admin, nobody] = await Promise.all([
      createTestUser({ cachedGroups: [staffGroup] }),
      createTestUser({ cachedGroups: [staffGroup] }),
      createTestUser({ cachedGroups: [principalGroup] }),
      createTestUser({ cachedGroups: [countyGroup] }),
      createTestUser({ cachedGroups: [techGroup] }),
      createTestUser({ role: 'ADMIN', cachedGroups: [] }),
      createTestUser({ cachedGroups: [] }),
    ]);
    tokenStaff = signTestAccessToken(makeTokenPayload(staff, { groups: [staffGroup] }));
    tokenOther = signTestAccessToken(makeTokenPayload(other, { groups: [staffGroup] }));
    tokenPrincipal = signTestAccessToken(makeTokenPayload(principal, { groups: [principalGroup] }));
    tokenCounty = signTestAccessToken(makeTokenPayload(county, { groups: [countyGroup] }));
    tokenTech = signTestAccessToken(makeTokenPayload(tech, { groups: [techGroup] }));
    tokenAdmin = signTestAccessToken(makeTokenPayload(admin, { groups: [], roles: ['ADMIN'], role: 'ADMIN' }));
    tokenNobody = signTestAccessToken(makeTokenPayload(nobody, { groups: [] }));
    [location, otherLocation] = await Promise.all([createTestLocation(), createTestLocation()]);
    await assignLocationSupervisor(principal.id, location.id);
  });

  afterAll(async () => {
    await cleanupTickets(ticketIds);
    const userIds = [staff.id, other.id, principal.id, county.id, tech.id, admin.id, nobody.id];
    await prisma.purchase_orders.deleteMany({ where: { requestorId: { in: userIds } } });
    // dashboard_card_layouts and location_supervisors cascade with their user/location
    await cleanupUsers(userIds);
    await cleanupLocations([location.id, otherLocation.id]);
  });

  // ── Access ────────────────────────────────────────────────────────────────

  describe('access', () => {
    it.each([
      ['GET', '/api/dashboard/summary'],
      ['GET', '/api/dashboard/layout'],
    ])('401 without a token: %s %s', async (_m, path) => {
      const res = await get(null, path);
      expect(res.status).toBe(401);
    });

    it('PUT and DELETE /layout are refused without a CSRF token', async () => {
      const put = await write('put', tokenStaff, '/api/dashboard/layout', { cards: [{ id: 'todo', w: 1, h: 1 }] }, false);
      expect(put.status).toBe(403);
      const del = await write('delete', tokenStaff, '/api/dashboard/layout', undefined, false);
      expect(del.status).toBe(403);
    });

    it('a user with no groups still reaches the dashboard (no module gate is inherited)', async () => {
      const layout = await get(tokenNobody, '/api/dashboard/layout');
      expect(layout.status).toBe(200);
      const res = await get(tokenNobody, '/api/dashboard/summary');
      expect(res.status).toBe(200);
      expect(Object.keys(res.body)).toHaveLength(0);
    });
  });

  // ── Summary: which sections a caller gets ─────────────────────────────────

  describe('summary sections', () => {
    it('a standard user gets work orders and purchase orders only', async () => {
      const body = await summary(tokenStaff);
      expect(body.workOrders).toBeTruthy();
      expect(body.purchaseOrders).toBeTruthy();
      for (const key of ['inventory', 'users', 'supervisors', 'rooms', 'referenceData']) {
        expect(body[key]).toBeUndefined();
      }
    });

    it('a Tech Assistant gets inventory but not the admin-only sections', async () => {
      const body = await summary(tokenTech);
      expect(body.inventory).toBeTruthy();
      for (const key of ['users', 'supervisors', 'rooms', 'referenceData']) {
        expect(body[key]).toBeUndefined();
      }
    });

    it('an admin gets every section, and the numbers are consistent', async () => {
      const body = await summary(tokenAdmin);
      for (const key of ['workOrders', 'purchaseOrders', 'inventory', 'users', 'supervisors', 'rooms', 'referenceData']) {
        expect(body[key], key).toBeTruthy();
      }
      expect(body.inventory.active + body.inventory.disposed).toBe(body.inventory.total);
      expect(body.users.active).toBeGreaterThanOrEqual(1);
      expect(body.supervisors.withSupervisor + body.supervisors.withoutSupervisor).toBe(body.supervisors.locations);
    });
  });

  // ── Summary: work orders ──────────────────────────────────────────────────

  describe('work order numbers', () => {
    beforeAll(async () => {
      // staff: 3 open-ish (one assigned to them), 1 long-term, 1 recently closed, 1 closed long ago
      await makeTicket({ reportedById: staff.id, officeLocationId: location.id, status: 'OPEN', priority: 'HIGH', assignedToId: staff.id });
      await makeTicket({ reportedById: staff.id, officeLocationId: location.id, status: 'IN_PROGRESS' });
      await makeTicket({ reportedById: staff.id, officeLocationId: location.id, status: 'ON_HOLD' });
      await makeTicket({ reportedById: staff.id, officeLocationId: location.id, status: 'LONG_TERM' });
      await makeTicket({ reportedById: staff.id, officeLocationId: location.id, status: 'CLOSED', closedAt: daysAgo(5) });
      await makeTicket({ reportedById: staff.id, officeLocationId: location.id, status: 'CLOSED', closedAt: daysAgo(90) });
      // another user's ticket at the same location — must not leak into staff's numbers
      await makeTicket({ reportedById: other.id, officeLocationId: location.id, status: 'OPEN' });
    });

    it('counts only the caller\'s own work orders; LONG_TERM is its own number; closed means the last 30 days', async () => {
      const wo = (await summary(tokenStaff)).workOrders;
      expect(wo.open).toBe(3);
      expect(wo.inProgress).toBe(1);
      expect(wo.onHold).toBe(1);
      expect(wo.longTerm).toBe(1);
      expect(wo.closedLast30Days).toBe(1); // the 90-day-old closed ticket is excluded
      expect(wo.assignedToMe).toBe(1);
    });

    it('does not leak one user\'s tickets to another', async () => {
      const wo = (await summary(tokenOther)).workOrders;
      expect(wo.open).toBe(1);
      expect(wo.longTerm).toBe(0);
    });

    it('a level-3 supervisor also sees tickets at the location they supervise', async () => {
      const wo = (await summary(tokenPrincipal)).workOrders;
      // staff's 3 open + other's 1 open at the supervised location
      expect(wo.open).toBeGreaterThanOrEqual(4);
      expect(wo.longTerm).toBeGreaterThanOrEqual(1);
    });

    it('a county-wide maintenance worker counts MAINTENANCE tickets only', async () => {
      const before = (await summary(tokenCounty)).workOrders.open;
      await makeTicket({ reportedById: other.id, officeLocationId: otherLocation.id, status: 'OPEN', department: 'TECHNOLOGY' });
      expect((await summary(tokenCounty)).workOrders.open).toBe(before);
      await makeTicket({ reportedById: other.id, officeLocationId: otherLocation.id, status: 'OPEN', department: 'MAINTENANCE' });
      expect((await summary(tokenCounty)).workOrders.open).toBe(before + 1);
    });

    it('the priority breakdown adds up to the open number', async () => {
      const wo = (await summary(tokenStaff)).workOrders;
      const group = wo.details.find((g: { title: string }) => g.title === 'Open by priority');
      expect(group).toBeTruthy();
      const total = group.rows.reduce((sum: number, r: { value: number }) => sum + r.value, 0);
      expect(total).toBe(wo.open);
      const high = group.rows.find((r: { label: string }) => r.label === 'High');
      expect(high.value).toBe(1);
    });

    it.each([
      ['staff'],
      ['principal'],
      ['county'],
    ])('the work order numbers equal the real list totals for %s', async (who) => {
      const token = { staff: tokenStaff, principal: tokenPrincipal, county: tokenCounty }[who]!;
      const wo = (await summary(token)).workOrders;
      const t = (status: string) => listTotal(token, `/api/work-orders?status=${status}&limit=1`);
      const [open, progress, hold, longTerm] = await Promise.all([t('OPEN'), t('IN_PROGRESS'), t('ON_HOLD'), t('LONG_TERM')]);
      expect(wo.open).toBe(open + progress + hold);
      expect(wo.inProgress).toBe(progress);
      expect(wo.onHold).toBe(hold);
      expect(wo.longTerm).toBe(longTerm);
    });
  });

  // ── Summary: purchase orders ──────────────────────────────────────────────

  describe('purchase order numbers', () => {
    beforeAll(async () => {
      await makePo(staff.id, 'draft');
      await makePo(staff.id, 'draft');
      await makePo(staff.id, 'submitted', { submittedAt: new Date() });
      await makePo(staff.id, 'po_issued', { issuedAt: new Date() });
      await makePo(staff.id, 'denied');
      await makePo(other.id, 'draft'); // not staff's
    });

    it('counts the caller\'s own purchase orders by stage', async () => {
      const po = (await summary(tokenStaff)).purchaseOrders;
      expect(po.drafts).toBe(2);
      expect(po.inApproval).toBe(1);
      expect(po.issued).toBe(1);
      expect(po.denied).toBe(1);
      expect(po.inApprovalAmount).toBe(100);
    });

    it('is per caller', async () => {
      const po = (await summary(tokenOther)).purchaseOrders;
      expect(po.drafts).toBe(1);
      expect(po.issued).toBe(0);
    });

    it('recent activity agrees with the headline numbers', async () => {
      const po = (await summary(tokenStaff)).purchaseOrders;
      const group = po.details.find((g: { title: string }) => g.title === 'Recent activity');
      expect(group).toBeTruthy();
      const row = (label: string) => group.rows.find((r: { label: string }) => r.label === label);
      expect(row('Submitted (7 days)').value).toBe(1);
      expect(row('Issued (30 days)').value).toBe(1);
      expect(row('Value issued (30 days)')).toMatchObject({ value: 100, unit: 'usd' });
    });

    it.each([
      ['staff'],
      ['principal'],
    ])('the purchase order numbers equal the real list totals for %s', async (who) => {
      const token = { staff: tokenStaff, principal: tokenPrincipal }[who]!;
      const po = (await summary(token)).purchaseOrders;
      const t = (status: string) => listTotal(token, `/api/purchase-orders?status=${status}&limit=1`);
      const [drafts, submitted, supApproved, finApproved, dosApproved, issued, denied] = await Promise.all([
        t('draft'), t('submitted'), t('supervisor_approved'), t('finance_director_approved'), t('dos_approved'), t('po_issued'), t('denied'),
      ]);
      expect(po.drafts).toBe(drafts);
      expect(po.inApproval).toBe(submitted + supApproved + finApproved + dosApproved);
      expect(po.issued).toBe(issued);
      expect(po.denied).toBe(denied);
    });
  });

  // ── Layout ────────────────────────────────────────────────────────────────

  describe('layout', () => {
    const layoutA = {
      cards: [
        { id: 'workOrders', w: 2, h: 1 },
        { id: 'todo', w: 1, h: 3 },
        { id: 'fieldTrips', w: 1, h: 2 },
      ],
    };

    it('is empty until saved (meaning: use the default layout)', async () => {
      const res = await get(tokenStaff, '/api/dashboard/layout');
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ cards: [] });
    });

    it('saves in order, returns the saved layout, and a second save replaces the first', async () => {
      const put = await write('put', tokenStaff, '/api/dashboard/layout', layoutA);
      expect(put.status).toBe(200);
      expect(put.body).toEqual(layoutA);
      expect((await get(tokenStaff, '/api/dashboard/layout')).body).toEqual(layoutA);

      const layoutB = { cards: [{ id: 'inventory', w: 3, h: 1 }, { id: 'workOrders', w: 1, h: 1 }] };
      const second = await write('put', tokenStaff, '/api/dashboard/layout', layoutB);
      expect(second.status).toBe(200);
      expect((await get(tokenStaff, '/api/dashboard/layout')).body).toEqual(layoutB);
    });

    it('layouts are private per user', async () => {
      await write('put', tokenStaff, '/api/dashboard/layout', layoutA);
      expect((await get(tokenOther, '/api/dashboard/layout')).body).toEqual({ cards: [] });
    });

    it('DELETE resets to the default', async () => {
      await write('put', tokenStaff, '/api/dashboard/layout', layoutA);
      const del = await write('delete', tokenStaff, '/api/dashboard/layout');
      expect(del.status).toBe(200);
      expect(del.body).toEqual({ cards: [] });
      expect((await get(tokenStaff, '/api/dashboard/layout')).body).toEqual({ cards: [] });
    });

    it.each([
      ['an unknown card id', { cards: [{ id: 'bogus', w: 1, h: 1 }] }],
      ['a duplicate card', { cards: [{ id: 'todo', w: 1, h: 1 }, { id: 'todo', w: 2, h: 1 }] }],
      ['a width of 0', { cards: [{ id: 'todo', w: 0, h: 1 }] }],
      ['a width of 4', { cards: [{ id: 'todo', w: 4, h: 1 }] }],
      ['a height of 1.5', { cards: [{ id: 'todo', w: 1, h: 1.5 }] }],
      ['an extra field on a card', { cards: [{ id: 'todo', w: 1, h: 1, extra: true }] }],
      ['an extra top-level field', { cards: [{ id: 'todo', w: 1, h: 1 }], extra: true }],
      ['an empty list', { cards: [] }],
    ])('rejects %s', async (_name, body) => {
      const res = await write('put', tokenStaff, '/api/dashboard/layout', body);
      expect(res.status).toBe(400);
    });
  });
});
