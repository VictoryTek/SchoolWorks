# Feature: Edit incident report details

**Status:** Implemented and verified in this repo (`scripts/preflight.ps1`,
exit code 0 — mobile card-view guard, backend image build, frontend image
build, 13 backend test files / 79 tests). **Frontend only:** one new component,
one edited page, one changelog line. **No backend, shared-types, Prisma, or
migration change of any kind.**

This feature is **fully tracked** application code — it lives here only as a
session record, per request.

---

## Request

"We need to add the ability to edit the details of an incident report."

## Findings

- The backend already supported this: `PUT /api/damage-incidents/:id`
  (`damageIncident.routes.ts`) → `controller.update` → `service.update`,
  guarded by `authenticate`, `validateCsrfToken`,
  `requireDeviceManagementAccess()`, and `UpdateDamageIncidentSchema` (Zod).
  Editable fields: `damageDate`, `intent`, `damageType`, `severity`,
  `description`, `estimatedCost`. Fields that are `undefined` are not touched.
- The frontend service already exposed `damageIncidentService.update(id,
  Partial<CreateDamageIncidentData>)`. Its only caller was `IncidentWizard`
  (the resume-flow save, type/severity/description/cost only).
- `IncidentDetailPage.tsx` showed the "Incident Details" card read-only, with
  no way to edit. `estimatedCost` was not displayed anywhere on the page.
- Date handling: a date-only ISO string parses as UTC midnight and rolls back a
  day in US timezones. The wizard already avoids this with
  `new Date(value + 'T12:00:00').toISOString()` (see
  `incident_wizard_damage_date_utc_bug_spec.md`); this feature reuses it.

## Fix

1. **New** `frontend/src/components/incidents/EditIncidentDialog.tsx` — an MUI
   `Dialog` with Damage Date (`type="date"`, `max` = local today), Intent
   (radio), Damage Type, Severity (reusing `DAMAGE_TYPES` / `SEVERITIES` from
   `damageOptions.ts`), Estimated Cost, and Description (max 2000).
   - Form state is seeded from the incident via a `useState` initializer. The
     parent mounts the dialog **only while open**, so it re-seeds fresh each
     time and a background refetch cannot overwrite in-progress edits.
   - Sends **only changed fields**, so an untouched date keeps its stored
     time-of-day.
   - Shows a warning `Alert` when the edited values change whether the incident
     `goesStraightToInvoice` (no repair ticket) — existing repair tickets and
     invoices are not modified.
   - `useMutation` → `damageIncidentService.update`; on success invalidates
     `['damage-incidents']` (covers list + detail) and closes.
2. `IncidentDetailPage.tsx` — "Edit" button in the Incident Details
   `CardHeader` `action`, `editOpen` state, conditional dialog mount, and an
   "Estimated Cost" row in the card so edits are visible.
3. `changelog.ts` — one line added to the top (1.9.8) entry's `changes`.

### Known limits (left as-is, not requested)

- Estimated cost cannot be cleared once set: the API accepts only a number
  `>= 0`, so a blank field is simply not sent.
- Closed incidents remain editable (the backend does not restrict it).
- Linked device / user are not editable (tied to assignment and charger
  records).
- Editing intent/type/severity does not touch existing repair tickets/invoices.

### Files changed

- `frontend/src/components/incidents/EditIncidentDialog.tsx` (new)
- `frontend/src/pages/incidents/IncidentDetailPage.tsx`
- `frontend/src/changelog.ts`

### Exact diff — existing files

```diff
--- a/frontend/src/changelog.ts
+++ b/frontend/src/changelog.ts
@@ -41,6 +41,7 @@ export const CHANGELOG: ChangelogEntry[] = [
       },
     ],
     changes: [
+      'Incident reports can now be edited from the incident detail page — damage date, intent, damage type, severity, estimated cost, and description. Estimated cost is now shown on the page as well.',
       'Field trip requests now route to a new Bookkeeper approval stage first, ...
```

