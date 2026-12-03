# Feature: Third incident intent option — "Not User-Caused" (hardware failure)

**Status:** Implemented and verified in this repo (Phase 3 review PASS, preflight
passed — backend build, frontend build, and 63 backend tests all green).
**Where:** New Incident wizard, Step 2 "Damage Details" (`/incidents` → New
Incident), plus the Incidents list and Incident detail pages.

## Problem

The incident wizard's "Intent" field only offered two choices: **Accidental** or
**Intentional**. There was no way to record an incident where a repair ticket needs
to be created because of a hardware fault or other cause with no user
responsibility (e.g. a screen that just failed) — technicians had to mislabel these
as "Accidental," which is inaccurate on the record and, since intent already drives
different downstream behavior (repair-ticket routing, invoicing, admin
notification), risked pulling non-user-caused incidents into logic meant for
user-caused ones.

## Design decisions (confirmed with the user before implementing)

1. **Value/label:** `not_user_caused` / displayed as **"Not User-Caused."**
2. **Routing:** Same as the existing "not intentional" path — a repair ticket is
   created, **no invoice step**, since the user isn't at fault.
3. **3+-incident "Consultation Required" admin-notify gate:** Must **not** fire for
   `not_user_caused` — that gate exists to flag a pattern of user-caused incidents,
   which doesn't apply here.

## Key existing-code insight that shaped the fix

The wizard's actual submit-routing fork is `if (intent === 'intentional') {...}
else { accidentalSubmitMutation.mutate(); }` — i.e. today's "accidental path" is
really "anything that isn't `'intentional'`." That meant the repair-ticket/no-invoice
routing for the new value came **for free** with zero routing-logic changes — the
only behavioral bug to actually fix was the admin-consultation gate, which was
keyed off the same `!isIntentional` shortcut and would otherwise have incorrectly
fired for the new value too. Fixed by introducing an explicit `isAccidental` check
instead of relying on "not intentional" as a stand-in for "is accidental."

A second latent bug was found and fixed along the way: two places rendered the
intent chip label via `intent.charAt(0).toUpperCase() + intent.slice(1)`, which
only works for single-word values. Left alone, a `not_user_caused` value would have
rendered as `"Not_user_caused"`. Replaced with an explicit label map in both places.

No Prisma migration was needed — `intent` is an unconstrained `VARCHAR(20)` column
with no DB-level CHECK constraint, so a new string value fits without a schema
change. Only the schema's doc comment was updated for accuracy.

## Fix

### 1. `shared/src/types.ts`

```diff
-/** Whether the damage was deliberate or accidental — drives wizard routing */
-export type IncidentIntent = 'accidental' | 'intentional';
+/** Whether the damage was deliberate, accidental, or not caused by the user (e.g. hardware failure) — drives wizard routing */
+export type IncidentIntent = 'accidental' | 'intentional' | 'not_user_caused';
```

### 2. `backend/src/validators/damageIncident.validators.ts`

```diff
-const IncidentIntentEnum = z.enum(['accidental', 'intentional']);
+const IncidentIntentEnum = z.enum(['accidental', 'intentional', 'not_user_caused']);
```

### 3. `backend/prisma/schema.prisma` — doc comment only, no DDL/migration

```diff
-  /// Whether the damage was accidental or intentional.
+  /// Whether the damage was accidental, intentional, or not caused by the user.
   /// 'accidental' → sends to repair before invoice
   /// 'intentional' → skips repair, goes directly to invoice
