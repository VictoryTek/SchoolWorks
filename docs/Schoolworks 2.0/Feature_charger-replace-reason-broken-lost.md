# Feature: Required reason (Broken / Lost) when replacing a charger

**Status:** Implemented and verified in this repo (`scripts/preflight.ps1`,
exit code 0 — mobile card-view guard, backend image build, frontend image
build, 14 backend test files / 82 tests, run sequentially). **Backend:** 4
source files + 1 new test + 1 test-config line. **Frontend:** 7 files.
**Prisma schema + hand-written migration:** one new table
(`charger_replacements`).

This feature is **fully tracked** application code — it lives here only as a
session record, per request. Covers this session only.

---

## Request

When "Replace Charger" is selected on Active Checkouts, track *why* the
charger is being replaced. Usually it's because the charger is broken and
does not work; sometimes it was lost and must be invoiced as lost. Neither
was handled before.

Follow-up in the same session: after choosing Broken/Lost, focus should jump
to the new-charger serial field so the tech can scan with no extra clicks.

### Decisions confirmed with the user

1. **Lost** → after the replace succeeds, open the existing invoice form
   right away, pre-filled with the old serial (tech may cancel and invoice
   later). Chosen over silently auto-creating a draft invoice.
2. **Broken** → no invoice. User's words: disposal is technically correct but
   chargers aren't inventory items, they're simply checked out to the user, so
   mark them disposed **on the user's record**, not in inventory.

## Findings

- Replace Charger is `AssignChargerDialog` (opened from `CheckoutPage.tsx`),
  which POSTs only a serial number to `POST /device-assignments/:id/charger`.
- `ChargerAssignment.deviceAssignmentId` is **unique**, so
  `assignCharger()` replaces by re-pointing the *same row* at the new charger
  (`chargerId`, `checkoutBy`, `checkoutAt` overwritten). Consequences: the old
  charger's serial vanished from the user's record, and the old `Charger` row
  was simply set back to `status: 'active'` — a broken charger could be handed
  out again, and a lost one was never invoiced.
- A "charger not returned" invoice flow already existed for check-in
  (`ChargerNotReturnedInvoiceDialog` → `CreateInvoiceDialog`, creating a
  `missing_charger` / `intentional` incident). Reused for Lost.
- Because the assignment row is re-pointed at the *new* charger, the Lost
  incident must **not** set `chargerAssignmentId` (it would display the new
  charger). The old serial goes in the incident description + invoice notes
  instead.
- `inventory.service.ts` hard-delete removes `ChargerAssignment` rows; the new
  FK from `charger_replacements` would block that, so replacements are deleted
  first.
- `chargers` is a serial-number registry, **not** the equipment inventory.
  Besides recording the outcome on the user's side (`ChargerReplacement`), the
  old `Charger` row is set `disposed` (reason = broken/lost) so the serial can't
  be scanned out again; `resolveChargerForCheckout` now 409s on `disposed`.
  **Assumption flagged to the user** — easy to drop if unwanted. Side effect: a
  lost charger that later turns up needs a manual status fix.
- **Test-infra root cause found along the way:** `backend/vitest.config.ts`
  relied on `poolOptions.forks.singleFork`, which Vitest 4 removed (preflight
  logs `test.poolOptions was removed in Vitest 4`). Test files were therefore
  running in parallel against one DB, causing Postgres Serializable aborts
  (`P2034`, surfaced as 500) and 15s timeouts across unrelated charger /
  quick-fix tests. Fixed with top-level `fileParallelism: false`
  (suite ≈ 85s → ≈ 114s).
- Pre-existing and left alone: `assignCharger` runs Serializable, so two
  techs doing charger operations at the same instant can still get a transient
  500 and need to retry.

## Implementation

1. **Schema + migration** — new `ChargerReplacement` model
   (`charger_replacements`: `chargerAssignmentId`, `oldChargerId`, `reason`
   `broken|lost`, `notes?`, `replacedBy`, `replacedAt`) with relations on
   `ChargerAssignment`, `Charger`, `User`. Migration SQL written by hand
   (`20261002120000_add_charger_replacements`); no `migrate dev` run.
2. **Validator** — `AssignChargerSchema` gains optional `replaceReason`
   (`'broken' | 'lost'`) and `replaceNotes` (max 500).
3. **Service** — in `assignCharger`, when an existing pairing is being
   replaced: 400 if no `replaceReason`; mark old charger `disposed`
   (`isDisposed`, `disposedDate`, `disposedReason`); create the
   `ChargerReplacement` row; all inside the existing Serializable tx.
   `resolveChargerForCheckout` rejects `disposed` chargers with 409.
   `getByUser` now selects `chargerAssignment.replacements` for the history page.
4. **Inventory hard-delete** — deletes `chargerReplacement` rows before
   `chargerAssignment` rows.
5. **Frontend service/types** — `assignCharger(id, serial, replace?)` sends
   `replaceReason`/`replaceNotes`; new `ChargerReplaceReason` and
   `ChargerReplacementRecord` types; `OpenChargerAssignment.replacements?`.
6. **`AssignChargerDialog`** — when replacing: required Broken/Lost radio,
   optional notes, info alert for Lost, submit disabled until a reason is
   chosen, `onLost({ oldSerial })` callback after success. Choosing a reason
   focuses the serial field via `inputRef`; `autoFocus` on the serial field is
   now only for plain Assign (not Replace).
7. **`ChargerNotReturnedInvoiceDialog`** — `chargerAssignmentId` optional, new
   `notes` override (incident description + invoice notes); dedupe key falls
   back to `assignmentId:serial`.
