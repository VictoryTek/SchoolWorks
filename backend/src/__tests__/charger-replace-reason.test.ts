/**
 * Charger replace-reason integration tests.
 *
 * Replacing a charger on an active checkout requires a reason (broken | lost),
 * records a ChargerReplacement on the user's record, takes the old charger out
 * of circulation, and refuses to hand that disposed serial out again.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import crypto from 'crypto';
import app from '../app';
import { getTestPrisma, createTestUser, cleanupUsers } from './helpers/db';
import { signTestAccessToken, makeTokenPayload, csrfPair } from './helpers/auth';

describe('Charger replace reason', () => {
  const prisma = getTestPrisma();
  const TECH_GROUP = process.env.ENTRA_TECH_ASSISTANTS_GROUP_ID ?? 'test-wo-level-5-group-id';

  let techUser: { id: string; entraId: string; email: string };
  let student: { id: string; entraId: string; email: string };
  let techToken: string;

  const uid = () => crypto.randomUUID().slice(0, 8);

  beforeAll(async () => {
    [techUser, student] = await Promise.all([
      createTestUser({ cachedGroups: [TECH_GROUP] }),
      createTestUser({}),
    ]);
    techToken = signTestAccessToken(makeTokenPayload(techUser, { groups: [TECH_GROUP] }));
  });

  afterAll(async () => {
    await cleanupUsers([techUser.id, student.id]);
  });

  /** A laptop checked out to the student, optionally already paired with an old charger. */
  async function seedFixture(withCharger = true) {
    const laptop = await prisma.equipment.create({
      data: { assetTag: `TEST-RPL-${uid()}`, name: 'Replace Test Laptop' },
      select: { id: true },
    });
    const oldCharger = await prisma.charger.create({
      data: { serialNumber: `TEST-OLD-${uid()}`, status: withCharger ? 'checked_out' : 'active' },
      select: { id: true, serialNumber: true },
    });
    const assignment = await prisma.deviceAssignment.create({
      data: {
        equipmentId: laptop.id,
        userId: student.id,
        assigneeType: 'student',
        checkoutBy: techUser.id,
        checkoutCondition: 'good',
      },
      select: { id: true },
    });
    const chargerAssignment = withCharger
      ? await prisma.chargerAssignment.create({
          data: {
            chargerId: oldCharger.id,
            deviceAssignmentId: assignment.id,
            userId: student.id,
            assigneeType: 'student',
            checkoutBy: techUser.id,
          },
          select: { id: true },
        })
      : null;
    return { laptop, oldCharger, assignment, chargerAssignment, newSerial: `TEST-NEW-${uid()}` };
  }

  async function cleanupFixture(f: Awaited<ReturnType<typeof seedFixture>>) {
    const pairings = await prisma.chargerAssignment.findMany({
      where: { deviceAssignmentId: f.assignment.id },
      select: { id: true },
    });
    await prisma.chargerReplacement
      .deleteMany({ where: { chargerAssignmentId: { in: pairings.map((p) => p.id) } } })
      .catch(() => {});
    await prisma.chargerAssignment.deleteMany({ where: { deviceAssignmentId: f.assignment.id } }).catch(() => {});
    await prisma.deviceAssignment.deleteMany({ where: { id: f.assignment.id } }).catch(() => {});
    await prisma.charger
      .deleteMany({ where: { serialNumber: { in: [f.oldCharger.serialNumber, f.newSerial] } } })
      .catch(() => {});
    await prisma.equipment.deleteMany({ where: { id: f.laptop.id } }).catch(() => {});
  }

  // assignCharger runs Serializable, so Postgres can abort one of two concurrent
  // writers with a transient serialization failure (surfaces as 500). Retry like
  // a real client would.
  async function postCharger(assignmentId: string, body: Record<string, unknown>) {
    let res: request.Response;
    let attempts = 0;
    do {
      const { cookieStr, headerValue } = csrfPair();
      res = await request(app)
        .post(`/api/device-assignments/${assignmentId}/charger`)
        .set('Cookie', `access_token=${techToken}; ${cookieStr}`)
        .set('x-xsrf-token', headerValue)
        .send(body);
      attempts += 1;
    } while (res.status === 500 && attempts < 3);
    return res;
  }

  it('1. replacing without a reason is rejected and changes nothing', async () => {
    const f = await seedFixture();
    try {
      const res = await postCharger(f.assignment.id, { serialNumber: f.newSerial });
      expect(res.status).toBe(400);

      const old = await prisma.charger.findUnique({ where: { id: f.oldCharger.id } });
      expect(old?.status).toBe('checked_out');
      expect(await prisma.chargerReplacement.count({ where: { chargerAssignmentId: f.chargerAssignment!.id } })).toBe(0);
    } finally {
      await cleanupFixture(f);
    }
  });

  it('2. replacing as lost records the reason, disposes the old charger, and pairs the new one', async () => {
    const f = await seedFixture();
    try {
      const res = await postCharger(f.assignment.id, {
        serialNumber: f.newSerial,
        replaceReason: 'lost',
        replaceNotes: 'Left on the bus',
      });
      expect(res.status).toBe(201);

      const replacements = await prisma.chargerReplacement.findMany({
        where: { chargerAssignmentId: f.chargerAssignment!.id },
      });
      expect(replacements).toHaveLength(1);
      expect(replacements[0].reason).toBe('lost');
      expect(replacements[0].notes).toBe('Left on the bus');
      expect(replacements[0].oldChargerId).toBe(f.oldCharger.id);
      expect(replacements[0].replacedBy).toBe(techUser.id);

      const old = await prisma.charger.findUnique({ where: { id: f.oldCharger.id } });
      expect(old?.status).toBe('disposed');
      expect(old?.isDisposed).toBe(true);
      expect(old?.disposedReason).toBe('lost');
      expect(old?.disposedDate).not.toBeNull();

      const pairing = await prisma.chargerAssignment.findUnique({
        where: { id: f.chargerAssignment!.id },
        include: { charger: true },
      });
      expect(pairing?.charger.serialNumber).toBe(f.newSerial);
      expect(pairing?.charger.status).toBe('checked_out');
      expect(pairing?.returnedAt).toBeNull();
    } finally {
      await cleanupFixture(f);
    }
  });

  it('3. a disposed (broken) charger cannot be assigned again', async () => {
    const f = await seedFixture();
    try {
      const first = await postCharger(f.assignment.id, { serialNumber: f.newSerial, replaceReason: 'broken' });
      expect(first.status).toBe(201);

      const again = await postCharger(f.assignment.id, {
        serialNumber: f.oldCharger.serialNumber,
        replaceReason: 'broken',
      });
      expect(again.status).toBe(409);

      // The refused swap changed nothing: still one replacement, new charger still paired.
      expect(await prisma.chargerReplacement.count({ where: { chargerAssignmentId: f.chargerAssignment!.id } })).toBe(1);
      const pairing = await prisma.chargerAssignment.findUnique({
        where: { id: f.chargerAssignment!.id },
        include: { charger: true },
      });
      expect(pairing?.charger.serialNumber).toBe(f.newSerial);
    } finally {
      await cleanupFixture(f);
    }
  });

  it('4. a first-time assign needs no reason and records no replacement', async () => {
    const f = await seedFixture(false);
    try {
      const res = await postCharger(f.assignment.id, { serialNumber: f.newSerial });
      expect(res.status).toBe(201);

      const pairing = await prisma.chargerAssignment.findUnique({ where: { deviceAssignmentId: f.assignment.id } });
      expect(pairing).not.toBeNull();
      expect(await prisma.chargerReplacement.count({ where: { chargerAssignmentId: pairing!.id } })).toBe(0);
    } finally {
      await cleanupFixture(f);
    }
  });

  it('5. an unknown reason value is rejected', async () => {
    const f = await seedFixture();
    try {
      const res = await postCharger(f.assignment.id, { serialNumber: f.newSerial, replaceReason: 'stolen' });
      expect(res.status).toBe(400);
      expect(await prisma.chargerReplacement.count({ where: { chargerAssignmentId: f.chargerAssignment!.id } })).toBe(0);
    } finally {
      await cleanupFixture(f);
    }
  });

  it("6. the user's checkout history includes the replaced charger and why", async () => {
    const f = await seedFixture();
    try {
      const res = await postCharger(f.assignment.id, { serialNumber: f.newSerial, replaceReason: 'broken' });
      expect(res.status).toBe(201);

      const { cookieStr } = csrfPair();
      const history = await request(app)
        .get(`/api/device-assignments/user/${student.id}`)
        .set('Cookie', `access_token=${techToken}; ${cookieStr}`);
      expect(history.status).toBe(200);

      const row = (history.body as Array<{ id: string; chargerAssignment: { replacements: Array<{ reason: string; oldCharger: { serialNumber: string } }> } | null }>)
        .find((a) => a.id === f.assignment.id);
      expect(row?.chargerAssignment?.replacements).toHaveLength(1);
      expect(row?.chargerAssignment?.replacements[0].reason).toBe('broken');
      expect(row?.chargerAssignment?.replacements[0].oldCharger.serialNumber).toBe(f.oldCharger.serialNumber);
    } finally {
      await cleanupFixture(f);
    }
  });

  it('7. swapping a charger whose pairing was already returned needs no reason and leaves the old row alone', async () => {
    const f = await seedFixture();
    try {
      // The old charger was already checked in (pairing closed) and has since been
      // disposed — it must not be reactivated by a later swap on this checkout.
      await prisma.chargerAssignment.update({
        where: { id: f.chargerAssignment!.id },
        data: { returnedAt: new Date(), returnedBy: techUser.id },
      });
      await prisma.charger.update({
        where: { id: f.oldCharger.id },
        data: { status: 'disposed', isDisposed: true, disposedReason: 'broken' },
      });

      const res = await postCharger(f.assignment.id, { serialNumber: f.newSerial });
      expect(res.status).toBe(201);

      const old = await prisma.charger.findUnique({ where: { id: f.oldCharger.id } });
      expect(old?.status).toBe('disposed');
      expect(old?.isDisposed).toBe(true);
      expect(await prisma.chargerReplacement.count({ where: { chargerAssignmentId: f.chargerAssignment!.id } })).toBe(0);
    } finally {
      await cleanupFixture(f);
    }
  });

  it('8. permanently deleting the equipment also removes its replacement rows', async () => {
    const f = await seedFixture();
    try {
      const res = await postCharger(f.assignment.id, { serialNumber: f.newSerial, replaceReason: 'lost' });
      expect(res.status).toBe(201);

      const { cookieStr, headerValue } = csrfPair();
      const del = await request(app)
        .delete(`/api/inventory/${f.laptop.id}?permanent=true`)
        .set('Cookie', `access_token=${techToken}; ${cookieStr}`)
        .set('x-xsrf-token', headerValue);
      expect(del.status).toBe(200);

      expect(await prisma.equipment.findUnique({ where: { id: f.laptop.id } })).toBeNull();
      expect(await prisma.chargerReplacement.count({ where: { chargerAssignmentId: f.chargerAssignment!.id } })).toBe(0);
    } finally {
      await cleanupFixture(f);
    }
  });
});
