/**
 * Work order comment "notify" integration tests.
 *
 * POST /api/work-orders/:id/comments accepts an optional `notify` flag. When
 * true, the submitter and everyone with an active input request on the work
 * order are emailed (the commenter is excluded). Internal (staff-only)
 * comments never notify, because the submitter cannot see them.
 *
 * Observable signal: email_queue rows with context 'work_order_comment_notify'.
 *
 * Verified behaviours:
 *   1. notify:true → submitter and input-request recipient emailed, commenter not
 *   2. notify omitted → nobody emailed
 *   3. notify:true on an internal comment → nobody emailed
 *   4. the submitter commenting is not emailed about their own comment
 *   5. a dismissed input request is not emailed
 *   6. nobody left to notify → no email at all
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import app from '../app';
import { getTestPrisma, createTestUser, createTestLocation, createTestWorkOrder, cleanupTickets, cleanupUsers, cleanupLocations } from './helpers/db';
import { signTestAccessToken, makeTokenPayload, csrfPair } from './helpers/auth';

describe('Work order comment notify', () => {
  const prisma = getTestPrisma();

  const staffGroup = process.env.ENTRA_ALL_STAFF_GROUP_ID ?? 'test-allstaff-group-id';
  const techGroup = process.env.ENTRA_TECH_ASSISTANTS_GROUP_ID ?? 'test-wo-level-5-group-id';

  type TestUser = { id: string; entraId: string; email: string };
  let reporter: TestUser;
  let tech: TestUser;
  let asked: TestUser;
  let dismissed: TestUser;
  let reporterToken: string;
  let techToken: string;
  let location: { id: string };
  const ticketIds: string[] = [];

  async function newTicket() {
    const wo = await createTestWorkOrder({ reportedById: reporter.id, officeLocationId: location.id });
    ticketIds.push(wo.id);
    return wo;
  }

  const askForInput = (ticketId: string, userId: string, dismissedAt: Date | null = null) =>
    prisma.ticketInputRequest.create({
      data: { ticketId, requestedById: tech.id, requestedOfId: userId, dismissedAt },
    });

  async function comment(token: string, ticketId: string, body: Record<string, unknown>) {
    const { cookieStr, headerValue } = csrfPair();
    return request(app)
      .post(`/api/work-orders/${ticketId}/comments`)
      .set('Cookie', `access_token=${token}; ${cookieStr}`)
      .set('x-xsrf-token', headerValue)
      .send(body);
  }

  const notifyRows = (ticketId: string) =>
    prisma.email_queue.findMany({
      where: { context: 'work_order_comment_notify', relatedEntityId: ticketId },
      select: { recipients: true, subject: true },
    });

  // Positive cases: wait until the fire-and-forget email lands.
  async function waitForRows(ticketId: string, timeoutMs = 3000) {
    const deadline = Date.now() + timeoutMs;
    let rows = await notifyRows(ticketId);
    while (rows.length === 0 && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 200));
      rows = await notifyRows(ticketId);
    }
    return rows;
  }

  // Negative cases: give a wrongly-sent email time to land before asserting none did.
  async function settledRows(ticketId: string) {
    await new Promise((r) => setTimeout(r, 1000));
    return notifyRows(ticketId);
  }

  beforeAll(async () => {
    [reporter, tech, asked, dismissed] = await Promise.all([
      createTestUser({ cachedGroups: [staffGroup] }),
      createTestUser({ cachedGroups: [techGroup] }),
      createTestUser({ cachedGroups: [staffGroup] }),
      createTestUser({ cachedGroups: [staffGroup] }),
    ]);
    reporterToken = signTestAccessToken(makeTokenPayload(reporter, { groups: [staffGroup] }));
    techToken = signTestAccessToken(makeTokenPayload(tech, { groups: [techGroup] }));
    location = await createTestLocation();
  });

  afterAll(async () => {
    await cleanupTickets(ticketIds); // cascades comments and input requests
    await cleanupUsers([reporter.id, tech.id, asked.id, dismissed.id]);
    await cleanupLocations([location.id]);
  });

  it('1. notify:true emails the submitter and the input-request recipient, not the commenter', async () => {
    const wo = await newTicket();
    await askForInput(wo.id, asked.id);

    const res = await comment(techToken, wo.id, { body: 'Replaced the cable, please confirm.', notify: true });

    expect(res.status).toBe(201);
    const rows = await waitForRows(wo.id);
    expect(rows).toHaveLength(1);
    const recipients = rows[0].recipients;
    expect(recipients).toContain(reporter.email);
    expect(recipients).toContain(asked.email);
    expect(recipients).not.toContain(tech.email);
  });

  it('2. without notify nobody is emailed', async () => {
    const wo = await newTicket();

    const res = await comment(techToken, wo.id, { body: 'Looking into this now.' });

    expect(res.status).toBe(201);
    expect(await settledRows(wo.id)).toHaveLength(0);
  });

  it('3. notify on an internal comment emails nobody', async () => {
    const wo = await newTicket();

    const res = await comment(techToken, wo.id, { body: 'Staff note: parts on order.', isInternal: true, notify: true });

    expect(res.status).toBe(201);
    expect(res.body.isInternal).toBe(true);
    expect(await settledRows(wo.id)).toHaveLength(0);
  });

  it('4. the submitter commenting is not emailed about their own comment', async () => {
    const wo = await newTicket();
    await askForInput(wo.id, asked.id);

    const res = await comment(reporterToken, wo.id, { body: 'It is happening again.', notify: true });

    expect(res.status).toBe(201);
    const rows = await waitForRows(wo.id);
    expect(rows).toHaveLength(1);
    expect(rows[0].recipients).toContain(asked.email);
    expect(rows[0].recipients).not.toContain(reporter.email);
  });

  it('5. a dismissed input request is not emailed', async () => {
    const wo = await newTicket();
    await askForInput(wo.id, dismissed.id, new Date());

    const res = await comment(techToken, wo.id, { body: 'Update for everyone.', notify: true });

    expect(res.status).toBe(201);
    const rows = await waitForRows(wo.id);
    expect(rows).toHaveLength(1);
    expect(rows[0].recipients).toContain(reporter.email);
    expect(rows[0].recipients).not.toContain(dismissed.email);
  });

  it('6. nobody left to notify sends no email', async () => {
    const wo = await newTicket(); // no input requests; the submitter is the commenter

    const res = await comment(reporterToken, wo.id, { body: 'Adding a detail.', notify: true });

    expect(res.status).toBe(201);
    expect(await settledRows(wo.id)).toHaveLength(0);
  });
});
