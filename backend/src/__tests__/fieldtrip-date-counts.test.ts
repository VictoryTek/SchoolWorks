/**
 * Field trip date-counts (bus quota) integration tests.
 *
 * GET /api/field-trips/date-counts backs the bus/driver daily quota in the request form
 * and the calendar. Trips are stored at noon on their date, and the client asks with
 * plain YYYY-MM-DD dates, so the END date of the range must cover that whole day.
 * (Before the fix a one-day lookup always came back empty, so the form never learned a
 * date was full and never asked for the "I'm arranging my own transportation"
 * acknowledgement; the server then refused the submit.)
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import app from '../app';
import { getTestPrisma, createTestUser, cleanupUsers } from './helpers/db';
import { signTestAccessToken, makeTokenPayload } from './helpers/auth';

describe('Field trip date counts', () => {
  const prisma = getTestPrisma();
  const staffGroup = process.env.ENTRA_ALL_STAFF_GROUP_ID ?? 'test-allstaff-group-id';

  let staff: { id: string; entraId: string; email: string };
  let token: string;

  /** Same expression the request form uses to send a trip date. */
  const noon = (day: string) => new Date(`${day}T12:00:00`);

  async function makeTrip(
    day: string,
    overrides: { returnDate?: string; status?: string; transportationNeeded?: boolean } = {},
  ) {
    return prisma.fieldTripRequest.create({
      data: {
        submittedById: staff.id,
        submitterEmail: staff.email,
        teacherName: 'Test Teacher',
        schoolBuilding: 'Test School',
        gradeClass: '5th',
        studentCount: 20,
        tripDate: noon(day),
        returnDate: overrides.returnDate ? noon(overrides.returnDate) : null,
        isOvernightTrip: !!overrides.returnDate,
        destination: 'Test Destination',
        purpose: 'Date count test trip',
        departureTime: '8:00 AM',
        returnTime: '2:00 PM',
        transportationNeeded: overrides.transportationNeeded ?? true,
        status: overrides.status ?? 'PENDING_BOOKKEEPER',
      },
      select: { id: true },
    });
  }

  async function counts(from: string, to: string) {
    const res = await request(app)
      .get(`/api/field-trips/date-counts?from=${from}&to=${to}`)
      .set('Cookie', `access_token=${token}`);
    expect(res.status).toBe(200);
    return res.body as Record<string, number>;
  }

  beforeAll(async () => {
    staff = await createTestUser({ cachedGroups: [staffGroup] });
    token = signTestAccessToken(makeTokenPayload(staff, { groups: [staffGroup] }));
  });

  afterAll(async () => {
    await prisma.fieldTripRequest.deleteMany({ where: { submittedById: staff.id } });
    await cleanupUsers([staff.id]);
  });

  it('a one-day lookup counts the trips booked on that day (a full day reads 8)', async () => {
    const day = '2031-06-17';
    for (let i = 0; i < 8; i++) await makeTrip(day);

    expect(await counts(day, day)).toEqual({ [day]: 8 });
  });

  it('the last day of a range is included', async () => {
    await makeTrip('2031-07-31');

    const result = await counts('2031-07-01', '2031-07-31');
    expect(result['2031-07-31']).toBe(1);
  });

  it('a multi-day trip counts every day of its span, including the last', async () => {
    await makeTrip('2031-08-10', { returnDate: '2031-08-12' });

    expect(await counts('2031-08-10', '2031-08-12')).toEqual({
      '2031-08-10': 1,
      '2031-08-11': 1,
      '2031-08-12': 1,
    });
  });

  it('does not count drafts, denied trips, trips that need no bus, or other days', async () => {
    const day = '2031-09-09';
    await makeTrip(day, { status: 'DRAFT' });
    await makeTrip(day, { status: 'DENIED' });
    await makeTrip(day, { transportationNeeded: false });
    await makeTrip('2031-09-10'); // the next day

    expect(await counts(day, day)).toEqual({});
  });
});