```diff
--- a/frontend/src/pages/incidents/IncidentDetailPage.tsx
+++ b/frontend/src/pages/incidents/IncidentDetailPage.tsx
@@ -19,12 +19,14 @@ import {
 import ArrowBackIcon from '@mui/icons-material/ArrowBack';
 import AddIcon from '@mui/icons-material/Add';
+import EditIcon from '@mui/icons-material/Edit';
 import { useQuery, useQueryClient } from '@tanstack/react-query';
@@
 import IncidentWizard from '../../components/incidents/IncidentWizard';
+import EditIncidentDialog from '../../components/incidents/EditIncidentDialog';
@@ -109,6 +111,7 @@ export default function IncidentDetailPage() {
   const [createInvoiceOpen, setCreateInvoiceOpen] = useState(false);
+  const [editOpen, setEditOpen] = useState(false);
@@ -175,7 +178,15 @@
-            <CardHeader title="Incident Details" titleTypographyProps={{ variant: 'subtitle1', fontWeight: 600 }} />
+            <CardHeader
+              title="Incident Details"
+              titleTypographyProps={{ variant: 'subtitle1', fontWeight: 600 }}
+              action={
+                <Button size="small" startIcon={<EditIcon />} onClick={() => setEditOpen(true)}>
+                  Edit
+                </Button>
+              }
+            />
@@ -230,6 +241,13 @@
+              <Box>
+                <Typography variant="caption" color="text.secondary">Estimated Cost</Typography>
+                <Typography variant="body2">
+                  {incident.estimatedCost != null ? `$${parseFloat(incident.estimatedCost).toFixed(2)}` : '—'}
+                </Typography>
+              </Box>
+
               {incident.description && (
@@ -324,6 +342,14 @@
+      {editOpen && (
+        <EditIncidentDialog
+          open
+          onClose={() => setEditOpen(false)}
+          incident={incident}
+        />
+      )}
+
       <CreateInvoiceDialog
```

### New file — `frontend/src/components/incidents/EditIncidentDialog.tsx`

