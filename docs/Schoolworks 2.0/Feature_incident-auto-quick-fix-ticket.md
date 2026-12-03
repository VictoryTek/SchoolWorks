# Feature: Creating an incident also files a Quick Fix work order

**Status:** Implemented in this repo; frontend and backend Docker image builds
passed and the backend test suite passed (9 files, 67 tests). See "Verification"
for what was and was not checked. Not deployed — images are built but no
container was restarted.

**Where:** The Incident Wizard reached from **Active Checkouts → Create
Incident** (`/incidents/new`), i.e.
`frontend/src/components/incidents/IncidentWizard.tsx`.

## Problem

Looking up a device or user on the Active Checkouts page and clicking **Create
Incident** walks the tech through the incident wizard, which always ends in a
device exchange (accidental damage) or an invoice (intentional damage). None of
that produced a work order.

To also log the work, the tech had to close the wizard, reopen the row's
**Quick Fix** dialog, and retype information the incident had already
captured — the person, the device, the category — just to get a closed ticket
on the books.

## Change

The wizard now files and immediately auto-closes a companion Quick Fix work
order at the moment the incident record is created. It reuses the existing
`POST /work-orders/quick-fix` endpoint, so no backend, schema, or migration
change was needed and every authorization rule stays server-side.

Everything below is in `frontend/src/components/incidents/IncidentWizard.tsx`.

1. **Category constant + closing notes** (module scope, above `Props`):

   ```ts
   const QUICK_FIX_CATEGORY_NAME     = 'Hardware Issue';
   const QUICK_FIX_NOTES_ACCIDENTAL  = 'laptop exchanged';
   const QUICK_FIX_NOTES_INTENTIONAL = 'Invoice Created';
   ```

2. **Category lookup**, using the *same* TanStack Query key `QuickFixDialog`
   already uses so the two components share one cache entry:

   ```ts
   queryKey: ['work-order-categories', 'TECHNOLOGY', 'quick-fix', { quickFix: true }]
   ```

   with `module: 'TECHNOLOGY'`, `isActive: true`, `quickFix: true`,
   `staleTime: 5 * 60 * 1000`, and `enabled: open || !!fullPage` (the wizard
   renders full-page at `/incidents/new`, where `open` is not the only signal).

3. **`createQuickFixTicket(incident, notes)`** — a `useCallback` that returns
   early unless the incident has an `equipmentId`, `state.step1.userId` is set,
   and the `Hardware Issue` category id resolved; otherwise it calls
   `quickFix.mutateAsync({ reportedByUserId, equipmentId, chargerId: null,
   categoryId, notes })` inside a `try/catch` that only `console.warn`s.

4. **Two call sites:**
   - `accidentalSubmitMutation` — after the workflow step advances to
     `PENDING_REPAIR`, guarded by `if (!state.createdIncident)`.
   - `intentionalSubmitMutation` — the `return damageIncidentService.create(…)`
     became `const inc = await damageIncidentService.create(…)` followed by the
     ticket call and `return inc`. The resume branch (`if
     (state.createdIncident) return state.createdIncident;`) already sits above
     this, so it is skipped on resume without an extra guard.

`useQuickFix` already invalidates `queryKeys.workOrders.all` on success, so no
extra cache handling was added.

## Decisions worth knowing

These were put to the user before implementing; three were answered up front and
one mid-implementation.

- **Category is always `Hardware Issue`.** The curated Quick Fix set is Hardware
  Issue / Software Issue / Network / Connectivity / Account / Access / Equipment
  Setup / Other. Every incident damage type (broken screen, liquid damage,
  physical damage, missing keys, missing charger, missing device) is a hardware
  problem, so a fixed category needs no new UI and no extra input. Mapping from
  damage type and adding a dropdown were both considered and rejected.

- **Timing is incident-creation, not wizard-finish — and this is load-bearing.**
  `workOrdersService.quickFix` re-verifies that the device has an active
  (`returnedAt: null`) assignment to `reportedByUserId`. `WizardStep4DeviceExchange`
  checks the damaged device *in*. So a ticket filed after the exchange is
  rejected every time. It has to be created while the incident record is
  created, before the exchange step mounts.

- **Both intents file a ticket**, with different closing notes: `laptop
  exchanged` for accidental (ends in Device Exchange) and `Invoice Created` for
  intentional (ends in an invoice). The intentional note was the user's
  mid-implementation correction — the first pass used `laptop exchanged` for
  both.

- **Failure is silent.** No linked user, a device-only incident, a renamed
  category, or a tech below `permLevel >= 3` all mean "no ticket," never a
  failed incident. Incident creation is the primary action; the ticket is a side
  effect. A visible warning and a hard block were both considered and rejected.

- **No duplicates on resume.** Reopening an existing incident hits the
  `state.createdIncident` short-circuit in both mutations, so no second ticket is
  filed.

- **Known sharp edge (accepted, not fixed):** the category is matched by the
  literal name `Hardware Issue`. Renaming that row in reference data silently
  stops ticket creation. It is guarded and called out in a code comment;
  promoting it to a reference-data flag would be a separate feature.

## Verification

Ran (`scripts/preflight.ps1` could not execute directly — no PowerShell on this
host — so its three steps were run individually as the equivalent commands):

