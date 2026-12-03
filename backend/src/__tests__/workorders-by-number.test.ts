/**
 * Work order number → id lookup integration tests.
 *
 * GET /api/work-orders/by-number/:number resolves a human-readable work order
 * number (TECH-2026-0001) to its id so a number written in text can be linked.
 * It reuses the same access rules as GET /:id, so it can never reveal a work
 * order the caller could not open.
 *
 * Verified behaviours:
 *   1. Level-5 user (Tech Assistants group, no location restriction) → 200 { id }
 *   2. Level-3 user at the ticket's location → 200
 *   3. Level-3 user at another location → 403
 *   4. Unknown (well-formed) number → 404
 *   5. Malformed number → 400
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
import { signTestAccessToken, makeTokenPayload } from './helpers/auth';

describe('Work order number lookup (GET /by-number/:number)', () => {
  const prisma = getTestPrisma();

  let locationA: { id: string };
  let locationB: { id: string };
  let level3User: { id: string; entraId: string; email: string };
  let adminUser: { id: string; entraId: string; email: string };
  let techUser: { id: string; entraId: string; email: string };
  let techToken: string;
  let woAtA: { id: string };
  let woAtB: { id: string };
  let numberA: string;
  let numberB: string;
  let level3Token: string;
  let adminToken: string;

  // The shared helper creates TEST-… numbers; rename to the real format. The
  // sequence part is random so reruns against a dirty database cannot collide.
  const seq = () => String(Math.floor(Math.random() * 900000) + 100000);

  beforeAll(async () => {
    [locationA, locationB] = await Promise.all([createTestLocation(), createTestLocation()]);
    const techGroup = process.env.ENTRA_TECH_ASSISTANTS_GROUP_ID ?? 'test-wo-level-5-group-id';
    [level3User, adminUser, techUser] = await Promise.all([
      createTestUser({ cachedGroups: ['test-wo-level-3-group-id'] }),
      createTestUser({ role: 'ADMIN', cachedGroups: [] }),
      createTestUser({ cachedGroups: [techGroup] }),
    ]);
    await assignLocationSupervisor(level3User.id, locationA.id);

    [woAtA, woAtB] = await Promise.all([
      createTestWorkOrder({ reportedById: level3User.id, officeLocationId: locationA.id }),
      createTestWorkOrder({ reportedById: adminUser.id, officeLocationId: locationB.id }),
    ]);

    numberA = `TECH-9998-${seq()}`;
    numberB = `TECH-9999-${seq()}`;
    await Promise.all([
      prisma.ticket.update({ where: { id: woAtA.id }, data: { ticketNumber: numberA } }),
      prisma.ticket.update({ where: { id: woAtB.id }, data: { ticketNumber: numberB } }),
    ]);

    level3Token = signTestAccessToken(
      makeTokenPayload(level3User, {
        groups: [process.env.ENTRA_SCHOOL_MAINTENANCE_GROUP_ID ?? 'test-wo-level-3-group-id'],
      }),
    );
    adminToken = signTestAccessToken(
      makeTokenPayload(adminUser, { groups: [], roles: ['ADMIN'], role: 'ADMIN' }),
    );
    techToken = signTestAccessToken(makeTokenPayload(techUser, { groups: [techGroup] }));
  });

  afterAll(async () => {
    await cleanupTickets([woAtA.id, woAtB.id]);
    await cleanupUsers([level3User.id, adminUser.id, techUser.id]);
    await cleanupLocations([locationA.id, locationB.id]);
  });

  const lookup = (token: string, number: string) =>
    request(app).get(`/api/work-orders/by-number/${number}`).set('Cookie', `access_token=${token}`);

  it('1. a level-5 user resolves a number to the work order id', async () => {
    const res = await lookup(techToken, numberA);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ id: woAtA.id });
  });

  it('2. a level-3 user at the work order\'s location can resolve it', async () => {
    const res = await lookup(level3Token, numberA);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ id: woAtA.id });
  });

  it('3. a level-3 user at another location is refused', async () => {
    const res = await lookup(level3Token, numberB);
    expect(res.status).toBe(403);
    expect(res.body.id).toBeUndefined();
  });

  it('4. an unknown but well-formed number returns 404', async () => {
    const res = await lookup(adminToken, 'TECH-1900-0000');
    expect(res.status).toBe(404);
  });

  it('5. a malformed number returns 400', async () => {
    const res = await lookup(adminToken, 'not-a-number');
    expect(res.status).toBe(400);
  });
});
