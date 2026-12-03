/**
 * Personal To-Do list integration tests.
 *
 * /api/todos is gated to the site admin and Tech Assistants (hasTodoAccess), and every
 * item is private to its owner (another user's item is a 404). Also covers the pure
 * helpers (sort order, linked-record terminal states) and the reminder job.
 *
 * NOTE: it.each tables are built at collection time, before beforeAll runs, so rows only
 * use literals, never ids created in beforeAll.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import app from '../app';
import {
  getTestPrisma,
  createTestUser,
  createTestLocation,
  createTestWorkOrder,
  cleanupTickets,
  cleanupUsers,
  cleanupLocations,
} from './helpers/db';
import { signTestAccessToken, makeTokenPayload, csrfPair } from './helpers/auth';
import {
  compareOpen,
  isLinkedRecordTerminal,
  todayInAppTz,
  collectReminderTargets,
  runTodoReminderJob,
} from '../services/todo.service';

describe('To-Do list', () => {
  const prisma = getTestPrisma();

  const techGroup = process.env.ENTRA_TECH_ASSISTANTS_GROUP_ID ?? 'test-wo-level-5-group-id';
  const staffGroup = process.env.ENTRA_ALL_STAFF_GROUP_ID ?? 'test-allstaff-group-id';

  type TestUser = { id: string; entraId: string; email: string };
  let techA: TestUser;
  let techB: TestUser;
  let techCap: TestUser; // dedicated to the 200-item cap tests
  let admin: TestUser;
  let staff: TestUser;
  let nobody: TestUser;
  let tokenA: string;
  let tokenB: string;
  let tokenCap: string;
  let tokenAdmin: string;
  let tokenStaff: string;
  let tokenNobody: string;
  let location: { id: string };
  const ticketIds: string[] = [];
  const extraUserIds: string[] = [];

  /** YYYY-MM-DD, `days` from today in the app timezone. */
  function dayOffset(days: number): string {
    const [y, m, d] = todayInAppTz().split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
  }

  async function api(
    method: 'get' | 'post' | 'patch' | 'delete',
    token: string | null,
    path: string,
    body?: Record<string, unknown>,
    withCsrf = true,
  ) {
    let req = request(app)[method](`/api/todos${path}`);
    if (token) req = req.set('Cookie', `access_token=${token}`);
    if (withCsrf) {
      const { cookieStr, headerValue } = csrfPair();
      req = req
        .set('Cookie', token ? `access_token=${token}; ${cookieStr}` : cookieStr)
        .set('x-xsrf-token', headerValue);
    }
    return body ? req.send(body) : req;
  }

  const idsOf = (res: { body: Array<{ id: string }> }) => res.body.map((i) => i.id);

  beforeAll(async () => {
    [techA, techB, techCap, admin, staff, nobody] = await Promise.all([
      createTestUser({ cachedGroups: [techGroup] }),
      createTestUser({ cachedGroups: [techGroup] }),
      createTestUser({ cachedGroups: [techGroup] }),
      createTestUser({ role: 'ADMIN', cachedGroups: [] }),
      createTestUser({ cachedGroups: [staffGroup] }),
      createTestUser({ cachedGroups: [] }),
    ]);
    tokenA = signTestAccessToken(makeTokenPayload(techA, { groups: [techGroup] }));
    tokenB = signTestAccessToken(makeTokenPayload(techB, { groups: [techGroup] }));
    tokenCap = signTestAccessToken(makeTokenPayload(techCap, { groups: [techGroup] }));
    tokenAdmin = signTestAccessToken(makeTokenPayload(admin, { groups: [], roles: ['ADMIN'], role: 'ADMIN' }));
    tokenStaff = signTestAccessToken(makeTokenPayload(staff, { groups: [staffGroup] }));
    tokenNobody = signTestAccessToken(makeTokenPayload(nobody, { groups: [] }));
    location = await createTestLocation();
  });

  afterAll(async () => {
    await cleanupTickets(ticketIds);
    // todo_items cascade with their user
    await cleanupUsers([techA.id, techB.id, techCap.id, admin.id, staff.id, nobody.id, ...extraUserIds]);
    await cleanupLocations([location.id]);
  });

  // ── Access ────────────────────────────────────────────────────────────────

  describe('access', () => {
    it('401 without a token', async () => {
      expect((await api('get', null, '', undefined, false)).status).toBe(401);
    });

    it('403 for a user who is neither a Tech Assistant nor an admin, on every route', async () => {
      const id = '00000000-0000-4000-8000-000000000001';
      for (const token of [tokenStaff, tokenNobody]) {
        expect((await api('get', token, '')).status).toBe(403);
        expect((await api('get', token, '/summary')).status).toBe(403);
        expect((await api('post', token, '', { title: 'x' })).status).toBe(403);
        expect((await api('patch', token, `/${id}`, { title: 'x' })).status).toBe(403);
        expect((await api('delete', token, `/${id}`)).status).toBe(403);
        expect((await api('delete', token, '/completed')).status).toBe(403);
      }
    });

    it('a Tech Assistant and the admin (role ADMIN, no groups) can use it', async () => {
      expect((await api('get', tokenA, '')).status).toBe(200);
      expect((await api('get', tokenAdmin, '')).status).toBe(200);
      expect((await api('get', tokenAdmin, '/summary')).status).toBe(200);
    });

    it('403 without a CSRF token on writes', async () => {
      const res = await api('post', tokenA, '', { title: 'No csrf' }, false);
      expect(res.status).toBe(403);
    });

    it('reports canUseTodo in /api/auth/me', async () => {
      const mine = (token: string) => request(app).get('/api/auth/me').set('Cookie', `access_token=${token}`);
      expect((await mine(tokenA)).body.user.canUseTodo).toBe(true);
      expect((await mine(tokenAdmin)).body.user.canUseTodo).toBe(true);
      expect((await mine(tokenStaff)).body.user.canUseTodo).toBe(false);
    });
  });

  // ── Validation ────────────────────────────────────────────────────────────

  describe('validation', () => {
    it.each([
      ['empty title',               { title: '   ' }],
      ['title over 200 characters', { title: 'x'.repeat(201) }],
      ['notes over 2000',           { title: 'x', notes: 'n'.repeat(2001) }],
      ['unknown color',             { title: 'x', color: 'mauve' }],
      ['unknown priority',          { title: 'x', priority: 'SOON' }],
      ['bad due date',              { title: 'x', dueDate: '2026-13-45' }],
      ['due date with a time',      { title: 'x', dueDate: '2026-05-01T10:00:00Z' }],
      ['snooze with an offset',     { title: 'x', snoozedUntil: '2026-05-01T10:00:00+05:00' }],
      ['non-uuid linkId',           { title: 'x', linkType: 'WORK_ORDER', linkId: 'not-a-uuid' }],
      ['linkType without linkId',   { title: 'x', linkType: 'WORK_ORDER' }],
      ['linkId without linkType',   { title: 'x', linkId: '00000000-0000-4000-8000-000000000002' }],
      ['unknown key',               { title: 'x', userId: '00000000-0000-4000-8000-000000000003' }],
    ])('rejects create with %s', async (_name, body) => {
      const res = await api('post', tokenA, '', body as Record<string, unknown>);
      expect(res.status).toBe(400);
    });

    it('rejects an empty update, link fields and unknown keys on update', async () => {
      const created = await api('post', tokenA, '', { title: 'Validate me' });
      const id = created.body.id;
      expect((await api('patch', tokenA, `/${id}`, {})).status).toBe(400);
      // Mixed bodies: a valid field next to a forbidden one. Only strict-object parsing refuses these
      // (the "at least one field" rule alone would let them through).
      expect((await api('patch', tokenA, `/${id}`, { title: 'ok', linkType: 'WORK_ORDER' })).status).toBe(400);
      expect((await api('patch', tokenA, `/${id}`, { title: 'ok', linkId: '00000000-0000-4000-8000-000000000004' })).status).toBe(400);
      expect((await api('patch', tokenA, `/${id}`, { title: 'ok', userId: techB.id })).status).toBe(400);
      const untouched = await prisma.todoItem.findUniqueOrThrow({ where: { id } });
      expect(untouched.title).toBe('Validate me');
      expect((await api('patch', tokenA, `/${id}`, { title: '' })).status).toBe(400);
      expect((await api('patch', tokenA, '/not-a-uuid', { title: 'x' })).status).toBe(400);
    });

    it('rejects a bad view', async () => {
      expect((await api('get', tokenA, '?view=everything')).status).toBe(400);
    });
  });

  // ── CRUD ──────────────────────────────────────────────────────────────────

  describe('create, update, delete', () => {
    it('creates with defaults', async () => {
      const res = await api('post', tokenA, '', { title: '  Order cables  ' });
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({
        title: 'Order cables', priority: 'MEDIUM', isPinned: false, color: null, notes: null,
        dueDate: null, snoozedUntil: null, completedAt: null, linkType: null, linkState: null,
      });
    });

    it('creates with every option and round-trips the due date as the same calendar date', async () => {
      const res = await api('post', tokenA, '', {
        title: 'Everything', notes: 'Some notes', priority: 'URGENT', color: 'teal', isPinned: true, dueDate: '2026-03-15',
      });
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({ notes: 'Some notes', priority: 'URGENT', color: 'teal', isPinned: true, dueDate: '2026-03-15' });

      const listed = await api('get', tokenA, '');
      expect(listed.body.find((i: { id: string }) => i.id === res.body.id).dueDate).toBe('2026-03-15');

      const moved = await api('patch', tokenA, `/${res.body.id}`, { dueDate: '2026-12-31' });
      expect(moved.body.dueDate).toBe('2026-12-31');
      const row = await prisma.todoItem.findUniqueOrThrow({ where: { id: res.body.id } });
      expect(row.dueDate?.toISOString().slice(0, 10)).toBe('2026-12-31');
    });

    it('updates fields, clears nullable ones, and deletes', async () => {
      const created = await api('post', tokenA, '', { title: 'Edit me', notes: 'old', color: 'red', dueDate: '2026-04-01' });
      const id = created.body.id;

      const updated = await api('patch', tokenA, `/${id}`, {
        title: 'Edited', notes: null, color: null, priority: 'HIGH', isPinned: true, dueDate: null,
      });
      expect(updated.status).toBe(200);
      expect(updated.body).toMatchObject({ title: 'Edited', notes: null, color: null, priority: 'HIGH', isPinned: true, dueDate: null });

      expect((await api('delete', tokenA, `/${id}`)).status).toBe(204);
      expect((await api('delete', tokenA, `/${id}`)).status).toBe(404);
      expect(idsOf(await api('get', tokenA, ''))).not.toContain(id);
    });
  });

  // ── Privacy ───────────────────────────────────────────────────────────────

  describe('privacy', () => {
    it("another user's item is a 404 for list, update and delete, and stays untouched", async () => {
      const created = await api('post', tokenA, '', { title: 'Private to A' });
      const id = created.body.id;

      expect(idsOf(await api('get', tokenB, ''))).not.toContain(id);
      expect((await api('patch', tokenB, `/${id}`, { title: 'Hijacked' })).status).toBe(404);
      expect((await api('delete', tokenB, `/${id}`)).status).toBe(404);

      const row = await prisma.todoItem.findUniqueOrThrow({ where: { id } });
      expect(row.title).toBe('Private to A');
      expect(row.userId).toBe(techA.id);
    });

    it('the owner always comes from the token: a userId in the body is refused', async () => {
      const res = await api('post', tokenA, '', { title: 'Sneaky', userId: techB.id });
      expect(res.status).toBe(400);
    });

    it('the same record can be on two users lists independently', async () => {
      const wo = await createTestWorkOrder({ reportedById: techA.id, officeLocationId: location.id });
      ticketIds.push(wo.id);
      const body = { title: 'Shared record', linkType: 'WORK_ORDER', linkId: wo.id, linkLabel: 'TEST-1' };

      const a = await api('post', tokenA, '', body);
      const b = await api('post', tokenB, '', body);

      expect(a.status).toBe(201);
      expect(b.status).toBe(201);
      expect(a.body.id).not.toBe(b.body.id);
    });
  });

  // ── Linked records ────────────────────────────────────────────────────────

  describe('linked records', () => {
    it('returns the existing open item instead of a duplicate, and creates a new one after completion', async () => {
      const wo = await createTestWorkOrder({ reportedById: techA.id, officeLocationId: location.id });
      ticketIds.push(wo.id);
      const body = { title: 'Follow up', linkType: 'WORK_ORDER', linkId: wo.id, linkLabel: 'TEST-2' };

      const first = await api('post', tokenA, '', body);
      const again = await api('post', tokenA, '', body);
      expect(first.status).toBe(201);
      expect(again.status).toBe(200);
      expect(again.body.id).toBe(first.body.id);

      await api('patch', tokenA, `/${first.body.id}`, { completed: true });
      const fresh = await api('post', tokenA, '', body);
      expect(fresh.status).toBe(201);
      expect(fresh.body.id).not.toBe(first.body.id);
    });

    it('an item that is snoozed still counts as open for the duplicate check', async () => {
      const wo = await createTestWorkOrder({ reportedById: techA.id, officeLocationId: location.id });
      ticketIds.push(wo.id);
      const snoozed = new Date(Date.now() + 3 * 3600_000).toISOString();
      const first = await api('post', tokenA, '', { title: 'Snoozed link', linkType: 'WORK_ORDER', linkId: wo.id, snoozedUntil: snoozed });
      const again = await api('post', tokenA, '', { title: 'Snoozed link', linkType: 'WORK_ORDER', linkId: wo.id });
      expect(again.status).toBe(200);
      expect(again.body.id).toBe(first.body.id);
    });

    it('flags the linked record open, then closed, then missing, without returning its content', async () => {
      const wo = await createTestWorkOrder({ reportedById: techA.id, officeLocationId: location.id });
      ticketIds.push(wo.id);
      const created = await api('post', tokenA, '', { title: 'Watch this', linkType: 'WORK_ORDER', linkId: wo.id, linkLabel: 'TEST-3' });
      const stateNow = async () =>
        (await api('get', tokenA, '')).body.find((i: { id: string }) => i.id === created.body.id).linkState;

      expect(created.body.linkState).toBe('open');
      expect(created.body.linkLabel).toBe('TEST-3');
      expect(JSON.stringify(created.body)).not.toContain('Test work order'); // the record's description

      await prisma.ticket.update({ where: { id: wo.id }, data: { status: 'CLOSED' } });
      expect(await stateNow()).toBe('closed');

      await cleanupTickets([wo.id]);
      expect(await stateNow()).toBe('missing');
    });

    it('knows each record type\'s terminal states', () => {
      expect(isLinkedRecordTerminal('WORK_ORDER', { status: 'CLOSED' })).toBe(true);
      expect(isLinkedRecordTerminal('WORK_ORDER', { status: 'ON_HOLD' })).toBe(false);
      expect(isLinkedRecordTerminal('PURCHASE_ORDER', { status: 'po_issued' })).toBe(true);
      expect(isLinkedRecordTerminal('PURCHASE_ORDER', { status: 'denied' })).toBe(true);
      expect(isLinkedRecordTerminal('PURCHASE_ORDER', { status: 'dos_approved' })).toBe(false);
      expect(isLinkedRecordTerminal('FIELD_TRIP', { status: 'APPROVED' })).toBe(true);
      expect(isLinkedRecordTerminal('FIELD_TRIP', { status: 'DENIED' })).toBe(true);
      expect(isLinkedRecordTerminal('FIELD_TRIP', { status: 'PENDING_SUPERVISOR' })).toBe(false);
      expect(isLinkedRecordTerminal('TRANSPORTATION_REQUEST', { status: 'APPROVED' })).toBe(true);
      expect(isLinkedRecordTerminal('TRANSPORTATION_REQUEST', { status: 'PENDING_SUPERVISOR_APPROVAL' })).toBe(false);
      expect(isLinkedRecordTerminal('INCIDENT', { status: 'reported', workflowStep: 'CLOSED' })).toBe(true);
      expect(isLinkedRecordTerminal('INCIDENT', { status: 'resolved', workflowStep: 'REPAIR' })).toBe(true);
      expect(isLinkedRecordTerminal('INCIDENT', { status: 'waived', workflowStep: null })).toBe(true);
      expect(isLinkedRecordTerminal('INCIDENT', { status: 'in_repair', workflowStep: 'REPAIR' })).toBe(false);
    });
  });

  // ── Sorting, snooze, completion, summary ──────────────────────────────────

  describe('open list behaviour', () => {
    it('orders pinned, then overdue, then priority, then due date, then newest', async () => {
      // A dedicated user so earlier tests' items do not interleave
      const solo = await createTestUser({ cachedGroups: [techGroup] });
      extraUserIds.push(solo.id);
      const token = signTestAccessToken(makeTokenPayload(solo, { groups: [techGroup] }));
      const make = async (title: string, extra: Record<string, unknown>) =>
        (await api('post', token, '', { title, ...extra })).body.id as string;

      const lowUndated   = await make('low undated', { priority: 'LOW' });
      const high         = await make('high due soon', { priority: 'HIGH', dueDate: dayOffset(3) });
      const urgent       = await make('urgent undated', { priority: 'URGENT' });
      const overdue      = await make('medium overdue', { priority: 'MEDIUM', dueDate: dayOffset(-2) });
      const pinned       = await make('pinned low', { priority: 'LOW', isPinned: true });

      const order = idsOf(await api('get', token, ''));
      expect(order).toEqual([pinned, overdue, urgent, high, lowUndated]);
    });

    it('breaks ties by earlier due date (undated last), then newest created', () => {
      const today = '2026-06-10';
      const base = { isPinned: false, priority: 'MEDIUM' as const };
      const early  = { ...base, dueDate: '2026-06-12', createdAt: new Date('2026-06-01') };
      const late   = { ...base, dueDate: '2026-06-20', createdAt: new Date('2026-06-02') };
      const none   = { ...base, dueDate: null, createdAt: new Date('2026-06-03') };
      const older  = { ...base, dueDate: null, createdAt: new Date('2026-05-01') };
      expect([none, late, early].sort((a, b) => compareOpen(a, b, today))).toEqual([early, late, none]);
      expect([older, none].sort((a, b) => compareOpen(a, b, today))).toEqual([none, older]);
    });

    it('snooze hides from Open and shows in Snoozed; waking brings it back; an elapsed snooze reappears by itself', async () => {
      const future = new Date(Date.now() + 3 * 3600_000).toISOString();
      const created = await api('post', tokenA, '', { title: 'Snooze me', snoozedUntil: future });
      const id = created.body.id;

      expect(idsOf(await api('get', tokenA, ''))).not.toContain(id);
      expect(idsOf(await api('get', tokenA, '?view=snoozed'))).toContain(id);

      const woke = await api('patch', tokenA, `/${id}`, { snoozedUntil: null });
      expect(woke.status).toBe(200);
      expect(idsOf(await api('get', tokenA, ''))).toContain(id);
      expect(idsOf(await api('get', tokenA, '?view=snoozed'))).not.toContain(id);

      const again = await api('post', tokenA, '', { title: 'Elapsed snooze', snoozedUntil: future });
      await prisma.todoItem.update({ where: { id: again.body.id }, data: { snoozedUntil: new Date(Date.now() - 60_000) } });
      expect(idsOf(await api('get', tokenA, ''))).toContain(again.body.id);
      expect(idsOf(await api('get', tokenA, '?view=snoozed'))).not.toContain(again.body.id);
    });

    it('completes and un-completes, newest completed first in Done', async () => {
      const a = (await api('post', tokenA, '', { title: 'Finish A' })).body.id;
      const b = (await api('post', tokenA, '', { title: 'Finish B' })).body.id;

      expect((await api('patch', tokenA, `/${a}`, { completed: true })).body.completedAt).not.toBeNull();
      await new Promise((r) => setTimeout(r, 10));
      await api('patch', tokenA, `/${b}`, { completed: true });

      expect(idsOf(await api('get', tokenA, ''))).not.toContain(a);
      const done = idsOf(await api('get', tokenA, '?view=done'));
      expect(done.indexOf(b)).toBeLessThan(done.indexOf(a));

      const back = await api('patch', tokenA, `/${a}`, { completed: false });
      expect(back.body.completedAt).toBeNull();
      expect(idsOf(await api('get', tokenA, ''))).toContain(a);
    });

    it('summary counts open, overdue, due today and snoozed (done and snoozed items are not open)', async () => {
      const solo = await createTestUser({ cachedGroups: [techGroup] });
      extraUserIds.push(solo.id);
      const token = signTestAccessToken(makeTokenPayload(solo, { groups: [techGroup] }));
      const future = new Date(Date.now() + 3 * 3600_000).toISOString();

      await api('post', token, '', { title: 'overdue', dueDate: dayOffset(-1) });
      await api('post', token, '', { title: 'due today', dueDate: dayOffset(0) });
      await api('post', token, '', { title: 'snoozed', dueDate: dayOffset(0), snoozedUntil: future });
      const done = await api('post', token, '', { title: 'done', dueDate: dayOffset(0) });
      await api('patch', token, `/${done.body.id}`, { completed: true });

      const summary = await api('get', token, '/summary');
      expect(summary.body).toEqual({ open: 2, overdue: 1, dueToday: 1, snoozed: 1 });
    });

    it('clears completed items only', async () => {
      const solo = await createTestUser({ cachedGroups: [techGroup] });
      extraUserIds.push(solo.id);
      const token = signTestAccessToken(makeTokenPayload(solo, { groups: [techGroup] }));
      const keep = (await api('post', token, '', { title: 'keep' })).body.id;
      const gone = (await api('post', token, '', { title: 'gone' })).body.id;
      await api('patch', token, `/${gone}`, { completed: true });

      const res = await api('delete', token, '/completed');
      expect(res.status).toBe(200);
      expect(res.body.deleted).toBe(1);
      expect(idsOf(await api('get', token, ''))).toContain(keep);
      expect(await prisma.todoItem.count({ where: { id: gone } })).toBe(0);
    });
  });

  // ── Limits ────────────────────────────────────────────────────────────────

  describe('limits', () => {
    it('stops at 200 open items (409 TODO_LIMIT_REACHED), including when un-completing; Done shows at most 100', async () => {
      await prisma.todoItem.createMany({
        data: Array.from({ length: 200 }, (_, i) => ({ userId: techCap.id, title: `Item ${i}` })),
      });

      const blocked = await api('post', tokenCap, '', { title: 'One too many' });
      expect(blocked.status).toBe(409);
      expect(blocked.body.error).toBe('TODO_LIMIT_REACHED');

      // Completing one frees a slot; un-completing it again while full is refused.
      const first = await prisma.todoItem.findFirstOrThrow({ where: { userId: techCap.id } });
      expect((await api('patch', tokenCap, `/${first.id}`, { completed: true })).status).toBe(200);
      const filled = await api('post', tokenCap, '', { title: 'Fills the slot' });
      expect(filled.status).toBe(201);
      const reopen = await api('patch', tokenCap, `/${first.id}`, { completed: false });
      expect(reopen.status).toBe(409);
      expect(reopen.body.error).toBe('TODO_LIMIT_REACHED');

      // Done view is capped at 100
      await prisma.todoItem.deleteMany({ where: { userId: techCap.id } });
      await prisma.todoItem.createMany({
        data: Array.from({ length: 105 }, (_, i) => ({ userId: techCap.id, title: `Done ${i}`, completedAt: new Date(Date.now() - i * 1000) })),
      });
      expect((await api('get', tokenCap, '?view=done')).body).toHaveLength(100);
    });
  });

  // ── Reminders ─────────────────────────────────────────────────────────────

  describe('reminders', () => {
    const NOW = new Date();
    const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3600_000);
    const dueDateValue = (days: number) => new Date(`${dayOffset(days)}T00:00:00.000Z`);

    let owner: TestUser; // eligible Tech Assistant
    let lapsed: TestUser; // staff only: no longer eligible
    let inactive: TestUser;
    let ownerToken: string;

    beforeAll(async () => {
      // Targets are collected across ALL users, so start from a clean table.
      await prisma.todoItem.deleteMany({});
      [owner, lapsed, inactive] = await Promise.all([
        createTestUser({ cachedGroups: [techGroup] }),
        createTestUser({ cachedGroups: [staffGroup] }),
        createTestUser({ cachedGroups: [techGroup], isActive: false }),
      ]);
      extraUserIds.push(owner.id, lapsed.id, inactive.id);
      ownerToken = signTestAccessToken(makeTokenPayload(owner, { groups: [techGroup] }));
    });

    const item = (userId: string, title: string, extra: Record<string, unknown> = {}) =>
      prisma.todoItem.create({ data: { userId, title, ...extra } as never });
    const targetFor = async (userId: string) => (await collectReminderTargets(NOW)).find((t) => t.userId === userId);

    it('includes due-today, overdue and resurfaced items, and leaves the rest out', async () => {
      const dueToday   = await item(owner.id, 'due today', { dueDate: dueDateValue(0) });
      const overdue    = await item(owner.id, 'overdue', { dueDate: dueDateValue(-3) });
      const resurfaced = await item(owner.id, 'snooze just ended', { snoozedUntil: hoursAgo(1) });
      const weekend    = await item(owner.id, 'snooze ended 47 hours ago', { snoozedUntil: hoursAgo(47) });
      const future     = await item(owner.id, 'due next week', { dueDate: dueDateValue(7) });
      const undated    = await item(owner.id, 'no date');
      const completed  = await item(owner.id, 'done', { dueDate: dueDateValue(0), completedAt: hoursAgo(2) });
      const snoozedNow = await item(owner.id, 'snoozed with a due date', { dueDate: dueDateValue(0), snoozedUntil: new Date(NOW.getTime() + 3600_000) });
      const recent     = await item(owner.id, 'reminded 2 hours ago', { dueDate: dueDateValue(0), remindedAt: hoursAgo(2) });
      const stale      = await item(owner.id, 'reminded 21 hours ago', { dueDate: dueDateValue(0), remindedAt: hoursAgo(21) });

      const target = await targetFor(owner.id);
      const ids = new Set(target?.items.map((i) => i.id));
      for (const included of [dueToday, overdue, resurfaced, weekend, stale]) expect(ids.has(included.id)).toBe(true);
      for (const excluded of [future, undated, completed, snoozedNow, recent]) expect(ids.has(excluded.id)).toBe(false);
    });

    it('skips inactive owners and owners who can no longer use the To-Do list', async () => {
      await item(lapsed.id, 'lapsed owner, due today', { dueDate: dueDateValue(0) });
      await item(inactive.id, 'inactive owner, due today', { dueDate: dueDateValue(0) });
      expect(await targetFor(lapsed.id)).toBeUndefined();
      expect(await targetFor(inactive.id)).toBeUndefined();
    });

    it('the job sends one digest, stamps remindedAt, clears an elapsed snooze, and purges old completed items', async () => {
      await prisma.todoItem.deleteMany({ where: { userId: owner.id } });
      const due = await item(owner.id, 'job: due today', { dueDate: dueDateValue(0) });
      const woke = await item(owner.id, 'job: snooze ended', { snoozedUntil: hoursAgo(5) });
      const oldDone = await item(owner.id, 'job: completed long ago', { completedAt: new Date(NOW.getTime() - 31 * 86400_000) });
      const newDone = await item(owner.id, 'job: completed recently', { completedAt: new Date(NOW.getTime() - 29 * 86400_000) });

      const result = await runTodoReminderJob(NOW);

      expect(result.purged).toBeGreaterThanOrEqual(1);
      const dueRow = await prisma.todoItem.findUniqueOrThrow({ where: { id: due.id } });
      const wokeRow = await prisma.todoItem.findUniqueOrThrow({ where: { id: woke.id } });
      expect(dueRow.remindedAt?.getTime()).toBe(NOW.getTime());
      expect(wokeRow.remindedAt?.getTime()).toBe(NOW.getTime());
      expect(wokeRow.snoozedUntil).toBeNull();
      expect(await prisma.todoItem.count({ where: { id: oldDone.id } })).toBe(0);
      expect(await prisma.todoItem.count({ where: { id: newDone.id } })).toBe(1);

      // One digest for the owner (queued email; push rides on the same call)
      const deadline = Date.now() + 3000;
      let rows: Array<{ recipients: string[]; htmlBody: string }> = [];
      while (Date.now() < deadline) {
        rows = await prisma.email_queue.findMany({
          where: { context: 'todo_digest', recipients: { has: owner.email } },
          select: { recipients: true, htmlBody: true },
        });
        if (rows.length > 0) break;
        await new Promise((r) => setTimeout(r, 200));
      }
      expect(rows).toHaveLength(1);
      expect(rows[0].htmlBody).toContain('job: due today');

      // Running again straight away finds nothing new for this owner (idempotent)
      expect(await targetFor(owner.id)).toBeUndefined();
    });

    it('re-arms a reminder only when the due date or snooze really changes', async () => {
      const reminded = await item(owner.id, 'rearm', { dueDate: dueDateValue(0), remindedAt: hoursAgo(1) });
      const remindedAt = () => prisma.todoItem.findUniqueOrThrow({ where: { id: reminded.id } }).then((r) => r.remindedAt);

      // The edit dialog resends dueDate on every save: same date + a new title must NOT re-arm.
      expect((await api('patch', ownerToken, `/${reminded.id}`, { title: 'rearm (edited)', dueDate: dayOffset(0) })).status).toBe(200);
      expect(await remindedAt()).not.toBeNull();

      // A different due date does.
      expect((await api('patch', ownerToken, `/${reminded.id}`, { dueDate: dayOffset(2) })).status).toBe(200);
      expect(await remindedAt()).toBeNull();

      // Same for the snooze: unchanged value keeps the stamp, a new value clears it.
      const snooze = new Date(Date.now() + 5 * 3600_000).toISOString();
      await api('patch', ownerToken, `/${reminded.id}`, { snoozedUntil: snooze });
      await prisma.todoItem.update({ where: { id: reminded.id }, data: { remindedAt: hoursAgo(1) } });
      await api('patch', ownerToken, `/${reminded.id}`, { snoozedUntil: snooze, title: 'rearm (again)' });
      expect(await remindedAt()).not.toBeNull();
      await api('patch', ownerToken, `/${reminded.id}`, { snoozedUntil: new Date(Date.now() + 9 * 3600_000).toISOString() });
      expect(await remindedAt()).toBeNull();
    });
  });
});
