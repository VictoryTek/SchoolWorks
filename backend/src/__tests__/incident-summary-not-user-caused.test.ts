/**
 * Incident summary — "Not User-Caused" exclusion.
 *
 * getUserIncidentSummary drives the wizard's 3-incident "Consultation Required"
 * gate. That gate flags a pattern of user-caused incidents, so incidents recorded
 * as intent 'not_user_caused' must not count toward it (totalCount /
 * recentIncidents). The general-purpose allTotalCount still includes them, and
 * incidents with no intent (older rows) keep counting.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { getTestPrisma, createTestUser, cleanupUsers } from './helpers/db';
import { getUserIncidentSummary } from '../services/damageIncident.service';

describe('Incident summary excludes Not User-Caused incidents from the consultation count', () => {
  const prisma = getTestPrisma();

  let techUser: { id: string };
  let student: { id: string };

  beforeAll(async () => {
    [techUser, student] = await Promise.all([createTestUser({}), createTestUser({})]);

    // All four are user-only incidents (no device linked), which is the set the
    // consultation count is scoped to.
    const base = {
      userId: student.id,
      reportedBy: techUser.id,
      damageType: 'other',
      severity: 'minor',
    };
    await prisma.damageIncident.createMany({
      data: [
        { ...base, intent: 'accidental' },
        { ...base, intent: null }, // legacy row recorded before intent existed
        { ...base, intent: 'not_user_caused' },
        { ...base, intent: 'not_user_caused' },
      ],
    });
  });

  afterAll(async () => {
    await prisma.damageIncident.deleteMany({ where: { userId: student.id } });
    await cleanupUsers([techUser.id, student.id]);
  });

  it('1. totalCount and recentIncidents count only user-caused (accidental / no-intent) incidents', async () => {
    const summary = await getUserIncidentSummary(student.id);

    expect(summary.totalCount).toBe(2);
    expect(summary.recentIncidents).toHaveLength(2);
  });

  it('2. allTotalCount (general display count) still includes every incident', async () => {
    const summary = await getUserIncidentSummary(student.id);

    expect(summary.allTotalCount).toBe(4);
  });
});