```tsx
import { useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControl,
  FormControlLabel,
  FormLabel,
  InputLabel,
  MenuItem,
  Radio,
  RadioGroup,
  Select,
  TextField,
} from '@mui/material';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { DamageSeverity, DamageType, IncidentIntent } from '@mgspe/shared-types';
import { damageIncidentService } from '../../services/damageIncident.service';
import { DAMAGE_TYPES, SEVERITIES, goesStraightToInvoice } from '../DeviceManagement/damageOptions';
import type { CreateDamageIncidentData, DamageIncident } from '../../types/damageIncident.types';

// Mount only while open (the parent renders it conditionally) so the form
// seeds fresh from the incident each time and background refetches can't
// overwrite in-progress edits.
interface EditIncidentDialogProps {
  open:     boolean;
  onClose:  () => void;
  incident: DamageIncident;
}

interface FormState {
  damageDate:    string; // YYYY-MM-DD
  intent:        IncidentIntent | '';
  damageType:    DamageType;
  severity:      DamageSeverity;
  estimatedCost: string;
  description:   string;
}

function toLocalDateString(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function toFormState(incident: DamageIncident): FormState {
  return {
    damageDate:    incident.damageDate ? toLocalDateString(new Date(incident.damageDate)) : '',
    intent:        incident.intent ?? '',
    damageType:    incident.damageType,
    severity:      incident.severity,
    estimatedCost: incident.estimatedCost ?? '',
    description:   incident.description ?? '',
  };
}

export default function EditIncidentDialog({ open, onClose, incident }: EditIncidentDialogProps) {
  const queryClient = useQueryClient();
  const [form, setForm] = useState<FormState>(() => toFormState(incident));
  const [apiError, setApiError] = useState<string | null>(null);

  const patch = (p: Partial<FormState>) => setForm((f) => ({ ...f, ...p }));

  const mutation = useMutation({
    mutationFn: () => {
      const initial = toFormState(incident);
      const data: Partial<CreateDamageIncidentData> = {};
      // Only send what changed so an untouched date keeps its stored time-of-day.
      // Local noon avoids the UTC-midnight day roll-back (same pattern as IncidentWizard).
      if (form.damageDate && form.damageDate !== initial.damageDate) {
        data.damageDate = new Date(form.damageDate + 'T12:00:00').toISOString();
      }
      if (form.intent && form.intent !== initial.intent) data.intent = form.intent;
      if (form.damageType !== initial.damageType) data.damageType = form.damageType;
      if (form.severity !== initial.severity) data.severity = form.severity;
      if (form.description !== initial.description) data.description = form.description;
      // The API only accepts a number >= 0, so a blank cost is left unchanged.
      if (form.estimatedCost !== '' && parseFloat(form.estimatedCost) !== parseFloat(initial.estimatedCost || 'NaN')) {
        data.estimatedCost = parseFloat(form.estimatedCost);
      }
      return damageIncidentService.update(incident.id, data);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['damage-incidents'] });
      onClose();
    },
    onError: () => setApiError('Failed to save changes. Please try again.'),
  });

  const costInvalid = form.estimatedCost !== '' && (isNaN(parseFloat(form.estimatedCost)) || parseFloat(form.estimatedCost) < 0);
  const routeChanged =
    goesStraightToInvoice(form) !== goesStraightToInvoice(incident);

  return (
    <Dialog open={open} onClose={mutation.isPending ? undefined : onClose} fullWidth maxWidth="sm">
      <DialogTitle>Edit Incident Details</DialogTitle>
      <DialogContent>
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2.5, mt: 1 }}>
          {apiError && <Alert severity="error">{apiError}</Alert>}

          <TextField
            label="Damage Date"
            type="date"
            size="small"
            value={form.damageDate}
            onChange={(e) => patch({ damageDate: e.target.value })}
            slotProps={{
              inputLabel: { shrink: true },
              htmlInput:  { max: toLocalDateString(new Date()) },
            }}
          />

          <FormControl>
            <FormLabel>Intent</FormLabel>
            <RadioGroup
              row
              value={form.intent}
              onChange={(e) => patch({ intent: e.target.value as IncidentIntent })}
            >
              <FormControlLabel value="accidental"  control={<Radio />} label="Accidental" />
              <FormControlLabel value="intentional" control={<Radio />} label="Intentional" />
            </RadioGroup>
          </FormControl>

          <FormControl size="small">
            <InputLabel>Damage Type</InputLabel>
            <Select
              value={form.damageType}
              label="Damage Type"
              onChange={(e) => patch({ damageType: e.target.value as DamageType })}
            >
              {DAMAGE_TYPES.map(({ value, label }) => (
                <MenuItem key={value} value={value}>{label}</MenuItem>
              ))}
            </Select>
          </FormControl>

          <FormControl size="small">
            <InputLabel>Severity</InputLabel>
            <Select
              value={form.severity}
              label="Severity"
              onChange={(e) => patch({ severity: e.target.value as DamageSeverity })}
            >
              {SEVERITIES.map(({ value, label }) => (
                <MenuItem key={value} value={value}>{label}</MenuItem>
              ))}
            </Select>
          </FormControl>

          <TextField
            label="Estimated Cost"
            type="number"
            size="small"
            value={form.estimatedCost}
            onChange={(e) => patch({ estimatedCost: e.target.value })}
            error={costInvalid}
            helperText={costInvalid ? 'Must be 0 or more' : undefined}
            slotProps={{ htmlInput: { min: 0, step: '0.01' } }}
          />

          <TextField
            label="Description"
            size="small"
            multiline
            rows={3}
            value={form.description}
            onChange={(e) => patch({ description: e.target.value })}
            slotProps={{ htmlInput: { maxLength: 2000 } }}
            helperText={`${form.description.length}/2000`}
          />

          {routeChanged && (
            <Alert severity="warning">
              {goesStraightToInvoice(form)
                ? 'With these values the incident goes straight to invoice — no repair ticket is needed.'
                : 'With these values the incident goes through repair before invoice.'}
              {' '}Existing repair tickets and invoices are not changed.
            </Alert>
          )}
        </Box>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={mutation.isPending}>Cancel</Button>
        <Button
          variant="contained"
          onClick={() => mutation.mutate()}
          disabled={mutation.isPending || costInvalid}
        >
          {mutation.isPending ? 'Saving…' : 'Save'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
```

## Verification performed

- `scripts/preflight.ps1` — exit code 0: mobile card-view guard, backend image
  build, frontend image build (`tsc` + `vite build`), and the backend vitest
  suite (13 files / 79 tests) all passed.
- Not independently verified: a live browser check of the dialog (opening,
  saving, the date round-trip, the route-change warning). No browser
  automation was available; `tsc`/`vite build` validate compilation only.

## Environment note (not part of the feature)

The first preflight run failed in the backend test step on Prisma `P3015`
because of a stray, untracked, **empty** directory
`backend/prisma/migrations/20261002120000_add_charger_replacements/` (no
`migration.sql`; not referenced by `schema.prisma` or any source). It was
removed with the user's approval and the second preflight run passed. This was
not caused by, and has nothing to do with, this feature. Nothing to reproduce
upstream.

