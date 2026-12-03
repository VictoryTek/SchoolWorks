/**
 * Work order groups integration tests.
 *
 * A group is a named bundle of related work orders (Ticket.groupId). Level 3+
 * can use groups; rename/disband need the group's creator or level 4+. Bulk
 * status change is all-or-nothing and writes one history row per ticket.
 *
 * Verified behaviours:
 *   1. Create stamps every member and sets the shared location
 *   2. An already-grouped ticket is moved, not duplicated (old group cleaned up)
 *   3. Bulk close: history row per ticket with the shared note, input requests dismissed, emails
 *   4. Members already at the target status are skipped
 *   5. A member outside the caller's scope blocks the whole bulk close
 *   6. closedAt is stamped when the last member closes, cleared on reopen
 *   7. Disband clears every groupId and deletes the group
 *   8. Level 2 cannot create
 *   9. A non-creator level-3 cannot rename/disband; creator and level 5 can
 *  10. Removing the last member deletes the group
 *  11. List filters (groupId / ungroupedOnly) and a group is hidden from users with no member in scope
 *  12. A member that cannot make the move (invalid transition) blocks the whole bulk change
 *  13. Disband needs access to every member; a level 5 user can still disband
 *  14. Deleting a work order re-settles its group
 *  15. A bulk change succeeds even when it dismisses the input request that gave the caller access
 * Test 5 also asserts members are filtered by the caller's scope and that a refused close
 * leaves input requests open and sends no email.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import app from '../app';
import {
  getTestPrisma,
  createTestUser,
  createTestLocation,
  assignLocationSupervisor,
  createTestWorkOrder,
  cleanupTickets,
  cleanupUsers,
  cleanupLocations,
} from './helpers/db';
import { signTestAccessToken, makeTokenPayload, csrfPair } from './helpers/auth';

describe('Work order groups', () => {
  const prisma = getTestPrisma();

  const staffGroup = process.env.ENTRA_ALL_STAFF_GROUP_ID ?? 'test-allstaff-group-id';
  const techGroup = process.env.ENTRA_TECH_ASSISTANTS_GROUP_ID ?? 'test-wo-level-5-group-id';
  const principalsGroup = process.env.ENTRA_PRINCIPALS_GROUP_ID ?? 'test-wo-level-3b-group-id';

  type TestUser = { id: string; entraId: string; email: string };
  let reporter: TestUser;
  let tech: TestUser;
  let principalA: TestUser; // level 3, supervises location A
  let principalA2: TestUser; // level 3, supervises location A (not a creator)
  let principalC: TestUser; // level 3, supervises location C (no members there)
  let staff: TestUser; // level 2
  let techToken: string;
  let principalAToken: string;
  let principalA2Token: string;
  let principalCToken: string;
  let staffToken: string;

  let locA: { id: string };
  let locB: { id: string };
  let locC: { id: string };

  const ticketIds: string[] = [];

  async function newTicket(locationId: string) {
    const wo = await createTestWorkOrder({ reportedById: reporter.id, officeLocationId: locationId });
    ticketIds.push(wo.id);
    return wo.id;
  }

  async function api(method: 'get' | 'post' | 'put' | 'delete', token: string, path: string, body?: Record<string, unknown>) {
    const { cookieStr, headerValue } = csrfPair();
    const req = request(app)[method](`/api/work-orders${path}`)
      .set('Cookie', `access_token=${token}; ${cookieStr}`)
      .set('x-xsrf-token', headerValue);
    return body ? req.send(body) : req;
  }

  const createGroup = (token: string, name: string, ids: string[]) =>
    api('post', token, '/groups', { name, groupType: 'MANUAL', ticketIds: ids });

  const historyRows = (ticketId: string) => prisma.ticketStatusHistory.findMany({ where: { ticketId } });

  beforeAll(async () => {
    [reporter, tech, principalA, principalA2, principalC, staff] = await Promise.all([
      createTestUser({ cachedGroups: [staffGroup] }),
      createTestUser({ cachedGroups: [techGroup] }),
      createTestUser({ cachedGroups: [principalsGroup] }),
      createTestUser({ cachedGroups: [principalsGroup] }),
      createTestUser({ cachedGroups: [principalsGroup] }),
      createTestUser({ cachedGroups: [staffGroup] }),
    ]);
    [locA, locB, locC] = await Promise.all([createTestLocation(), createTestLocation(), createTestLocation()]);
    await Promise.all([
      assignLocationSupervisor(principalA.id, locA.id),
      assignLocationSupervisor(principalA2.id, locA.id),
      assignLocationSupervisor(principalC.id, locC.id),
    ]);

    techToken = signTestAccessToken(makeTokenPayload(tech, { groups: [techGroup] }));
    principalAToken = signTestAccessToken(makeTokenPayload(principalA, { groups: [principalsGroup] }));
    principalA2Token = signTestAccessToken(makeTokenPayload(principalA2, { groups: [principalsGroup] }));
    principalCToken = signTestAccessToken(makeTokenPayload(principalC, { groups: [principalsGroup] }));
    staffToken = signTestAccessToken(makeTokenPayload(staff, { groups: [staffGroup] }));
  });

  afterAll(async () => {
    const creators = [tech.id, principalA.id, principalA2.id, principalC.id];
    await cleanupTickets(ticketIds);
    await prisma.ticketGroup.deleteMany({ where: { createdById: { in: creators } } });
    await cleanupUsers([reporter.id, tech.id, principalA.id, principalA2.id, principalC.id, staff.id]);
    await cleanupLocations([locA.id, locB.id, locC.id]);
  });

  it('1. create stamps every member and sets the shared location', async () => {
    const [a, b] = [await newTicket(locA.id), await newTicket(locA.id)];

    const res = await createGroup(techToken, 'Projector bulbs', [a, b]);

    expect(res.status).toBe(201);
    expect(res.body.moved).toBe(0);
    expect(res.body.group.memberCount).toBe(2);
    expect(res.body.group.officeLocation.id).toBe(locA.id);
    expect(res.body.group.tickets.map((t: { id: string }) => t.id).sort()).toEqual([a, b].sort());
    expect(res.body.group.tickets[0].workOrderNumber).toBeDefined();
    const rows = await prisma.ticket.findMany({ where: { id: { in: [a, b] } } });
    expect(rows.every((r) => r.groupId === res.body.group.id)).toBe(true);
  });

  it('2. an already-grouped ticket is moved, not duplicated; an emptied group is removed', async () => {
    const [a, b] = [await newTicket(locA.id), await newTicket(locA.id)];
    const first = await createGroup(techToken, 'First', [a]);
    expect(first.status).toBe(201);

    const second = await createGroup(techToken, 'Second', [a, b]);

    expect(second.status).toBe(201);
    expect(second.body.moved).toBe(1);
    const row = await prisma.ticket.findUniqueOrThrow({ where: { id: a } });
    expect(row.groupId).toBe(second.body.group.id);
    expect(await prisma.ticketGroup.count({ where: { id: first.body.group.id } })).toBe(0);
  });

  it('3. bulk close writes one history row per ticket, dismisses input requests and emails submitters', async () => {
    const [a, b] = [await newTicket(locA.id), await newTicket(locA.id)];
    await prisma.ticketInputRequest.create({ data: { ticketId: a, requestedById: tech.id, requestedOfId: staff.id } });
    const created = await createGroup(techToken, 'Close together', [a, b]);
    const groupId = created.body.group.id;

    const res = await api('put', techToken, `/groups/${groupId}/status`, { status: 'CLOSED', notes: 'Replaced the part' });

    expect(res.status).toBe(200);
    expect(res.body.changed).toBe(2);
    expect(res.body.skipped).toBe(0);
    for (const id of [a, b]) {
      const row = await prisma.ticket.findUniqueOrThrow({ where: { id } });
      expect(row.status).toBe('CLOSED');
      expect(row.closedAt).not.toBeNull();
      const history = await historyRows(id);
      expect(history).toHaveLength(1);
      expect(history[0].notes).toBe('Replaced the part');
      expect(history[0].fromStatus).toBe('OPEN');
      expect(history[0].toStatus).toBe('CLOSED');
    }
    const request_ = await prisma.ticketInputRequest.findFirstOrThrow({ where: { ticketId: a } });
    expect(request_.dismissedAt).not.toBeNull();
    expect((await prisma.ticketGroup.findUniqueOrThrow({ where: { id: groupId } })).closedAt).not.toBeNull();

    // Submitter emails fire per ticket, exactly as a single close does.
    const deadline = Date.now() + 3000;
    let queued = 0;
    while (Date.now() < deadline) {
      queued = await prisma.email_queue.count({ where: { context: 'work_order_closed', relatedEntityId: { in: [a, b] } } });
      if (queued >= 2) break;
      await new Promise((r) => setTimeout(r, 200));
    }
    expect(queued).toBe(2);
  });

  it('4. members already at the target status are skipped', async () => {
    const [open, done] = [await newTicket(locA.id), await newTicket(locA.id)];
    await prisma.ticket.update({ where: { id: done }, data: { status: 'CLOSED', closedAt: new Date() } });
    const created = await createGroup(techToken, 'Mixed', [open, done]);

    const res = await api('put', techToken, `/groups/${created.body.group.id}/status`, { status: 'CLOSED', notes: 'Done' });

    expect(res.status).toBe(200);
    expect(res.body.changed).toBe(1);
    expect(res.body.skipped).toBe(1);
    expect(await historyRows(open)).toHaveLength(1);
    expect(await historyRows(done)).toHaveLength(0);
  });

  it('5. a member outside the caller\'s scope blocks the whole bulk close', async () => {
    const [inScope, outOfScope] = [await newTicket(locA.id), await newTicket(locB.id)];
    await prisma.ticketInputRequest.create({ data: { ticketId: inScope, requestedById: tech.id, requestedOfId: staff.id } });
    const created = await createGroup(techToken, 'Spans schools', [inScope, outOfScope]);
    const groupId = created.body.group.id;
    const blockedNumber = (await prisma.ticket.findUniqueOrThrow({ where: { id: outOfScope } })).ticketNumber;

    // What principalA may SEE: counts cover both members, the member list only the one at their school.
    const view = await api('get', principalAToken, `/groups/${groupId}`);
    expect(view.status).toBe(200);
    expect(view.body.memberCount).toBe(2);
    expect(view.body.tickets.map((t: { id: string }) => t.id)).toEqual([inScope]);

    const res = await api('put', principalAToken, `/groups/${groupId}/status`, { status: 'CLOSED', notes: 'Done' });

    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).toContain(blockedNumber);
    expect((await prisma.ticket.findUniqueOrThrow({ where: { id: inScope } })).status).toBe('OPEN');
    expect((await prisma.ticket.findUniqueOrThrow({ where: { id: outOfScope } })).status).toBe('OPEN');
    expect(await historyRows(inScope)).toHaveLength(0);
    expect(await historyRows(outOfScope)).toHaveLength(0);
    // A refused close leaves everything else alone too: input requests stay open, nobody is emailed.
    expect((await prisma.ticketInputRequest.findFirstOrThrow({ where: { ticketId: inScope } })).dismissedAt).toBeNull();
    await new Promise((r) => setTimeout(r, 800));
    expect(await prisma.email_queue.count({ where: { context: 'work_order_closed', relatedEntityId: { in: [inScope, outOfScope] } } })).toBe(0);
  });

  it('6. closedAt is stamped when the last member closes and cleared when one reopens', async () => {
    const [a, b] = [await newTicket(locA.id), await newTicket(locA.id)];
    const created = await createGroup(techToken, 'Settles', [a, b]);
    const groupId = created.body.group.id;
    const groupRow = () => prisma.ticketGroup.findUniqueOrThrow({ where: { id: groupId } });

    expect((await api('put', techToken, `/${a}/status`, { status: 'CLOSED', notes: 'First' })).status).toBe(200);
    expect((await groupRow()).closedAt).toBeNull();

    expect((await api('put', techToken, `/${b}/status`, { status: 'CLOSED', notes: 'Second' })).status).toBe(200);
    expect((await groupRow()).closedAt).not.toBeNull();
    const active = await api('get', techToken, '/groups');
    expect(active.body.map((g: { id: string }) => g.id)).not.toContain(groupId);
    const all = await api('get', techToken, '/groups?includeClosed=true');
    expect(all.body.map((g: { id: string }) => g.id)).toContain(groupId);

    expect((await api('put', techToken, `/${b}/status`, { status: 'OPEN' })).status).toBe(200);
    expect((await groupRow()).closedAt).toBeNull();
  });

  it('7. disband clears every groupId and deletes the group', async () => {
    const [a, b] = [await newTicket(locA.id), await newTicket(locA.id)];
    const created = await createGroup(techToken, 'Temporary', [a, b]);
    const groupId = created.body.group.id;

    const res = await api('delete', techToken, `/groups/${groupId}`);

    expect(res.status).toBe(204);
    const rows = await prisma.ticket.findMany({ where: { id: { in: [a, b] } } });
    expect(rows.every((r) => r.groupId === null)).toBe(true);
    expect(await prisma.ticketGroup.count({ where: { id: groupId } })).toBe(0);
  });

  it('8. a level-2 user cannot create a group', async () => {
    const a = await newTicket(locA.id);

    const res = await createGroup(staffToken, 'Nope', [a]);

    expect(res.status).toBe(403);
    expect((await prisma.ticket.findUniqueOrThrow({ where: { id: a } })).groupId).toBeNull();
  });

  it('9. only the creator or a level 4+ user can rename or disband', async () => {
    const [a, b] = [await newTicket(locA.id), await newTicket(locA.id)];
    const created = await createGroup(principalAToken, 'Mine', [a, b]);
    const groupId = created.body.group.id;

    // Another level-3 user who can see the group (a member is at their school) is refused.
    const otherRename = await api('put', principalA2Token, `/groups/${groupId}`, { name: 'Hijacked' });
    const otherDisband = await api('delete', principalA2Token, `/groups/${groupId}`);
    expect(otherRename.status).toBe(403);
    expect(otherDisband.status).toBe(403);
    expect((await prisma.ticketGroup.findUniqueOrThrow({ where: { id: groupId } })).name).toBe('Mine');

    // The creator may rename; so may a level-5 user.
    const own = await api('put', principalAToken, `/groups/${groupId}`, { name: 'Renamed' });
    expect(own.status).toBe(200);
    expect(own.body.name).toBe('Renamed');
    const lead = await api('put', techToken, `/groups/${groupId}`, { name: 'Renamed by lead' });
    expect(lead.status).toBe(200);
    expect((await prisma.ticketGroup.findUniqueOrThrow({ where: { id: groupId } })).name).toBe('Renamed by lead');
  });

  it('10. removing the last member deletes the group', async () => {
    const a = await newTicket(locA.id);
    const created = await createGroup(techToken, 'Solo', [a]);
    const groupId = created.body.group.id;

    const res = await api('delete', techToken, `/groups/${groupId}/tickets/${a}`);

    expect(res.status).toBe(200);
    expect(res.body.groupDeleted).toBe(true);
    expect((await prisma.ticket.findUniqueOrThrow({ where: { id: a } })).groupId).toBeNull();
    expect(await prisma.ticketGroup.count({ where: { id: groupId } })).toBe(0);
  });

  it('11. the list filters by group, and a group is hidden from users with no member in scope', async () => {
    const [grouped, loose] = [await newTicket(locA.id), await newTicket(locA.id)];
    const created = await createGroup(techToken, 'Filtered', [grouped]);
    const groupId = created.body.group.id;

    const inGroup = await api('get', techToken, `/?groupId=${groupId}&limit=200`);
    expect(inGroup.status).toBe(200);
    expect(inGroup.body.items.map((i: { id: string }) => i.id)).toEqual([grouped]);
    expect(inGroup.body.items[0].group.id).toBe(groupId);

    const ungrouped = await api('get', techToken, '/?ungroupedOnly=true&limit=200');
    const ungroupedIds = ungrouped.body.items.map((i: { id: string }) => i.id);
    expect(ungroupedIds).toContain(loose);
    expect(ungroupedIds).not.toContain(grouped);

    // principalC supervises a different school with no member here: group invisible.
    expect((await api('get', principalCToken, `/groups/${groupId}`)).status).toBe(404);
    const listed = await api('get', principalCToken, '/groups');
    expect(listed.body.map((g: { id: string }) => g.id)).not.toContain(groupId);
    // principalA sees it (a member is at their school).
    expect((await api('get', principalAToken, `/groups/${groupId}`)).status).toBe(200);

    // An explicit ungroupedOnly=false is the same as leaving it out: grouped tickets stay in the list.
    const all = await api('get', techToken, '/?ungroupedOnly=false&limit=200');
    expect(all.status).toBe(200);
    expect(all.body.items.map((i: { id: string }) => i.id)).toEqual(expect.arrayContaining([grouped, loose]));
  });

  it('12. a member that cannot make the move blocks the whole bulk change', async () => {
    const [open, done] = [await newTicket(locA.id), await newTicket(locA.id)];
    await prisma.ticket.update({ where: { id: done }, data: { status: 'CLOSED', closedAt: new Date() } });
    const created = await createGroup(techToken, 'Invalid move', [open, done]);
    const blockedNumber = (await prisma.ticket.findUniqueOrThrow({ where: { id: done } })).ticketNumber;

    // CLOSED -> IN_PROGRESS is not an allowed transition (a closed ticket reopens to Open / On Hold / Long Term).
    const res = await api('put', techToken, `/groups/${created.body.group.id}/status`, { status: 'IN_PROGRESS', notes: 'Starting' });

    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).toContain(blockedNumber);
    expect((await prisma.ticket.findUniqueOrThrow({ where: { id: open } })).status).toBe('OPEN');
    expect(await historyRows(open)).toHaveLength(0);
  });

  it('13. disbanding needs access to every member; a level 5 user can still disband', async () => {
    const [mine, elsewhere] = [await newTicket(locA.id), await newTicket(locB.id)];
    const created = await createGroup(principalAToken, 'Mine and theirs', [mine]);
    const groupId = created.body.group.id;
    // A level-5 user adds a work order from another school to principalA's group.
    expect((await api('post', techToken, `/groups/${groupId}/tickets`, { ticketIds: [elsewhere] })).status).toBe(200);
    const blockedNumber = (await prisma.ticket.findUniqueOrThrow({ where: { id: elsewhere } })).ticketNumber;

    // The creator may manage the group but cannot ungroup a work order they cannot open.
    const refused = await api('delete', principalAToken, `/groups/${groupId}`);
    expect(refused.status).toBe(400);
    expect(JSON.stringify(refused.body)).toContain(blockedNumber);
    expect((await prisma.ticket.findUniqueOrThrow({ where: { id: elsewhere } })).groupId).toBe(groupId);
    expect(await prisma.ticketGroup.count({ where: { id: groupId } })).toBe(1);

    const lead = await api('delete', techToken, `/groups/${groupId}`);
    expect(lead.status).toBe(204);
    expect(await prisma.ticketGroup.count({ where: { id: groupId } })).toBe(0);
  });

  it('14. deleting a work order re-settles its group', async () => {
    const [a, b, solo] = [await newTicket(locA.id), await newTicket(locA.id), await newTicket(locA.id)];
    const pair = await createGroup(techToken, 'Pair', [a, b]);
    const single = await createGroup(techToken, 'Single', [solo]);
    expect((await api('put', techToken, `/${a}/status`, { status: 'CLOSED', notes: 'Done' })).status).toBe(200);

    // Deleting the only open member leaves the group fully closed.
    expect((await api('delete', techToken, `/${b}`)).status).toBe(204);
    expect((await prisma.ticketGroup.findUniqueOrThrow({ where: { id: pair.body.group.id } })).closedAt).not.toBeNull();

    // Deleting the last member removes the empty group.
    expect((await api('delete', techToken, `/${solo}`)).status).toBe(204);
    expect(await prisma.ticketGroup.count({ where: { id: single.body.group.id } })).toBe(0);
  });

  it('15. being asked for input lets you SEE a group but never change a member outside your own scope', async () => {
    // principalC supervises another school; their only way in is an input request on this ticket.
    const ticket = await newTicket(locA.id);
    const asked = await prisma.ticketInputRequest.create({ data: { ticketId: ticket, requestedById: tech.id, requestedOfId: principalC.id } });
    const created = await createGroup(techToken, 'Via input request', [ticket]);
    const groupId = created.body.group.id;
    const number = (await prisma.ticket.findUniqueOrThrow({ where: { id: ticket } })).ticketNumber;
    expect((await api('get', principalCToken, `/groups/${groupId}`)).status).toBe(200);

    // Locked until they respond ...
    const locked = await api('put', principalCToken, `/groups/${groupId}/status`, { status: 'CLOSED', notes: 'Too soon' });
    expect(locked.status).toBe(400);
    expect(JSON.stringify(locked.body)).toContain(number);

    // ... and even after responding, the request gives read access only: no write access here.
    const { cookieStr, headerValue } = csrfPair();
    await request(app)
      .post(`/api/work-orders/${ticket}/input-requests/${asked.id}/acknowledge`)
      .set('Cookie', `access_token=${principalCToken}; ${cookieStr}`)
      .set('x-xsrf-token', headerValue)
      .expect(200);
    const unlocked = await api('put', principalCToken, `/groups/${groupId}/status`, { status: 'CLOSED', notes: 'Answered and fixed' });
    expect(unlocked.status).toBe(400);
    expect(JSON.stringify(unlocked.body)).toContain(number);
    expect((await prisma.ticket.findUniqueOrThrow({ where: { id: ticket } })).status).toBe('OPEN');
  });
});
