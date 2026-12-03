# Feature: Add "Broken Hinge" damage type

**Status:** Implemented and verified in this repo (`scripts/preflight.ps1`,
exit code 0 — mobile card-view guard, backend image build, frontend image
build, 12 backend test files / 73 tests). **9 files touched, no migration
needed** (`damageType` is a plain `String` column, not a DB enum) — see
Files changed below.

This fix is **fully tracked** application code — it lives here only as a
session record, per request.

---

## Request

Add a new damage type to the dropdown list everywhere: **"Broken Hinge."**

## Findings

`DamageType` is a closed string union defined once in `shared/src/types.ts`,
but it is duplicated in several places that can't (or don't) import the
shared type directly — a zod validator enum on the backend, a second zod
enum on the frontend for the incident wizard, a UI-only label map used on
invoices, and a second copy of the dropdown options used by the incident
wizard (a code comment on the primary options file admits this: "Same option
lists the Create Incident wizard's damage-details step uses ... and
RepairTicketsPage.tsx duplicate locally"). Searching the repo for the
existing literal values (`broken_screen`, `liquid_damage`, `physical_damage`,
`missing_keys`, `missing_charger`, `missing_device`) plus the
`DAMAGE_TYPES`/`damageOptions` identifiers surfaced exactly 9 call sites that
needed the new value added; every other consumer (incident wizard component,
damage-history tab, reports page, equipment drawer, repair-ticket validator,
services, tests) already reads through one of those 9 or through the
`DamageType` type itself, so no other file needed a change.

One of the 9 sites, `DamageTypeBadge.tsx`, types its config object as
`Record<DamageType, {...}>` — so once the union gained a new member, the
frontend `tsc` build would fail to compile if that file weren't updated,
which acted as a compile-time safety net for that one file.

Two pre-existing, unrelated inconsistencies were noticed but left alone
(out of scope for this request):
- `InvoiceDetailPage.tsx` and `invoicePdf.service.ts` key their first
  damage-type label entry as `cracked_screen` instead of `broken_screen`.
- The code comment atop `damageOptions.ts` claims `RepairTicketsPage.tsx`
  has a third duplicate list; it no longer does (stale comment) —
  `RepairTicketsPage.tsx` only reads `t.damageIncidentId` for a badge label,
  not a hardcoded damage-type list.

## Fix

Added the value `broken_hinge` (label `"Broken Hinge"`) as a new member of
the `DamageType` union and to every list/map/enum that enumerates it,
following each file's own existing entry shape exactly — no restructuring,
no new abstractions. Badge color for the new entry was set to `'warning'`,
matching `physical_damage` (the closest existing category, since a broken
hinge is a physical-damage subtype).

### Files changed

- `shared/src/types.ts` — `DamageType` union (source of truth)
- `backend/src/validators/damageIncident.validators.ts` — `DamageTypeEnum`
  (zod; also reused as-is by `repairTicket.validators.ts`, so repair tickets
  get the new value for free)
- `backend/prisma/schema.prisma` — doc comment on the `damageType` column
  only (column is `String`, so **no migration file was created or needed**)
- `frontend/src/components/DeviceManagement/damageOptions.ts` — shared
  `DAMAGE_TYPES` (feeds the Equipment Detail Drawer's "Report Damage" dialog)
- `frontend/src/pages/DeviceManagement/wizard/wizardSchemas.ts` — Step 2
  `z.enum` (Incident Wizard client-side validation)
- `frontend/src/pages/DeviceManagement/wizard/WizardStep2DamageDetails.tsx`
  — its own local `DAMAGE_TYPES` copy (Incident Wizard dropdown)
- `frontend/src/components/DeviceManagement/DamageTypeBadge.tsx` — badge
  label/color config, used wherever damage type is rendered as a badge
- `frontend/src/pages/DeviceManagement/InvoiceDetailPage.tsx` — invoice
  detail screen's label map
- `backend/src/services/invoicePdf.service.ts` — invoice PDF generation's
  label map

### Exact diff

```diff
diff --git a/shared/src/types.ts b/shared/src/types.ts
@@ -204,7 +204,7 @@ export interface RoomWithAssignments extends Room {
 export type AssigneeType        = 'student' | 'staff';
 export type CheckoutCondition   = 'perfect' | 'good' | 'fair' | 'damaged';
 export type DamageType          =
-  | 'broken_screen' | 'liquid_damage' | 'physical_damage'
+  | 'broken_screen' | 'liquid_damage' | 'physical_damage' | 'broken_hinge'
   | 'missing_keys'   | 'missing_charger' | 'missing_device' | 'other';
 export type DamageSeverity      = 'minor' | 'moderate' | 'severe' | 'total_loss';
 export type DamageIncidentStatus = 'reported' | 'invoiced' | 'in_repair' | 'resolved' | 'waived';

diff --git a/backend/src/validators/damageIncident.validators.ts b/backend/src/validators/damageIncident.validators.ts
@@ -2,7 +2,7 @@ import { z } from 'zod';
 
 // ─── Shared enums ─────────────────────────────────────────────────────────────
 
-export const DamageTypeEnum     = z.enum(['broken_screen', 'liquid_damage', 'physical_damage', 'missing_keys', 'missing_charger', 'missing_device', 'other']);
+export const DamageTypeEnum     = z.enum(['broken_screen', 'liquid_damage', 'physical_damage', 'broken_hinge', 'missing_keys', 'missing_charger', 'missing_device', 'other']);
 export const DamageSeverityEnum = z.enum(['minor', 'moderate', 'severe', 'total_loss']);
 const IncidentIntentEnum = z.enum(['accidental', 'intentional']);

diff --git a/backend/prisma/schema.prisma b/backend/prisma/schema.prisma
@@ -1562,7 +1562,7 @@ model DamageIncident {
   userId          String?   // FK → User — the student/staff member responsible (denormalised)
   reportedBy      String    // User.id — technician who logged the incident
   reportedAt      DateTime  @default(now())
-  damageType      String    // "cracked_screen"|"liquid_damage"|"physical_damage"|"missing_keys"|"missing_charger"|"missing_device"|"other"
+  damageType      String    // "cracked_screen"|"liquid_damage"|"physical_damage"|"broken_hinge"|"missing_keys"|"missing_charger"|"missing_device"|"other"
   severity        String    // "minor"|"moderate"|"severe"|"total_loss"
   description     String?

diff --git a/frontend/src/components/DeviceManagement/damageOptions.ts b/frontend/src/components/DeviceManagement/damageOptions.ts
@@ -8,6 +8,7 @@ export const DAMAGE_TYPES: { value: DamageType; label: string }[] = [
   { value: 'broken_screen',    label: 'Broken Screen' },
   { value: 'liquid_damage',    label: 'Liquid Damage' },
   { value: 'physical_damage',  label: 'Physical Damage' },
+  { value: 'broken_hinge',     label: 'Broken Hinge' },
   { value: 'missing_keys',     label: 'Missing Keys' },
   { value: 'missing_charger',  label: 'Missing Charger' },
   { value: 'missing_device',   label: 'Missing Device' },

diff --git a/frontend/src/pages/DeviceManagement/wizard/wizardSchemas.ts b/frontend/src/pages/DeviceManagement/wizard/wizardSchemas.ts
@@ -14,7 +14,7 @@ export const Step1Schema = z.object({
 
 export const Step2Schema = z.object({
   damageType:    z.enum([
-    'broken_screen', 'liquid_damage', 'physical_damage',
+    'broken_screen', 'liquid_damage', 'physical_damage', 'broken_hinge',
     'missing_keys', 'missing_charger', 'missing_device', 'other',
   ]),
   severity:      z.enum(['minor', 'moderate', 'severe', 'total_loss']),

diff --git a/frontend/src/pages/DeviceManagement/wizard/WizardStep2DamageDetails.tsx b/frontend/src/pages/DeviceManagement/wizard/WizardStep2DamageDetails.tsx
@@ -20,6 +20,7 @@ const DAMAGE_TYPES: { value: DamageType; label: string }[] = [
   { value: 'broken_screen',    label: 'Broken Screen' },
   { value: 'liquid_damage',    label: 'Liquid Damage' },
   { value: 'physical_damage',  label: 'Physical Damage' },
+  { value: 'broken_hinge',     label: 'Broken Hinge' },
   { value: 'missing_keys',     label: 'Missing Keys' },
   { value: 'missing_charger',  label: 'Missing Charger' },
   { value: 'missing_device',   label: 'Missing Device' },

diff --git a/frontend/src/components/DeviceManagement/DamageTypeBadge.tsx b/frontend/src/components/DeviceManagement/DamageTypeBadge.tsx
@@ -5,6 +5,7 @@ const damageTypeConfig: Record<DamageType, { label: string; color: 'error' | 'in
   broken_screen:    { label: 'Broken Screen',    color: 'error' },
   liquid_damage:    { label: 'Liquid Damage',    color: 'info' },
   physical_damage:  { label: 'Physical Damage',  color: 'warning' },
+  broken_hinge:     { label: 'Broken Hinge',     color: 'warning' },
   missing_keys:     { label: 'Missing Keys',     color: 'default' },
   missing_charger:  { label: 'Missing Charger',  color: 'default' },
   missing_device:   { label: 'Missing Device',   color: 'default' },

diff --git a/frontend/src/pages/DeviceManagement/InvoiceDetailPage.tsx b/frontend/src/pages/DeviceManagement/InvoiceDetailPage.tsx
@@ -55,6 +55,7 @@ const DAMAGE_LABELS: Record<string, string> = {
   cracked_screen:  'Cracked Screen',
   liquid_damage:   'Liquid Damage',
   physical_damage: 'Physical Damage',
+  broken_hinge:    'Broken Hinge',
   missing_keys:    'Missing Keys',
   missing_charger: 'Missing Charger',
   missing_device:  'Missing Device',

diff --git a/backend/src/services/invoicePdf.service.ts b/backend/src/services/invoicePdf.service.ts
@@ -7,6 +7,7 @@ const DAMAGE_LABELS: Record<string, string> = {
   cracked_screen:  'Cracked Screen',
   liquid_damage:   'Liquid Damage',
   physical_damage: 'Physical Damage',
+  broken_hinge:    'Broken Hinge',
   missing_keys:    'Missing Keys',
   missing_charger: 'Missing Charger',
   missing_device:  'Missing Device',
```

## Verification performed

- `docker compose -f docker-compose.dev.yml build backend` — `tsc` compiled
  cleanly (shared + backend), Prisma Client generated, image built.
- `docker compose -f docker-compose.dev.yml build frontend` — frontend
  `tsc` + `vite build` completed with zero type errors (only pre-existing,
  unrelated warnings: an ineffective-dynamic-import notice on `api.ts` and a
  chunk-size-over-500kB notice, both present before this change).
- Full `scripts/preflight.ps1` — mobile card-view guard, backend image
  build, frontend image build, and the full backend test suite (12 test
  files, 73 tests) all passed, exit code 0.
- Not independently verified: a live browser check that the new option
  actually renders in both dropdowns (Equipment Detail Drawer's "Report
  Damage" dialog, and the Incident Wizard's Damage Details step). No browser
  automation was available in this environment — build success confirms
  compilation and type-correctness only, not that the option visually
  appears where expected.

## Local spec/review docs

- `.github/docs/subagent_docs/ADD_DAMAGE_TYPE_BROKEN_HINGE_spec.md`
- `.github/docs/subagent_docs/ADD_DAMAGE_TYPE_BROKEN_HINGE_review.md`

---

## Prompt for Claude — recreate this fix upstream

Paste the block below to a Claude instance working directly in the upstream
repo (this fix was made in a local test copy and needs to be reproduced
there):

> This app has a "damage type" concept used when reporting damaged/lost
> equipment (e.g. a "Report Damage" dialog and/or an incident-report wizard
> with a damage-details step). Add a new damage type option: **"Broken
> Hinge"** (suggested internal value: `broken_hinge`, following whatever
> snake_case-style convention the existing values use — e.g. `broken_screen`,
> `liquid_damage`, `physical_damage`, `missing_keys`).
>
> Confirm the actual type/enum names, file paths, and value spelling in this
> repo rather than assuming they match another codebase — the damage-type
> value is likely defined once in a shared types package/module as a union
> or enum, and then duplicated in several places that can't import it
> directly: a backend request-validation schema (e.g. Zod/Yup/class-validator),
> a frontend form-validation schema, one or more dropdown/select option
> lists (there may be more than one copy if more than one screen lets a user
> pick a damage type — e.g. a wizard step vs. a quick-report dialog), a
> badge/label/color-config map used for displaying the value, and any
> label maps used when rendering an invoice or PDF/report that shows the
> damage type as text.
>
> Requirements:
> 1. Search the repo for the literal existing damage-type values (grep for
>    strings like the ones above) and for any identifier that looks like a
>    shared options list (e.g. `DAMAGE_TYPES`, `damageOptions`,
>    `DamageTypeEnum`) to find every place the set of damage types is
>    enumerated. Do not assume the count — find all of them exhaustively;
>    there were 9 separate call sites in the original repo (shared type
>    union, backend validator, a schema-comment/DB-column note, a shared
>    frontend options list, a wizard-local frontend validation schema, a
>    wizard-local duplicate options list, a badge config map, and two
>    invoice/PDF label maps) but this repo's structure may differ — some of
>    those may not exist here, and there may be others that don't exist in
>    the original.
> 2. Add the new value with a human-readable label ("Broken Hinge") to every
>    one of those locations, matching each file's existing entry
>    formatting/style exactly — do not reformat or reorder unrelated
>    entries, do not refactor the list/map into a different structure.
> 3. If a damage-type badge or chip component maps each type to a display
>    color, pick a color consistent with how visually-similar existing types
>    are colored (e.g. match whatever color "physical damage" or an
>    equivalent general/structural-damage category uses, since a broken
>    hinge is that kind of damage) rather than inventing a new color
>    category.
> 4. Check whether the damage-type field is backed by a real database enum
>    column (e.g. a Prisma/SQL/Postgres enum type) or a plain string/varchar
>    column with the allowed values only documented in a comment. If it's a
>    real DB enum type, you will need a migration to add the new enum value
>    (follow this repo's own migration-authoring convention — do not run any
>    interactive or destructive migration command against a live database
>    without the user's explicit approval). If it's a plain string column,
>    no migration is needed — just keep any descriptive comment in sync.
> 5. If a config object's type signature is a `Record`/mapped type keyed by
>    the damage-type union (so the compiler enforces every member has an
>    entry), let that guide you to it, but still verify by search — don't
>    rely on the compiler alone, since some label maps are typed as a plain
>    `Record<string, string>` and won't error if you miss them.
>
> This is a closed-set enumeration extension — do not introduce a new
> abstraction, config-driven system, or database migration tool for it if
> one doesn't already exist; match the existing pattern in each file. After
> implementing, run this repo's own build/typecheck (and its full CI/
> preflight gate if one is defined, e.g. in a root `CLAUDE.md` or
> `package.json` script) and confirm it passes before considering the fix
> complete. Follow this repo's own contribution workflow (spec → implement
> → review → build/test validation → commit message) if one is defined;
> otherwise implement directly. Note that a visual check in an actual
> browser confirming the new option appears in every relevant dropdown is
> recommended before calling this fully verified — a compile/build pass
> confirms type-correctness, not that the option is reachable in the UI.