## Local spec/review docs

- `.github/docs/subagent_docs/INCIDENT_EDIT_DETAILS_spec.md`
- `.github/docs/subagent_docs/INCIDENT_EDIT_DETAILS_review.md`

---

## Prompt for Claude — recreate this feature upstream

Paste the block below to a Claude instance working directly in the upstream
repo (this change was made in a local test copy and needs to be reproduced
there):

> On the incident detail page in this app (the page that shows a single
> damage incident's "Incident Details" card, workflow stepper, photos and
> invoices), add the ability to edit the incident's details. Confirm the
> actual page/component names, the API endpoint, and the data types in this
> repo first, since naming may differ from what's described here.
>
> **Backend:** first check whether an update endpoint already exists for
> damage incidents (in the version I'm working from it is
> `PUT /api/damage-incidents/:id`, guarded by auth, CSRF, a device-management
> access check and a Zod schema accepting optional `damageDate`, `intent`,
> `damageType`, `severity`, `description`, `estimatedCost`, where omitted
> fields are left untouched). If it exists, make **no backend changes**. Also
> check whether the frontend service layer already exposes an `update(id,
> partialData)` call and reuse it.
>
> **Frontend:**
>
> 1. Create a new `EditIncidentDialog` component (next to the existing
>    incident wizard component, e.g. `components/incidents/`) — an MUI
>    `Dialog` with: Damage Date (native `type="date"`, `max` = today in
>    **local** time built from `getFullYear/getMonth/getDate`, not
>    `toISOString`), Intent (Accidental/Intentional radio), Damage Type and
>    Severity (selects — reuse the shared option lists the create wizard
>    uses; do not add another copy), Estimated Cost (number, min 0, step
>    0.01, disable Save with an inline error if negative/NaN), and
>    Description (multiline, max 2000 with a counter).
> 2. Seed the form from the incident with a `useState` initializer, and have
>    the parent render the dialog **only while open** (`{editOpen && <... />}`)
>    — so it re-seeds each time and a background query refetch cannot
>    overwrite in-progress edits. Do not use a `useEffect` to re-seed.
> 3. On Save, send **only the fields that changed** versus the incident.
>    Convert the date with `new Date(value + 'T12:00:00').toISOString()` (the
>    same timezone-safe pattern the create wizard uses — a bare date string
>    parses as UTC midnight and rolls back a day in US timezones). Skip the
>    date entirely if it's unchanged so its stored time-of-day is preserved.
>    The API only accepts `estimatedCost >= 0`, so a blank cost is simply not
>    sent (clearing a cost is a known limitation — don't change the backend
>    contract for it). `description` may be sent as an empty string.
> 4. Use a TanStack Query `useMutation` calling the existing update service;
>    on success invalidate the `['damage-incidents']` query key prefix (so
>    both list and detail refresh) and close; on error show an inline
>    "Failed to save changes. Please try again." `Alert`. Disable Cancel/Save
>    and block backdrop-close while saving.
> 5. If the app has a helper that decides whether an incident skips the
>    repair step and goes straight to invoice (here: `goesStraightToInvoice`,
>    true for intentional damage or Missing Device + Total Loss), show a
>    warning `Alert` in the dialog whenever the edited values flip that
>    result compared to the saved incident, saying which path now applies and
>    that existing repair tickets and invoices are not changed.
> 6. On the incident detail page, add an "Edit" button (MUI `EditIcon`,
>    `size="small"`) in the Incident Details card header's `action` slot that
>    opens the dialog, and add an "Estimated Cost" row to that card (shown as
>    `$` + two decimals, or "—" when null) — it isn't displayed today, and
>    without it an edit to that field isn't visible.
> 7. Add one line to the current top entry of the in-app changelog (e.g.
>    `frontend/src/changelog.ts`) describing the new edit ability.
>
> Do not make the linked device/user editable, do not restrict editing of
> closed incidents, and do not modify existing repair tickets or invoices
> when intent/type/severity change — those are out of scope. Follow the
> existing code style in this repo. After implementing, run this repo's own
> build/typecheck (and its full CI/preflight gate if one is defined) and
> confirm it passes before considering this complete. A live browser check of
> the dialog (open, edit each field, save, confirm the detail page updates
> and the damage date doesn't shift by a day) is recommended, since a
> compile/build pass does not verify runtime behavior.