8. **`CheckoutPage`** — wires `onLost` to open the invoice dialog with
   "Charger lost — S/N: …".
9. **`UserCheckoutHistoryPage`** — each replacement renders as a charger row
   (old serial) with a red "Lost" / amber "Broken" chip and the date; its
   checked-out date shows "—" (the old charger's own checkout date isn't kept).
10. **Changelog** — line added to the existing 1.9.8 entry (no version bump).
11. **Tests** — new `charger-replace-reason.test.ts` (3 tests: reason required;
    lost records reason + disposes old + pairs new; disposed serial can't be
    re-assigned). Its POST helper retries up to 3× on the transient
    serialization 500. `vitest.config.ts`: `fileParallelism: false`.

### Files changed

- `backend/prisma/schema.prisma`
- `backend/prisma/migrations/20261002120000_add_charger_replacements/migration.sql` (new)
- `backend/src/validators/deviceAssignment.validators.ts`
- `backend/src/services/deviceAssignment.service.ts`
- `backend/src/services/inventory.service.ts`
- `backend/src/__tests__/charger-replace-reason.test.ts` (new)
- `backend/vitest.config.ts`
- `frontend/src/components/DeviceManagement/AssignChargerDialog.tsx`
- `frontend/src/components/DeviceManagement/ChargerNotReturnedInvoiceDialog.tsx`
- `frontend/src/pages/DeviceManagement/CheckoutPage.tsx`
- `frontend/src/pages/DeviceManagement/UserCheckoutHistoryPage.tsx`
- `frontend/src/services/deviceAssignment.service.ts`
- `frontend/src/types/deviceAssignment.types.ts`
- `frontend/src/changelog.ts`

### Exact diff (modified files)

