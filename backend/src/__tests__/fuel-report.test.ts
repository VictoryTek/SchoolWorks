/**
 * Fuel report integration tests (GET /api/transportation/reports/fuel).
 *
 * The period under test is a custom range in 2033 so other test files (which use 2031 or
 * recent dates) can't change the numbers. Rows are seeded straight through Prisma so the
 * odometer checks in the fuel log don't get in the way of the odd cases (an odometer drop).
 *
 * Period P = 2033-03-01 .. 2033-03-28 (four full 7-day blocks); previous = 2033-02-01 .. 2033-02-28.
 * District fill-ups in P (A = Driver Alpha, B = Driver Beta; gallons, total cost):
 *   D1  diesel regular bus   A  Mar 2: 20 g $80 (odo 10000)   Mar 9: 20 g, NO COST (10140)   Mar 16: 20 g $80 (10300)
 *   D2  diesel regular bus   A  Mar 3, 10, 17, 24: 10 g $40 each (odo 20000, 20070, 20140, then 20100 = a DROP)
 *   D3  diesel regular bus   B  Mar 3, 10, 17: 10 g $40 each (odo 30000, 30072, 30144)
 *   D4  diesel regular bus   B  Mar 4, 11, 18, 25: 10 g $40 each (odo 40000, 40040, 40080, 40120)
 *   G1  gasoline truck       A  Mar 5: 37.854 LITERS ($30) Mar 12, 19: 10 g $30 each (odo 50000, 50150, 50300)
 *   E1  electric car         A  Mar 6: 100 kWh $12   Mar 13: 80 kWh $9.60
 * Trips (outside station): D1 Mar 20 12 g $48 (odo 10400); D2 Mar 22 amount unknown (odo 20200).
 * Previous period: D1 Feb 10 15 g $60 (odo 9800); a trip on D3 Feb 12 5 g (odo 29928).
 * Separate period 2033-06-01..28: LIT (diesel truck) Jun 2: 10 g, Jun 9 and 16: 37.854 LITERS each (odo 1000, 1100, 1200).
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import crypto from 'crypto';
import app from '../app';
import { getTestPrisma, createTestUser, createTestLocation, cleanupUsers, cleanupLocations } from './helpers/db';
import { signTestAccessToken, makeTokenPayload } from './helpers/auth';
import { addDaysYmd, todayYmd } from '../utils/reportingPeriod';
import { FUEL_TIMEZONE } from '../utils/fuelPeriod';

describe('Fuel report', () => {
  const prisma = getTestPrisma();
  const uid = () => crypto.randomUUID().slice(0, 8);

  const secretaryGroup = 'test-transport-secretary-group-id';
  const savedSecretaryEnv = process.env.ENTRA_TRANSPORTATION_SECRETARY_GROUP_ID;

  type TestUser = { id: string; entraId: string; email: string };
  let staff: TestUser;
  let secretary: TestUser;
  let admin: TestUser;
  let driverA: TestUser;
  let driverB: TestUser;
  let tokenStaff: string;
  let tokenSecretary: string;
  let tokenAdmin: string;
  let locationId: string;
  let stationId: string;
  let stationName: string;

  const unitIds: Record<string, string> = {};
  const unitNumbers: Record<string, string> = {};
  const tankIds: Record<string, string> = {};
  const extraUnitIds: string[] = [];

  const today = todayYmd(new Date(), FUEL_TIMEZONE);
  const day = (offset: number) => addDaysYmd(today, offset);
  /** Local midnight of a calendar day: how the fuel log stores an entry date. */
  const localMidnight = (ymd: string) => {
    const [y, m, d] = ymd.split('-').map(Number);
    return new Date(y, m - 1, d);
  };

  const P = { range: 'custom', startDate: '2033-03-01', endDate: '2033-03-28' };

  function get(token: string | null, query: Record<string, string> = P) {
    const req = request(app).get(`/api/transportation/reports/fuel?${new URLSearchParams(query).toString()}`);
    return token ? req.set('Cookie', `access_token=${token}`) : req;
  }

  async function ok(query: Record<string, string> = P) {
    const res = await get(tokenAdmin, query);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return res.body;
  }

  async function fillUp(p: {
    unit: string;
    user: TestUser;
    ymd: string;
    mileage: number;
    gallons?: number | null;
    fuelUnit?: 'gallons' | 'liters' | 'kWh';
    cost?: number | null;
    outside?: boolean;
    tank?: string;
  }) {
    return prisma.fuelConsumptionEntry.create({
      data: {
        transportationUnitId: unitIds[p.unit] ?? p.unit,
        enteredById: p.user.id,
        fuelStationId: p.outside ? null : stationId,
        tankId: p.tank ?? null,
        entryDate: localMidnight(p.ymd),
        fuelAmount: p.gallons === undefined ? 10 : p.gallons,
        fuelUnit: p.fuelUnit ?? 'gallons',
        isOutsideStation: p.outside ?? false,
        mileageAtFueling: p.mileage,
        totalCost: p.cost === undefined ? null : p.cost,
        reportingMonth: p.ymd.slice(0, 7),
      },
      select: { id: true },
    });
  }

  const mkUnit = async (key: string, type: string, fuelType: string, isActive = true) => {
    unitNumbers[key] = `TEST-FR-${key}-${uid()}`;
    unitIds[key] = (
      await prisma.transportationUnit.create({
        data: { unitNumber: unitNumbers[key], type, fuelType, isActive },
        select: { id: true },
      })
    ).id;
  };

  const settingsBefore: { existed: boolean; enabled?: boolean; gallons?: unknown } = { existed: false };

  beforeAll(async () => {
    process.env.ENTRA_TRANSPORTATION_SECRETARY_GROUP_ID = secretaryGroup;
    [staff, secretary, admin, driverA, driverB] = await Promise.all([
      createTestUser({}),
      createTestUser({ cachedGroups: [secretaryGroup] }),
      createTestUser({ role: 'ADMIN' }),
      createTestUser({}),
      createTestUser({}),
    ]);
    await prisma.user.update({ where: { id: driverA.id }, data: { displayName: 'Driver Alpha' } });
    await prisma.user.update({ where: { id: driverB.id }, data: { displayName: 'Driver Beta' } });
    tokenStaff = signTestAccessToken(makeTokenPayload(staff));
    tokenSecretary = signTestAccessToken(makeTokenPayload(secretary, { groups: [secretaryGroup] }));
    tokenAdmin = signTestAccessToken(makeTokenPayload(admin, { groups: [], roles: ['ADMIN'], role: 'ADMIN' }));

    const location = await prisma.officeLocation.create({
      data: { name: `Test Fuel Station ${uid()}`, type: 'SCHOOL', isActive: true },
      select: { id: true, name: true },
    });
    locationId = location.id;
    stationName = location.name;
    stationId = (
      await prisma.transportationFuelStation.create({
        data: { officeLocationId: locationId, addedById: secretary.id },
        select: { id: true },
      })
    ).id;

    await mkUnit('D1', 'REGULAR_BUS', 'DIESEL');
    await mkUnit('D2', 'REGULAR_BUS', 'DIESEL');
    await mkUnit('D3', 'REGULAR_BUS', 'DIESEL');
    await mkUnit('D4', 'REGULAR_BUS', 'DIESEL');
    await mkUnit('G1', 'TRUCK', 'GASOLINE');
    await mkUnit('E1', 'CAR', 'ELECTRIC');
    await mkUnit('LIT', 'TRUCK', 'DIESEL');
    await mkUnit('TANKUSER', 'TRUCK', 'DIESEL');
    await mkUnit('STALE', 'CAR', 'GASOLINE');
    await mkUnit('IDLE', 'CAR', 'GASOLINE');
    await mkUnit('INACTIVE', 'CAR', 'GASOLINE', false);
    extraUnitIds.push(unitIds.TANKUSER, unitIds.STALE, unitIds.IDLE, unitIds.INACTIVE);

    // ---- district fill-ups in P
    await fillUp({ unit: 'D1', user: driverA, ymd: '2033-03-02', mileage: 10000, gallons: 20, cost: 80 });
    await fillUp({ unit: 'D1', user: driverA, ymd: '2033-03-09', mileage: 10140, gallons: 20, cost: null });
    await fillUp({ unit: 'D1', user: driverA, ymd: '2033-03-16', mileage: 10300, gallons: 20, cost: 80 });
    for (const [ymd, odo] of [['2033-03-03', 20000], ['2033-03-10', 20070], ['2033-03-17', 20140]] as const) {
      await fillUp({ unit: 'D2', user: driverA, ymd, mileage: odo, cost: 40 });
    }
    await fillUp({ unit: 'D2', user: driverA, ymd: '2033-03-24', mileage: 20100, cost: 40 }); // odometer drop
    for (const [ymd, odo] of [['2033-03-03', 30000], ['2033-03-10', 30072], ['2033-03-17', 30144]] as const) {
      await fillUp({ unit: 'D3', user: driverB, ymd, mileage: odo, cost: 40 });
    }
    for (const [ymd, odo] of [['2033-03-04', 40000], ['2033-03-11', 40040], ['2033-03-18', 40080], ['2033-03-25', 40120]] as const) {
      await fillUp({ unit: 'D4', user: driverB, ymd, mileage: odo, cost: 40 });
    }
    await fillUp({ unit: 'G1', user: driverA, ymd: '2033-03-05', mileage: 50000, gallons: 37.854, fuelUnit: 'liters', cost: 30 });
    await fillUp({ unit: 'G1', user: driverA, ymd: '2033-03-12', mileage: 50150, cost: 30 });
    await fillUp({ unit: 'G1', user: driverA, ymd: '2033-03-19', mileage: 50300, cost: 30 });
    await fillUp({ unit: 'E1', user: driverA, ymd: '2033-03-06', mileage: 1000, gallons: 100, fuelUnit: 'kWh', cost: 12 });
    await fillUp({ unit: 'E1', user: driverA, ymd: '2033-03-13', mileage: 1250, gallons: 80, fuelUnit: 'kWh', cost: 9.6 });
    // ---- trips (outside station)
    await fillUp({ unit: 'D1', user: driverA, ymd: '2033-03-20', mileage: 10400, gallons: 12, cost: 48, outside: true });
    await fillUp({ unit: 'D2', user: driverA, ymd: '2033-03-22', mileage: 20200, gallons: null, outside: true });
    // ---- liters in a miles-per-gallon segment (own period, 2033-06-01..28, so the March numbers don't move):
    // 37.854 L is 10 gallons, so 100 miles on each of two liters fill-ups is 10 mpg (2.64 if not converted)
    await fillUp({ unit: 'LIT', user: driverA, ymd: '2033-06-02', mileage: 1000, gallons: 10 });
    await fillUp({ unit: 'LIT', user: driverA, ymd: '2033-06-09', mileage: 1100, gallons: 37.854, fuelUnit: 'liters' });
    await fillUp({ unit: 'LIT', user: driverA, ymd: '2033-06-16', mileage: 1200, gallons: 37.854, fuelUnit: 'liters' });
    // ---- previous period
    await fillUp({ unit: 'D1', user: driverA, ymd: '2033-02-10', mileage: 9800, gallons: 15, cost: 60 });
    await fillUp({ unit: 'D3', user: driverB, ymd: '2033-02-12', mileage: 29928, gallons: 5, outside: true });

    // ---- tanks: T1 has recent use and a delivery; T2 is nearly empty with no use; T3 has a delivery inside P
    const mkTank = async (key: string, fuelType: string, capacity: number, initial: number) => {
      tankIds[key] = (
        await prisma.fuelTank.create({
          data: {
            stationId,
            label: `Tank ${key}`,
            fuelType,
            capacityGallons: capacity,
            initialFillGallons: initial,
            currentFillGallons: initial,
            alertThresholdPercent: 30,
            alertEnabled: true,
            createdById: secretary.id,
          },
          select: { id: true },
        })
      ).id;
    };
    await mkTank('T1', 'DIESEL', 10000, 5000);
    await mkTank('T2', 'GASOLINE', 1000, 100);
    await mkTank('T3', 'DIESEL', 10000, 5000);
    const delivery = (tank: string, ymd: string, gallons: number, perGallon: number) =>
      prisma.fuelTankDelivery.create({
        data: {
          tankId: tankIds[tank],
          enteredById: secretary.id,
          deliveryDate: new Date(`${ymd}T00:00:00Z`),
          gallonsDelivered: gallons,
          costPerGallon: perGallon,
          totalCost: gallons * perGallon,
          vendorName: 'Test Fuel Co',
        },
      });
    await delivery('T1', day(-20), 1000, 3.5);
    await delivery('T3', '2033-03-10', 500, 3.4);
    await fillUp({ unit: 'TANKUSER', user: driverA, ymd: day(-10), mileage: 100, gallons: 200, tank: tankIds.T1 });
    await fillUp({ unit: 'TANKUSER', user: driverA, ymd: day(-3), mileage: 200, gallons: 100, tank: tankIds.T1 });

    // ---- idle units: STALE was last fueled 100 days ago; IDLE and INACTIVE never
    await fillUp({ unit: 'STALE', user: driverA, ymd: day(-100), mileage: 10, gallons: 5 });

    const settings = await prisma.transportationSettings.findUnique({ where: { id: 'singleton' } });
    settingsBefore.existed = !!settings;
    settingsBefore.enabled = settings?.gasFuelThresholdEnabled;
    settingsBefore.gallons = settings?.gasFuelThresholdGallons;
  });

  afterAll(async () => {
    if (savedSecretaryEnv === undefined) delete process.env.ENTRA_TRANSPORTATION_SECRETARY_GROUP_ID;
    else process.env.ENTRA_TRANSPORTATION_SECRETARY_GROUP_ID = savedSecretaryEnv;

    if (settingsBefore.existed) {
      await prisma.transportationSettings.update({
        where: { id: 'singleton' },
        data: {
          gasFuelThresholdEnabled: settingsBefore.enabled as boolean,
          gasFuelThresholdGallons: settingsBefore.gallons as never,
        },
      });
    } else {
      await prisma.transportationSettings.deleteMany({ where: { id: 'singleton' } });
    }

    const allUnitIds = Object.values(unitIds);
    await prisma.fuelConsumptionEntry.deleteMany({ where: { transportationUnitId: { in: allUnitIds } } });
    await prisma.fuelTankDelivery.deleteMany({ where: { tankId: { in: Object.values(tankIds) } } });
    await prisma.fuelTank.deleteMany({ where: { id: { in: Object.values(tankIds) } } });
    await prisma.transportationUnit.deleteMany({ where: { id: { in: allUnitIds } } });
    await prisma.transportationFuelStation.deleteMany({ where: { id: stationId } });
    await cleanupLocations([locationId]);
    await cleanupUsers([staff.id, secretary.id, admin.id, driverA.id, driverB.id]);
  });

  // -------------------------------------------------------------------------
  describe('access and validation', () => {
    it('401 without a token', async () => {
      expect((await get(null)).status).toBe(401);
    });

    it('403 for an ordinary staff member (level 1)', async () => {
      expect((await get(tokenStaff)).status).toBe(403);
    });

    it('200 for the transportation secretary (level 2) and for an admin', async () => {
      expect((await get(tokenSecretary)).status).toBe(200);
      expect((await get(tokenAdmin)).status).toBe(200);
    });

    it('400 for an unknown range, a missing date, reversed dates, a span over 400 days or a year outside 2000-2100', async () => {
      const badQueries: Record<string, string>[] = [
        { range: 'bogus' },
        { range: 'custom', startDate: '2033-03-01' },
        { range: 'custom', startDate: '2033-03-10', endDate: '2033-03-01' },
        { range: 'custom', startDate: '2032-01-01', endDate: '2033-03-01' },
        { range: 'custom', startDate: '1999-01-01', endDate: '1999-02-01' },
        { range: 'custom', startDate: 'not-a-date', endDate: '2033-03-01' },
      ];
      for (const query of badQueries) {
        const res = await get(tokenAdmin, query);
        expect(res.status, JSON.stringify(query)).toBe(400);
      }
    });

    it('defaults to this month when no range is given', async () => {
      const body = (await get(tokenAdmin, {})).body;
      expect(body.meta.range).toBe('thisMonth');
      expect(body.meta.period.startYmd).toBe(`${today.slice(0, 7)}-01`);
      expect(body.meta.period.endYmd).toBe(today);
      expect(body.meta.emailMonth).toBe(today.slice(0, 7));
    });
  });

  // -------------------------------------------------------------------------
  describe('totals, cost and comparison', () => {
    it('stamps the period and the comparison period', async () => {
      const { meta } = await ok();
      expect(meta.period).toMatchObject({ startYmd: '2033-03-01', endYmd: '2033-03-28', isPartial: false });
      expect(meta.previous).toMatchObject({ startYmd: '2033-02-01', endYmd: '2033-02-28' });
      expect(meta.todayYmd).toBe(today);
      expect(meta.emailMonth).toBeNull();
    });

    it('splits district gallons by fuel type, converts liters, and keeps electric (kWh) apart', async () => {
      const { totals } = await ok();
      expect(totals.fillUps).toBe(19);
      expect(totals.dieselGallons).toBeCloseTo(170, 3);
      expect(totals.gasolineGallons).toBeCloseTo(30, 3); // 37.854 L = 10 gal, plus 10 + 10
      expect(totals.otherGallons).toBe(0);
      expect(totals.gallons).toBeCloseTo(200, 3);
      expect(totals.kwh).toBeCloseTo(180, 3);
    });

    it('sums recorded cost, counts the fill-ups with no cost, and prices per gallon over the fill-ups that have one', async () => {
      const { totals } = await ok();
      expect(totals.cost).toBeCloseTo(711.6, 2);
      expect(totals.fillUpsWithCost).toBe(18);
      expect(totals.fillUpsMissingCost).toBe(1);
      // 690 of non-electric cost over the 180 gallons that were paid for (the 20 gal with no cost and kWh are left out)
      expect(totals.costPerGallon).toBeCloseTo(690 / 180, 3);
    });

    it('compares with the previous period, and leaves it null when there is nothing to compare with', async () => {
      const body = await ok();
      expect(body.previousTotals).toMatchObject({ fillUps: 1, cost: 60 });
      expect(body.previousTotals.gallons).toBeCloseTo(15, 3);
      expect(body.previousTotals.dieselGallons).toBeCloseTo(15, 3);

      const empty = await ok({ range: 'custom', startDate: '2033-08-01', endDate: '2033-08-28' });
      expect(empty.totals.fillUps).toBe(0);
      expect(empty.totals.gallons).toBe(0);
      expect(empty.totals.costPerGallon).toBeNull();
      expect(empty.previousTotals).toBeNull();
      expect(empty.units).toEqual([]);
      expect(empty.efficiency.every((e: { mpg: number | null }) => e.mpg === null)).toBe(true);
    });

    it('keeps outside-station fill-ups out of the totals and reports them as trips', async () => {
      const { trips } = await ok();
      expect(trips).toMatchObject({ count: 2, previousCount: 1, withGallons: 1, missingGallons: 1 });
      expect(trips.gallons).toBeCloseTo(12, 3);
      expect(trips.cost).toBeCloseTo(48, 2);
    });
  });

  // -------------------------------------------------------------------------
  describe('trend', () => {
    it('gives gallons per 7-day block, lined up with the previous period, and the blocks add up to the total', async () => {
      const { trend, totals } = await ok();
      expect(trend.labels).toEqual(['Mar 1–7', 'Mar 8–14', 'Mar 15–21', 'Mar 22–28']);
      expect(trend.current.map((n: number) => Math.round(n))).toEqual([60, 60, 60, 20]);
      expect(trend.previous.map((n: number) => Math.round(n))).toEqual([0, 15, 0, 0]);
      expect(trend.current.reduce((a: number, b: number) => a + b, 0)).toBeCloseTo(totals.gallons, 3);
    });
  });

  // -------------------------------------------------------------------------
  describe('units, drivers and efficiency', () => {
    it('lists units that were fueled, biggest first, with gallons, cost and the previous period', async () => {
      const { units } = await ok();
      expect(units[0].unitNumber).toBe(unitNumbers.D1);
      const d1 = units.find((u: { unitNumber: string }) => u.unitNumber === unitNumbers.D1);
      expect(d1).toMatchObject({ fillUps: 3, cost: 160, unitType: 'REGULAR_BUS', fuelType: 'DIESEL' });
      expect(d1.gallons).toBeCloseTo(60, 3);
      expect(d1.previousGallons).toBeCloseTo(15, 3);
      const names = units.map((u: { unitNumber: string }) => u.unitNumber);
      expect(names).not.toContain(unitNumbers.IDLE);
      expect(names).not.toContain(unitNumbers.TANKUSER);
      const e1 = units.find((u: { unitNumber: string }) => u.unitNumber === unitNumbers.E1);
      expect(e1.kwh).toBeCloseTo(180, 3);
      expect(e1.gallons).toBe(0);
      expect(e1.mpg).toBeNull();
    });

    it('estimates miles per gallon from odometer readings, including the previous fill-up and trip fill-ups with a known amount', async () => {
      const { units } = await ok();
      const find = (key: string) => units.find((u: { unitNumber: string }) => u.unitNumber === unitNumbers[key]);
      // D1: 200/20 (from the Feb 10 reading) + 140/20 + 160/20 + 100/12 (the trip) = 600 miles on 72 gallons
      expect(find('D1')).toMatchObject({ segmentCount: 4, miles: 600 });
      expect(find('D1').mpg).toBeCloseTo(600 / 72, 3);
      // D2: the odometer drop and the trip with no amount make no segment
      expect(find('D2')).toMatchObject({ segmentCount: 2, miles: 140 });
      expect(find('D2').mpg).toBeCloseTo(7, 3);
      expect(find('D3').mpg).toBeCloseTo(7.2, 3);
      expect(find('G1').mpg).toBeCloseTo(15, 3);
    });

    it('converts liters to gallons before working out miles per gallon', async () => {
      const { units } = await ok({ range: 'custom', startDate: '2033-06-01', endDate: '2033-06-28' });
      const lit = units.find((u: { unitNumber: string }) => u.unitNumber === unitNumbers.LIT);
      expect(lit).toMatchObject({ segmentCount: 2, miles: 200 });
      expect(lit.mpg).toBeCloseTo(10, 1);
    });

    it('flags a unit far below its peers and leaves the others alone', async () => {
      const { units } = await ok();
      const find = (key: string) => units.find((u: { unitNumber: string }) => u.unitNumber === unitNumbers[key]);
      expect(find('D4').mpg).toBeCloseTo(4, 3);
      expect(find('D4').lowMpg).toBe(true);
      expect(find('D4').peerMedianMpg).toBeCloseTo(7.1, 3);
      expect(find('D1').lowMpg).toBe(false);
      expect(find('G1').lowMpg).toBe(false);
    });

    it('reports fleet efficiency as total miles over total gallons for each fuel', async () => {
      const { efficiency } = await ok();
      const diesel = efficiency.find((e: { fuelType: string }) => e.fuelType === 'DIESEL');
      const gasoline = efficiency.find((e: { fuelType: string }) => e.fuelType === 'GASOLINE');
      // D1 600/72, D2 140/20, D3 216/30, D4 120/30
      expect(diesel).toMatchObject({ unitsMeasured: 4, miles: 1076 });
      expect(diesel.gallons).toBeCloseTo(152, 3);
      expect(diesel.mpg).toBeCloseTo(1076 / 152, 3);
      expect(gasoline.unitsMeasured).toBe(1);
      expect(gasoline.mpg).toBeCloseTo(15, 3);
      expect(diesel.previousMpg).toBeNull();
    });

    it('totals fuel by driver, biggest first', async () => {
      const { drivers } = await ok();
      expect(drivers.map((d: { displayName: string }) => d.displayName)).toEqual(['Driver Alpha', 'Driver Beta']);
      const alpha = drivers[0];
      expect(alpha.gallons).toBeCloseTo(130, 3); // D1 60 + D2 40 + G1 30
      expect(alpha.gasolineGallons).toBeCloseTo(30, 3);
      expect(alpha.fillUps).toBe(12);
      expect(drivers[1].gallons).toBeCloseTo(70, 3);
    });
  });

  // -------------------------------------------------------------------------
  describe('data issues', () => {
    it('lists an odometer reading lower than the one before it', async () => {
      const { dataIssues } = await ok();
      expect(dataIssues.odometerDrops).toHaveLength(1);
      expect(dataIssues.odometerDrops[0]).toMatchObject({
        unitNumber: unitNumbers.D2,
        driverName: 'Driver Alpha',
        entryYmd: '2033-03-24',
        mileage: 20100,
        previousMileage: 20200,
      });
    });

    it('lists fill-ups with no cost', async () => {
      const { dataIssues } = await ok();
      expect(dataIssues.missingCostCount).toBe(1);
      expect(dataIssues.missingCost).toHaveLength(1);
      expect(dataIssues.missingCost[0]).toMatchObject({ unitNumber: unitNumbers.D1, entryYmd: '2033-03-09' });
    });

    it('lists active units with no fill-up in the last 30 days, judged on today and not on the period', async () => {
      const { dataIssues } = await ok();
      const byNumber = new Map<string, { lastFillYmd: string | null }>(
        dataIssues.idleUnits.map((u: { unitNumber: string; lastFillYmd: string | null }) => [u.unitNumber, u]),
      );
      expect(byNumber.get(unitNumbers.IDLE)?.lastFillYmd).toBeNull();
      expect(byNumber.get(unitNumbers.STALE)?.lastFillYmd).toBe(day(-100));
      expect(byNumber.has(unitNumbers.TANKUSER)).toBe(false); // fueled 3 days ago
      expect(byNumber.has(unitNumbers.INACTIVE)).toBe(false); // not an active unit
    });
  });

  // -------------------------------------------------------------------------
  describe('tanks and deliveries', () => {
    it('gives each tank its live level, daily use over the last 30 days, and when it runs out', async () => {
      const { tanks } = await ok();
      const t1 = tanks.find((t: { tankId: string }) => t.tankId === tankIds.T1);
      expect(t1).toMatchObject({ stationName, fuelType: 'DIESEL', capacityGallons: 10000, alertThresholdPercent: 30, belowAlert: false });
      expect(t1.currentGallons).toBeCloseTo(5000 + 1000 - 300, 2);
      expect(t1.percentFull).toBeCloseTo(57, 1);
      expect(t1.usePerDay).toBeCloseTo(10, 3); // 300 gallons over 30 days
      expect(t1.daysLeft).toBe(570);
      expect(t1.runOutYmd).toBe(addDaysYmd(today, 570));
      expect(t1.lastDeliveryYmd).toBe(day(-20));
      expect(t1.lastDeliveryGallons).toBeCloseTo(1000, 2);
    });

    it('flags a tank below its alert level, and shows no days-left for a tank with no recent use', async () => {
      const { tanks } = await ok();
      const t2 = tanks.find((t: { tankId: string }) => t.tankId === tankIds.T2);
      expect(t2.percentFull).toBeCloseTo(10, 1);
      expect(t2.belowAlert).toBe(true);
      expect(t2.usePerDay).toBeNull();
      expect(t2.daysLeft).toBeNull();
      expect(t2.runOutYmd).toBeNull();
      expect(t2.lastDeliveryYmd).toBeNull();
    });

    it('lists only the deliveries inside the period, with the price per gallon', async () => {
      const { deliveries } = await ok();
      expect(deliveries).toHaveLength(1);
      expect(deliveries[0]).toMatchObject({ deliveryYmd: '2033-03-10', stationName, fuelType: 'DIESEL', vendorName: 'Test Fuel Co' });
      expect(deliveries[0].gallons).toBeCloseTo(500, 2);
      expect(deliveries[0].pricePerGallon).toBeCloseTo(3.4, 3);
      expect(deliveries[0].totalCost).toBeCloseTo(1700, 2);
    });
  });

  // -------------------------------------------------------------------------
  describe('gas limit pace (always the current month)', () => {
    it('is null when no limit is set', async () => {
      await prisma.transportationSettings.upsert({
        where: { id: 'singleton' },
        update: { gasFuelThresholdEnabled: false },
        create: { id: 'singleton', gasFuelThresholdEnabled: false },
      });
      expect((await ok()).gasLimit).toBeNull();
    });

    it('shows month-to-date gasoline, the projection and the share of the limit when a limit is set', async () => {
      await prisma.transportationSettings.update({
        where: { id: 'singleton' },
        data: { gasFuelThresholdEnabled: true, gasFuelThresholdGallons: 2400 },
      });
      const before = (await ok()).gasLimit;
      expect(before).toMatchObject({ month: today.slice(0, 7), limitGallons: 2400 });

      await fillUp({ unit: 'STALE', user: driverA, ymd: today, mileage: 500, gallons: 25 });
      const after = (await ok()).gasLimit;
      expect(after.usedGallons - before.usedGallons).toBeCloseTo(25, 3);
      expect(after.projectedGallons).toBeCloseTo((after.usedGallons / after.daysElapsed) * after.daysInMonth, 3);
      // The percentages are rounded to one decimal place.
      expect(Math.abs(after.percentUsed - (after.usedGallons / 2400) * 100)).toBeLessThanOrEqual(0.05);
      expect(Math.abs(after.percentProjected - (after.projectedGallons / 2400) * 100)).toBeLessThanOrEqual(0.05);
      expect(after.daysElapsed).toBe(Number(today.slice(8, 10)));
    });

    it('does not count trip fill-ups or other fuels', async () => {
      const before = (await ok()).gasLimit;
      await fillUp({ unit: 'STALE', user: driverA, ymd: today, mileage: 600, gallons: 40, outside: true });
      await fillUp({ unit: 'TANKUSER', user: driverA, ymd: today, mileage: 300, gallons: 40 }); // diesel
      expect((await ok()).gasLimit.usedGallons).toBeCloseTo(before.usedGallons, 3);
    });
  });
});
