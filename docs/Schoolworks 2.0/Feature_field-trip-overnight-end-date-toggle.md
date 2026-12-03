# Fix: Field Trip Request form — Trip End Date only for overnight trips

**Status:** Implemented and verified in this repo (`scripts/preflight.ps1`,
exit code 0 — mobile card-view guard, backend image build, frontend image
build, 12 backend test files / 73 tests). **Frontend only, one file:**
`frontend/src/pages/FieldTrip/FieldTripRequestPage.tsx`. **No backend
change of any kind** — no route, controller, service, schema, migration, or
dependency.

This fix is **fully tracked** application code — it lives here only as a
session record, per request.

---

## Request

On the Field Trip Request form:
1. Default the "Is this an overnight trip?" question to "No".
2. Remove/hide the "Trip End Date" field entirely when that question is "No".
3. When the question is switched to "Yes", show the Trip End Date field again,
   directly **below** the question (not beside it).

## Findings

- Requirement 1 was already satisfied by existing code — `isOvernightTrip`
  already defaulted to `false` in both the new-request initial state
  (`emptyForm`) and the edit-mode hydration (`trip.isOvernightTrip ?? false`).
  No change was needed for that part.
- The Trip End Date field was rendered **unconditionally**, positioned
  *before* the overnight-trip question in the JSX, as its own sibling
  `Grid size={{ xs: 12, sm: 6 }}` item.
- The submit payload (`formToDto`) sent `form.returnDate` regardless of
  `isOvernightTrip`, unlike the analogous `overnightSafetyPrecautions` field
  in the same function, which was already correctly nulled out when the trip
  isn't overnight. This meant a user could pick "Yes", enter an end date,
  switch back to "No", and the stale end date would still be submitted even
  though the field was now hidden.

## Fix

1. Reordered the JSX so the "Is this an overnight trip?" `RadioGroup` comes
   first.
2. Moved the Trip End Date `TextField` to render **inside the same `Grid`
   item** as the overnight question's `FormControl`, conditionally on
   `form.isOvernightTrip`, with `sx={{ mt: 2 }}` for spacing. (An earlier
   attempt in this session made it a separate sibling `Grid size={{xs:12,
   sm:6}}` item below the question — that compiled fine but placed it to the
   **right** of the question on `sm`+ screens, since two half-width grid
   items sit side by side; nesting it inside the same grid item makes it
   stack directly underneath at every breakpoint.)
3. Simplified `required={form.isOvernightTrip}` → `required` on the field,
   since it's now only ever mounted when that's already true.
4. Updated the field's helper text — the old copy ("Leave blank for a
   single-day trip...") no longer made sense once the field is overnight-only;
   replaced with "Enter the last day of the overnight trip."
5. Gated `formToDto`'s `returnDate` output on `form.isOvernightTrip`,
   mirroring the existing `overnightSafetyPrecautions` pattern in the same
   function, so a stale end date is never submitted after switching back to
   "No".

### Files changed

- `frontend/src/pages/FieldTrip/FieldTripRequestPage.tsx`

### Exact diff

```diff
--- a/frontend/src/pages/FieldTrip/FieldTripRequestPage.tsx
+++ b/frontend/src/pages/FieldTrip/FieldTripRequestPage.tsx
@@ -293,7 +293,7 @@ function formToDto(form: FormState): CreateFieldTripDto {
     followUpActivities:    form.followUpActivities.trim(),
     transportationNeeded:  form.transportationNeeded,
     isOvernightTrip:       form.isOvernightTrip,
-    returnDate:            form.returnDate ? new Date(form.returnDate + 'T12:00:00').toISOString() : null,
+    returnDate:            form.isOvernightTrip && form.returnDate ? new Date(form.returnDate + 'T12:00:00').toISOString() : null,
     alternateTransportation: form.transportationNeeded ? null : (form.alternateTransportation.trim() || null),
     departureTime:         form.transportationNeeded ? (form.transportLoadingTime || '') : form.departureTime.trim(),
     returnTime:            form.transportationNeeded ? (form.transportReturnToSchoolTime || '') : form.returnTime.trim(),
@@ -831,26 +831,6 @@ export function FieldTripRequestPage() {
               />
             </Grid>
 
-            {/* Trip End Date — optional, for trips spanning more than one day */}
-            <Grid size={{ xs: 12, sm: 6 }}>
-              <TextField
-                fullWidth
-                label="Trip End Date"
-                type="date"
-                value={form.returnDate}
-                onChange={(e) => handleChange('returnDate', e.target.value)}
-                error={!!errors.returnDate}
-                helperText={
-                  errors.returnDate ??
-                  'Leave blank for a single-day trip. Enter the last day if the trip spans more than one day.'
-                }
-                disabled={isReadOnly}
-                required={form.isOvernightTrip}
-                InputLabelProps={{ shrink: true }}
-                inputProps={{ min: form.tripDate || undefined }}
-              />
-            </Grid>
-
             {/* Is this an overnight trip? */}
             <Grid size={{ xs: 12, sm: 6 }}>
               <FormControl component="fieldset" disabled={isReadOnly}>
@@ -869,6 +849,27 @@ export function FieldTripRequestPage() {
                   <FormControlLabel value="no"  control={<Radio />} label="No"  />
                 </RadioGroup>
               </FormControl>
+
+              {/* Trip End Date — only for overnight trips */}
+              {form.isOvernightTrip && (
+                <TextField
+                  fullWidth
+                  label="Trip End Date"
+                  type="date"
+                  value={form.returnDate}
+                  onChange={(e) => handleChange('returnDate', e.target.value)}
+                  error={!!errors.returnDate}
+                  helperText={
+                    errors.returnDate ??
+                    'Enter the last day of the overnight trip.'
+                  }
+                  disabled={isReadOnly}
+                  required
+                  InputLabelProps={{ shrink: true }}
+                  inputProps={{ min: form.tripDate || undefined }}
+                  sx={{ mt: 2 }}
+                />
+              )}
             </Grid>
 
             {/* Destination */}
```

