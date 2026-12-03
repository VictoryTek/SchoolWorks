/**
 * Work order details edit integration tests.
 *
 * PUT /api/work-orders/:id/details lets the reporter correct Location, Room,
 * Department/Program and Category after submission. It is a separate, narrow
 * endpoint (not PUT /:id, which needs level 3 and exposes equipment fields).
 *
 * Verified behaviours:
 *   1. Reporter (level 2) changes all four fields → persisted, other fields untouched
 *   2. A non-reporter, even level 5, is refused (403) and nothing changes
 *   3. A CLOSED work order cannot be edited (400)
 *   4. A room from another location is refused (400)
 *   5. Changing the location while keeping the old room is refused (400)
 *   6. A category from the other department is refused (400)
 *   7. Partial body only touches the sent field; unknown keys (priority) are ignored
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import crypto from 'crypto';
import app from '../app';
import { getTestPrisma, createTestUser, createTestWorkOrder, cleanupTickets, cleanupUsers } from './helpers/db';
import { signTestAccessToken, makeTokenPayload, csrfPair } from './helpers/auth';

describe('Work order details edit (reporter only)', () => {
  const prisma = getTestPrisma();
  const uid = () => crypto.randomUUID().slice(0, 8);

  const staffGroup = process.env.ENTRA_ALL_STAFF_GROUP_ID ?? 'test-allstaff-group-id';
  const techGroup = process.env.ENTRA_TECH_ASSISTANTS_GROUP_ID ?? 'test-wo-level-5-group-id';

  let reporter: { id: string; entraId: string; email: string };
  let tech: { id: string; entraId: string; email: string };
  let reporterToken: string;
  let techToken: string;

  let locA: { id: string };
  let locB: { id: string };
  let roomA: { id: string };
  let roomA2: { id: string };
  let roomB: { id: string };
  let program: { id: string };
  let techCategory: { id: string };
  let maintCategory: { id: string };
  let techCategory2: { id: string };

  const ticketIds: string[] = [];

  /** A fresh TECHNOLOGY work order reported by `reporter`, at location A / room A. */
  async function newTicket(overrides: { status?: 'OPEN' | 'CLOSED' } = {}) {
    const wo = await createTestWorkOrder({ reportedById: reporter.id, officeLocationId: locA.id });
    ticketIds.push(wo.id);
    await prisma.ticket.update({
      where: { id: wo.id },
      data: { roomId: roomA.id, categoryId: techCategory.id, status: overrides.status ?? 'OPEN' },
    });
    return wo;
  }

  async function putDetails(token: string, id: string, body: Record<string, unknown>) {
    const { cookieStr, headerValue } = csrfPair();
    return request(app)
      .put(`/api/work-orders/${id}/details`)
      .set('Cookie', `access_token=${token}; ${cookieStr}`)
      .set('x-xsrf-token', headerValue)
      .send(body);
  }

  beforeAll(async () => {
    [reporter, tech] = await Promise.all([
      createTestUser({ cachedGroups: [staffGroup] }),
      createTestUser({ cachedGroups: [techGroup] }),
    ]);
    reporterToken = signTestAccessToken(makeTokenPayload(reporter, { groups: [staffGroup] }));
    techToken = signTestAccessToken(makeTokenPayload(tech, { groups: [techGroup] }));

    [locA, locB] = await Promise.all([
      prisma.officeLocation.create({ data: { name: `Test DE A ${uid()}`, type: 'SCHOOL', isActive: true }, select: { id: true } }),
      prisma.officeLocation.create({ data: { name: `Test DE B ${uid()}`, type: 'SCHOOL', isActive: true }, select: { id: true } }),
    ]);
    program = await prisma.officeLocation.create({
      data: { name: `Test DE Program ${uid()}`, type: 'PROGRAM', isActive: true },
      select: { id: true },
    });
    [roomA, roomA2, roomB] = await Promise.all([
      prisma.room.create({ data: { locationId: locA.id, name: `Room A ${uid()}` }, select: { id: true } }),
      prisma.room.create({ data: { locationId: locA.id, name: `Room A2 ${uid()}` }, select: { id: true } }),
      prisma.room.create({ data: { locationId: locB.id, name: `Room B ${uid()}` }, select: { id: true } }),
    ]);
    [techCategory, techCategory2, maintCategory] = await Promise.all([
      prisma.workOrderCategory.create({ data: { name: `Test DE Tech ${uid()}`, module: 'TECHNOLOGY', isActive: true }, select: { id: true } }),
      prisma.workOrderCategory.create({ data: { name: `Test DE Tech2 ${uid()}`, module: 'TECHNOLOGY', isActive: true }, select: { id: true } }),
      prisma.workOrderCategory.create({ data: { name: `Test DE Maint ${uid()}`, module: 'MAINTENANCE', isActive: true }, select: { id: true } }),
    ]);
  });

  afterAll(async () => {
    await cleanupTickets(ticketIds);
    await prisma.workOrderCategory.deleteMany({ where: { id: { in: [techCategory.id, techCategory2.id, maintCategory.id] } } }).catch(() => {});
    await prisma.room.deleteMany({ where: { id: { in: [roomA.id, roomA2.id, roomB.id] } } }).catch(() => {});
    await prisma.officeLocation.deleteMany({ where: { id: { in: [locA.id, locB.id, program.id] } } }).catch(() => {});
    await cleanupUsers([reporter.id, tech.id]);
  });

  it('1. reporter changes location, room, program and category; other fields are untouched', async () => {
    const wo = await newTicket();

    const res = await putDetails(reporterToken, wo.id, {
      officeLocationId: locB.id,
      roomId: roomB.id,
      departmentLocationId: program.id,
      categoryId: techCategory2.id,
    });

    expect(res.status).toBe(200);
    const row = await prisma.ticket.findUniqueOrThrow({ where: { id: wo.id } });
    expect(row.officeLocationId).toBe(locB.id);
    expect(row.roomId).toBe(roomB.id);
    expect(row.departmentLocationId).toBe(program.id);
    expect(row.categoryId).toBe(techCategory2.id);
    expect(row.description).toBe('Test work order');
    expect(row.priority).toBe('LOW');
    expect(row.status).toBe('OPEN');
  });

  it('2. a non-reporter (even level 5) is refused and nothing changes', async () => {
    const wo = await newTicket();

    const res = await putDetails(techToken, wo.id, { officeLocationId: locB.id, roomId: roomB.id });

    expect(res.status).toBe(403);
    const row = await prisma.ticket.findUniqueOrThrow({ where: { id: wo.id } });
    expect(row.officeLocationId).toBe(locA.id);
    expect(row.roomId).toBe(roomA.id);
  });

  it('3. a CLOSED work order cannot be edited', async () => {
    const wo = await newTicket({ status: 'CLOSED' });

    const res = await putDetails(reporterToken, wo.id, { roomId: roomA2.id });

    expect(res.status).toBe(400);
    const row = await prisma.ticket.findUniqueOrThrow({ where: { id: wo.id } });
    expect(row.roomId).toBe(roomA.id);
  });

  it('4. a room that belongs to a different location is refused', async () => {
    const wo = await newTicket();

    const res = await putDetails(reporterToken, wo.id, { roomId: roomB.id });

    expect(res.status).toBe(400);
    const row = await prisma.ticket.findUniqueOrThrow({ where: { id: wo.id } });
    expect(row.roomId).toBe(roomA.id);
  });

  it('5. changing the location while keeping the old room is refused', async () => {
    const wo = await newTicket();

    const res = await putDetails(reporterToken, wo.id, { officeLocationId: locB.id });

    expect(res.status).toBe(400);
    const row = await prisma.ticket.findUniqueOrThrow({ where: { id: wo.id } });
    expect(row.officeLocationId).toBe(locA.id);
  });

  it('6. a category from the other department is refused', async () => {
    const wo = await newTicket();

    const res = await putDetails(reporterToken, wo.id, { categoryId: maintCategory.id });

    expect(res.status).toBe(400);
    const row = await prisma.ticket.findUniqueOrThrow({ where: { id: wo.id } });
    expect(row.categoryId).toBe(techCategory.id);
  });

  it('7. a partial body only touches the sent field and unknown keys are ignored', async () => {
    const wo = await newTicket();
    await prisma.ticket.update({ where: { id: wo.id }, data: { departmentLocationId: program.id } });

    const res = await putDetails(reporterToken, wo.id, { departmentLocationId: null, priority: 'URGENT' });

    expect(res.status).toBe(200);
    const row = await prisma.ticket.findUniqueOrThrow({ where: { id: wo.id } });
    expect(row.departmentLocationId).toBeNull();
    expect(row.officeLocationId).toBe(locA.id);
    expect(row.roomId).toBe(roomA.id);
    expect(row.categoryId).toBe(techCategory.id);
    expect(row.priority).toBe('LOW');
  });
});
