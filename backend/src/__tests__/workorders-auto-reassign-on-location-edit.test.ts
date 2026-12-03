/**
 * Work order auto-reassign on location edit integration tests.
 *
 * When the reporter corrects a work order's location (PUT /:id/details) and
 * staff have not manually (re)assigned it since creation, the assignee is
 * re-resolved for the new location. A manually assigned work order is left
 * alone.
 *
 * Verified behaviours:
 *   1. Untouched ticket → reassigned to the new location's worker, audit comment + email
 *   2. Manually reassigned ticket (via the real PUT /:id/assign) keeps its assignee
 *   3. New location without a worker → unassigned
 *   4. Editing a field other than location leaves the assignee alone
 *   5. Correcting the location twice reassigns both times (own comment is not a "manual" marker)
 *   6. New location resolves to the same worker → no change, no comment
 *   7. Clearing the location unassigns with its own wording
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import crypto from 'crypto';
import app from '../app';
import { getTestPrisma, createTestUser, createTestWorkOrder, cleanupTickets, cleanupUsers } from './helpers/db';
import { signTestAccessToken, makeTokenPayload, csrfPair } from './helpers/auth';

describe('Work order auto-reassign on location edit', () => {
  const prisma = getTestPrisma();
  const uid = () => crypto.randomUUID().slice(0, 8);

  const staffGroup = process.env.ENTRA_ALL_STAFF_GROUP_ID ?? 'test-allstaff-group-id';
  const techGroup = process.env.ENTRA_TECH_ASSISTANTS_GROUP_ID ?? 'test-wo-level-5-group-id';

  type TestUser = { id: string; entraId: string; email: string };
  let reporter: TestUser;
  let tech: TestUser;
  let workerA: TestUser;
  let workerB: TestUser;
  let manualAssignee: TestUser;
  let reporterToken: string;
  let techToken: string;

  let locA: { id: string };
  let locB: { id: string };
  let locC: { id: string }; // no worker configured
  let locD: { id: string }; // shares workerA with locA
  let roomA: { id: string };
  let roomA2: { id: string };

  const ticketIds: string[] = [];

  async function newTicket() {
    const wo = await createTestWorkOrder({
      reportedById: reporter.id,
      officeLocationId: locA.id,
      assignedToId: workerA.id,
    });
    ticketIds.push(wo.id);
    return wo;
  }

  async function putAs(token: string, path: string, body: Record<string, unknown>) {
    const { cookieStr, headerValue } = csrfPair();
    return request(app)
      .put(path)
      .set('Cookie', `access_token=${token}; ${cookieStr}`)
      .set('x-xsrf-token', headerValue)
      .send(body);
  }

  const putDetails = (id: string, body: Record<string, unknown>) =>
    putAs(reporterToken, `/api/work-orders/${id}/details`, body);

  async function autoComments(ticketId: string) {
    return prisma.ticketComment.findMany({
      // Matches both system wordings: "Work order auto-reassigned…" / "Work order automatically unassigned…"
      where: { ticketId, isSystem: true, body: { startsWith: 'Work order auto' } },
    });
  }

  async function pollAssignedEmail(ticketId: string, timeoutMs: number) {
    const deadline = Date.now() + timeoutMs;
    let rows: Array<{ recipients: string[] }> = [];
    do {
      rows = await prisma.email_queue.findMany({
        where: { context: 'work_order_assigned', relatedEntityId: ticketId },
        select: { recipients: true },
      });
      if (rows.length > 0) break;
      await new Promise((r) => setTimeout(r, 200));
    } while (Date.now() < deadline);
    return rows;
  }

  const supervisor = (userId: string, locationId: string) =>
    prisma.locationSupervisor.create({
      data: { userId, locationId, supervisorType: 'TECHNOLOGY_ASSISTANT', isPrimary: true },
    });

  beforeAll(async () => {
    [reporter, tech, workerA, workerB, manualAssignee] = await Promise.all([
      createTestUser({ cachedGroups: [staffGroup] }),
      createTestUser({ cachedGroups: [techGroup] }),
      createTestUser({ cachedGroups: [staffGroup] }),
      createTestUser({ cachedGroups: [staffGroup] }),
      createTestUser({ cachedGroups: [staffGroup] }),
    ]);
    reporterToken = signTestAccessToken(makeTokenPayload(reporter, { groups: [staffGroup] }));
    techToken = signTestAccessToken(makeTokenPayload(tech, { groups: [techGroup] }));

    const mkLoc = (label: string) =>
      prisma.officeLocation.create({
        data: { name: `Test AR ${label} ${uid()}`, type: 'SCHOOL', isActive: true },
        select: { id: true },
      });
    [locA, locB, locC, locD] = await Promise.all([mkLoc('A'), mkLoc('B'), mkLoc('C'), mkLoc('D')]);

    await Promise.all([
      supervisor(workerA.id, locA.id),
      supervisor(workerB.id, locB.id),
      supervisor(workerA.id, locD.id),
    ]);

    [roomA, roomA2] = await Promise.all([
      prisma.room.create({ data: { locationId: locA.id, name: `AR Room 1 ${uid()}` }, select: { id: true } }),
      prisma.room.create({ data: { locationId: locA.id, name: `AR Room 2 ${uid()}` }, select: { id: true } }),
    ]);
  });

  afterAll(async () => {
    await cleanupTickets(ticketIds);
    await prisma.room.deleteMany({ where: { id: { in: [roomA.id, roomA2.id] } } }).catch(() => {});
    await cleanupUsers([reporter.id, tech.id, workerA.id, workerB.id, manualAssignee.id]); // cascades supervisors
    await prisma.officeLocation.deleteMany({ where: { id: { in: [locA.id, locB.id, locC.id, locD.id] } } }).catch(() => {});
  });

  it('1. an untouched ticket is reassigned to the new location\'s worker, with audit comment and email', async () => {
    const wo = await newTicket();

    const res = await putDetails(wo.id, { officeLocationId: locB.id });

    expect(res.status).toBe(200);
    const row = await prisma.ticket.findUniqueOrThrow({ where: { id: wo.id } });
    expect(row.officeLocationId).toBe(locB.id);
    expect(row.assignedToId).toBe(workerB.id);

    const comments = await autoComments(wo.id);
    expect(comments).toHaveLength(1);
    expect(comments[0].body).toMatch(/^Work order auto-reassigned to /);
    expect(comments[0].isInternal).toBe(true);
    expect(comments[0].authorId).toBe(reporter.id);

    const emails = await pollAssignedEmail(wo.id, 3000);
    expect(emails.some((e) => e.recipients.includes(workerB.email))).toBe(true);
  });

  it('2. a manually reassigned ticket keeps its assignee when the location is edited', async () => {
    const wo = await newTicket();

    const assign = await putAs(techToken, `/api/work-orders/${wo.id}/assign`, { assignedToId: manualAssignee.id });
    expect(assign.status).toBe(200);

    const res = await putDetails(wo.id, { officeLocationId: locB.id });

    expect(res.status).toBe(200);
    const row = await prisma.ticket.findUniqueOrThrow({ where: { id: wo.id } });
    expect(row.officeLocationId).toBe(locB.id);
    expect(row.assignedToId).toBe(manualAssignee.id);
    expect(await autoComments(wo.id)).toHaveLength(0);
  });

  it('3. a new location with no worker unassigns the ticket', async () => {
    const wo = await newTicket();

    const res = await putDetails(wo.id, { officeLocationId: locC.id });

    expect(res.status).toBe(200);
    const row = await prisma.ticket.findUniqueOrThrow({ where: { id: wo.id } });
    expect(row.assignedToId).toBeNull();
    const comments = await autoComments(wo.id);
    expect(comments).toHaveLength(1);
    expect(comments[0].body).toMatch(/^Work order automatically unassigned after the location was corrected to .*\(no worker configured there\)$/);
  });

  it('4. editing a field other than the location leaves the assignee alone', async () => {
    const wo = await newTicket();
    await prisma.ticket.update({ where: { id: wo.id }, data: { roomId: roomA.id } });

    const res = await putDetails(wo.id, { roomId: roomA2.id });

    expect(res.status).toBe(200);
    const row = await prisma.ticket.findUniqueOrThrow({ where: { id: wo.id } });
    expect(row.roomId).toBe(roomA2.id);
    expect(row.assignedToId).toBe(workerA.id);
    expect(await autoComments(wo.id)).toHaveLength(0);
  });

  it('5. correcting the location twice reassigns both times', async () => {
    const wo = await newTicket();

    expect((await putDetails(wo.id, { officeLocationId: locB.id })).status).toBe(200);
    expect((await prisma.ticket.findUniqueOrThrow({ where: { id: wo.id } })).assignedToId).toBe(workerB.id);

    expect((await putDetails(wo.id, { officeLocationId: locA.id })).status).toBe(200);
    expect((await prisma.ticket.findUniqueOrThrow({ where: { id: wo.id } })).assignedToId).toBe(workerA.id);

    expect(await autoComments(wo.id)).toHaveLength(2);
  });

  it('6. a new location that resolves to the same worker changes nothing and writes no comment', async () => {
    const wo = await newTicket();

    const res = await putDetails(wo.id, { officeLocationId: locD.id });

    expect(res.status).toBe(200);
    const row = await prisma.ticket.findUniqueOrThrow({ where: { id: wo.id } });
    expect(row.officeLocationId).toBe(locD.id);
    expect(row.assignedToId).toBe(workerA.id);
    expect(await autoComments(wo.id)).toHaveLength(0);
  });

  it('7. clearing the location unassigns with its own wording', async () => {
    const wo = await newTicket();

    const res = await putDetails(wo.id, { officeLocationId: null });

    expect(res.status).toBe(200);
    const row = await prisma.ticket.findUniqueOrThrow({ where: { id: wo.id } });
    expect(row.officeLocationId).toBeNull();
    expect(row.assignedToId).toBeNull();
    const comments = await autoComments(wo.id);
    expect(comments).toHaveLength(1);
    expect(comments[0].body).toBe('Work order automatically unassigned after its location was cleared');
  });
});