No changes were needed to `emptyForm`, edit-mode hydration, validation logic
(`isOvernightTrip && !form.returnDate` / date-order checks), or
`busQuotaRangeEnd` — all three already correctly conditioned on
`isOvernightTrip`.

## Verification performed

- `docker compose -f docker-compose.dev.yml build frontend` — `tsc && vite
  build` succeeded with zero type errors (run twice: once after the initial
  change, once after the stacking-layout refinement).
- Full `scripts/preflight.ps1` — mobile card-view guard, backend image build,
  frontend image build, and the full backend test suite (73 tests) all
  passed (exit code 0, run after the final version of the change).
- Not independently verified: a live browser screenshot. No browser
  automation was available in this environment; Docker `tsc`/`vite build`
  validate compilation only, not visual layout. The initial version of this
  fix passed that same build gate while still having the field appear beside
  (not below) the question, so build success alone does not guarantee visual
  placement — a manual check in a running browser is recommended.

## Local spec/review docs

- `.github/docs/subagent_docs/FIELD_TRIP_OVERNIGHT_END_DATE_TOGGLE_spec.md`
- `.github/docs/subagent_docs/FIELD_TRIP_OVERNIGHT_END_DATE_TOGGLE_review.md`
- `.github/docs/subagent_docs/FIELD_TRIP_OVERNIGHT_END_DATE_TOGGLE_review_final.md`

---

## Prompt for Claude — recreate this fix upstream

Paste the block below to a Claude instance working directly in the upstream
repo (this fix was made in a local test copy and needs to be reproduced
there):

> On the Field Trip Request form in this app, there's a question "Is this an
> overnight trip?" (Yes/No, e.g. a radio group or toggle) and a "Trip End
> Date" field. Confirm the actual file path, component/field names, and form
> library in this repo rather than assuming they match, since this repo may
> structure the field trip form differently or use different field names
> (e.g. `returnDate` vs. `endDate`, `isOvernightTrip` vs. `overnight`).
>
> Requirements:
> 1. The "Is this an overnight trip?" question should default to "No" for a
>    new request. Check the initial/default form state first — it may
>    already default to `false`/"No"; if so, no change is needed for this
>    part.
> 2. The "Trip End Date" field must be **hidden entirely** when the question
>    is "No" — not just disabled or blanked, removed from the rendered form.
> 3. When the question is switched to "Yes", the Trip End Date field must
>    reappear **directly below** the question — in the same visual column/
>    block as the question, not as a separate side-by-side item. If the form
>    uses a responsive grid (e.g. MUI `Grid`, CSS Grid, flexbox with
>    half-width breakpoints), be careful: putting the conditional field in
>    its own sibling grid cell at the same half-width breakpoint as the
>    question will make it land to the **side** of the question on wider
>    screens instead of underneath it, because two half-width cells sit side
>    by side. To guarantee it stacks below the question at every breakpoint,
>    render it as a child *inside* the same grid cell/container as the
>    question (with a small top margin), not as an independent sibling grid
>    item.
> 4. Check whether the field's submitted value is included in the outgoing
>    payload regardless of the overnight answer. If a user can pick "Yes",
>    enter an end date, then switch back to "No", make sure the end date is
>    **not** submitted once the field is hidden again — null it out (or
>    equivalent) at the point where the form state is converted to the
>    API payload, conditioned on the overnight answer, rather than clearing
>    it from the visible form state itself (clearing it from state on toggle
>    is also acceptable if that's more idiomatic for this repo, but is not
>    required — check whether an analogous conditional field in the same
>    form already follows one of these two patterns and match it).
> 5. Check whether any other required-field logic, validation, or a derived
>    value (e.g. a date-range calculation) references this end-date field
>    unconditionally — if so, make sure it's guarded by the overnight answer
>    the same way, since a hidden field can still hold a stale value in
>    component state.
>
> This is a form-behavior and layout fix — do not change the overall form
> schema, add new fields, or touch backend validation/schema unless the
> upstream repo's equivalent payload-gating logic doesn't already exist and
> is needed to satisfy requirement 4. After implementing, run this repo's own
> build/typecheck (and its full CI/preflight gate if one is defined, e.g. in
> a root `CLAUDE.md` or `package.json` script) and confirm it passes before
> considering the fix complete. Follow this repo's own contribution workflow
> (spec → implement → review → build/test validation → commit message) if
> one is defined; otherwise implement directly. Note that a visual check in
> an actual browser is strongly recommended before calling this fully
> verified — a compile/build pass does not catch a field rendering in the
> wrong position, which is exactly what happened once already while
> implementing this same fix in the original repo.
