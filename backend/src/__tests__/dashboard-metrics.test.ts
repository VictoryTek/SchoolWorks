/**
 * Device Management dashboard — getDashboard() metrics.
 *
 * Covers the "Top Damaged Models" grouping bug (grouped per device but labelled by
 * model, so one model showed up several times), the zero-filled 12-month trend,
 * the open / awaiting-invoice definitions (driven by workflowStep, not the legacy
 * incident status), invoice recovery, repair turnaround, checkout activity, and
 * that a scoped dashboard never includes another school's data.
 */

import crypto from 'crypto';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import {
  getTestPrisma,
  createTestUser,
  createTestLocation,
  cleanupUsers,
  cleanupLocations,
} from './helpers/db';
import { getDashboard, academicYearStart } from '../services/checkoutReport.service';

const DAY = 24 * 60 * 60 * 1000;
const daysAgo = (n: number) => new Date(Date.now() - n * DAY);
const daysAhead = (n: number) => new Date(Date.now() + n * DAY);

describe('getDashboard metrics', () => {
  const prisma = getTestPrisma();
  const uid = crypto.randomUUID().slice(0, 8);

  let tech: { id: string };
  let student: { id: string };
  let locA: string;
  let locB: string;
  let brandId: string;
  let modelId: string;
  let eq: string[] = []; // 3 devices at location A (same model)
  let eqB: string;       // 1 device at location B (same model)
  let eqNoModel: string; // 1 device at location A with no brand/model recorded

  beforeAll(async () => {
    [tech, student] = await Promise.all([createTestUser({}), createTestUser({})]);
    locA = (await createTestLocation()).id;
    locB = (await createTestLocation()).id;

    const brand = await prisma.brands.create({ data: { name: `TestBrand-${uid}` }, select: { id: true } });
    brandId = brand.id;
    const model = await prisma.models.create({ data: { name: `TestModel-${uid}`, brandId }, select: { id: true } });
    modelId = model.id;

    for (let i = 0; i < 3; i++) {
      const e = await prisma.equipment.create({
        data: { assetTag: `DASH-A${i}-${uid}`, name: `Laptop A${i}`, brandId, modelId, officeLocationId: locA },
        select: { id: true },
      });
      eq.push(e.id);
    }
    eqB = (await prisma.equipment.create({
      data: { assetTag: `DASH-B-${uid}`, name: 'Laptop B', brandId, modelId, officeLocationId: locB },
      select: { id: true },
    })).id;

    eqNoModel = (await prisma.equipment.create({
      data: { assetTag: `DASH-NM-${uid}`, name: 'Unlabelled device', officeLocationId: locA },
      select: { id: true },
    })).id;

    const base = { reportedBy: tech.id, reportedAt: new Date() };

    // Location A — eight incidents. Seven are on the same model across three devices.
    const open1 = await prisma.damageIncident.create({ data: { ...base, equipmentId: eq[0], damageType: 'broken_screen', severity: 'minor', intent: 'accidental', workflowStep: 'DAMAGE_REPORTED' }, select: { id: true } });
    const invoiced = await prisma.damageIncident.create({ data: { ...base, equipmentId: eq[1], damageType: 'broken_hinge', severity: 'moderate', intent: 'accidental', workflowStep: 'IN_REPAIR' }, select: { id: true } });
    await prisma.damageIncident.create({ data: { ...base, equipmentId: eq[2], damageType: 'physical_damage', severity: 'severe', intent: 'accidental', workflowStep: 'CLOSED' } });
    await prisma.damageIncident.create({ data: { ...base, equipmentId: eq[0], damageType: 'liquid_damage', severity: 'minor', intent: 'not_user_caused', workflowStep: 'PENDING_REPAIR' } });
    await prisma.damageIncident.create({ data: { ...base, equipmentId: eq[0], damageType: 'other', severity: 'minor', intent: null, workflowStep: null } }); // legacy row
    // Open, no invoice, intent never recorded → counts as awaiting invoice.
    await prisma.damageIncident.create({ data: { ...base, equipmentId: eq[2], damageType: 'missing_keys', severity: 'minor', intent: null, workflowStep: 'DAMAGE_REPORTED' } });
    // Manually resolved through the legacy status field → not open even though workflowStep is not CLOSED.
    await prisma.damageIncident.create({ data: { ...base, equipmentId: eq[2], damageType: 'other', severity: 'minor', intent: 'accidental', workflowStep: 'DAMAGE_REPORTED', status: 'resolved' } });
    // Device with no model recorded → must not become an "Unknown" row in Top Damaged Models.
    await prisma.damageIncident.create({ data: { ...base, equipmentId: eqNoModel, damageType: 'other', severity: 'minor', workflowStep: 'CLOSED' } });

    // Location B — must never show up in location A's dashboard.
    const otherSchool = await prisma.damageIncident.create({ data: { ...base, equipmentId: eqB, damageType: 'broken_screen', severity: 'total_loss', workflowStep: 'DAMAGE_REPORTED' }, select: { id: true } });

    const inv = (suffix: string, incidentId: string, amount: number, status: string, dueDate: Date) =>
      prisma.damageInvoice.create({
        data: {
          invoiceNumber: `INV-DASH-${uid}-${suffix}`,
          damageIncidentId: incidentId,
          recipientEmail: 'parent@example.test',
          amount,
          status,
          dueDate,
          createdBy: tech.id,
        },
      });
    await inv('PAID', invoiced.id, 100, 'paid', daysAgo(5));
    await inv('WAIV', invoiced.id, 20, 'waived', daysAgo(5));
    await inv('SENT', invoiced.id, 50, 'sent', daysAgo(10));        // overdue
    await inv('COLL', invoiced.id, 10, 'collections', daysAgo(40)); // overdue
    await inv('DRFT', invoiced.id, 30, 'draft', daysAhead(10));     // outstanding, not overdue
    await inv('OTHR', otherSchool.id, 999, 'sent', daysAgo(10));    // other school

    // Two completed repairs (6 and 10 days) → average 8; one currently at the vendor.
    // Returned just after the academic year starts so they always fall inside it, even on Aug 1.
    const ticket = (suffix: string, equipmentId: string, status: string, sent: Date | null, returned: Date | null) =>
      prisma.repairTicket.create({
        data: { ticketNumber: `RT-DASH-${uid}-${suffix}`, equipmentId, createdBy: tech.id, status, sentForRepairAt: sent, returnedAt: returned },
      });
    const returnedAt = new Date(academicYearStart().getTime() + 60 * 60 * 1000);
    await ticket('R1', eq[0], 'returned', new Date(returnedAt.getTime() - 6 * DAY), returnedAt);
    await ticket('R2', eq[1], 'returned', new Date(returnedAt.getTime() - 10 * DAY), returnedAt);
    await ticket('V1', eq[2], 'sent_to_vendor', daysAgo(3), null);

    // One device out now, one returned 2 days ago (checked out 40 days ago).
    const assignment = (equipmentId: string, checkoutAt: Date, returnedAt: Date | null) =>
      prisma.deviceAssignment.create({
        data: {
          equipmentId, userId: student.id, assigneeType: 'student', checkoutBy: tech.id,
          checkoutAt, checkoutCondition: 'good', returnedAt, locationId: locA,
        },
      });
    await assignment(eq[0], daysAgo(3), null);
    await assignment(eq[1], daysAgo(40), daysAgo(2));
  });

  afterAll(async () => {
    const equipmentIds = [...eq, eqB, eqNoModel];
    await prisma.damageInvoice.deleteMany({ where: { damageIncident: { equipmentId: { in: equipmentIds } } } });
    await prisma.repairTicket.deleteMany({ where: { equipmentId: { in: equipmentIds } } });
    await prisma.deviceAssignment.deleteMany({ where: { equipmentId: { in: equipmentIds } } });
    await prisma.damageIncident.deleteMany({ where: { reportedBy: tech.id } });
    await prisma.equipment.deleteMany({ where: { id: { in: equipmentIds } } });
    await prisma.models.deleteMany({ where: { id: modelId } });
    await prisma.brands.deleteMany({ where: { id: brandId } });
    await cleanupUsers([tech.id, student.id]);
    await cleanupLocations([locA, locB]);
  });

  const scopeA = () => ({ kind: 'scoped' as const, locationIds: [locA] });

  it('1. groups Top Damaged Models by model, not by device', async () => {
    const d = await getDashboard(scopeA());

    expect(d.topDamagedModels).toHaveLength(1);
    expect(d.topDamagedModels[0]).toMatchObject({
      modelName: `TestModel-${uid}`,
      brandName: `TestBrand-${uid}`,
      incidentCount: 7,
      deviceCount: 3,
    });
    // The device with no model recorded does not form an "Unknown" row.
    expect(d.topDamagedModels.some((m) => m.modelName === 'Unknown')).toBe(false);
  });

  it('2. skips device-less incidents for models but still counts them in the type mix', async () => {
    const before = await getDashboard({ kind: 'all' });
    const lone = await prisma.damageIncident.create({
      data: { reportedBy: tech.id, damageType: 'missing_charger', severity: 'minor', workflowStep: 'DAMAGE_REPORTED' },
      select: { id: true },
    });
    const after = await getDashboard({ kind: 'all' });
    await prisma.damageIncident.delete({ where: { id: lone.id } });

    const countOf = (rows: { type: string; count: number }[]) => rows.find((r) => r.type === 'missing_charger')?.count ?? 0;
    expect(countOf(after.damageByType)).toBe(countOf(before.damageByType) + 1);
    expect(after.damageBySeverity.find((s) => s.severity === 'minor')?.count)
      .toBe((before.damageBySeverity.find((s) => s.severity === 'minor')?.count ?? 0) + 1);
    expect(after.topDamagedModels).toEqual(before.topDamagedModels);
  });

  it('3. returns the monthly trend zero-filled across all 12 academic-year months', async () => {
    const d = await getDashboard(scopeA());

    expect(d.damageIncidentsThisYear).toHaveLength(12);
    expect(d.damageIncidentsThisYear[0].month.endsWith('-08')).toBe(true);
    expect(d.damageIncidentsThisYear[11].month.endsWith('-07')).toBe(true);
    expect(d.damageIncidentsThisYear.reduce((s, m) => s + m.count, 0)).toBe(8);
    expect(d.damageIncidentsThisYear.filter((m) => m.count === 0)).toHaveLength(11);
  });

  it('4. counts open incidents from workflowStep and excludes Not User-Caused from awaiting-invoice', async () => {
    const d = await getDashboard(scopeA());

    // open: DAMAGE_REPORTED (accidental) + IN_REPAIR + PENDING_REPAIR (not user-caused)
    //       + DAMAGE_REPORTED with no intent. Not open: CLOSED, the legacy null workflowStep row,
    //       and the manually 'resolved' one.
    expect(d.openIncidentsCount).toBe(4);
    // awaiting invoice: the two DAMAGE_REPORTED ones with no invoice (one with intent never
    // recorded). The IN_REPAIR one already has invoices; the Not User-Caused one is never invoiced.
    expect(d.incidentsAwaitingInvoice).toBe(2);
  });

  it('5. splits invoices into recovery, outstanding and overdue', async () => {
    const d = await getDashboard(scopeA());

    expect(d.outstandingInvoiceCount).toBe(3);        // sent + collections + draft
    expect(d.overdueInvoiceCount).toBe(2);            // sent + collections past due
    expect(d.outstandingInvoiceTotal).toBe('90');     // 50 + 10 + 30 (existing figure, unchanged)
    expect(d.invoiceRecovery).toEqual({
      billed: '210.00',
      collected: '100.00',
      outstanding: '90.00',
      waived: '20.00',
    });
  });

  it('6. computes repair turnaround, returns and checkout activity', async () => {
    const d = await getDashboard(scopeA());

    expect(d.avgRepairTurnaroundDays).toBeCloseTo(8, 0);
    expect(d.devicesInRepairCount).toBe(1);
    expect(d.activeCheckoutsCount).toBe(1);
    expect(d.recentReturnsCount).toBe(1);
    expect(d.checkoutActivity).toHaveLength(8);
    expect(d.checkoutActivity.reduce((s, w) => s + w.checkedOut, 0)).toBe(2);
    expect(d.checkoutActivity.reduce((s, w) => s + w.returned, 0)).toBe(1);
  });

  it('7. never includes another school\'s data when scoped', async () => {
    const a = await getDashboard(scopeA());
    const b = await getDashboard({ kind: 'scoped', locationIds: [locB] });

    expect(a.damageBySeverity.find((s) => s.severity === 'total_loss')).toBeUndefined();
    expect(a.outstandingInvoiceTotal).toBe('90'); // the 999 invoice at school B is absent
    expect(b.topDamagedModels).toHaveLength(1);
    expect(b.topDamagedModels[0]).toMatchObject({ incidentCount: 1, deviceCount: 1 });
    expect(b.openIncidentsCount).toBe(1);
    // School B has no checkouts and none of school A's invoices or assignments leak in.
    expect(b.activeCheckoutsCount).toBe(0);
    expect(b.recentReturnsCount).toBe(0);
    expect(b.checkoutActivity.reduce((s, w) => s + w.checkedOut + w.returned, 0)).toBe(0);
    expect(b.invoiceRecovery.billed).toBe('999.00');
    expect(b.overdueInvoiceCount).toBe(1);
    expect(b.outstandingInvoiceCount).toBe(1);
  });

  it('7b. an unresolved school (no locations) returns the zero state', async () => {
    const d = await getDashboard({ kind: 'scoped', locationIds: [] });

    expect(d.scopeStatus).toBe('unresolved');
    expect(d.openIncidentsCount).toBe(0);
    expect(d.topDamagedModels).toEqual([]);
    expect(d.invoiceRecovery.billed).toBe('0.00');
  });

  it('8. reports null turnaround when no repair was completed this academic year', async () => {
    const d = await getDashboard({ kind: 'scoped', locationIds: [locB] });

    expect(d.avgRepairTurnaroundDays).toBeNull();
  });
});
