/**
 * User directory — GET /api/users/directory
 *
 * A paginated, display-safe user list for the Device Management Checkouts "Users"
 * tab. It must be reachable with Device Management access (not admin-only), must
 * never expose the admin-only fields, and must leave the admin-only GET /api/users
 * list locked down.
 */

import crypto from 'crypto';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import app from '../app';
import { getTestPrisma, createTestUser, cleanupUsers } from './helpers/db';
import { signTestAccessToken, makeTokenPayload } from './helpers/auth';

interface DirectoryUser {
  id: string;
  firstName: string | null;
  lastName: string | null;
  email: string;
  [key: string]: unknown;
}

describe('GET /api/users/directory', () => {
  const prisma = getTestPrisma();
  const uid = crypto.randomUUID().slice(0, 8);
  const lastName = `Dir${uid}`;

  const techGroup = process.env.ENTRA_TECH_ASSISTANTS_GROUP_ID ?? 'test-wo-level-5-group-id';
  const staffGroup = process.env.ENTRA_ALL_STAFF_GROUP_ID ?? 'test-allstaff-group-id';

  let tech: { id: string; entraId: string; email: string };
  let plainStaff: { id: string; entraId: string; email: string };
  let techToken: string;
  let staffToken: string;
  const createdIds: string[] = [];

  const makeUser = async (data: {
    firstName: string;
    email: string;
    isActive?: boolean;
    gradeLevel?: string | null;
    jobTitle?: string | null;
  }) => {
    const u = await prisma.user.create({
      data: {
        entraId: `test-entra-${crypto.randomUUID()}`,
        email: data.email,
        firstName: data.firstName,
        lastName,
        displayName: `${data.firstName} ${lastName}`,
        jobTitle: data.jobTitle ?? null,
        department: 'Test Dept',
        officeLocation: 'Test School',
        gradeLevel: data.gradeLevel ?? null,
        isActive: data.isActive ?? true,
      },
      select: { id: true },
    });
    createdIds.push(u.id);
    return u.id;
  };

  const get = (query: string, token = techToken) =>
    request(app).get(`/api/users/directory?${query}`).set('Cookie', `access_token=${token}`);

  beforeAll(async () => {
    [tech, plainStaff] = await Promise.all([
      createTestUser({ cachedGroups: [techGroup] }),
      createTestUser({ cachedGroups: [staffGroup] }),
    ]);
    techToken = signTestAccessToken(makeTokenPayload(tech, { groups: [techGroup] }));
    staffToken = signTestAccessToken(makeTokenPayload(plainStaff, { groups: [staffGroup] }));

    await makeUser({ firstName: 'Alice', email: `alice.${uid}@ocboe.com`, jobTitle: 'Teacher' });
    await makeUser({ firstName: 'Bob', email: `bob.${uid}@students.ocboe.com`, gradeLevel: '05' });
    await makeUser({ firstName: 'Carol', email: `carol.${uid}@STUDENTS.OCBOE.COM`, gradeLevel: 'K' });
    await makeUser({ firstName: 'Dan', email: `dan.${uid}@ocboe.com`, isActive: false });
    for (let i = 0; i < 4; i++) {
      await makeUser({ firstName: `Pg${i}`, email: `pg${i}.${uid}@students.ocboe.com`, gradeLevel: '03' });
    }
  });

  afterAll(async () => {
    await cleanupUsers([tech.id, plainStaff.id, ...createdIds]);
  });

  it('1. requires authentication and Device Management access', async () => {
    const anonymous = await request(app).get('/api/users/directory');
    expect(anonymous.status).toBe(401);

    const noAccess = await get(`search=${lastName}`, staffToken);
    expect(noAccess.status).toBe(403);

    const ok = await get(`search=${lastName}`);
    expect(ok.status).toBe(200);
  });

  it('2. keeps the admin-only user list locked for the same user', async () => {
    const res = await request(app).get('/api/users').set('Cookie', `access_token=${techToken}`);
    expect(res.status).toBe(403);
  });

  it('3. returns only the display fields', async () => {
    const res = await get(`search=${lastName}&limit=1`);

    expect(res.body.users).toHaveLength(1);
    expect(Object.keys(res.body.users[0]).sort()).toEqual([
      'department', 'displayName', 'email', 'employeeId', 'firstName',
      'gradeLevel', 'id', 'jobTitle', 'lastName', 'officeLocation',
    ]);
  });

  it('4. lists active users only and splits students from staff', async () => {
    const all = await get(`search=${lastName}&limit=100`);
    const names = (all.body.users as DirectoryUser[]).map((u) => u.firstName);
    expect(names).toEqual(['Alice', 'Bob', 'Carol', 'Pg0', 'Pg1', 'Pg2', 'Pg3']); // Dan is inactive

    const students = await get(`search=${lastName}&limit=100&accountType=student`);
    expect((students.body.users as DirectoryUser[]).map((u) => u.firstName))
      .toEqual(['Bob', 'Carol', 'Pg0', 'Pg1', 'Pg2', 'Pg3']); // includes the upper-case domain

    const staff = await get(`search=${lastName}&limit=100&accountType=staff`);
    expect((staff.body.users as DirectoryUser[]).map((u) => u.firstName)).toEqual(['Alice']);
  });

  it('5. searches by full name, last name and email, and returns nothing for a miss', async () => {
    const full = await get(`search=${encodeURIComponent(`Alice ${lastName}`)}`);
    expect((full.body.users as DirectoryUser[]).map((u) => u.firstName)).toEqual(['Alice']);

    const reversed = await get(`search=${encodeURIComponent(`${lastName} bob`)}`);
    expect((reversed.body.users as DirectoryUser[]).map((u) => u.firstName)).toEqual(['Bob']);

    const byEmail = await get(`search=carol.${uid}`);
    expect((byEmail.body.users as DirectoryUser[]).map((u) => u.firstName)).toEqual(['Carol']);

    const miss = await get(`search=Nobody${uid}`);
    expect(miss.body.users).toEqual([]);
    expect(miss.body.pagination.totalCount).toBe(0);
  });

  it('6. pages consistently with no overlap', async () => {
    const pages = await Promise.all([1, 2, 3].map((p) => get(`search=${lastName}&limit=3&page=${p}`)));

    expect(pages[0].body.pagination).toEqual({ page: 1, limit: 3, totalCount: 7, totalPages: 3 });
    const ids = pages.flatMap((p) => (p.body.users as DirectoryUser[]).map((u) => u.id));
    expect(ids).toHaveLength(7);
    expect(new Set(ids).size).toBe(7);
    expect(pages.map((p) => p.body.users.length)).toEqual([3, 3, 1]);
  });

  it('7. rejects an out-of-range limit', async () => {
    const res = await get(`search=${lastName}&limit=101`);
    expect(res.status).toBe(400);
  });
});