```diff
diff --git a/backend/prisma/schema.prisma b/backend/prisma/schema.prisma
index c6a0c65..72e8026 100644
--- a/backend/prisma/schema.prisma
+++ b/backend/prisma/schema.prisma
@@ -581,7 +581,8 @@ model User {
   chargerAssignments             ChargerAssignment[]  @relation("ChargerAssignmentUser")
   chargerAssignmentsCheckedOutBy ChargerAssignment[]  @relation("ChargerAssignmentCheckedOutBy")
   chargerAssignmentsReturnedBy   ChargerAssignment[]  @relation("ChargerAssignmentReturnedBy")
-  damageIncidentsInvolved       DamageIncident[]      @relation("DamageIncidentUser")
+  chargerReplacementsMade        ChargerReplacement[] @relation("ChargerReplacementBy")
+  damageIncidentsInvolved      DamageIncident[]      @relation("DamageIncidentUser")
   damageIncidentsReported       DamageIncident[]      @relation("DamageIncidentReporter")
   damageIncidentsResolved       DamageIncident[]      @relation("DamageIncidentResolver")
   damageIncidentPhotos          DamageIncidentPhoto[]
@@ -1527,6 +1528,7 @@ model Charger {
   updatedAt      DateTime  @updatedAt
 
   chargerAssignments ChargerAssignment[]
+  replacementsAsOld  ChargerReplacement[]
 
   @@index([status])
   @@map("chargers")
@@ -1555,6 +1557,7 @@ model ChargerAssignment {
   checkedOutByUser User             @relation("ChargerAssignmentCheckedOutBy", fields: [checkoutBy], references: [id])
   returnedByUser   User?            @relation("ChargerAssignmentReturnedBy", fields: [returnedBy], references: [id])
   damageIncidents  DamageIncident[]
+  replacements     ChargerReplacement[]
 
   @@index([chargerId])
   @@index([userId])
@@ -1562,6 +1565,27 @@ model ChargerAssignment {
   @@map("charger_assignments")
 }
 
+/// One row per time a charger was swapped out mid-checkout. ChargerAssignment is
+/// overwritten in place on replace, so this is the only record of the old
+/// charger and why it was replaced ("broken" or "lost") on the user's history.
+model ChargerReplacement {
+  id                  String   @id @default(uuid())
+  chargerAssignmentId String
+  oldChargerId        String
+  reason              String   // "broken" | "lost"
+  notes               String?
+  replacedBy          String   // User.id — technician who processed the replacement
+  replacedAt          DateTime @default(now())
+
+  chargerAssignment ChargerAssignment @relation(fields: [chargerAssignmentId], references: [id])
+  oldCharger        Charger           @relation(fields: [oldChargerId], references: [id])
+  replacedByUser    User              @relation("ChargerReplacementBy", fields: [replacedBy], references: [id])
+
+  @@index([chargerAssignmentId])
+  @@index([oldChargerId])
+  @@map("charger_replacements")
+}
+
 model DamageIncident {
   id              String    @id @default(uuid())
   incidentNumber  String?   @unique
diff --git a/backend/src/services/deviceAssignment.service.ts b/backend/src/services/deviceAssignment.service.ts
index ff4c318..effb9f5 100644
--- a/backend/src/services/deviceAssignment.service.ts
+++ b/backend/src/services/deviceAssignment.service.ts
@@ -284,6 +284,12 @@ async function resolveChargerForCheckout(tx: Prisma.TransactionClient, serialNum
     charger = await tx.charger.create({
       data: { serialNumber, status: 'active' },
     });
+  } else if (charger.status === 'disposed') {
+    throw new AppError(
+      `Charger ${serialNumber} was marked ${charger.disposedReason ?? 'disposed'} and can't be assigned`,
+      409,
+      'CONFLICT'
+    );
   } else if (charger.status === 'checked_out') {
     const activeElsewhere = await tx.chargerAssignment.findFirst({
       where:  { chargerId: charger.id, returnedAt: null },
@@ -335,10 +341,30 @@ export async function assignCharger(
           throw new AppError('This charger is already assigned to this checkout', 409, 'CONFLICT');
         }
 
-        // Return the old charger to inventory, then resolve the new one.
+        if (!data.replaceReason) {
+          throw new AppError('A reason (broken or lost) is required to replace a charger', 400, 'VALIDATION_ERROR');
+        }
+
+        // The old charger is not coming back into stock — either way it's out of
+        // circulation. Record why on the user's history, and mark the registry row
+        // disposed so the serial can't be scanned out again.
         await tx.charger.update({
           where: { id: existingPairing.chargerId },
-          data:  { status: 'active' },
+          data: {
+            status:         'disposed',
+            isDisposed:     true,
+            disposedDate:   new Date(),
+            disposedReason: data.replaceReason,
+          },
+        });
+        await tx.chargerReplacement.create({
+          data: {
+            chargerAssignmentId: existingPairing.id,
+            oldChargerId:        existingPairing.chargerId,
+            reason:              data.replaceReason,
+            notes:               data.replaceNotes ?? null,
+            replacedBy:          performedByUserId,
+          },
         });
         const charger = await resolveChargerForCheckout(tx, data.serialNumber);
 
@@ -364,6 +390,8 @@ export async function assignCharger(
         log.info('Charger replaced', {
           chargerAssignmentId: chargerAssignment.id,
           chargerId:           charger.id,
+          oldChargerId:        existingPairing.chargerId,
+          reason:              data.replaceReason,
           deviceAssignmentId,
           performedBy:         performedByUserId,
         });
@@ -721,7 +749,23 @@ export async function getByUser(userId: string) {
       // `checkoutAt` is added here (not to the shared select) so the user
       // checkout-history page can render the charger as its own row with
       // its own checkout date.
-      chargerAssignment: { select: { ...openChargerAssignmentSelect, checkoutAt: true } },
+      // Replacements let the history page show swapped-out chargers and why.
+      chargerAssignment: {
+        select: {
+          ...openChargerAssignmentSelect,
+          checkoutAt: true,
+          replacements: {
+            orderBy: { replacedAt: 'asc' },
+            select: {
+              id: true,
+              reason: true,
+              notes: true,
+              replacedAt: true,
+              oldCharger: { select: { serialNumber: true } },
+            },
+          },
+        },
+      },
     },
   });
 }
diff --git a/backend/src/services/inventory.service.ts b/backend/src/services/inventory.service.ts
index a18f14f..21c1039 100644
--- a/backend/src/services/inventory.service.ts
+++ b/backend/src/services/inventory.service.ts
@@ -856,6 +856,7 @@ export class InventoryService {
       }
 
       if (chargerAssignmentIds.length > 0) {
+        await tx.chargerReplacement.deleteMany({ where: { chargerAssignmentId: { in: chargerAssignmentIds } } });
         await tx.chargerAssignment.deleteMany({ where: { id: { in: chargerAssignmentIds } } });
       }
 
diff --git a/backend/src/validators/deviceAssignment.validators.ts b/backend/src/validators/deviceAssignment.validators.ts
index 89a1399..bd03f24 100644
--- a/backend/src/validators/deviceAssignment.validators.ts
+++ b/backend/src/validators/deviceAssignment.validators.ts
@@ -31,6 +31,9 @@ export const CheckinSchema = z.object({
 
 export const AssignChargerSchema = z.object({
   serialNumber: z.string().min(1, 'Charger serial number is required').max(200),
+  // Required by the service only when a charger is being replaced (not first assigned).
+  replaceReason: z.enum(['broken', 'lost']).optional(),
+  replaceNotes:  z.string().max(500).optional(),
 });
 
 export const UpdateAssignmentSchema = z.object({
diff --git a/backend/vitest.config.ts b/backend/vitest.config.ts
index e20e2e1..ed3d655 100644
--- a/backend/vitest.config.ts
+++ b/backend/vitest.config.ts
@@ -9,6 +9,10 @@ export default defineConfig({
     setupFiles: ['src/__tests__/helpers/setup.ts'],
     testTimeout: 15000,
     hookTimeout: 30000,
+    // Vitest 4 ignores poolOptions.forks.singleFork (removed), so without this the
+    // integration test files run in parallel against one DB and collide on
+    // Serializable charger transactions (P2034) and 15s timeouts.
+    fileParallelism: false,
     pool: 'forks',
     poolOptions: {
       forks: {
diff --git a/frontend/src/changelog.ts b/frontend/src/changelog.ts
index 8b23442..9112641 100644
--- a/frontend/src/changelog.ts
+++ b/frontend/src/changelog.ts
@@ -52,6 +52,7 @@ export const CHANGELOG: ChangelogEntry[] = [
       'Fixed the auto-calculated Total Cost field showing a broken partial grey box instead of a clean, consistently-styled read-only field.',
       'Starting a new field trip request now shows the Board Policy 4.302 checklist, which must be acknowledged before the request form becomes usable.',
       'The field trip detail page and PDF export now show the fundraiser list, per-student contribution amounts, and Bookkeeper account number alongside the rest of the cost breakdown.',
+      'Replacing a charger now requires choosing why — Broken or Lost. The old charger is recorded on the user\'s checkout history with that reason, and can no longer be scanned out again. Choosing Lost opens the invoice form for the lost charger right after the replacement is saved.',
     ],
   },
   {
diff --git a/frontend/src/components/DeviceManagement/AssignChargerDialog.tsx b/frontend/src/components/DeviceManagement/AssignChargerDialog.tsx
index 19ee9a0..44ace4b 100644
--- a/frontend/src/components/DeviceManagement/AssignChargerDialog.tsx
+++ b/frontend/src/components/DeviceManagement/AssignChargerDialog.tsx
@@ -1,4 +1,4 @@
-import { useState } from 'react';
+import { useRef, useState } from 'react';
 import {
   Alert,
   Button,
@@ -6,17 +6,24 @@ import {
   DialogActions,
   DialogContent,
   DialogTitle,
+  FormControl,
+  FormControlLabel,
+  FormLabel,
+  Radio,
+  RadioGroup,
   TextField,
   Typography,
 } from '@mui/material';
 import { useMutation, useQueryClient } from '@tanstack/react-query';
 import { deviceAssignmentService } from '../../services/deviceAssignment.service';
-import type { DeviceAssignment } from '../../types/deviceAssignment.types';
+import type { ChargerReplaceReason, DeviceAssignment } from '../../types/deviceAssignment.types';
 
 interface AssignChargerDialogProps {
   assignment: DeviceAssignment;
   open: boolean;
   onClose: () => void;
+  /** Called after a successful replace when the old charger was lost, so the caller can start the invoice. */
+  onLost?: (info: { oldSerial: string }) => void;
 }
 
 function getApiErrorMessage(error: unknown): string | undefined {
@@ -26,18 +33,30 @@ function getApiErrorMessage(error: unknown): string | undefined {
   return undefined;
 }
 
-export function AssignChargerDialog({ assignment, open, onClose }: AssignChargerDialogProps) {
+export function AssignChargerDialog({ assignment, open, onClose, onLost }: AssignChargerDialogProps) {
   const queryClient = useQueryClient();
   const [serialNumber, setSerialNumber] = useState('');
+  const [reason, setReason] = useState<ChargerReplaceReason | ''>('');
+  const [notes, setNotes] = useState('');
+  const serialInputRef = useRef<HTMLInputElement>(null);
 
   const isReplacing = !!assignment.chargerAssignment && !assignment.chargerAssignment.returnedAt;
+  const oldSerial = assignment.chargerAssignment?.charger.serialNumber ?? '';
+  const canSubmit = !!serialNumber.trim() && (!isReplacing || !!reason);
 
   const assignMutation = useMutation({
-    mutationFn: () => deviceAssignmentService.assignCharger(assignment.id, serialNumber.trim()),
+    mutationFn: () =>
+      deviceAssignmentService.assignCharger(
+        assignment.id,
+        serialNumber.trim(),
+        isReplacing && reason ? { reason, notes: notes.trim() || undefined } : undefined,
+      ),
     retry: false,
     onSuccess: () => {
       queryClient.invalidateQueries({ queryKey: ['device-assignments'] });
+      queryClient.invalidateQueries({ queryKey: ['user-assignments'] });
       onClose();
+      if (isReplacing && reason === 'lost') onLost?.({ oldSerial });
     },
   });
 
@@ -48,23 +67,62 @@ export function AssignChargerDialog({ assignment, open, onClose }: AssignCharger
       <DialogContent dividers sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
         {isReplacing && (
           <Typography variant="body2" color="text.secondary">
-            Currently assigned: <strong>{assignment.chargerAssignment?.charger.serialNumber}</strong>. Scanning a
-            new serial number below will return this charger and pair the new one.
+            Currently assigned: <strong>{oldSerial}</strong>. Scanning a new serial number below will return this
+            charger and pair the new one.
           </Typography>
         )}
 
+        {isReplacing && (
+          <FormControl>
+            <FormLabel id="replace-reason-label">Why is it being replaced?</FormLabel>
+            <RadioGroup
+              aria-labelledby="replace-reason-label"
+              value={reason}
+              onChange={(e) => {
+                setReason(e.target.value as ChargerReplaceReason);
+                // Hand focus straight to the serial field so the next scan needs no click.
+                serialInputRef.current?.focus();
+              }}
+            >
+              <FormControlLabel value="broken" control={<Radio />} label="Broken — does not work" />
+              <FormControlLabel value="lost" control={<Radio />} label="Lost" />
+            </RadioGroup>
+          </FormControl>
+        )}
+
+        {isReplacing && reason === 'lost' && (
+          <Alert severity="info">
+            After the new charger is saved, an invoice for the lost charger will open.
+          </Alert>
+        )}
+
         <TextField
-          label="Charger Serial Number"
+          label="New Charger Serial Number"
           size="small"
           fullWidth
-          autoFocus
+          // When replacing, the reason is answered first; focus moves here once it's picked.
+          autoFocus={!isReplacing}
+          inputRef={serialInputRef}
           value={serialNumber}
           onChange={(e) => setSerialNumber(e.target.value)}
           onKeyDown={(e) => {
-            if (e.key === 'Enter' && serialNumber.trim()) assignMutation.mutate();
+            if (e.key === 'Enter' && canSubmit) assignMutation.mutate();
           }}
         />
 
+        {isReplacing && (
+          <TextField
+            label="Notes (optional)"
+            size="small"
+            fullWidth
+            multiline
+            minRows={2}
+            value={notes}
+            onChange={(e) => setNotes(e.target.value)}
+            slotProps={{ htmlInput: { maxLength: 500 } }}
+          />
+        )}
+
         {assignMutation.isError && (
           <Alert severity="error">
             {getApiErrorMessage(assignMutation.error) ?? 'Failed to assign charger. Please try again.'}
@@ -77,7 +135,7 @@ export function AssignChargerDialog({ assignment, open, onClose }: AssignCharger
         <Button
           variant="contained"
           color="primary"
-          disabled={assignMutation.isPending || !serialNumber.trim()}
+          disabled={assignMutation.isPending || !canSubmit}
           onClick={() => assignMutation.mutate()}
         >
           {assignMutation.isPending ? 'Saving…' : isReplacing ? 'Replace Charger' : 'Assign Charger'}
diff --git a/frontend/src/components/DeviceManagement/ChargerNotReturnedInvoiceDialog.tsx b/frontend/src/components/DeviceManagement/ChargerNotReturnedInvoiceDialog.tsx
index cf0a080..1bd3507 100644
--- a/frontend/src/components/DeviceManagement/ChargerNotReturnedInvoiceDialog.tsx
+++ b/frontend/src/components/DeviceManagement/ChargerNotReturnedInvoiceDialog.tsx
@@ -11,8 +11,11 @@ interface ChargerNotReturnedInvoiceDialogProps {
   equipmentId: string;
   userId?: string;
   assignmentId: string;
-  chargerAssignmentId: string;
+  /** Omitted for a replaced charger — the assignment row now points at the new charger. */
+  chargerAssignmentId?: string;
   chargerSerialNumber: string;
+  /** Overrides the default "Charger not returned" text used for the incident description and invoice notes. */
+  notes?: string;
 }
 
 // Skips the multi-step incident wizard for the "charger not returned" case —
@@ -28,9 +31,12 @@ export function ChargerNotReturnedInvoiceDialog({
   assignmentId,
   chargerAssignmentId,
   chargerSerialNumber,
+  notes,
 }: ChargerNotReturnedInvoiceDialogProps) {
   const [incidentId, setIncidentId] = useState<string | null>(null);
   const createdForRef = useRef<string | null>(null);
+  const invoiceNotes = notes ?? `Charger not returned — S/N: ${chargerSerialNumber}`;
+  const createKey = chargerAssignmentId ?? `${assignmentId}:${chargerSerialNumber}`;
 
   const createIncidentMutation = useMutation({
     mutationFn: () => damageIncidentService.create({
@@ -38,6 +44,7 @@ export function ChargerNotReturnedInvoiceDialog({
       userId,
       assignmentId,
       chargerAssignmentId,
+      ...(notes && { description: notes }),
       damageType: 'missing_charger',
       severity: 'moderate',
       intent: 'intentional',
@@ -62,12 +69,12 @@ export function ChargerNotReturnedInvoiceDialog({
       createdForRef.current = null;
       return;
     }
-    if (createdForRef.current !== chargerAssignmentId) {
-      createdForRef.current = chargerAssignmentId;
+    if (createdForRef.current !== createKey) {
+      createdForRef.current = createKey;
       createIncidentMutation.mutate();
     }
     // eslint-disable-next-line react-hooks/exhaustive-deps
-  }, [open, chargerAssignmentId]);
+  }, [open, createKey]);
 
   if (!open) return null;
 
@@ -99,7 +106,7 @@ export function ChargerNotReturnedInvoiceDialog({
         onCreated();
       }}
       prefillIncidentId={incidentId}
-      initialNotes={`Charger not returned — S/N: ${chargerSerialNumber}`}
+      initialNotes={invoiceNotes}
     />
   );
 }
diff --git a/frontend/src/pages/DeviceManagement/CheckoutPage.tsx b/frontend/src/pages/DeviceManagement/CheckoutPage.tsx
index afab9d0..95527fe 100644
--- a/frontend/src/pages/DeviceManagement/CheckoutPage.tsx
+++ b/frontend/src/pages/DeviceManagement/CheckoutPage.tsx
@@ -128,8 +128,9 @@ export default function CheckoutPage() {
     equipmentId: string;
     userId?: string;
     assignmentId: string;
-    chargerAssignmentId: string;
+    chargerAssignmentId?: string;
     chargerSerialNumber: string;
+    notes?: string;
   } | null>(null);
 
   // ── Query: locations for filter dropdown ─────────────────────────────
@@ -567,6 +568,7 @@ export default function CheckoutPage() {
           assignmentId={chargerInvoiceTarget.assignmentId}
           chargerAssignmentId={chargerInvoiceTarget.chargerAssignmentId}
           chargerSerialNumber={chargerInvoiceTarget.chargerSerialNumber}
+          notes={chargerInvoiceTarget.notes}
         />
       )}
 
@@ -583,6 +585,15 @@ export default function CheckoutPage() {
           assignment={chargerTarget}
           open={true}
           onClose={() => setChargerTarget(null)}
+          onLost={({ oldSerial }) =>
+            setChargerInvoiceTarget({
+              equipmentId: chargerTarget.equipmentId,
+              userId: chargerTarget.userId ?? undefined,
+              assignmentId: chargerTarget.id,
+              chargerSerialNumber: oldSerial,
+              notes: `Charger lost — S/N: ${oldSerial}`,
+            })
+          }
         />
       )}
 
diff --git a/frontend/src/pages/DeviceManagement/UserCheckoutHistoryPage.tsx b/frontend/src/pages/DeviceManagement/UserCheckoutHistoryPage.tsx
index 66edc43..e2a38a5 100644
--- a/frontend/src/pages/DeviceManagement/UserCheckoutHistoryPage.tsx
+++ b/frontend/src/pages/DeviceManagement/UserCheckoutHistoryPage.tsx
@@ -23,7 +23,7 @@ import { ConditionChip } from '../../components/DeviceManagement/ConditionChip';
 import { ResponsiveTable } from '../../components/responsive';
 import type { Column } from '../../components/responsive';
 import type { CheckoutCondition } from '@mgspe/shared-types';
-import type { DeviceAssignment } from '../../types/deviceAssignment.types';
+import type { ChargerReplaceReason, DeviceAssignment } from '../../types/deviceAssignment.types';
 
 // ---------------------------------------------------------------------------
 // Helpers
@@ -42,7 +42,17 @@ function fmtDate(iso: string) {
   });
 }
 
-function renderReturned(returnedAt: string | null) {
+function renderReturned(returnedAt: string | null, replacedReason?: ChargerReplaceReason) {
+  if (replacedReason) {
+    return (
+      <Chip
+        label={`${replacedReason === 'lost' ? 'Lost' : 'Broken'}${returnedAt ? ` · ${fmtDate(returnedAt)}` : ''}`}
+        color={replacedReason === 'lost' ? 'error' : 'warning'}
+        size="small"
+        variant="outlined"
+      />
+    );
+  }
   return returnedAt ? fmtDate(returnedAt) : (
     <Chip label="Active" color="info" size="small" variant="outlined" />
   );
@@ -61,8 +71,11 @@ type HistoryRow =
       kind: 'charger';
       id: string;
       serialNumber: string;
-      checkoutAt: string;
+      /** null for a replaced charger — its own checkout date isn't retained. */
+      checkoutAt: string | null;
       returnedAt: string | null;
+      /** Set when this charger was swapped out mid-checkout; returnedAt is then the replacement date. */
+      replacedReason?: ChargerReplaceReason;
       parentEquipmentId?: string;
       parentAssetTag?: string;
     };
@@ -82,6 +95,18 @@ function buildHistoryRows(assignments: DeviceAssignment[]): HistoryRow[] {
         parentEquipmentId: a.equipment?.id,
         parentAssetTag: a.equipment?.assetTag,
       });
+      for (const r of ca.replacements ?? []) {
+        rows.push({
+          kind: 'charger',
+          id: r.id,
+          serialNumber: r.oldCharger.serialNumber,
+          checkoutAt: null,
+          returnedAt: r.replacedAt,
+          replacedReason: r.reason,
+          parentEquipmentId: a.equipment?.id,
+          parentAssetTag: a.equipment?.assetTag,
+        });
+      }
     }
   }
   return rows;
@@ -326,7 +351,7 @@ export default function UserCheckoutHistoryPage() {
                   {
                     key: 'checkoutAt',
                     label: 'Checked Out',
-                    render: (row) => fmtDate(row.checkoutAt),
+                    render: (row) => (row.checkoutAt ? fmtDate(row.checkoutAt) : '—'),
                   },
                   {
                     key: 'checkoutCondition',
@@ -340,7 +365,8 @@ export default function UserCheckoutHistoryPage() {
                   {
                     key: 'returnedAt',
                     label: 'Returned',
-                    render: (row) => renderReturned(row.returnedAt),
+                    render: (row) =>
+                      renderReturned(row.returnedAt, row.kind === 'charger' ? row.replacedReason : undefined),
                   },
                   {
                     key: 'returnCondition',
diff --git a/frontend/src/services/deviceAssignment.service.ts b/frontend/src/services/deviceAssignment.service.ts
index 6d04edd..9f30ccc 100644
--- a/frontend/src/services/deviceAssignment.service.ts
+++ b/frontend/src/services/deviceAssignment.service.ts
@@ -6,6 +6,7 @@ import type {
   CheckoutFormData,
   CheckinFormData,
   ChargerAssignmentRecord,
+  ChargerReplaceReason,
   UpdateAssignmentRequest,
   CarryoverCharger,
 } from '../types/deviceAssignment.types';
@@ -22,8 +23,18 @@ export const deviceAssignmentService = {
   checkin: (id: string, data: CheckinFormData): Promise<{ assignment: DeviceAssignment; shouldCreateIncident: boolean; shouldCreateChargerIncident: boolean; chargerAssignmentId?: string }> =>
     api.post(`${BASE}/${id}/checkin`, data).then((r) => r.data),
 
-  assignCharger: (deviceAssignmentId: string, serialNumber: string): Promise<ChargerAssignmentRecord> =>
-    api.post(`${BASE}/${deviceAssignmentId}/charger`, { serialNumber }).then((r) => r.data),
+  assignCharger: (
+    deviceAssignmentId: string,
+    serialNumber: string,
+    replace?: { reason: ChargerReplaceReason; notes?: string },
+  ): Promise<ChargerAssignmentRecord> =>
+    api
+      .post(`${BASE}/${deviceAssignmentId}/charger`, {
+        serialNumber,
+        replaceReason: replace?.reason,
+        replaceNotes:  replace?.notes,
+      })
+      .then((r) => r.data),
 
   checkinCharger: (deviceAssignmentId: string): Promise<DeviceAssignment> =>
     api.post(`${BASE}/${deviceAssignmentId}/charger/checkin`).then((r) => r.data),
diff --git a/frontend/src/types/deviceAssignment.types.ts b/frontend/src/types/deviceAssignment.types.ts
index cc7dc34..4378f87 100644
--- a/frontend/src/types/deviceAssignment.types.ts
+++ b/frontend/src/types/deviceAssignment.types.ts
@@ -23,12 +23,24 @@ export interface DeviceAssignmentEquipment {
   models: { name: string } | null;
 }
 
+export type ChargerReplaceReason = 'broken' | 'lost';
+
+export interface ChargerReplacementRecord {
+  id: string;
+  reason: ChargerReplaceReason;
+  notes: string | null;
+  replacedAt: string;
+  oldCharger: { serialNumber: string };
+}
+
 export interface OpenChargerAssignment {
   id: string;
   /** Present only from getByUser (user checkout history) — the charger's own checkout date. */
   checkoutAt?: string;
   returnedAt: string | null;
   charger: { id: string; serialNumber: string };
+  /** Present only from getByUser — chargers swapped out of this checkout, and why. */
+  replacements?: ChargerReplacementRecord[];
 }
 
 export interface DeviceAssignment {
```

### New file: migration.sql

```sql
-- CreateTable
CREATE TABLE "charger_replacements" (
    "id" TEXT NOT NULL,
    "chargerAssignmentId" TEXT NOT NULL,
    "oldChargerId" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "notes" TEXT,
    "replacedBy" TEXT NOT NULL,
    "replacedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "charger_replacements_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "charger_replacements_chargerAssignmentId_idx" ON "charger_replacements"("chargerAssignmentId");

-- CreateIndex
CREATE INDEX "charger_replacements_oldChargerId_idx" ON "charger_replacements"("oldChargerId");

-- AddForeignKey
ALTER TABLE "charger_replacements" ADD CONSTRAINT "charger_replacements_chargerAssignmentId_fkey" FOREIGN KEY ("chargerAssignmentId") REFERENCES "charger_assignments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "charger_replacements" ADD CONSTRAINT "charger_replacements_oldChargerId_fkey" FOREIGN KEY ("oldChargerId") REFERENCES "chargers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "charger_replacements" ADD CONSTRAINT "charger_replacements_replacedBy_fkey" FOREIGN KEY ("replacedBy") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
```

### New file: charger-replace-reason.test.ts

```ts
/**
 * Charger replace-reason integration tests.
 *
 * Verifies charger_replace_reason_spec.md: replacing a charger on an active
 * checkout requires a reason (broken | lost), records a ChargerReplacement on
 * the user's record, takes the old charger out of circulation, and refuses to
 * hand that disposed serial out again.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import crypto from 'crypto';
import app from '../app';
import { getTestPrisma, createTestUser, cleanupUsers } from './helpers/db';
import { signTestAccessToken, makeTokenPayload, csrfPair } from './helpers/auth';

describe('Charger replace reason', () => {
  const prisma = getTestPrisma();

  let techUser: { id: string; entraId: string; email: string };
  let student: { id: string; entraId: string; email: string };
  let techToken: string;

  const uid = () => crypto.randomUUID().slice(0, 8);

  beforeAll(async () => {
    [techUser, student] = await Promise.all([
      createTestUser({ cachedGroups: [process.env.ENTRA_TECH_ASSISTANTS_GROUP_ID ?? 'test-wo-level-5-group-id'] }),
      createTestUser({}),
    ]);
    techToken = signTestAccessToken(
      makeTokenPayload(techUser, { groups: [process.env.ENTRA_TECH_ASSISTANTS_GROUP_ID ?? 'test-wo-level-5-group-id'] }),
    );
  });

  afterAll(async () => {
    await cleanupUsers([techUser.id, student.id]);
  });

  async function seedFixture() {
    const [laptop, oldCharger] = await Promise.all([
      prisma.equipment.create({ data: { assetTag: `TEST-RPL-${uid()}`, name: 'Replace Test Laptop' }, select: { id: true } }),
      prisma.charger.create({ data: { serialNumber: `TEST-OLD-${uid()}`, status: 'checked_out' }, select: { id: true, serialNumber: true } }),
    ]);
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
    const chargerAssignment = await prisma.chargerAssignment.create({
      data: {
        chargerId: oldCharger.id,
        deviceAssignmentId: assignment.id,
        userId: student.id,
        assigneeType: 'student',
        checkoutBy: techUser.id,
      },
      select: { id: true },
    });
    return { laptop, oldCharger, assignment, chargerAssignment, newSerial: `TEST-NEW-${uid()}` };
  }

  async function cleanupFixture(f: Awaited<ReturnType<typeof seedFixture>>) {
    await prisma.chargerReplacement.deleteMany({ where: { chargerAssignmentId: f.chargerAssignment.id } }).catch(() => {});
    await prisma.chargerAssignment.deleteMany({ where: { deviceAssignmentId: f.assignment.id } }).catch(() => {});
    await prisma.deviceAssignment.deleteMany({ where: { id: f.assignment.id } }).catch(() => {});
    await prisma.charger.deleteMany({ where: { serialNumber: { in: [f.oldCharger.serialNumber, f.newSerial] } } }).catch(() => {});
    await prisma.equipment.deleteMany({ where: { id: f.laptop.id } }).catch(() => {});
  }

  // assignCharger runs Serializable, and other test files write to the same charger
  // tables in parallel — Postgres can abort one with a transient serialization
  // failure (surfaces as 500). Retry like a real client would.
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
      expect(await prisma.chargerReplacement.count({ where: { chargerAssignmentId: f.chargerAssignment.id } })).toBe(0);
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

      const replacements = await prisma.chargerReplacement.findMany({ where: { chargerAssignmentId: f.chargerAssignment.id } });
      expect(replacements).toHaveLength(1);
      expect(replacements[0].reason).toBe('lost');
      expect(replacements[0].notes).toBe('Left on the bus');
      expect(replacements[0].oldChargerId).toBe(f.oldCharger.id);
      expect(replacements[0].replacedBy).toBe(techUser.id);

      const old = await prisma.charger.findUnique({ where: { id: f.oldCharger.id } });
      expect(old?.status).toBe('disposed');
      expect(old?.disposedReason).toBe('lost');

      const pairing = await prisma.chargerAssignment.findUnique({
        where: { id: f.chargerAssignment.id },
        include: { charger: true },
      });
      expect(pairing?.charger.serialNumber).toBe(f.newSerial);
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
    } finally {
      await cleanupFixture(f);
    }
  });
});
```

## Verification performed

- `scripts/preflight.ps1` — mobile card-view guard, backend image build
  (shared `tsc` → `prisma generate` → backend `tsc`), frontend image build
  (`tsc && vite build`), and the full backend suite (14 files / 82 tests,
  sequential, isolated `db-test` container, which applies the new migration)
  all passed, exit code 0.
- The first preflight runs failed on unrelated-looking tests (15s timeouts,
  then `P2034` serialization aborts). Re-running the three timed-out files in
  isolation passed in seconds; the root cause was the ignored `singleFork`
  setting described under Findings, fixed with `fileParallelism: false`.
- Not independently verified: a live browser click-through (radio → focus
  jumping to the serial field, the Lost → invoice dialog hand-off, the
  Broken/Lost chips on the user history page). Build and tests confirm
  compilation and backend behavior only — a manual check is recommended.
  Also not applied: the migration against the live dev DB (the backend
  container runs `prisma migrate deploy` on next start).

## Local spec doc

- `.github/docs/subagent_docs/charger_replace_reason_spec.md`
  (no separate review doc was written for this session)

---

## Prompt for Claude — recreate this fix upstream

Paste the block below to a Claude instance working directly in the upstream
repo (this feature was built in a local test copy and needs to be reproduced
there):

> This app tracks laptop checkouts and the charger paired with each checkout
> (here: `DeviceAssignment` and `ChargerAssignment`, with a `Charger` serial
> registry, an Active Checkouts page, and an `AssignChargerDialog` that doubles
> as "Replace Charger"). Names, paths and data models may differ upstream —
> confirm the actual ones in this repo before changing anything.
>
> **Problem:** when a tech chooses Replace Charger, we record nothing about
> *why*. Usually the old charger is broken; sometimes it was lost and must be
> invoiced as lost. Today neither happens.
>
> **Build this behavior:**
>
> 1. When replacing (not first-assigning) a charger, the dialog must require a
>    reason: **Broken** (does not work) or **Lost**, plus optional notes
>    (max 500 chars). The submit button stays disabled until a reason is
>    picked. First-time Assign Charger is unchanged and needs no reason.
> 2. Enforce it on the backend too: the assign-charger endpoint accepts
>    `replaceReason` (`'broken' | 'lost'`) and `replaceNotes`, and returns 400
>    if an existing pairing is being replaced without a reason.
> 3. Persist a history record per swap in a **new table** (mine:
>    `ChargerReplacement` → `charger_replacements`: chargerAssignmentId,
>    oldChargerId, reason, notes, replacedBy, replacedAt). It is needed because
>    replacing re-points the single, unique-per-checkout `ChargerAssignment` row
>    at the new charger, which otherwise loses the old serial entirely. Create
>    the record in the same transaction as the swap. Write the migration SQL by
>    hand per this repo's rules; do not run any migrate command.
> 4. The old charger must leave circulation. Mark it disposed (status /
>    isDisposed / disposedDate / disposedReason = the reason) instead of
>    returning it to `active`, and make the "resolve charger for checkout" path
>    reject disposed serials with a 409. Note: chargers here are not
>    inventory items, they're just checked out to the user — the disposal is
>    recorded on the user's side via the replacement record; marking the charger
>    registry row disposed is only so the serial can't be scanned out again.
>    Confirm this with the owner if the registry row should stay untouched.
> 5. **Lost** → after the replace succeeds, immediately open the existing
>    "charger not returned" invoice flow (the same one check-in uses: it silently
>    creates a minimal `missing_charger` / intentional incident then opens the
>    invoice form), pre-filled with "Charger lost — S/N: <old serial>". Do
>    **not** link that incident to the charger assignment (that row now points at
>    the *new* charger) — put the old serial in the incident description and
>    invoice notes instead; make the dialog's charger-assignment id optional
>    and add a notes override. **Broken** → no invoice.
> 6. Show replacements on the user's checkout history: for each, an extra
>    charger row with the old serial and a "Lost" (red) / "Broken" (amber) chip
>    with the replacement date (checked-out date can show "—"). Extend the
>    by-user query to include the replacements.
> 7. If equipment hard-delete removes charger assignment rows, delete their
>    replacement rows first or the new foreign key will block it.
> 8. **Focus UX:** when replacing, picking Broken/Lost must immediately focus
>    the new-charger serial field (ref + `.focus()` in the radio's onChange) so
>    the tech can scan with no extra click. Only autofocus the serial field on
>    open for plain Assign, since in Replace mode the reason comes first.
> 9. Add a changelog line; do not bump the version.
>
> **Tests:** add an integration test covering: replace without a reason → 400
> and nothing changes; replace as lost → replacement row (reason, notes, old
> charger id, replacedBy), old charger disposed, new charger paired; a disposed
> serial can't be assigned again → 409.
>
> **Watch out for:** check how this repo's backend test runner is configured.
> In the source repo, `vitest.config.ts` used `poolOptions.forks.singleFork`,
> which Vitest 4 removed — test files silently ran in parallel against one DB
> and the charger flows (Serializable transactions) started failing with
> Postgres `P2034` aborts and 15s timeouts. If upstream is on Vitest 4 with the
> same setting, switch to top-level `fileParallelism: false`. Also note the
> assign-charger transaction is Serializable, so a transient serialization
> failure can still surface as a 500 when two techs act at once; don't change the
> isolation level without asking.
>
> Match the repo's existing layering and style (route → controller → service,
> Zod validators, TanStack Query on the frontend) and follow its own
> contribution workflow (spec → implement → review → preflight/build gate)
> rather than going straight to a commit. Note that the focus behavior, the
> Lost → invoice hand-off and the history chips were only compile-checked in
> the original, not click-tested in a browser — verify those manually.