-  intent          String?   // 'accidental' | 'intentional'
+  /// 'not_user_caused' → sends to repair, no invoice (e.g. hardware failure)
+  intent          String?   // 'accidental' | 'intentional' | 'not_user_caused'
```

### 4. `frontend/src/pages/DeviceManagement/wizard/wizardSchemas.ts`

```diff
-  intent:        z.enum(['accidental', 'intentional'], {
-    error: 'Please select Accidental or Intentional',
+  intent:        z.enum(['accidental', 'intentional', 'not_user_caused'], {
+    error: 'Please select Accidental, Intentional, or Not User-Caused',
   }),
```

### 5. `frontend/src/pages/DeviceManagement/wizard/WizardStep2DamageDetails.tsx`

```diff
-          <FormControlLabel value="accidental"  control={<Radio />} label="Accidental" />
-          <FormControlLabel value="intentional" control={<Radio />} label="Intentional" />
+          <FormControlLabel value="accidental"      control={<Radio />} label="Accidental" />
+          <FormControlLabel value="intentional"     control={<Radio />} label="Intentional" />
+          <FormControlLabel value="not_user_caused" control={<Radio />} label="Not User-Caused" />
         </RadioGroup>
         {errors.intent && <FormHelperText>{errors.intent}</FormHelperText>}
       </FormControl>

       {values.intent === 'intentional' && (
         <Alert severity="warning" sx={{ mt: 0 }}>
           <Typography variant="body2">
             Intentional damage will proceed <strong>directly to invoice</strong> — no repair ticket will be created.
           </Typography>
         </Alert>
       )}
+
+      {values.intent === 'not_user_caused' && (
+        <Alert severity="info" sx={{ mt: 0 }}>
+          <Typography variant="body2">
+            This will proceed to <strong>repair</strong> — no invoice will be created since the user isn't responsible for the damage.
+          </Typography>
+        </Alert>
+      )}
```

### 6. `frontend/src/components/incidents/IncidentWizard.tsx` — the consultation-gate fix

```diff
   const isIntentional = intent === 'intentional';
+  const isAccidental  = intent === 'accidental';
```

```diff
-            {!isIntentional && thresholdWarning}
+            {isAccidental && thresholdWarning}
```

```diff
             onClick={handleNextStep1}
-            disabled={isBusy || (!isIntentional && requiresAdminNotify)}
+            disabled={isBusy || (isAccidental && requiresAdminNotify)}
```

Note: the submit-routing fork (`if (intent === 'intentional') ... else
accidentalSubmitMutation.mutate()`) was deliberately **not** touched — see "Key
existing-code insight" above.

### 7. `frontend/src/pages/incidents/IncidentsPage.tsx`

```diff
-const INTENT_COLORS: Record<IncidentIntent, 'info' | 'error'> = {
-  accidental:  'info',
-  intentional: 'error',
+const INTENT_COLORS: Record<IncidentIntent, 'info' | 'error' | 'default'> = {
+  accidental:      'info',
+  intentional:     'error',
+  not_user_caused: 'default',
+};
+
+const INTENT_LABELS: Record<IncidentIntent, string> = {
+  accidental:      'Accidental',
+  intentional:     'Intentional',
+  not_user_caused: 'Not User-Caused',
 };
 ...
-      label={intent.charAt(0).toUpperCase() + intent.slice(1)}
+      label={INTENT_LABELS[intent]}
```

### 8. `frontend/src/pages/incidents/IncidentDetailPage.tsx`

```diff
-const INTENT_COLORS: Record<IncidentIntent, 'info' | 'error'> = {
-  accidental:  'info',
-  intentional: 'error',
+const INTENT_COLORS: Record<IncidentIntent, 'info' | 'error' | 'default'> = {
+  accidental:      'info',
+  intentional:     'error',
+  not_user_caused: 'default',
+};
+
+const INTENT_LABELS: Record<IncidentIntent, string> = {
+  accidental:      'Accidental',
+  intentional:     'Intentional',
+  not_user_caused: 'Not User-Caused',
 };
 ...
                   {incident.intent
-                    ? <Chip size="small" label={incident.intent.charAt(0).toUpperCase() + incident.intent.slice(1)} color={INTENT_COLORS[incident.intent]} />
+                    ? <Chip size="small" label={INTENT_LABELS[incident.intent]} color={INTENT_COLORS[incident.intent]} />
                     : <Typography variant="body2">—</Typography>}
```

`buildDisplaySteps()` and `getNextActionLabel()` in this same file were **not**
changed — both are already keyed on `=== 'intentional'`, so `not_user_caused`
automatically gets the repair-ticket steps and "Complete Device Exchange"
next-action label with no code change.

### Explicitly not touched

- `frontend/src/components/DeviceManagement/ChargerNotReturnedInvoiceDialog.tsx` —
  hardcodes `intent: 'intentional'` for an unrelated flow (missing charger → straight
  to invoice); out of scope.
- No Prisma migration file — see "no DDL change" above.
- No backend controller/service logic — `damageIncident.service.ts` already passes
  `intent` through generically with no branching.

## Verification performed

- `docker compose -f docker-compose.dev.yml build backend` — `tsc` → `prisma
  generate` → backend `tsc`, succeeded with zero errors.
- `docker compose -f docker-compose.dev.yml build frontend` — `tsc && vite build`
  succeeded with zero type errors. This specifically validates that both
  `Record<IncidentIntent, ...>` maps (`INTENT_COLORS`, `INTENT_LABELS` in both
  `IncidentsPage.tsx` and `IncidentDetailPage.tsx`) are exhaustive over all three
  union members — a missing key is a hard compile error under this repo's strict
  TypeScript config.
- `docker compose -f docker-compose.dev.yml --profile test run --build --rm
  backend-test` — full backend integration suite, 63/63 tests passed across 9 test
  files (exit code 0).
- A dedicated code-review pass (fresh read-only agent, no shared context with the
  implementation) independently re-verified every diff against the spec, confirmed
  the routing fork was untouched and correct, re-grepped for any stale two-value
  enum definitions or `charAt`-derived labels repo-wide, and confirmed everything
  flagged as out-of-scope was in fact untouched.
- Not independently verified: a live browser check of the new radio option, its
  info alert, and the chip rendering on the Incidents list/detail pages. No browser
  automation was available in this environment. The change is otherwise pure
  additive UI (a third radio option + a third map entry), so it is expected to
  render correctly, but a manual visual pass is recommended.

## Local spec/review docs

- `.github/docs/subagent_docs/INCIDENT_NOT_USER_CAUSED_INTENT_spec.md`
- `.github/docs/subagent_docs/INCIDENT_NOT_USER_CAUSED_INTENT_review.md`

---

## Prompt for Claude — recreate this fix upstream

Paste the block below to a Claude instance working directly in the upstream repo
(this feature was built in a local test copy and needs to be reproduced there):

> This app has a damage-incident wizard where a technician reports device/user
> damage and chooses an "Intent" — currently a two-option choice, "Accidental" or
> "Intentional." (In the repo this was developed in, the relevant files were
> `shared/src/types.ts` for the `IncidentIntent` type, a Zod enum in
> `backend/src/validators/damageIncident.validators.ts`, a duplicate Zod enum in
> the wizard's own schema file, the radio-button UI in a "Damage Details" wizard
> step component, the main wizard orchestration component, and two list/detail
> pages that render an "Intent" chip. Confirm the actual file names, paths, and
> structure in this repo rather than assuming they match — this repo may organize
> the incident/damage feature differently or use different type/file names.)
>
> **Add a third intent option:** value `not_user_caused`, displayed as **"Not
> User-Caused."** It represents incidents where a repair ticket needs to be
> created because of a hardware fault or other cause with no user
> responsibility — e.g. a device that just failed, as opposed to something the
> user did (accidentally or deliberately).
>
> **Before implementing, find and understand this specific pattern in this repo's
> code** (don't assume — trace the actual logic):
> 1. Every place the two-value intent type/enum is defined or duplicated (a shared
>    type, backend request validation, any frontend-local validation schema) — all
>    of them need the third value added, or validation will reject it.
> 2. Whatever code currently forks behavior based on intent (in the repo this was
>    built in, it decided whether to create a repair ticket vs. skip straight to
>    creating an invoice). Check carefully **how** that fork is written: if it's
>    literally `if (intent === 'intentional') { doInvoicePath() } else {
>    doRepairPath() }`, then the repair-ticket/no-invoice path already covers any
>    new non-intentional value for free — don't add unnecessary branching for the
>    new value's routing. If instead it's a positive check like `if (intent ===
>    'accidental') { doRepairPath() }` with a separate explicit branch for
>    intentional, the new value needs to be explicitly added to the repair-ticket
>    branch.
> 3. Any other business logic that keys off "not intentional" as a stand-in for
>    "accidental specifically" — for example, a repeat-incident escalation /
>    admin-notification threshold gate. In the repo this was built in there was a
>    "3+ incidents in the last period → require admin consultation before
>    proceeding" warning that was gated on `!isIntentional`, which would have
>    incorrectly also applied to the new not-user-caused value. That gate exists to
>    flag a pattern of *user-caused* incidents, so it should require an explicit
>    `isAccidental`-style check (`intent === 'accidental'`), not "not intentional."
>    Look for any similarly-gated logic (auto-billing, disciplinary flags, cost
>    attribution, notifications) and decide per-check whether "not user caused"
>    should be treated like accidental, like intentional, or excluded — don't
>    assume it silently inherits the accidental behavior everywhere.
> 4. Any place that renders the intent value as a label/chip by deriving text from
>    the raw string (e.g. capitalizing just the first letter). That kind of
>    derivation breaks for a multi-word value like `not_user_caused` (it would
>    render as something like `"Not_user_caused"` instead of "Not User-Caused") —
>    replace it with an explicit value → label lookup instead of string
>    manipulation, at every place doing this, not just one.
> 5. Whether the intent field is backed by a database enum/constrained type or a
>    plain unconstrained string/varchar column. If it's unconstrained, no schema
>    migration is needed for the new value — only update any doc comment on the
>    column. If it IS a real DB enum or has a CHECK constraint, you will need an
>    actual schema migration to add the new value — check this repo's own
>    migration conventions (naming, whether migrations must be handwritten SQL vs.
>    an ORM-generated migrate-dev command) before creating one.
>
> **Implement:**
> - Widen every intent type/enum found in step 1 to include `not_user_caused`.
> - Add a third radio option (or equivalent UI control) labeled "Not User-Caused"
>   to the wizard's intent selector, alongside the existing two.
> - Add a short info message/alert shown only when this new value is selected,
>   explaining the routing consequence (repair ticket created, no invoice, since
>   the user isn't responsible) — match the style of any existing conditional
>   alert already shown for the other intent values on that same step, if one
>   exists.
> - Fix the escalation/consultation-gate-style logic from step 3 to explicitly
>   exclude (or explicitly include, per your judgment call if the equivalent
>   pattern doesn't exist in this repo) the new value rather than relying on a
>   "not intentional" shortcut.
> - Fix any label-derivation bug from step 4.
> - Do NOT touch unrelated flows that hardcode an intent value for their own
>   purposes (e.g. a "missing charger → straight to invoice" flow, if one exists
>   in this repo) — those are intentionally out of scope.
>
> After implementing, run this repo's own build/typecheck and test suite (and its
> full CI/preflight gate if one is defined, e.g. in a root `CLAUDE.md` or
> `package.json` script) and confirm everything passes before considering this
> done. Follow this repo's own contribution workflow (spec → implement → review →
> build/test validation → commit message) if one is defined; otherwise implement
> directly, but still verify compilation/tests pass. Note that a manual browser
> check of the new radio option, its alert, and the intent chip rendering on any
> list/detail views is recommended before calling this fully verified — a
> successful build only confirms the code compiles, not that the new option
> renders and behaves correctly end-to-end.
