# Feature: Personal To-Do card on the dashboard, with "Add to To-Do" on work orders, POs, field trips, transportation requests and incidents

## Why

Staff juggle work orders, purchase orders, field trips, transportation requests and
incidents, and had nowhere visible to park "I need to come back to this" (a part to buy,
input from a colleague, a PO that can't be approved right now). The landing page
(`/dashboard`) was a static grid of module launchers with no personal content. This adds a
private, per-user To-Do list as a prominent card on the dashboard, plus a one-click way to
push any record onto it from that record's detail page.

## Confirmed behaviour (settled with the requester)

| Aspect | Decision |
|---|---|
| Scope of v1 | Core list + **snooze + reminders**. Ordering is **auto-sort + manual pin** (no drag-and-drop, no new dependency). "Add to To-Do" on the **5 core modules**: work orders, purchase orders, field trips, transportation requests, incidents |
| Privacy | Every list is private to its owner. The user id comes only from the auth token, never from the request; every query is scoped by it; another user's item is a **404**, not a 403 |
| Adding | The card's **+ Add** button opens a dialog (title, notes, priority, color label, due date, pin). There is deliberately **no quick-add text field** (it was built, then removed as redundant — it could not set any options) |
| Priority vs color | Separate axes. Priority = urgency, fixed 4 levels (Low / Medium / High / Urgent), shown as a text chip (hidden for Medium, the default). Color = the user's own label, 9 swatches (`red orange amber green teal blue purple pink gray`), stored as a **palette key** (not hex) so light/dark theming stays in the UI. Color is never the only signal |
| Linked items | An item made from a record stores `linkType` + `linkId` + a client-supplied `linkLabel` snapshot. The chip opens the record. The server never returns record content; it only reads the record's **status** (batched, one query per link type) to flag `linkState`: `open`, `closed` (record reached a terminal state), `missing` (record deleted). A `closed` link shows "This … is finished. [Mark done]" — the user decides, nothing auto-completes |
| Terminal states | Work order `CLOSED`; PO `po_issued`/`denied`; field trip `APPROVED`/`DENIED`; transportation request `APPROVED`/`DENIED`; incident `workflowStep = CLOSED` **or** status `resolved`/`waived` (matches the app's own `isTerminal`; slightly broader than the original plan) |
| Duplicates | Creating from a record that already has an **open** item returns that item (HTTP 200, not 201). After it is completed, a new one can be created. The same record can be on two different users' lists independently |
| Cap | Max **200 open** items per user (409 `TODO_LIMIT_REACHED`), also enforced when un-completing |
| Sorting (open view) | Pinned first, then overdue, then priority (Urgent → Low), then earliest due date (undated last), then newest created. Snoozed view sorts by wake time. Done view is newest completed first (max 100) |
| Snooze | Hides an item from Open until `snoozedUntil`; it then reappears on its own (computed at read time, no job needed). Presets: in 3 hours / tomorrow morning (8 AM) / next Monday (8 AM) / pick date & time |
| Due dates | Calendar dates (`YYYY-MM-DD`, Postgres `DATE`), compared in the app timezone (`TZ`, default `America/Chicago`) on the server and in local time in the browser |
| Reminders | New scheduler job `todo-reminders`, **disabled by default** (admin enables it on Admin → Jobs), default cron weekdays 07:00. One digest per user (email via the existing queue + web push), honoring the user's email opt-out. Also purges completed items older than 30 days |
| Placement | **First card** on the dashboard, spanning two columns from the `lg` breakpoint and the full row below it. Cards after it flow around it as it grows. The Open tab shows the top 6, then "Show all" |
| Title | The card heading is just **"To-Do"** |

## What was built

### Database — one table, two enums

**`backend/prisma/schema.prisma`** — `enum TodoPriority { LOW MEDIUM HIGH URGENT }`,
`enum TodoLinkType { WORK_ORDER PURCHASE_ORDER FIELD_TRIP TRANSPORTATION_REQUEST INCIDENT }`,
and `model TodoItem` mapped to `todo_items`:

```prisma
model TodoItem {
  id           String        @id @default(uuid())
  userId       String
  title        String        @db.VarChar(200)
  notes        String?       @db.Text
  priority     TodoPriority  @default(MEDIUM)
  color        String?       @db.VarChar(20)   // palette key, validated by Zod
  isPinned     Boolean       @default(false)
  dueDate      DateTime?     @db.Date
  snoozedUntil DateTime?
  completedAt  DateTime?
  remindedAt   DateTime?                       // reminder-job idempotence
  linkType     TodoLinkType?
  linkId       String?
  linkLabel    String?       @db.VarChar(200)
  createdAt    DateTime      @default(now())
  updatedAt    DateTime      @updatedAt
  user         User          @relation("TodoItemOwner", fields: [userId], references: [id], onDelete: Cascade)
  @@index([userId, completedAt])
  @@index([linkType, linkId])
  @@map("todo_items")
}
// model User — added: todoItems TodoItem[] @relation("TodoItemOwner")
```

**`backend/prisma/migrations/20261106120000_add_todo_items/migration.sql`** (new, hand-written —
the container applies it via `prisma migrate deploy` on start). Creates both enums, the
table (`dueDate` is `DATE`, the others `TIMESTAMP(3)`), the two indexes, and the
`userId → users.id ON DELETE CASCADE` foreign key.

`@db.Date` had not been used anywhere in this repo before; a test round-trips a due date to
confirm it comes back as the same calendar date.

### Shared package

**`shared/src/schemas/todo.schema.ts`** (new) — constants `TODO_PRIORITIES`, `TODO_COLORS`,
`TODO_LINK_TYPES`, `TODO_VIEWS`, `TODO_MAX_OPEN_ITEMS` (200) and Zod 4 schemas:
`CreateTodoSchema` (`z.strictObject`; title 1–200 trimmed; notes ≤ 2000; `dueDate` is
`z.iso.date()`; `snoozedUntil` is `z.iso.datetime()`; `linkId` is `z.uuid()`; a refine
requires `linkType` and `linkId` together), `UpdateTodoSchema` (strict, all optional, at
least one field, plus `completed: boolean`; link fields are not editable),
`ListTodosQuerySchema` (`view` open|snoozed|done, default open), `TodoIdParamSchema`.
**`shared/src/todo.types.ts`** (new) — `TodoItemDto`, `TodoSummaryDto`, `TodoLinkState`.
**`shared/src/index.ts`** exports both.

### Backend (`/api/todos` — authenticate only, CSRF on every write)

- **`backend/src/validators/todo.validators.ts`** — re-exports the shared schemas (same
  pattern as the purchase-order validators).
- **`backend/src/routes/todo.routes.ts`** — `GET /`, `GET /summary`, `POST /`,
  `DELETE /completed` (registered **before** `/:id`), `PATCH /:id`, `DELETE /:id`. Writes use
  `validateCsrfToken` + `validateRequest`.
- **`backend/src/controllers/todo.controller.ts`** — thin handlers; re-parses `req.query`
  (read-only in Express 5); `POST` returns 201 when created, 200 when it returned an
  existing open linked item.
- **`backend/src/services/todo.service.ts`** (new) — list/summary/create/update/delete/
  clear-completed, the linked-record state loaders, `compareOpen` sort, `todayInAppTz`, and
  the reminder job (`collectReminderTargets` is separate from sending so it is testable;
  `runTodoReminderJob` is the scheduler entry point).
- **`backend/src/app.ts`** — `app.use('/api/todos', todoRoutes)` mounted **right after
  `/api/request-badges` and before `inventoryAuditRoutes` / `roomCheckoutRoutes`**. Those two
  routers apply `requireModule('TECHNOLOGY', 2)` at the bare `/api` prefix, so any `/api/*`
  mount registered after them would be blocked for users without Technology access. A test
  uses a token with no groups to prove `/api/todos` is not caught by it.
- **`backend/src/lib/logger.ts`** — `loggers.todo`.
- **`backend/src/services/scheduler.service.ts`** — `'todo-reminders'` added to `JobKey`,
  `VALID_JOB_KEYS`, `DEFAULT_CRON` (`0 7 * * 1-5`) and the `dispatch` branch.
- **`backend/src/services/email.service.ts`** — `sendTodoDigestEmail` (one HTML email per
  user, everything user-supplied passed through `escapeHtml`, context `todo_digest`; the
  existing `sendMail` handles opt-out filtering and the push fan-out).

Reminder rules (the subtle part): an item is in a digest when it is open, owned by an
active user, **not currently snoozed**, not already included within the last ~20 hours
(`remindedAt`), **and** either due today/overdue **or** its snooze has ended and it has not
been reminded since (no time window, so a snooze that ends over a weekend is still picked up
Monday). `PATCH` clears `remindedAt` **only when `dueDate` or `snoozedUntil` actually
changes** — the edit dialog resends `dueDate` on every save, so an unrelated edit must not
re-arm a reminder. The job sets `remindedAt` and clears `snoozedUntil` on every item it
includes, so an elapsed snooze can never match again.

### Backend tests

**`backend/src/__tests__/todo.test.ts`** (new, 34 tests) — 401 without a token; 403 without
CSRF; works for a user with no groups; 400s (empty/long title, bad color, bad priority, bad
date, non-uuid `linkId`, `linkType` without `linkId`, unknown key); create/update/delete;
due-date round trip; cross-user isolation (list, PATCH, DELETE all 404); same record on two
users' lists; idempotent create-from-record and re-create after completion; `linkState`
open → closed → missing against real tickets; sort order; snooze hide/show/wake and elapsed
snooze; complete/un-complete; summary counts; clear-completed; the 200 cap; reminder target
selection (due today, overdue, resurfaced, 47-hour-old snooze, excluded cases, inactive
user); the job stamps `remindedAt`, clears `snoozedUntil` and purges old completed items;
due-date change re-arms the reminder; an unrelated edit of an already-reminded woken item
does **not**.

### Frontend

- **`frontend/src/types/todo.types.ts`**, **`services/todo.service.ts`**,
  **`lib/queryKeys.ts`** (`todos.all/lists/list(view)/summary`),
  **`hooks/queries/useTodos.ts`** (`useTodos(view)`, `useTodoSummary()` — 30 s stale, 60 s
  poll, refetch on focus), **`hooks/mutations/useTodoMutations.ts`** (create, update with an
  optimistic patch + rollback, delete, clear-completed).
- **`components/todo/TodoCard.tsx`** — the dashboard card: header (title, "N open · N
  overdue · N due today", **+ Add**), Open / Snoozed / Done tabs, rows with a color bar,
  checkbox, title, link chip, priority chip, due chip (red when overdue, orange today),
  pin, and an overflow menu (Edit, snooze presets, pick date & time, Wake up now, Restore,
  Delete). "Show all" past 6 open items; "Clear completed" in Done; error snackbar. 44 px
  touch targets on phones.
- **`components/todo/TodoDialog.tsx`** — add/edit dialog (title, notes, priority toggle,
  color swatches, due date + Today/Tomorrow/Next week chips, pin).
- **`components/todo/AddToTodoButton.tsx`** — reusable button. Not on the list: a popover
  (optional "why" note, due preset, priority) → Add. Already on the list (open **or**
  snoozed, found from the cached lists, no extra endpoint): turns green "On your To-Do list"
  with Mark done / View on dashboard / Remove.
- **`components/todo/todoHelpers.ts`** — palette hex map, priority labels and theme chip
  colors (reuses the existing `priority*` theme tokens), record-type → route map, date and
  snooze helpers.
- **`pages/Dashboard.tsx`** — `<TodoCard />` as the first child of the card grid.
  **`Dashboard.css`** — `.feature-icon.todo` gradient; `.todo-card` does not lift on hover
  (it is an interactive list) and uses a smaller icon tile.
- **`pages/admin/AdminJobsPage.tsx`** — a "To-Do Reminders" card (this page hand-builds one
  card per job, so a new job is not enableable from the UI without it).
- **Add to To-Do button placed on:** `WorkOrderDetailPage.tsx` (header, beside Reopen),
  `PurchaseOrders/PurchaseOrderDetail.tsx` (Actions panel, above Download PDF, full width),
  `FieldTrip/FieldTripDetailPage.tsx` (header, beside Download PDF),
  `TransportationRequests/TransportationRequestDetailPage.tsx` (header),
  `incidents/IncidentDetailPage.tsx` (title row).
- **`frontend/src/changelog.ts`** — a highlight + a changes line added to the existing
  top entry (1.9.11); version not bumped.

## Verification performed

`scripts/preflight.ps1` — **exit code 0** on the final tree: backend image build (shared
`tsc` → `prisma generate` → backend `tsc`), frontend image build (`tsc` + `vite build`),
`prisma migrate deploy` (applied `20261106120000_add_todo_items`) + `vitest run` —
**183 tests passed (21 files)**; the new `todo.test.ts` is 34 of them. No pre-existing
test regressed (149 before).

Independent review (`reviewer` subagent): pass 1 **FAIL**, pass 2 **FAIL**, pass 3 **PASS**.
Findings fixed along the way: an `it.each` row read `userB.id` at collection time and
crashed the whole test file (use a literal); the two-column span used `md` where only `lg`
safely fits two grid columns; the due-date `aria-label` sat on the wrapper instead of the
input; the "snooze ended" reminder window was 24 h and missed weekend snoozes; an edit that
did not change dates still re-armed the reminder (re-sent already-reminded items); the job
did not clear an elapsed `snoozedUntil`; touch targets under 44 px; an accidental
whitespace change to an unrelated `schema.prisma` line.

Not visually tested in a browser (the project has no frontend test framework, and the
containers were not redeployed). Manual check after deploy: add an item with options; use
the button on a work order, then close that work order and confirm "This work order is
finished. Mark done"; snooze and wake; dark mode; phone width; enable `todo-reminders` on
Admin → Jobs and use "Run now".

## Not changed (deliberately)

- **Assigning a to-do to another person** — out of scope (cross-user permission and
  notification surface).
- **An automatic "needs your attention" feed** from existing approval queues (POs pending my
  approval, field-trip approvals, work orders assigned to me) — natural next release; the
  endpoints already exist.
- **Drag-and-drop ordering** — no new dependency; auto-sort + pin instead.
- **A nav badge / bell count** for open to-dos.
- **Add to To-Do on drawer/table modules** (inventory items, DOT physicals, licenses, MVR,
  provisioning batches, users) — they have no per-record URL to deep-link to.
- **A partial unique index** to make "one open item per record per user" race-proof — Prisma
  cannot express it, and a hand-added index would show as drift on `migrate dev`. The
  service checks first; a rare double-click race can create a harmless duplicate.
- **Deviations from the approved plan:** incident "finished" also counts `resolved`/`waived`;
  the job key is `todo-reminders` (kebab-case, matching the other keys, not `todoReminders`);
  the quick-add field and the "last card" placement were tried and reverted at the
  requester's direction.

---

## Prompt to recreate this feature on upstream

Give an agent working in the upstream repo (no access to this conversation) the prompt
below verbatim. It is written to force investigation of the real code first.

```
Add a personal "To-Do" card to the main dashboard, plus an "Add to To-Do" button on the
detail pages of the main record types. Investigate the actual code before writing anything
- the names below are what to look for, not guarantees of exact shapes. Read CLAUDE.md
first and follow its process (this is a major change: plan, get approval, implement,
independent review, preflight) and its forbidden-commands list.

WHAT IT DOES
A signed-in user keeps a private list of things to focus on, shown as a card on the
dashboard. They add items with an Add button (dialog with title, notes, priority, color
label, due date, pin) and can also push any work order, purchase order, field trip,
transportation request or damage incident onto their list from that record's detail page
("need a part", "can't approve this right now"). Items can be completed, pinned, snoozed,
edited and deleted. A daily reminder digest nudges about due/overdue items.

CONFIRMED BEHAVIOUR (do not deviate):
- Strictly per-user. The user id comes ONLY from the authenticated request (never from the
  body/params); every query and write is scoped by it; another user's item is a 404, not a
  403. No module/permission gate - authentication only, but all writes need the existing
  CSRF protection.
- Priority is 4 fixed levels LOW/MEDIUM/HIGH/URGENT (default MEDIUM) shown as a text chip
  (omit the chip for MEDIUM), reusing any existing priority theme colors. Color is a
  SEPARATE user-chosen label from 9 palette keys: red, orange, amber, green, teal, blue,
  purple, pink, gray - store the KEY (validated), never a hex, so light/dark theming stays
  in the UI. Color is never the only signal.
- Due date is a calendar date (YYYY-MM-DD, a Postgres DATE column). Verify with a test that
  it round-trips as the same date (this app had not used a DATE column before).
- Sorting of the open list: pinned first, then overdue, then priority high-to-low, then
  earliest due date (undated last), then newest created. Done view: newest completed first,
  max 100.
- Snooze hides an item from the Open list until snoozedUntil, then it reappears by itself
  (decided at read time: open = not completed AND (snoozedUntil is null OR in the past)).
  Presets: in 3 hours, tomorrow 8 AM, next Monday 8 AM, plus a date-time picker.
- Linked items: store linkType (WORK_ORDER, PURCHASE_ORDER, FIELD_TRIP,
  TRANSPORTATION_REQUEST, INCIDENT), linkId (record uuid) and a client-supplied linkLabel
  snapshot (max 200). The server NEVER returns record content and does not look the label
  up. It does batch-read each linked record's STATUS (one query per link type, not per
  item) to return linkState: 'open' | 'closed' | 'missing'. Terminal ("closed") states:
  work order CLOSED; PO po_issued or denied; field trip APPROVED or DENIED; transportation
  request APPROVED or DENIED; incident workflowStep CLOSED or status resolved/waived (match
  whatever the app already treats as terminal). A closed link shows "This <record> is
  finished" with a Mark done button - NEVER auto-complete. A missing link shows a note.
- Creating from a record that already has an OPEN item for this user returns that existing
  item (HTTP 200) instead of a duplicate (201 when newly created). After it is completed a
  new one can be created. Max 200 open items per user (409 code TODO_LIMIT_REACHED), also
  enforced when un-completing.
- Reminders: a new scheduler job 'todo-reminders' (disabled by default like every other
  job, default cron weekdays 07:00, timezone from the app's TZ setting). One digest per
  user via the EXISTING email queue + push fan-out (honoring the user's email opt-out),
  all user text HTML-escaped. An item is included when it is open, owned by an active user,
  NOT currently snoozed, not included in a digest within the last ~20 hours (remindedAt),
  AND (due today or overdue OR its snooze has ended and remindedAt is null - NO time window,
  so a snooze ending over a weekend is picked up Monday). Rules that prevent repeat spam:
  on PATCH, clear remindedAt ONLY when dueDate or snoozedUntil actually changes (the edit
  dialog resends dueDate on every save); the job sets remindedAt and clears snoozedUntil on
  everything it includes. The job also deletes completed items older than 30 days.
  Separate target selection from sending so selection is unit-testable.
- UI: the card is the FIRST card in the dashboard card grid, spanning two columns from the
  large breakpoint (a two-column span only works where two real grid columns fit) and the
  full row below it; the cards after it flow around it as it grows. Heading text is just
  "To-Do". Header shows "N open - N overdue - N due today" and a "+ Add" button (the ONLY
  way to add from the card - do NOT build a quick-add text field). Tabs Open / Snoozed
  (count) / Done. Open tab shows the top 6 then "Show all". Rows: color bar, checkbox
  (optimistic), title, link chip that navigates to the record, priority chip, due chip (red
  overdue, orange today), pin toggle, overflow menu (Edit, snooze presets, pick date & time,
  Wake up now, Restore, Delete). Done tab has Clear completed. 44px touch targets on phones.
  The card must NOT lift/translate on hover like the launcher cards (it is an interactive
  list). Add accessible names (aria-labels on the real inputs/buttons).
- "Add to To-Do" button (reusable component): not on the list -> popover with an optional
  "why" note, due preset (none/today/tomorrow/next week) and priority, then Add (default
  title "Follow up: <label>"). Already on the list (open OR snoozed, detected from the
  cached lists - no extra endpoint) -> green "On your To-Do list" with Mark done / View on
  dashboard / Remove. Place it in: work order detail header, purchase order detail Actions
  panel (full width), field trip detail header, transportation request detail header,
  incident detail title row.

INVESTIGATE FIRST:
- The dashboard page and how its cards are laid out and styled; the closest data-driven
  card (e.g. a calendar/availability card) for the fetch + card-shell pattern.
- A small existing per-user, authenticate-only module (route -> controller -> service ->
  validator) to copy: how routers are mounted in app.ts, how req.user.id is typed, the
  error classes and the shared controller error handler, how validators are applied, and
  that req.query is read-only in Express 5 (re-parse it in the controller).
- app.ts mount ORDER: some routers are mounted at the bare /api prefix with a module-level
  permission gate that then applies to every LATER /api/* mount. Mount the new router BEFORE
  them (next to other authenticate-only routers) and add a test with a no-groups user.
- Prisma conventions (id type, createdAt/updatedAt, @@map, enum style, how User relations
  are named) and the exact style of the most recent hand-written migration.sql. Per
  CLAUDE.md hand-write the migration file and commit it; NEVER run migrate dev/reset.
- The shared types package (how Zod schemas and DTOs are exported and consumed by backend
  and frontend) - put the Zod schemas and constants there and re-export from the backend
  validator file.
- The scheduler service (job key union, valid keys, default cron, dispatch) AND the admin
  Jobs page: it may hand-build one card per job, in which case a new job needs a card there
  or an admin cannot enable it. Also email.service sendMail / push fan-out and the escape
  helper.
- The five detail pages' header/action areas, the existing priority theme tokens, the
  query-key factory, the query/mutation hook conventions (including any optimistic-update
  example), the changelog file, and whether the frontend has any test framework (it may not).
- Zod version in use (v4: z.strictObject, z.iso.date(), z.iso.datetime(), z.uuid()),
  MUI version (v7: slotProps), React Query v5. Check the docs for the installed versions.

BUILD (suggested order):
1. Shared Zod schemas/constants/types; Prisma enums + TodoItem model (fields: id, userId
   cascade FK, title varchar200, notes text, priority, color varchar20, isPinned, dueDate
   DATE, snoozedUntil, completedAt, remindedAt, linkType, linkId, linkLabel varchar200,
   createdAt, updatedAt; indexes [userId, completedAt] and [linkType, linkId]); hand-written
   migration with a timestamp later than the newest existing one.
2. Service, controller, routes (GET /, GET /summary, POST /, DELETE /completed BEFORE
   /:id, PATCH /:id, DELETE /:id), mount, logger; strict bodies (reject unknown keys).
3. Reminder job, digest email, scheduler wiring, admin Jobs card.
4. Backend integration tests (supertest against the real test DB, following the repo's
   pattern): 401; 403 without CSRF; no-groups user works; validation 400s (empty/long
   title, bad color/priority/date, non-uuid linkId, linkType without linkId, unknown key);
   CRUD; DATE round-trip; cross-user isolation (list/PATCH/DELETE); idempotent create-from-
   link and re-create after completion; linkState open/closed/missing against a real
   record; sort order; snooze hide/show/wake and elapsed snooze; complete/un-complete;
   summary counts; clear completed; the 200 cap; reminder selection (due today, overdue,
   freshly resurfaced, a 47-hour-old snooze, excluded cases, inactive owner); job stamps
   remindedAt + clears snoozedUntil + purges old completed; due-date change re-arms the
   reminder; an edit that does NOT change dates does NOT re-arm an already-sent reminder.
   GOTCHA: it.each tables are built at collection time, before beforeAll runs - never
   reference users/ids created in beforeAll inside an it.each row.
5. Frontend types, service, query keys, query/mutation hooks (optimistic update with
   rollback for complete/pin/field edits), TodoCard, TodoDialog, AddToTodoButton, helpers,
   Dashboard + CSS, the five detail-page buttons, changelog entry.

CONSTRAINTS:
- Do NOT build: assigning items to other users, an automatic "needs attention" feed,
  drag-and-drop ordering, a nav badge, a quick-add text field, or add-to-to-do on pages
  that have no per-record URL.
- Do not add a partial unique index for the one-open-item-per-record rule (Prisma can't
  express it; it would show as drift) - check-then-create in the service is enough.
- Match existing layering and style; remove only imports/vars your change orphans; do not
  reformat adjacent code (watch editors silently changing whitespace in schema.prisma).
- Use the project's approved preflight/build scripts only (real compile gates for backend
  and frontend plus the test suite with the migration applied against the throwaway test
  database, never the persistent dev database). Do not run the dev servers in the
  foreground. Docker must be running for any of this; if it is not, ask the user to start
  it rather than starting it yourself. Report the actual command output and say honestly
  what could not be verified (the UI cannot be exercised without a browser).
```
