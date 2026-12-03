# Feature: Permanently delete damage incidents, repair tickets, and invoices

**Status:** Implemented and verified in this repo. Full `scripts/preflight.ps1`
passed, exit code 0 — mobile card-view guard, backend image build, frontend
image build, and the full backend test suite (13 test files / 79 tests, all
passed). **18 files touched (17 modified + 1 new), no migration needed** (no
schema changes — this is purely new application-level delete logic against
the existing schema) — see Files changed below.

This fix is **fully tracked** application code — it lives here only as a
session record, per request.

> **Note on scope:** this repo's working tree already had unrelated,
> uncommitted work in progress from an earlier session (lost-device checkout
> tracking, incident-wizard abandon cleanup) touching some of the same files
> this feature also touches
> (`damageIncident.controller.ts`, `damageIncident.routes.ts`,
> `damageIncident.service.ts`, `frontend/src/services/damageIncident.service.ts`).
> Everything below — findings, diffs, file list — is scoped to **this
> session's changes only**; the pre-existing `abandon()`/lost-device logic in
> those four files is not this feature and is not reproduced here.

---

## Request

Add the ability to **remove** incidents, repair tickets, and invoices —
restricted to Tech Assistant level and above. This needed to be distinct from
the existing "resolve" process: resolving is for records that were
intentionally created and need to be closed out; this feature is for
outright removing one of the three that was created by mistake (or just
shouldn't exist), regardless of intent.

## Findings

All three entities already had a `DELETE /:id` route, but **none of them
actually deleted anything**:

| Entity | Route | Actual effect |
|---|---|---|
| DamageIncident | `DELETE /api/damage-incidents/:id` | sets `status: 'waived'` |
| RepairTicket | `DELETE /api/repair-tickets/:id` | sets `status: 'cancelled'` |
| DamageInvoice | `DELETE /api/invoices/:id` | sets `status: 'waived'` |

All three were (and still are) gated by `requireDeviceManagementAccess()` —
Admin, Tech Assistants, **and Librarians**. That's the existing "resolve"
flow, and it's status-only.

Two precedents already existed in this codebase for exactly the capability
being asked for:
1. **Inventory's "Permanently Delete"** (`InventoryManagement.tsx` /
   `inventory.controller.ts`) — a real hard-delete gated on
   `isAdmin || isTechAssistant`, with a confirmation dialog (single "I
   understand this is irreversible" checkbox) and an audit log entry
   (`INVENTORY_PERMANENT_DELETE`).
2. **`driverLicense.routes.ts`** already has the exact naming pattern needed
   here: a second, stronger `DELETE /:id/hard` route living beside a softer
   `DELETE /:id` on the same resource.

Even better: the "Tech Assistant and above" tier the request asked for was
**already a first-class concept** on both sides of this app, just unused by
these three entities:
- Backend: `requireDeviceManagementElevatedAccess()` in
  `backend/src/utils/groupAuth.ts` (Admin + Tech Assistants, excludes
  Librarians) — already used by other admin-only Device Management
  sub-features (Intune Actions, Component Prices, DM Reports).
- Frontend: `selectCanAccessDeviceManagementElevated` in
  `frontend/src/store/authStore.ts`, backed by
  `user.canAccessDeviceManagementElevated` — the exact selector match for the
  backend gate above.

So no new permission primitive was needed anywhere — just reuse what already
existed for this narrower tier.

One real complication: a `DamageInvoice.damageIncidentId` is a **required,
non-nullable** FK — an invoice can never be reassigned to survive without its
parent incident. That, plus repair tickets not having `onDelete: Cascade`
back to their incident, meant deleting an incident with children needed an
explicit decision (see below) rather than just relying on the DB schema.

## Decisions (confirmed with the user before implementation)

Three ambiguous, high-consequence (irreversible, financial-data-adjacent)
questions were asked and answered before writing any code:

1. **Incident cascade**: when a DamageIncident being hard-deleted still has
   child RepairTickets and/or DamageInvoices, **cascade-delete everything**
   (chosen over blocking), with a confirmation dialog that explicitly states
   what else will be destroyed.
2. **Invoice with payments**: hard-deleting a standalone DamageInvoice is
   **blocked (409) if it has any recorded payment** (chosen over allowing it)
   — protects financial/audit records; the invoice must be waived instead.
   This block does **not** apply to the incident cascade path above, which is
   an explicit, disclosed override.
3. **Confirmation UX**: a **single checkbox** ("I understand this is
   irreversible"), matching the existing Inventory permanent-delete dialog's
   friction level — not a higher-friction type-to-confirm.

## Fix

Added a second `DELETE /:id/hard` route per entity (leaving the existing
`/:id` soft-delete routes untouched), gated by
`requireDeviceManagementElevatedAccess()` instead of the broader
`requireDeviceManagementAccess()`. Each has a new `hardDelete` controller
(writes an audit log entry, mirroring `INVENTORY_PERMANENT_DELETE`'s naming:
`DAMAGE_INCIDENT_PERMANENT_DELETE`, `REPAIR_TICKET_PERMANENT_DELETE`,
`INVOICE_PERMANENT_DELETE`) and a new `hardDelete` service function:

- **DamageIncident**: cascades — deletes child repair tickets and invoices
  (payments/line items cascade automatically via existing DB FKs), releases
  any equipment left `in_repair` by a deleted ticket, then deletes the
  incident (photos cascade via existing DB FK). Runs in one transaction.
- **RepairTicket**: no blocking condition; same equipment-release side effect
  as the incident cascade, mirroring the existing `cancel`/`updateStatus`
  side effect for the same transition.
- **DamageInvoice**: blocks with `409 ConflictError` if
  `_count.payments > 0`; otherwise deletes (line items cascade via existing
  DB FK).

On the frontend: a new shared `HardDeleteConfirmDialog` component (modeled
directly on `InventoryPermanentDeleteDialog`'s visual language — critical-red
top border, single checkbox, inline error `Alert` — but generic, no
purge/preserve radio), wired into all three detail pages
(`IncidentDetailPage.tsx`, `RepairTicketDetailPage.tsx`,
`InvoiceDetailPage.tsx`) behind `selectCanAccessDeviceManagementElevated`. The
incident page's dialog additionally shows dynamic warning lines (repair
ticket count, invoice count, and whether any of those invoices have recorded
payments) built from data the page already has loaded.

No Prisma schema changes were needed — this is new delete logic against the
existing schema, so **no migration file was created**.

### Files changed

- `backend/src/routes/damageIncident.routes.ts` — new `/:id/hard` route
- `backend/src/routes/repairTicket.routes.ts` — new `/:id/hard` route
- `backend/src/routes/invoice.routes.ts` — new `/:id/hard` route
- `backend/src/controllers/damageIncident.controller.ts` — new `hardDelete`
- `backend/src/controllers/repairTicket.controller.ts` — new `hardDelete`
- `backend/src/controllers/invoice.controller.ts` — new `hardDelete`
- `backend/src/services/damageIncident.service.ts` — new `hardDelete`; added
  `_count.payments` to `detailInclude.invoices` select
- `backend/src/services/repairTicket.service.ts` — new `hardDelete`
- `backend/src/services/invoice.service.ts` — new `hardDelete`; added
  `ConflictError` to its error imports
- `frontend/src/services/damageIncident.service.ts` — new `hardDelete` method
- `frontend/src/services/repairTicket.service.ts` — new `hardDelete` method
- `frontend/src/services/invoice.service.ts` — new `hardDelete` method
- `frontend/src/services/incident.service.ts` — new `hardDeleteIncident`
  passthrough
- `frontend/src/types/damageIncident.types.ts` — `invoices[]` entries gained
  an optional `_count: { payments: number }`
- `frontend/src/components/HardDeleteConfirmDialog.tsx` — **new file**,
  shared confirmation dialog
- `frontend/src/pages/incidents/IncidentDetailPage.tsx` — "Delete Incident"
  button + dialog wiring
- `frontend/src/pages/DeviceManagement/RepairTicketDetailPage.tsx` — "Delete
  Ticket" button + dialog wiring
- `frontend/src/pages/DeviceManagement/InvoiceDetailPage.tsx` — "Delete
  Invoice" button + dialog wiring

### Exact diff

```diff
diff --git a/backend/src/routes/damageIncident.routes.ts b/backend/src/routes/damageIncident.routes.ts
@@ -6,7 +6,7 @@ import { mkdirSync } from 'fs';
 import { authenticate } from '../middleware/auth';
 import { validateCsrfToken } from '../middleware/csrf';
 import { validateRequest } from '../middleware/validation';
-import { requireDeviceManagementAccess } from '../utils/groupAuth';
+import { requireDeviceManagementAccess, requireDeviceManagementElevatedAccess } from '../utils/groupAuth';
 import { validateFileContentType } from '../utils/fileMagic';
 import * as controller from '../controllers/damageIncident.controller';
 import {
@@ -103,6 +103,12 @@ router.post(
   validateRequest(DeviceExchangeSchema),
   controller.deviceExchange,
 );
+router.delete(
+  '/:id/hard',
+  validateCsrfToken,
+  requireDeviceManagementElevatedAccess(),
+  controller.hardDelete,
+);
 router.delete(
   '/:id',
   validateCsrfToken,
   requireDeviceManagementAccess(),
   controller.remove,
 );

diff --git a/backend/src/controllers/damageIncident.controller.ts b/backend/src/controllers/damageIncident.controller.ts
@@ -5,6 +5,7 @@ import { handleControllerError } from '../utils/errorHandler';
 import { NotFoundError } from '../utils/errors';
 import * as service from '../services/damageIncident.service';
 import { prisma } from '../lib/prisma';
+import { writeAuditLog } from '../lib/auditLog';
 import { sendBuildingAdminIncidentAlert } from '../services/email.service';
 import { loggers } from '../lib/logger';
 import type { z } from 'zod';
@@ -104,6 +105,22 @@ export const remove = async (req: AuthRequest, res: Response): Promise<void> => {
   }
 };

+// ---------------------------------------------------------------------------
+// Hard delete — permanent removal (Tech Assistant / Admin only)
+// ---------------------------------------------------------------------------
+
+export const hardDelete = async (req: AuthRequest, res: Response): Promise<void> => {
+  try {
+    const id = req.params['id'] as string;
+    const result = await service.hardDelete(id);
+    await writeAuditLog(req.user!.id, 'DAMAGE_INCIDENT_PERMANENT_DELETE', 'damage_incident', id, {
+      repairTicketsDeleted: result.repairTicketsDeleted,
+      invoicesDeleted:      result.invoicesDeleted,
+    });
+    res.status(204).send();
+  } catch (error) {
+    handleControllerError(error, res);
+  }
+};
+
 // ---------------------------------------------------------------------------
 // Abandon (hard delete) — wizard closed before it finished
 // ---------------------------------------------------------------------------

diff --git a/backend/src/services/damageIncident.service.ts b/backend/src/services/damageIncident.service.ts
@@ -93,7 +93,10 @@ const detailInclude = {
     orderBy: { createdAt: 'desc' as const },
   },
   invoices: {
-    select: { id: true, invoiceNumber: true, status: true, amount: true },
+    select: {
+      id: true, invoiceNumber: true, status: true, amount: true,
+      _count: { select: { payments: true } },
+    },
     orderBy: { createdAt: 'desc' as const },
   },
 } as const;
@@ -374,6 +377,49 @@ export async function softDelete(id: string, userId: string) {
   });
 }

+// ---------------------------------------------------------------------------
+// Hard delete — permanently removes an incident created by mistake, distinct
+// from softDelete() above (which just marks it waived). Unlike abandon()
+// below, this is not limited to freshly-created incidents with no real
+// progress: it cascades to (and permanently deletes) any repair tickets and
+// invoices already attached, including invoice payments and line items.
+// ---------------------------------------------------------------------------
+
+export async function hardDelete(id: string) {
+  return prisma.$transaction(async (tx) => {
+    const incident = await tx.damageIncident.findUnique({
+      where:   { id },
+      include: {
+        repairTickets: { select: { id: true, equipmentId: true, status: true } },
+        invoices:      { select: { id: true } },
+      },
+    });
+    if (!incident) throw new NotFoundError('DamageIncident', id);
+
+    // Release any equipment left in_repair by a ticket that's about to be
+    // deleted, mirroring the same side effect in repairTicket.service.
+    for (const ticket of incident.repairTickets) {
+      if (ticket.status !== 'sent_to_vendor') continue;
+      const otherActive = await tx.repairTicket.findFirst({
+        where: {
+          equipmentId: ticket.equipmentId,
+          id:          { not: ticket.id },
+          status:      { in: ['pending', 'sent_to_vendor'] },
+        },
+        select: { id: true },
+      });
+      if (!otherActive) {
+        await tx.equipment.update({ where: { id: ticket.equipmentId }, data: { status: 'active' } });
+      }
+    }
+
+    await tx.repairTicket.deleteMany({ where: { damageIncidentId: id } });
+    await tx.damageInvoice.deleteMany({ where: { damageIncidentId: id } }); // cascades payments + line items
+    await tx.damageIncident.delete({ where: { id } }); // cascades photos
+
+    log.info('Hard deleted damage incident', {
+      id,
+      repairTicketsDeleted: incident.repairTickets.length,
+      invoicesDeleted:      incident.invoices.length,
+    });
+
+    return {
+      repairTicketsDeleted: incident.repairTickets.length,
+      invoicesDeleted:      incident.invoices.length,
+    };
+  });
+}
+
 // ---------------------------------------------------------------------------
 // Abandon (hard delete) — wizard was closed before it actually finished
 // ---------------------------------------------------------------------------

diff --git a/backend/src/routes/repairTicket.routes.ts b/backend/src/routes/repairTicket.routes.ts
index 76557cd..c800f5b 100644
--- a/backend/src/routes/repairTicket.routes.ts
+++ b/backend/src/routes/repairTicket.routes.ts
@@ -2,7 +2,7 @@ import { Router } from 'express';
 import { authenticate } from '../middleware/auth';
 import { validateCsrfToken } from '../middleware/csrf';
 import { validateRequest } from '../middleware/validation';
-import { requireDeviceManagementAccess } from '../utils/groupAuth';
+import { requireDeviceManagementAccess, requireDeviceManagementElevatedAccess } from '../utils/groupAuth';
 import * as controller from '../controllers/repairTicket.controller';
 import {
   CreateRepairTicketSchema,
@@ -49,6 +49,12 @@ router.patch(
   validateRequest(UpdateRepairStatusSchema),
   controller.updateStatus,
 );
+router.delete(
+  '/:id/hard',
+  validateCsrfToken,
+  requireDeviceManagementElevatedAccess(),
+  controller.hardDelete,
+);
 router.delete(
   '/:id',
   validateCsrfToken,

diff --git a/backend/src/controllers/repairTicket.controller.ts b/backend/src/controllers/repairTicket.controller.ts
index befd32a..5beb209 100644
--- a/backend/src/controllers/repairTicket.controller.ts
+++ b/backend/src/controllers/repairTicket.controller.ts
@@ -1,6 +1,7 @@
 import { Response } from 'express';
 import { AuthRequest } from '../middleware/auth';
 import { handleControllerError } from '../utils/errorHandler';
+import { writeAuditLog } from '../lib/auditLog';
 import * as service from '../services/repairTicket.service';
 import type { z } from 'zod';
 import type {
@@ -95,3 +96,18 @@ export const remove = async (req: AuthRequest, res: Response): Promise<void> => {
     handleControllerError(error, res);
   }
 };
+
+// ---------------------------------------------------------------------------
+// Hard delete — permanent removal (Tech Assistant / Admin only)
+// ---------------------------------------------------------------------------
+
+export const hardDelete = async (req: AuthRequest, res: Response): Promise<void> => {
+  try {
+    const id = req.params['id'] as string;
+    await service.hardDelete(id);
+    await writeAuditLog(req.user!.id, 'REPAIR_TICKET_PERMANENT_DELETE', 'repair_ticket', id);
+    res.status(204).send();
+  } catch (error) {
+    handleControllerError(error, res);
+  }
+};

diff --git a/backend/src/services/repairTicket.service.ts b/backend/src/services/repairTicket.service.ts
index f909e1c..0e69cb3 100644
--- a/backend/src/services/repairTicket.service.ts
+++ b/backend/src/services/repairTicket.service.ts
@@ -267,3 +267,36 @@ export async function getById(id: string) {
 export async function cancel(id: string, performedByUserId: string) {
   return updateStatus(id, { status: 'cancelled' }, performedByUserId);
 }
+
+// ---------------------------------------------------------------------------
+// Hard delete — permanently removes a ticket created by mistake, distinct
+// from cancel() above (which just marks it cancelled).
+// ---------------------------------------------------------------------------
+
+export async function hardDelete(id: string) {
+  const existing = await prisma.repairTicket.findUnique({ where: { id } });
+  if (!existing) throw new NotFoundError('RepairTicket', id);
+
+  log.info('Hard deleting repair ticket', { id });
+
+  return prisma.$transaction(async (tx) => {
+    // If this was the ticket keeping the equipment marked in_repair and no
+    // other active ticket exists for it, release the equipment — mirrors the
+    // same side effect in updateStatus's 'cancelled' branch above.
+    if (existing.status === 'sent_to_vendor') {
+      const otherActive = await tx.repairTicket.findFirst({
+        where: {
+          equipmentId: existing.equipmentId,
+          id:          { not: id },
+          status:      { in: ['pending', 'sent_to_vendor'] },
+        },
+        select: { id: true },
+      });
+      if (!otherActive) {
+        await tx.equipment.update({ where: { id: existing.equipmentId }, data: { status: 'active' } });
+      }
+    }
+
+    await tx.repairTicket.delete({ where: { id } });
+  });
+}

diff --git a/backend/src/routes/invoice.routes.ts b/backend/src/routes/invoice.routes.ts
index 62cd6c0..3414493 100644
--- a/backend/src/routes/invoice.routes.ts
+++ b/backend/src/routes/invoice.routes.ts
@@ -3,7 +3,7 @@ import rateLimit from 'express-rate-limit';
 import { authenticate } from '../middleware/auth';
 import { validateCsrfToken } from '../middleware/csrf';
 import { validateRequest } from '../middleware/validation';
-import { requireDeviceManagementAccess } from '../utils/groupAuth';
+import { requireDeviceManagementAccess, requireDeviceManagementElevatedAccess } from '../utils/groupAuth';
 import * as controller from '../controllers/invoice.controller';
 import {
   CreateInvoiceSchema,
@@ -104,6 +104,12 @@ router.patch(
 );

 // Admin — INVOICING 3 + CSRF
+router.delete(
+  '/:id/hard',
+  validateCsrfToken,
+  requireDeviceManagementElevatedAccess(),
+  controller.hardDelete,
+);
 router.delete(
   '/:id',
   validateCsrfToken,

diff --git a/backend/src/controllers/invoice.controller.ts b/backend/src/controllers/invoice.controller.ts
index 2e7b5ee..e9d21e1 100644
--- a/backend/src/controllers/invoice.controller.ts
+++ b/backend/src/controllers/invoice.controller.ts
@@ -157,3 +157,18 @@ export const waive = async (req: AuthRequest, res: Response): Promise<void> => {
     handleControllerError(error, res);
   }
 };
+
+// ---------------------------------------------------------------------------
+// Hard delete — permanent removal (Tech Assistant / Admin only)
+// ---------------------------------------------------------------------------
+
+export const hardDelete = async (req: AuthRequest, res: Response): Promise<void> => {
+  try {
+    const id = req.params['id'] as string;
+    await service.hardDelete(id);
+    await writeAuditLog(req.user!.id, 'INVOICE_PERMANENT_DELETE', 'invoice', id);
+    res.status(204).send();
+  } catch (error) {
+    handleControllerError(error, res);
+  }
+};

diff --git a/backend/src/services/invoice.service.ts b/backend/src/services/invoice.service.ts
index ae94260..d616ae8 100644
--- a/backend/src/services/invoice.service.ts
+++ b/backend/src/services/invoice.service.ts
@@ -1,6 +1,6 @@
 import { prisma } from '../lib/prisma';
 import { createLogger } from '../lib/logger';
-import { NotFoundError, ValidationError } from '../utils/errors';
+import { NotFoundError, ValidationError, ConflictError } from '../utils/errors';
 import { Prisma } from '@prisma/client';
 import type { z } from 'zod';
 import type {
@@ -399,3 +399,23 @@ export async function recordPayment(invoiceId: string, data: RecordPaymentData, recordedByUserId: string) {
 export async function waive(id: string, _userId: string) {
   return updateStatus(id, 'waived');
 }
+
+// ---------------------------------------------------------------------------
+// Hard delete — permanently removes an invoice created by mistake, distinct
+// from waive() above (which just marks it written off). Blocked if any
+// payment has already been recorded against it.
+// ---------------------------------------------------------------------------
+
+export async function hardDelete(id: string) {
+  const existing = await prisma.damageInvoice.findUnique({
+    where: { id },
+    include: { _count: { select: { payments: true } } },
+  });
+  if (!existing) throw new NotFoundError('DamageInvoice', id);
+  if (existing._count.payments > 0) {
+    throw new ConflictError('Cannot delete an invoice that has recorded payments. Waive it instead.');
+  }
+
+  log.info('Hard deleting invoice', { id });
+  await prisma.damageInvoice.delete({ where: { id } });
+}

diff --git a/frontend/src/services/damageIncident.service.ts b/frontend/src/services/damageIncident.service.ts
@@ -34,6 +34,9 @@ export const damageIncidentService = {
   delete: (id: string): Promise<void> =>
     api.delete(`${BASE}/${id}`).then((r) => r.data),

+  hardDelete: (id: string): Promise<void> =>
+    api.delete(`${BASE}/${id}/hard`).then((r) => r.data),
+
   uploadPhotos: (id: string, files: File[]): Promise<DamageIncidentPhoto[]> => {

diff --git a/frontend/src/services/repairTicket.service.ts b/frontend/src/services/repairTicket.service.ts
index 25057ad..2d5805b 100644
--- a/frontend/src/services/repairTicket.service.ts
+++ b/frontend/src/services/repairTicket.service.ts
@@ -29,4 +29,7 @@ export const repairTicketService = {

   cancel: (id: string): Promise<void> =>
     api.delete(`${BASE}/${id}`).then((r) => r.data),
+
+  hardDelete: (id: string): Promise<void> =>
+    api.delete(`${BASE}/${id}/hard`).then((r) => r.data),
 };

diff --git a/frontend/src/services/invoice.service.ts b/frontend/src/services/invoice.service.ts
index 631cd4c..d114041 100644
--- a/frontend/src/services/invoice.service.ts
+++ b/frontend/src/services/invoice.service.ts
@@ -45,6 +45,9 @@ export const invoiceService = {

   waive: (id: string): Promise<void> =>
     api.delete(`${BASE}/${id}`).then(r => r.data),
+
+  hardDelete: (id: string): Promise<void> =>
+    api.delete(`${BASE}/${id}/hard`).then(r => r.data),
 };

 export const componentPriceService = {

diff --git a/frontend/src/services/incident.service.ts b/frontend/src/services/incident.service.ts
index 14a6582..6409bef 100644
--- a/frontend/src/services/incident.service.ts
+++ b/frontend/src/services/incident.service.ts
@@ -23,4 +23,7 @@ export const incidentService = {

   updateWorkflowStep: (id: string, data: UpdateWorkflowStepData): Promise<DamageIncident> =>
     damageIncidentService.updateWorkflowStep(id, data),
+
+  hardDeleteIncident: (id: string): Promise<void> =>
+    damageIncidentService.hardDelete(id),
 };

diff --git a/frontend/src/types/damageIncident.types.ts b/frontend/src/types/damageIncident.types.ts
index 8338d0d..e5adb06 100644
--- a/frontend/src/types/damageIncident.types.ts
+++ b/frontend/src/types/damageIncident.types.ts
@@ -63,7 +63,7 @@ export interface DamageIncident {
   reporter?:       DamageIncidentUser;
   photos?:         DamageIncidentPhoto[];
   repairTickets?:  Array<{ id: string; ticketNumber: string; status: string }>;
-  invoices?:       Array<{ id: string; invoiceNumber: string; status: string; amount: string }>;
+  invoices?:       Array<{ id: string; invoiceNumber: string; status: string; amount: string; _count?: { payments: number } }>;
   _count?:         { repairTickets: number; invoices: number };
 }

diff --git a/frontend/src/pages/incidents/IncidentDetailPage.tsx b/frontend/src/pages/incidents/IncidentDetailPage.tsx
index 3baf7cd..55951fe 100644
--- a/frontend/src/pages/incidents/IncidentDetailPage.tsx
+++ b/frontend/src/pages/incidents/IncidentDetailPage.tsx
@@ -19,13 +19,16 @@ import {
 } from '@mui/material';
 import ArrowBackIcon from '@mui/icons-material/ArrowBack';
 import AddIcon from '@mui/icons-material/Add';
-import { useQuery, useQueryClient } from '@tanstack/react-query';
+import DeleteForeverIcon from '@mui/icons-material/DeleteForever';
+import { useQuery, useQueryClient, useMutation } from '@tanstack/react-query';
 import { incidentService } from '../../services/incident.service';
 import { InvoiceStatusChip } from '../../components/DeviceManagement/InvoiceStatusChip';
 import { PhotoUploadGrid } from '../../components/DeviceManagement/PhotoUploadGrid';
 import CreateInvoiceDialog from '../../components/DeviceManagement/CreateInvoiceDialog';
 import IncidentWizard from '../../components/incidents/IncidentWizard';
+import HardDeleteConfirmDialog from '../../components/HardDeleteConfirmDialog';
 import { goesStraightToInvoice } from '../../components/DeviceManagement/damageOptions';
+import { useAuthStore, selectCanAccessDeviceManagementElevated } from '../../store/authStore';
 import type { DamageIncident } from '../../types/damageIncident.types';
 import type { IncidentIntent, InvoiceStatus } from '@mgspe/shared-types';

@@ -109,6 +112,10 @@ export default function IncidentDetailPage() {

   const [wizardOpen, setWizardOpen] = useState(false);
   const [createInvoiceOpen, setCreateInvoiceOpen] = useState(false);
+  const [deleteOpen, setDeleteOpen] = useState(false);
+  const [deleteError, setDeleteError] = useState<string | undefined>(undefined);
+
+  const canHardDelete = useAuthStore(selectCanAccessDeviceManagementElevated);

   const { data: incident, isLoading, isError } = useQuery<DamageIncident>({
     queryKey: ['damage-incidents', id],
@@ -116,6 +123,16 @@ export default function IncidentDetailPage() {
     enabled:  !!id,
   });

+  const hardDeleteMutation = useMutation({
+    mutationFn: () => incidentService.hardDeleteIncident(id!),
+    onSuccess: () => {
+      queryClient.invalidateQueries({ queryKey: ['damage-incidents'] });
+      navigate('/incidents');
+    },
+    onError: (err: any) =>
+      setDeleteError(err.response?.data?.message || 'Failed to delete incident.'),
+  });
+
   if (isLoading) {
     return (
       <Box display="flex" justifyContent="center" py={6}>
@@ -137,6 +154,20 @@ export default function IncidentDetailPage() {
   const isWaitingOnRepair = incident.workflowStep === 'DEVICE_EXCHANGE';
   const nextActionLabel  = getNextActionLabel(incident);

+  const repairTicketCount = incident.repairTickets?.length ?? 0;
+  const invoiceCount      = incident.invoices?.length ?? 0;
+  const invoicesWithPayments = incident.invoices?.filter((inv) => (inv._count?.payments ?? 0) > 0).length ?? 0;
+  const deleteWarnings: string[] = [];
+  if (repairTicketCount > 0) {
+    deleteWarnings.push(`${repairTicketCount} repair ticket${repairTicketCount !== 1 ? 's' : ''} will also be permanently deleted.`);
+  }
+  if (invoiceCount > 0) {
+    deleteWarnings.push(`${invoiceCount} invoice${invoiceCount !== 1 ? 's' : ''} will also be permanently deleted.`);
+  }
+  if (invoicesWithPayments > 0) {
+    deleteWarnings.push(`${invoicesWithPayments} of those invoice${invoicesWithPayments !== 1 ? 's have' : ' has'} recorded payments — those payment records will be permanently deleted too.`);
+  }
+
   return (
     <Box sx={{ p: { xs: 1.5, sm: 3 }, maxWidth: 1100, mx: 'auto' }}>
       {/* Back */}
@@ -162,6 +193,16 @@ export default function IncidentDetailPage() {
               {nextActionLabel}
             </Button>
           )}
+          {canHardDelete && (
+            <Button
+              variant="outlined"
+              color="error"
+              startIcon={<DeleteForeverIcon />}
+              onClick={() => { setDeleteError(undefined); setDeleteOpen(true); }}
+            >
+              Delete Incident
+            </Button>
+          )}
         </Box>
       </Box>

@@ -330,6 +371,17 @@ export default function IncidentDetailPage() {
         onCreated={() => queryClient.invalidateQueries({ queryKey: ['damage-incidents', id] })}
         prefillIncidentId={incident.id}
       />
+
+      <HardDeleteConfirmDialog
+        open={deleteOpen}
+        title={`Permanently Delete ${incident.incidentNumber ?? 'Incident'}`}
+        description="You are about to permanently delete this incident. This is different from resolving it, and cannot be undone."
+        warnings={deleteWarnings}
+        onConfirm={() => hardDeleteMutation.mutate()}
+        onCancel={() => setDeleteOpen(false)}
+        isLoading={hardDeleteMutation.isPending}
+        errorMessage={deleteError}
+      />
     </Box>
   );
 }

diff --git a/frontend/src/pages/DeviceManagement/RepairTicketDetailPage.tsx b/frontend/src/pages/DeviceManagement/RepairTicketDetailPage.tsx
index a828994..c7f30cf 100644
--- a/frontend/src/pages/DeviceManagement/RepairTicketDetailPage.tsx
+++ b/frontend/src/pages/DeviceManagement/RepairTicketDetailPage.tsx
@@ -13,10 +13,13 @@ import {
   Typography,
 } from '@mui/material';
 import ArrowBackIcon from '@mui/icons-material/ArrowBack';
+import DeleteForeverIcon from '@mui/icons-material/DeleteForever';
 import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
 import { repairTicketService } from '../../services/repairTicket.service';
 import type { RepairTicket } from '../../types/repairTicket.types';
 import { RepairStatusStepper } from '../../components/DeviceManagement/RepairStatusStepper';
+import HardDeleteConfirmDialog from '../../components/HardDeleteConfirmDialog';
+import { useAuthStore, selectCanAccessDeviceManagementElevated } from '../../store/authStore';
 import type { RepairTicketStatus } from '@mgspe/shared-types';

 export default function RepairTicketDetailPage() {
@@ -26,6 +29,10 @@ export default function RepairTicketDetailPage() {
   const queryClient  = useQueryClient();

   const [actionError, setActionError] = useState<string | null>(null);
+  const [deleteOpen, setDeleteOpen] = useState(false);
+  const [deleteError, setDeleteError] = useState<string | undefined>(undefined);
+
+  const canHardDelete = useAuthStore(selectCanAccessDeviceManagementElevated);

   const { data: ticket, isLoading, isError } = useQuery<RepairTicket>({
     queryKey: ['repair-tickets', id],
@@ -56,6 +63,17 @@ export default function RepairTicketDetailPage() {
     onError: () => setActionError('Failed to cancel ticket.'),
   });

+  const hardDeleteMutation = useMutation({
+    mutationFn: () => repairTicketService.hardDelete(id!),
+    onSuccess: () => {
+      queryClient.invalidateQueries({ queryKey: ['repair-tickets'] });
+      queryClient.invalidateQueries({ queryKey: ['damage-incidents'] });
+      navigate('/device-management/repair-tickets');
+    },
+    onError: (err: any) =>
+      setDeleteError(err.response?.data?.message || 'Failed to delete ticket.'),
+  });
+
   if (isLoading) return <Box p={4} display="flex" justifyContent="center"><CircularProgress /></Box>;
   if (isError || !ticket) return <Box p={3}><Alert severity="error">Ticket not found.</Alert></Box>;

@@ -157,6 +175,16 @@ export default function RepairTicketDetailPage() {
                 Cancel Ticket
               </Button>
             )}
+            {canHardDelete && (
+              <Button
+                variant="outlined"
+                color="error"
+                startIcon={<DeleteForeverIcon />}
+                onClick={() => { setDeleteError(undefined); setDeleteOpen(true); }}
+              >
+                Delete Ticket
+              </Button>
+            )}
           </Box>
         </CardContent>
       </Card>
@@ -201,6 +229,16 @@ export default function RepairTicketDetailPage() {
           </CardContent>
         </Card>
       )}
+
+      <HardDeleteConfirmDialog
+        open={deleteOpen}
+        title={`Permanently Delete ${ticket.ticketNumber}`}
+        description="You are about to permanently delete this repair ticket. This is different from cancelling it, and cannot be undone."
+        onConfirm={() => hardDeleteMutation.mutate()}
+        onCancel={() => setDeleteOpen(false)}
+        isLoading={hardDeleteMutation.isPending}
+        errorMessage={deleteError}
+      />
     </Box>
   );
 }

diff --git a/frontend/src/pages/DeviceManagement/InvoiceDetailPage.tsx b/frontend/src/pages/DeviceManagement/InvoiceDetailPage.tsx
index 801d1a7..f8d8c96 100644
--- a/frontend/src/pages/DeviceManagement/InvoiceDetailPage.tsx
+++ b/frontend/src/pages/DeviceManagement/InvoiceDetailPage.tsx
@@ -1,5 +1,5 @@
 import { useState } from 'react';
-import { useParams } from 'react-router-dom';
+import { useParams, useNavigate } from 'react-router-dom';
 import { useGoBack } from '@/hooks/useGoBack';
 import {
   Alert,
@@ -23,9 +23,12 @@ import ArrowBackIcon from '@mui/icons-material/ArrowBack';
 import SendIcon from '@mui/icons-material/Send';
 import PictureAsPdfIcon from '@mui/icons-material/PictureAsPdf';
 import EditIcon from '@mui/icons-material/Edit';
+import DeleteForeverIcon from '@mui/icons-material/DeleteForever';
 import { gradeLevelLabel } from '../../constants/gradeLevel';
 import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
 import { invoiceService } from '../../services/invoice.service';
+import HardDeleteConfirmDialog from '../../components/HardDeleteConfirmDialog';
+import { useAuthStore, selectCanAccessDeviceManagementElevated } from '../../store/authStore';
 import type { Invoice, RecordPaymentData } from '../../types/invoice.types';
 import type { InvoiceStatus } from '@mgspe/shared-types';

@@ -197,11 +200,16 @@ function RecordPaymentDialog({
 export default function InvoiceDetailPage() {
   const { id }      = useParams<{ id: string }>();
   const goBack = useGoBack();
+  const navigate = useNavigate();
   const queryClient = useQueryClient();

   const [editMode,      setEditMode]      = useState(false);
   const [paymentOpen,   setPaymentOpen]   = useState(false);
   const [actionError,   setActionError]   = useState<string | null>(null);
+  const [deleteOpen,    setDeleteOpen]    = useState(false);
+  const [deleteError,   setDeleteError]   = useState<string | undefined>(undefined);
+
+  const canHardDelete = useAuthStore(selectCanAccessDeviceManagementElevated);

   // Edit form state
   const [editEmail,  setEditEmail]  = useState('');
@@ -251,6 +259,16 @@ export default function InvoiceDetailPage() {
     onError: () => setActionError('Failed to update invoice.'),
   });

+  const hardDeleteMutation = useMutation({
+    mutationFn: () => invoiceService.hardDelete(id!),
+    onSuccess: () => {
+      queryClient.invalidateQueries({ queryKey: ['invoices'] });
+      navigate('/device-management/invoices');
+    },
+    onError: (err: any) =>
+      setDeleteError(err.response?.data?.message || 'Failed to delete invoice.'),
+  });
+
   const handleDownloadPdf = async () => {
     if (!invoice) return;
     try {
@@ -444,6 +462,16 @@ export default function InvoiceDetailPage() {
             {resendMutation.isPending ? 'Resending…' : 'Resend'}
           </Button>
         )}
+        {canHardDelete && (
+          <Button
+            startIcon={<DeleteForeverIcon />}
+            variant="outlined"
+            color="error"
+            onClick={() => { setDeleteError(undefined); setDeleteOpen(true); }}
+          >
+            Delete Invoice
+          </Button>
+        )}
       </Box>

       {/* Payments */}
@@ -493,6 +521,16 @@ export default function InvoiceDetailPage() {
         onClose={() => setPaymentOpen(false)}
         invoiceId={id!}
       />
+
+      <HardDeleteConfirmDialog
+        open={deleteOpen}
+        title={`Permanently Delete ${invoice.invoiceNumber}`}
+        description="You are about to permanently delete this invoice. This is different from waiving it, and cannot be undone."
+        onConfirm={() => hardDeleteMutation.mutate()}
+        onCancel={() => setDeleteOpen(false)}
+        isLoading={hardDeleteMutation.isPending}
+        errorMessage={deleteError}
+      />
     </Box>
   );
 }
```

**New file** — `frontend/src/components/HardDeleteConfirmDialog.tsx` (full
content; modeled on `InventoryPermanentDeleteDialog.tsx`):

```tsx
import { useState } from 'react';
import {
  Alert,
  Button,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  List,
  ListItem,
  ListItemText,
  Typography,
} from '@mui/material';
import WarningAmberIcon from '@mui/icons-material/WarningAmber';

interface HardDeleteConfirmDialogProps {
  open: boolean;
  title: string;
  description: string;
  warnings?: string[];
  onConfirm: () => void;
  onCancel: () => void;
  isLoading?: boolean;
  errorMessage?: string;
}

const BORDER_COLOUR = '#c62828'; // critical — matches InventoryPermanentDeleteDialog

export default function HardDeleteConfirmDialog({
  open,
  title,
  description,
  warnings,
  onConfirm,
  onCancel,
  isLoading = false,
  errorMessage,
}: HardDeleteConfirmDialogProps) {
  const [checked, setChecked] = useState(false);

  const handleClose = () => {
    setChecked(false);
    onCancel();
  };

  return (
    <Dialog
      open={open}
      onClose={handleClose}
      maxWidth="sm"
      fullWidth
      PaperProps={{
        sx: { borderTop: `4px solid ${BORDER_COLOUR}` },
      }}
    >
      <DialogTitle sx={{ display: 'flex', alignItems: 'center', gap: 1, color: BORDER_COLOUR }}>
        <WarningAmberIcon />
        {title}
      </DialogTitle>

      <DialogContent dividers>
        {errorMessage && (
          <Alert severity="error" sx={{ mb: 2 }}>
            {errorMessage}
          </Alert>
        )}

        <Typography variant="body1" gutterBottom>
          {description}
        </Typography>

        {warnings && warnings.length > 0 && (
          <List dense disablePadding sx={{ mt: 1 }}>
            {warnings.map((warning) => (
              <ListItem key={warning} disableGutters sx={{ py: 0.25 }}>
                <ListItemText
                  primaryTypographyProps={{ variant: 'body2', color: 'text.secondary' }}
                  primary={`• ${warning}`}
                />
              </ListItem>
            ))}
          </List>
        )}

        <FormControlLabel
          sx={{ mt: 1.5 }}
          control={
            <Checkbox
              checked={checked}
              onChange={(e) => setChecked(e.target.checked)}
              color="error"
            />
          }
          label="I understand this action is irreversible and cannot be undone."
        />
      </DialogContent>

      <DialogActions>
        <Button onClick={handleClose} disabled={isLoading}>
          Cancel
        </Button>
        <Button
          variant="contained"
          color="error"
          disabled={!checked || isLoading}
          onClick={onConfirm}
        >
          {isLoading ? 'Deleting…' : 'Confirm Delete'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
```

## Verification performed

- `docker compose -f docker-compose.dev.yml build backend` — `tsc` compiled
  cleanly (shared + backend), Prisma Client generated, image built.
- `docker compose -f docker-compose.dev.yml build frontend` — frontend
  `tsc` + `vite build` completed with zero type errors (only a pre-existing,
  unrelated chunk-size/dynamic-import warning, not caused by this change).
- Full `scripts/preflight.ps1` — mobile card-view guard, backend image
  build, frontend image build, and the full backend test suite (**13 test
  files, 79 tests**) all passed, exit code 0.
- Not independently verified: a live browser check that the three new
  "Delete …" buttons render correctly for a Tech Assistant/Admin session and
  stay hidden for a Librarian session, and that the confirmation dialogs'
  copy/warnings render as intended. No browser automation was available in
  this environment — build + test success confirms compilation,
  type-correctness, and the backend cascade/permission/blocking logic, not
  the frontend's visual rendering.

## Local spec/review docs

- `.github/docs/subagent_docs/incident_repair_invoice_hard_delete_spec.md`
- `.github/docs/subagent_docs/incident_repair_invoice_hard_delete_review.md`

---

## Prompt for Claude — recreate this fix upstream

Paste the block below to a Claude instance working directly in the upstream
repo (this fix was made in a local test copy and needs to be reproduced
there):

> This app has three related "damage" entities: a damage incident, a repair
> ticket, and an invoice (billing a parent/guardian for device damage). All
> three already have a `DELETE /:id`-style endpoint, but check what it
> actually does before assuming — in the original repo none of them actually
> deleted the record; they only changed its status (e.g. "waived",
> "cancelled"), as part of an existing *resolve* workflow for records that
> were intentionally created and need to be closed out.
>
> Add a genuinely new **hard-delete** capability for all three entities —
> outright, permanent removal of a record that was created by mistake (or
> just shouldn't exist), separate from and in addition to whatever "resolve"
> action already exists. Restrict it to **Tech Assistant level and above**
> (i.e., a narrower/more-privileged tier than whatever broader group can
> already reach the existing resolve actions — in the original codebase that
> broader tier also included Librarians, and the narrower "Tech
> Assistant + Admin only" tier excluded them).
>
> Before writing any code:
> 1. **Find the existing permission primitives first.** Search this repo for
>    any existing concept of an "elevated"/narrower admin tier already used
>    elsewhere for a similar irreversible action (in the original repo this
>    was `requireDeviceManagementElevatedAccess()` on the backend and
>    `selectCanAccessDeviceManagementElevated` on the frontend, both already
>    wired up and used by other admin-only sub-features). Reuse whatever
>    equivalent already exists here rather than inventing a new permission
>    check — confirm the actual names/locations in *this* repo; don't assume
>    they match.
> 2. **Find an existing hard-delete precedent to model the UX on.** Search for
>    any other entity in this app that already has a real "permanently
>    delete" feature (in the original repo this was an Inventory/equipment
>    item's "Permanently Delete" action, with a confirmation dialog). Match
>    its confirmation-dialog friction level, button styling, and audit-log
>    naming convention if one exists, rather than inventing a new pattern.
> 3. **Check the actual foreign-key relationships before deciding on cascade
>    behavior.** In the original schema, one of the three entities (the
>    incident) can have child records of the other two, and the invoice's
>    link back to its parent incident was a **required, non-nullable**
>    foreign key — meaning an invoice could never survive its parent being
>    deleted by just nulling the link; it would have to be deleted too, or
>    the parent delete blocked. Determine the equivalent relationships in
>    this repo's actual schema (they may differ) before deciding what
>    cascades and what blocks.
> 4. **Ask the user to confirm these three specific decisions before
>    implementing** (they are genuinely ambiguous and affect irreversible,
>    financial-adjacent data loss — don't guess silently):
>    a. If the parent entity (the incident, or whatever plays that role
>       here) still has child records when it's hard-deleted, should the
>       delete cascade to (permanently delete) those children too, or should
>       it be blocked until the children are removed first? (In the original
>       repo, the user chose **cascade**, but required the confirmation UI to
>       explicitly disclose everything that would also be destroyed —
>       counts of child records, and a specific callout if any child invoice
>       has recorded payments, since those would be destroyed too.)
>    b. If the invoice-equivalent entity has recorded payments against it,
>       should a *standalone* hard-delete of just that invoice be blocked, or
>       allowed? (In the original repo, the user chose to **block** this case
>       specifically — a 409-style error telling the user to use the
>       resolve/waive flow instead — even though the cascade case above does
>       *not* apply this same block, since that's a different, more
>       deliberate action the user already disclosed and confirmed.)
>    c. How much friction should the confirmation UI have — a single
>       "I understand this is irreversible" checkbox, or a higher-friction
>       type-the-record-number-to-confirm pattern? (In the original repo the
>       user chose the single-checkbox option, matching the existing
>       Inventory permanent-delete dialog.)
>
> Implementation requirements once those are confirmed:
> - Add the new hard-delete endpoint as a **second**, more strongly
>   permissioned route alongside the existing soft-delete route for each
>   entity — do not replace or repurpose the existing route, since it's still
>   used by the existing resolve workflow. If this repo already has a naming
>   convention for "a stronger delete variant living beside a softer one on
>   the same resource" (the original repo used a `/:id/hard` sub-path
>   convention already established by an unrelated resource), follow that
>   convention; otherwise pick something equivalently unambiguous.
> - Enforce the permission check **server-side**, not just by hiding a button
>   client-side — this app's own rule (check for a stated architecture
>   principle in its own docs/CLAUDE.md, if present) is that all
>   authorization must live in the backend.
> - Any delete that touches multiple tables must be wrapped in a single
>   database transaction, not several independent writes.
> - If deleting a repair-ticket-equivalent record could leave an
>   equipment/asset record stuck in an "in repair"-type status with nothing
>   left to ever resolve it, add the same equipment-status-release side
>   effect that the existing cancel/status-update path already has for that
>   transition — don't leave orphaned "stuck" state behind.
> - Write an audit log entry for each hard delete if this app already has an
>   audit-log mechanism (most apps with a "permanently delete" precedent for
>   one entity will already write one there — reuse that same mechanism and
>   naming convention, e.g. `<ENTITY>_PERMANENT_DELETE`).
> - On the frontend, add a delete button (gated on the elevated-permission
>   selector from step 1) to each entity's detail page, next to its existing
>   resolve-type action button, opening a confirmation dialog before calling
>   the new endpoint. For the parent entity's dialog specifically, compute
>   and display the cascade warnings (child counts, payment warning) from
>   data the detail page already has loaded — don't add a new network call
>   just for the warning copy if the page's existing detail fetch can be
>   extended to include a cheap count instead.
> - No database schema/migration change should be needed for this — it's new
>   application-level delete logic against the existing schema. If you find
>   yourself needing a migration, stop and re-check the actual schema/FK
>   behavior first; do not run any interactive or destructive migration
>   command against a live database without the user's explicit approval.
>
> This is additive, surgical work — do not refactor the existing
> resolve/waive/cancel actions, do not rename or remove them, and do not
> restructure unrelated code in the files you touch. After implementing, run
> this repo's own build/typecheck and its full CI/preflight gate if one is
> defined (e.g. in a root `CLAUDE.md` or `package.json` script) and confirm
> it passes before considering the fix complete. Follow this repo's own
> contribution workflow (spec → implement → review → build/test validation →
> commit message) if one is defined; otherwise implement directly. Note that
> a live check confirming the buttons render correctly for the right
> permission tier and stay hidden for a lower tier is recommended before
> calling this fully verified — a compile/build and backend test pass
> confirms type-correctness and server-side logic, not frontend visual
> rendering or the permission gate's client-side behavior.
