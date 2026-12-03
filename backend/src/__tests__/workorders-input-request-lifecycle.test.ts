/**
 * Work order input-request lifecycle integration tests.
 *
 * Someone asked for input on a work order is READ-ONLY on it until they click Respond
 * (acknowledge). Responding only unlocks; whichever normal action they then take
 * (comment, status, priority, assign, or a further input request) resolves the round and
 * locks the work order again, every round. Decline / Cancel are possible before the first
 * answer. The lock applies to everyone, whatever their permission level.
 *
 * Users:
 *   owner       — reports the tickets (level 2) and is the requester in most tests
 *   asked       — level 2, no standing claim on the tickets (only the request gives access)
 *   askedTech   — level 5 (Tech Assistants): proves the lock applies to high levels too
 *   assignee    — level 3 principal, assigned to the ticket (standing claim)
 *   otherSchool — level 3 principal supervising ANOTHER location (no claim on the ticket)
 *   localLead   — level 3 principal supervising the ticket's location (has a claim)
 *   outsider    — level 2, unrelated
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

describe('Work order input-request lifecycle', () => {
  const prisma = getTestPrisma();

  const staffGroup = process.env.ENTRA_ALL_STAFF_GROUP_ID ?? 'test-allstaff-group-id';
  const techGroup = process.env.ENTRA_TECH_ASSISTANTS_GROUP_ID ?? 'test-wo-level-5-group-id';
  const principalsGroup = process.env.ENTRA_PRINCIPALS_GROUP_ID ?? 'test-wo-level-3b-group-id';

  type TestUser = { id: string; entraId: string; email: string };
  let owner: TestUser;
  let asked: TestUser;
  let askedTech: TestUser;
  let techCreator: TestUser;
  let assignee: TestUser;
  let otherSchool: TestUser;
  let localLead: TestUser;
  let outsider: TestUser;
  const tokens: Record<string, string> = {};

  let location: { id: string };
  let otherLocation: { id: string };
  const ticketIds: string[] = [];

  async function api(
    method: 'get' | 'post' | 'put' | 'delete',
    who: string,
    path: string,
    body?: Record<string, unknown>,
  ) {
    const { cookieStr, headerValue } = csrfPair();
    const req = request(app)[method](`/api/work-orders${path}`)
      .set('Cookie', `access_token=${tokens[who]}; ${cookieStr}`)
      .set('x-xsrf-token', headerValue);
    return body ? req.send(body) : req;
  }

  async function newTicket(extra: { assignedToId?: string } = {}) {
    const wo = await createTestWorkOrder({
      reportedById: owner.id, officeLocationId: location.id, assignedToId: extra.assignedToId,
    });
    ticketIds.push(wo.id);
    return wo.id;
  }

  /** A pending input request (never answered, locked), asked by the owner. */
  const askFor = (ticketId: string, userId: string, extra: Record<string, unknown> = {}) =>
    prisma.ticketInputRequest.create({
      data: { ticketId, requestedById: owner.id, requestedOfId: userId, ...extra },
    });

  const reload = (requestId: string) => prisma.ticketInputRequest.findUniqueOrThrow({ where: { id: requestId } });
  const acknowledge = (who: string, ticketId: string, requestId: string) =>
    api('post', who, `/${ticketId}/input-requests/${requestId}/acknowledge`);

  async function waitForEmails(ticketId: string, count: number, timeoutMs = 4000) {
    const deadline = Date.now() + timeoutMs;
    let n = 0;
    while (Date.now() < deadline) {
      n = await prisma.email_queue.count({
        where: { context: 'work_order_input_request_responded', relatedEntityId: ticketId },
      });
      if (n >= count) break;
      await new Promise((r) => setTimeout(r, 200));
    }
    return n;
  }

  beforeAll(async () => {
    [owner, asked, askedTech, techCreator, assignee, otherSchool, localLead, outsider] = await Promise.all([
      createTestUser({ cachedGroups: [staffGroup] }),
      createTestUser({ cachedGroups: [staffGroup] }),
      createTestUser({ cachedGroups: [techGroup] }),
      createTestUser({ cachedGroups: [techGroup] }),
      createTestUser({ cachedGroups: [principalsGroup] }),
      createTestUser({ cachedGroups: [principalsGroup] }),
      createTestUser({ cachedGroups: [principalsGroup] }),
      createTestUser({ cachedGroups: [staffGroup] }),
    ]);
    [location, otherLocation] = await Promise.all([createTestLocation(), createTestLocation()]);
    await Promise.all([
      assignLocationSupervisor(otherSchool.id, otherLocation.id),
      assignLocationSupervisor(localLead.id, location.id),
    ]);

    const tok = (u: TestUser, groups: string[]) => signTestAccessToken(makeTokenPayload(u, { groups }));
    tokens.owner = tok(owner, [staffGroup]);
    tokens.asked = tok(asked, [staffGroup]);
    tokens.askedTech = tok(askedTech, [techGroup]);
    tokens.techCreator = tok(techCreator, [techGroup]);
    tokens.assignee = tok(assignee, [principalsGroup]);
    tokens.otherSchool = tok(otherSchool, [principalsGroup]);
    tokens.localLead = tok(localLead, [principalsGroup]);
    tokens.outsider = tok(outsider, [staffGroup]);
  });

  afterAll(async () => {
    await prisma.ticketGroup.deleteMany({ where: { createdById: techCreator.id } });
    await cleanupTickets(ticketIds); // cascades requests, comments, history
    await cleanupUsers([owner.id, asked.id, askedTech.id, techCreator.id, assignee.id, otherSchool.id, localLead.id, outsider.id]);
    await cleanupLocations([location.id, otherLocation.id]);
  });

  // ── The lock ──────────────────────────────────────────────────────────────

  it('1. a pending request makes the work order read-only for everyone asked, whatever their level', async () => {
    const t = await newTicket({ assignedToId: assignee.id });
    await askFor(t, askedTech.id); // level 5
    await askFor(t, assignee.id); // the ticket's own assignee (level 3 with a standing claim)

    for (const who of ['askedTech', 'assignee']) {
      const comment = await api('post', who, `/${t}/comments`, { body: 'Trying to comment' });
      expect(comment.status, `${who} comment`).toBe(403);
      expect(JSON.stringify(comment.body)).toMatch(/Respond/);
      expect((await api('put', who, `/${t}/status`, { status: 'IN_PROGRESS' })).status, `${who} status`).toBe(403);
      expect((await api('put', who, `/${t}/priority`, { priority: 'HIGH' })).status, `${who} priority`).toBe(403);
      expect((await api('put', who, `/${t}`, { category: 'x' })).status, `${who} edit`).toBe(403);
      expect((await api('post', who, `/${t}/input-requests`, { requestedOfId: outsider.id })).status, `${who} ask`).toBe(403);
      // Reading is still allowed
      expect((await api('get', who, `/${t}`)).status, `${who} read`).toBe(200);
    }
    expect((await api('put', 'askedTech', `/${t}/assign`, { assignedToId: asked.id })).status).toBe(403);

    // Nothing changed
    const row = await prisma.ticket.findUniqueOrThrow({ where: { id: t } });
    expect(row.status).toBe('OPEN');
    expect(row.priority).toBe('LOW');
    expect(await prisma.ticketComment.count({ where: { ticketId: t } })).toBe(0);
  });

  it('1b. own comments cannot be edited or deleted while locked', async () => {
    const t = await newTicket();
    const mine = await prisma.ticketComment.create({ data: { ticketId: t, authorId: askedTech.id, body: 'Written before the request' } });
    await askFor(t, askedTech.id);

    expect((await api('put', 'askedTech', `/${t}/comments/${mine.id}`, { body: 'Edited' })).status).toBe(403);
    expect((await api('delete', 'askedTech', `/${t}/comments/${mine.id}`)).status).toBe(403);
    expect((await prisma.ticketComment.findUniqueOrThrow({ where: { id: mine.id } })).body).toBe('Written before the request');
  });

  // ── Acknowledge ───────────────────────────────────────────────────────────

  it('2. only the recipient can acknowledge; it unlocks, is idempotent, and refused once resolved', async () => {
    const t = await newTicket();
    const req = await askFor(t, asked.id);

    expect((await acknowledge('owner', t, req.id)).status).toBe(403); // the requester
    expect((await acknowledge('outsider', t, req.id)).status).toBe(403);
    expect((await reload(req.id)).acknowledgedAt).toBeNull();

    const first = await acknowledge('asked', t, req.id);
    expect(first.status).toBe(200);
    const stamped = (await reload(req.id)).acknowledgedAt;
    expect(stamped).not.toBeNull();
    expect((await acknowledge('asked', t, req.id)).status).toBe(200); // idempotent
    expect((await reload(req.id)).acknowledgedAt?.getTime()).toBe(stamped!.getTime());

    await prisma.ticketInputRequest.update({ where: { id: req.id }, data: { dismissedAt: new Date() } });
    expect((await acknowledge('asked', t, req.id)).status).toBe(400);
  });

  // ── The cycle ─────────────────────────────────────────────────────────────

  it('3a. a comment resolves the round, is flagged, and the lock comes back every round (email each round)', async () => {
    const t = await newTicket();
    const req = await askFor(t, asked.id);

    // Round 1
    await acknowledge('asked', t, req.id);
    const c1 = await api('post', 'asked', `/${t}/comments`, { body: 'Here is my first answer' });
    expect(c1.status).toBe(201);
    const afterOne = await reload(req.id);
    expect(afterOne.acknowledgedAt).toBeNull(); // locked again
    expect(afterOne.respondedAt).not.toBeNull();
    expect((await prisma.ticketComment.findUniqueOrThrow({ where: { id: c1.body.id } })).isInputRequestResponse).toBe(true);
    expect((await api('post', 'asked', `/${t}/comments`, { body: 'Without responding' })).status).toBe(403);

    // Round 2: respondedAt keeps the FIRST answer, the new comment is flagged, a second email goes out
    const firstAnswered = afterOne.respondedAt!.getTime();
    await acknowledge('asked', t, req.id);
    const c2 = await api('post', 'asked', `/${t}/comments`, { body: 'And a second answer' });
    expect(c2.status).toBe(201);
    const afterTwo = await reload(req.id);
    expect(afterTwo.acknowledgedAt).toBeNull();
    expect(afterTwo.respondedAt!.getTime()).toBe(firstAnswered);
    expect((await prisma.ticketComment.findUniqueOrThrow({ where: { id: c2.body.id } })).isInputRequestResponse).toBe(true);
    expect(await waitForEmails(t, 2)).toBe(2);

    // A comment from someone with no request is never flagged
    const plain = await api('post', 'owner', `/${t}/comments`, { body: 'Thanks' });
    expect((await prisma.ticketComment.findUniqueOrThrow({ where: { id: plain.body.id } })).isInputRequestResponse).toBe(false);
  });

  it('3b. a status change resolves the round and its history entry is flagged', async () => {
    const t = await newTicket();
    const req = await askFor(t, askedTech.id);
    await acknowledge('askedTech', t, req.id);

    const res = await api('put', 'askedTech', `/${t}/status`, { status: 'IN_PROGRESS', notes: 'On it' });

    expect(res.status).toBe(200);
    expect((await reload(req.id)).acknowledgedAt).toBeNull();
    expect((await reload(req.id)).respondedAt).not.toBeNull();
    const history = await prisma.ticketStatusHistory.findMany({ where: { ticketId: t } });
    expect(history).toHaveLength(1);
    expect(history[0].isInputRequestResponse).toBe(true);
    expect((await api('put', 'askedTech', `/${t}/status`, { status: 'ON_HOLD' })).status).toBe(403); // locked again
  });

  it('3c. a priority change resolves the round and is flagged; resubmitting the same priority still resolves it', async () => {
    const t = await newTicket();
    const req = await askFor(t, askedTech.id);

    await acknowledge('askedTech', t, req.id);
    expect((await api('put', 'askedTech', `/${t}/priority`, { priority: 'HIGH' })).status).toBe(200);
    const history = await prisma.ticketPriorityHistory.findMany({ where: { ticketId: t } });
    expect(history).toHaveLength(1);
    expect(history[0].isInputRequestResponse).toBe(true);
    expect((await reload(req.id)).acknowledgedAt).toBeNull();

    // Same value again: nothing is created to flag, but the round still resolves
    await acknowledge('askedTech', t, req.id);
    expect((await api('put', 'askedTech', `/${t}/priority`, { priority: 'HIGH' })).status).toBe(200);
    expect(await prisma.ticketPriorityHistory.count({ where: { ticketId: t } })).toBe(1);
    expect((await reload(req.id)).acknowledgedAt).toBeNull();
  });

  it('3d. assigning resolves the round and flags the system comment it writes', async () => {
    const t = await newTicket();
    const req = await askFor(t, askedTech.id);
    await acknowledge('askedTech', t, req.id);

    const res = await api('put', 'askedTech', `/${t}/assign`, { assignedToId: assignee.id });

    expect(res.status).toBe(200);
    expect((await reload(req.id)).acknowledgedAt).toBeNull();
    const system = await prisma.ticketComment.findMany({ where: { ticketId: t, isSystem: true } });
    expect(system).toHaveLength(1);
    expect(system[0].isInputRequestResponse).toBe(true);
  });

  it('3e. asking someone else for input (delegating) resolves the round and flags its system comment', async () => {
    const t = await newTicket();
    const req = await askFor(t, asked.id);
    await acknowledge('asked', t, req.id);

    const res = await api('post', 'asked', `/${t}/input-requests`, { requestedOfId: outsider.id, message: 'Can you help?' });

    expect(res.status).toBe(201);
    expect((await reload(req.id)).acknowledgedAt).toBeNull();
    expect((await reload(req.id)).respondedAt).not.toBeNull();
    const system = await prisma.ticketComment.findMany({ where: { ticketId: t, isSystem: true } });
    expect(system).toHaveLength(1);
    expect(system[0].isInputRequestResponse).toBe(true);
  });

  // ── Write access ──────────────────────────────────────────────────────────

  it('5. being asked gives read access and the ability to comment, not write access outside your own scope', async () => {
    const t = await newTicket();
    const outOfScope = await askFor(t, otherSchool.id);
    await acknowledge('otherSchool', t, outOfScope.id);

    // They can comment (read access is enough) ...
    expect((await api('post', 'otherSchool', `/${t}/comments`, { body: 'My input' })).status).toBe(201);
    // ... but cannot change the status of a work order at a school they do not supervise
    await acknowledge('otherSchool', t, outOfScope.id);
    expect((await api('put', 'otherSchool', `/${t}/status`, { status: 'IN_PROGRESS' })).status).toBe(403);
    expect((await prisma.ticket.findUniqueOrThrow({ where: { id: t } })).status).toBe('OPEN');

    // Someone who also supervises the location keeps their normal write access once unlocked
    const inScope = await askFor(t, localLead.id);
    await acknowledge('localLead', t, inScope.id);
    expect((await api('put', 'localLead', `/${t}/status`, { status: 'IN_PROGRESS', notes: 'Looking' })).status).toBe(200);
  });

  // ── Decline / cancel ──────────────────────────────────────────────────────

  it('6. decline needs a reason, only the recipient can do it, only before the first answer, and ends their access', async () => {
    const t = await newTicket();
    const req = await askFor(t, asked.id);
    const url = `/${t}/input-requests/${req.id}/decline`;

    expect((await api('post', 'asked', url, {})).status).toBe(400);
    expect((await api('post', 'asked', url, { reason: '   ' })).status).toBe(400);
    expect((await api('post', 'owner', url, { reason: 'Not mine to decline' })).status).toBe(403);

    const res = await api('post', 'asked', url, { reason: 'This belongs to the network team' });
    expect(res.status).toBe(200);
    const row = await reload(req.id);
    expect(row.declinedAt).not.toBeNull();
    expect(row.declineReason).toBe('This belongs to the network team');

    // Access is gone, the requester sees the reason, and they may ask again
    expect((await api('get', 'asked', `/${t}`)).status).toBe(403);
    const asRequester = await api('get', 'owner', `/${t}`);
    const seen = asRequester.body.inputRequests.find((r: { id: string }) => r.id === req.id);
    expect(seen.declineReason).toBe('This belongs to the network team');
    expect((await api('post', 'owner', `/${t}/input-requests`, { requestedOfId: asked.id })).status).toBe(201);

    // Not possible once answered
    const t2 = await newTicket();
    const answered = await askFor(t2, asked.id, { respondedAt: new Date() });
    expect((await api('post', 'asked', `/${t2}/input-requests/${answered.id}/decline`, { reason: 'Too late' })).status).toBe(400);
  });

  it('7. cancel is for the requester only, before the first answer, and archives the request for both sides', async () => {
    const t = await newTicket();
    const req = await askFor(t, asked.id);
    const url = `/${t}/input-requests/${req.id}/cancel`;

    expect((await api('post', 'asked', url)).status).toBe(403); // the recipient cannot cancel
    expect((await api('post', 'outsider', url)).status).toBe(403);

    expect((await api('post', 'owner', url)).status).toBe(200);
    const row = await reload(req.id);
    expect(row.cancelledAt).not.toBeNull();
    expect(row.dismissedAt).not.toBeNull();

    const mine = await api('get', 'asked', '/input-requests/mine');
    expect(mine.body.map((r: { id: string }) => r.id)).not.toContain(req.id);
    expect((await api('get', 'asked', `/${t}`)).status).toBe(403);
    const detail = await api('get', 'owner', `/${t}`);
    expect(detail.body.inputRequests.map((r: { id: string }) => r.id)).not.toContain(req.id);

    const t2 = await newTicket();
    const answered = await askFor(t2, asked.id, { respondedAt: new Date() });
    expect((await api('post', 'owner', `/${t2}/input-requests/${answered.id}/cancel`)).status).toBe(400);
  });

  // ── Access fix ────────────────────────────────────────────────────────────

  it('8. a user with no access to a work order cannot comment on it', async () => {
    const t = await newTicket();
    const res = await api('post', 'outsider', `/${t}/comments`, { body: 'Drive-by comment' });
    expect(res.status).toBe(403);
    expect(await prisma.ticketComment.count({ where: { ticketId: t } })).toBe(0);
  });

  // ── List / panel data ─────────────────────────────────────────────────────

  it('9. the requester\'s row is flagged while waiting; the recipient\'s panel data carries the lock state', async () => {
    const t = await newTicket();
    const req = await askFor(t, asked.id);
    const rowFor = async (who: string) => {
      const list = await api('get', who, '?limit=200&statuses=OPEN');
      return list.body.items.find((i: { id: string }) => i.id === t);
    };

    expect((await rowFor('owner')).hasOutgoingInputRequest).toBe(true);
    expect((await rowFor('asked')).hasOutgoingInputRequest).toBe(false); // the recipient did not send it

    const before = (await api('get', 'asked', '/input-requests/mine')).body.find((r: { id: string }) => r.id === req.id);
    expect(before.acknowledgedAt).toBeNull();
    await acknowledge('asked', t, req.id);
    const during = (await api('get', 'asked', '/input-requests/mine')).body.find((r: { id: string }) => r.id === req.id);
    expect(during.acknowledgedAt).not.toBeNull();

    // After the first answer the requester is no longer "waiting"
    await api('post', 'asked', `/${t}/comments`, { body: 'Answer' });
    expect((await rowFor('owner')).hasOutgoingInputRequest).toBe(false);

    // A declined request is not offered to the recipient
    const t2 = await newTicket();
    const declined = await askFor(t2, asked.id, { declinedAt: new Date(), declineReason: 'No' });
    const panel = (await api('get', 'asked', '/input-requests/mine')).body;
    expect(panel.map((r: { id: string }) => r.id)).not.toContain(declined.id);
  });

  // ── Side effects on other features ────────────────────────────────────────

  it('11. someone who declined is not emailed the text of later comments (notify)', async () => {
    const t = await newTicket();
    const req = await askFor(t, asked.id);
    expect((await api('post', 'asked', `/${t}/input-requests/${req.id}/decline`, { reason: 'Not for me' })).status).toBe(200);

    // The reporter comments with the Notify switch on; the only other person involved declined.
    expect((await api('post', 'owner', `/${t}/comments`, { body: 'Update for the thread', notify: true })).status).toBe(201);

    await new Promise((r) => setTimeout(r, 1000));
    const rows = await prisma.email_queue.findMany({
      where: { context: 'work_order_comment_notify', relatedEntityId: t },
      select: { recipients: true },
    });
    expect(rows.flatMap((r) => r.recipients)).not.toContain(asked.email);
  });

  it('12. a group status change answers the caller\'s unlocked request on a member', async () => {
    const t = await newTicket();
    const group = await api('post', 'techCreator', '/groups', { name: 'Answered via group', groupType: 'MANUAL', ticketIds: [t] });
    expect(group.status).toBe(201);
    const req = await askFor(t, askedTech.id);
    await acknowledge('askedTech', t, req.id);

    const res = await api('put', 'askedTech', `/groups/${group.body.group.id}/status`, { status: 'ON_HOLD', notes: 'Waiting on parts' });

    expect(res.status).toBe(200);
    const after = await reload(req.id);
    expect(after.acknowledgedAt).toBeNull(); // locked again
    expect(after.respondedAt).not.toBeNull();
    const history = await prisma.ticketStatusHistory.findMany({ where: { ticketId: t } });
    expect(history).toHaveLength(1);
    expect(history[0].isInputRequestResponse).toBe(true);
  });

  // ── Groups ────────────────────────────────────────────────────────────────

  it('10. a work order that is locked for the caller blocks a bulk group status change, naming it', async () => {
    const t = await newTicket();
    const group = await api('post', 'techCreator', '/groups', { name: 'Locked member', groupType: 'MANUAL', ticketIds: [t] });
    expect(group.status).toBe(201);
    await askFor(t, askedTech.id);
    const number = (await prisma.ticket.findUniqueOrThrow({ where: { id: t } })).ticketNumber;

    const res = await api('put', 'askedTech', `/groups/${group.body.group.id}/status`, { status: 'CLOSED', notes: 'Closing' });

    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).toContain(number);
    expect((await prisma.ticket.findUniqueOrThrow({ where: { id: t } })).status).toBe('OPEN');
  });
});