```
docker compose -f docker-compose.dev.yml build frontend
  → tsc + vite build clean; Image schoolworks-frontend Built

docker compose -f docker-compose.dev.yml build backend
  → shared tsc + prisma generate + backend tsc clean; Image schoolworks-backend Built

docker compose -f docker-compose.dev.yml --profile test run --build --rm backend-test
  → Test Files 9 passed (9) / Tests 67 passed (67) / exit 0

docker compose -f docker-compose.dev.yml --profile test rm -f -s db-test
  → Container schoolworks-db-test-1 Removed
```

**Not verified:** no runtime click-through. Nobody walked the wizard in a
browser to confirm a ticket actually appears on the work orders list, and the
existing test suite has no coverage of the incident wizard. The
device-not-checked-out rejection path was read out of
`backend/src/services/work-orders.service.ts` rather than exercised.

## Files

- `frontend/src/components/incidents/IncidentWizard.tsx` — the only source
  change (+71 / −1).
- `.github/docs/subagent_docs/INCIDENT_AUTO_QUICK_FIX_spec.md` — new, workflow
  spec document.
- `.github/docs/subagent_docs/INCIDENT_AUTO_QUICK_FIX_review.md` — new, workflow
  review document.

No backend, Prisma schema, migration, shared-types, or dependency changes.

## Prompt for Claude — recreate this change upstream

> In this repo there is an incident wizard reached from the active checkouts
> page via a "Create Incident" button (find the route it navigates to and the
> component behind it — it is likely rendered both as a dialog and as a full
> page, with a `fullPage` prop or equivalent). The wizard branches on an
> accidental/intentional intent: accidental creates the incident, creates a
> repair ticket, advances a workflow step, and ends in a device-exchange step;
> intentional creates the incident and opens an invoice dialog before that same
> device-exchange step.
>
> Separately, the checkouts page has a "Quick Fix" dialog that files a
> low-priority technology work order and immediately closes it, using a closing
> note typed into a "What did you do?" field. Find that dialog and the endpoint
> it posts to.
>
> **Goal:** when the incident wizard creates the incident record, it should also
> file that same Quick Fix work order automatically, so the tech does not have to
> reopen the Quick Fix dialog and retype the person, device, and category the
> incident already captured.
>
> Reuse the existing quick-fix endpoint rather than writing new backend code —
> check first whether it already re-verifies the reporter, the device, and the
> category server-side (in the source repo it enforced a permission level, that
> the reporter exists, that the device is non-disposed *and* currently assigned
> to that reporter, and that the category is an active technology category with
> an opt-in quick-fix flag). If it does, this is a frontend-only change with no
> schema, migration, or shared-types work.
>
> **The timing is the part most likely to be gotten wrong.** Do not file the
> ticket when the wizard finishes. The device-exchange step checks the damaged
> device back in, and the quick-fix endpoint rejects a device that is no longer
> checked out to the reporter — so a ticket filed at the end fails every time.
> File it inside the incident-creation mutations, before the exchange step
> mounts. Read the endpoint's own validation to confirm this constraint in your
> repo rather than taking it on faith.
>
> For the category, check whether the quick-fix categories are a curated subset
> flagged in reference data. If so, pick the single hardware-oriented one by name
> and hardcode it as a module-level constant — every incident damage type
> (broken screen, liquid damage, physical damage, missing keys, missing charger,
> missing device) is a hardware problem, so do not add a dropdown or map from
> damage type. Fetch the category list with the **exact same query key** the
> existing Quick Fix dialog uses so both share one cache entry instead of issuing
> a duplicate request; if the wizard can render full-page, make sure the query's
> `enabled` condition accounts for that and does not depend on an `open` prop
> alone.
>
> Use different closing notes per intent: "laptop exchanged" for the accidental
> path (which ends in a device exchange) and "Invoice Created" for the
> intentional path (which ends in an invoice). Pass the note in as a parameter
> rather than branching inside the helper.
>
> Make the helper non-blocking: return early if the incident has no linked
> device, if no user is linked, or if the category id did not resolve, and wrap
> the call in a try/catch that only logs. Incident creation is the primary action
> and must never fail because the side ticket failed — a tech below the required
> permission level, a device-only incident, or a renamed category should all just
> mean "no ticket."
>
> Guard against duplicate tickets on the resume path. Both submit mutations
> likely short-circuit when an incident already exists in wizard state (reopening
> an existing incident); make sure the ticket call sits on the freshly-created
> branch only. In the source repo one mutation needed an explicit
> `if (!state.createdIncident)` guard while the other's early `return` already
> covered it — check each one rather than assuming they are symmetric.
>
> Check whether the existing quick-fix mutation hook already invalidates the work
> orders query cache on success; if it does, do not add redundant invalidation.
>
> Before implementing, surface the category choice, the timing, and the
> failure-mode decision to the user as explicit questions — these are product
> calls, not defaults to assume. Then follow this repo's own contribution
> workflow (spec → implement → review → build validation → commit message) if one
> is defined in its root `CLAUDE.md` or equivalent. Look for a documented
> preflight/build script before assuming `npm run build` or `tsc` work on the
> host — some repos build exclusively inside Docker and have no host
> `node_modules`. Run whatever test suite exists before considering the work
> complete, and do not deploy or restart containers unless asked.
