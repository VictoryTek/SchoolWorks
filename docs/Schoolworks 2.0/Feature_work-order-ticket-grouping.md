# Feature: Group related work orders into a named bundle, close them together or individually

## Why

A technician often has many work orders describing one underlying issue (e.g. 10+ teachers
reporting the same device problem) scattered through the list. Each is worked and closed
one at a time from its own detail page, and the list has no way to collapse related tickets.
This adds a lightweight grouping layer on top of the existing `Ticket` model so a tech can
bundle related work orders, collapse them to reclaim list space, and resolve the batch in
one action — while keeping the option to close members individually.

## Confirmed behaviour (settled with the requester)

| Aspect | Decision |
|---|---|
| Grouping types | **CATEGORY**, **SUBMITTER**, **MANUAL** — all three create the same `TicketGroup` record; `groupType` is descriptive metadata only |
| Membership | **Snapshot at creation** — the tickets matching at that moment are stamped in; new matching tickets do **not** auto-join |
| Multi-membership | A ticket has exactly one `groupId`. It can be **moved** to another group, never be in two |
| Lifecycle | Group persists until every member is `CLOSED` (auto-stamps `closedAt`, drops off the active list) **or** a manager disbands it → members revert to standalone work orders |
| Bulk close | **All-or-nothing**: every member re-checked against the transition rules + per-ticket location access first; if any is blocked, nothing changes and the blockers are named. Members already at the target status are skipped. Each changed ticket writes its **own** `TicketStatusHistory` row with the shared note; submitter emails fire per ticket exactly as a single close does |
| Permissions | View + create + add/remove + bulk-status = **WORK_ORDERS level 3** (the level already required to change a ticket's status). Rename + disband = the group's **creator or a level 4+ lead**. The existing per-ticket `assertTicketAccess` still applies to every member |
| List rendering | The Groups panel clusters by **stored** membership; a group's counts and "close all" use the full membership, not the current page |

## What was built

### Database — one new table, one nullable column

**`backend/prisma/schema.prisma`**

```prisma
enum TicketGroupType { CATEGORY  SUBMITTER  MANUAL }

model TicketGroup {
  id               String          @id @default(uuid())
  name             String
  groupType        TicketGroupType
  fiscalYear       String
  createdById      String
  createdBy        User            @relation("TicketGroupCreator", fields: [createdById], references: [id])
  officeLocationId String?         // set only when every seed ticket shares one location — for the label
  officeLocation   OfficeLocation? @relation(fields: [officeLocationId], references: [id])
  createdAt        DateTime        @default(now())
  updatedAt        DateTime        @updatedAt
  closedAt         DateTime?       // auto-stamped once the last open member is closed
  tickets          Ticket[]
  @@index([createdById]) @@index([officeLocationId]) @@index([fiscalYear])
  @@map("ticket_groups")
}

// model Ticket — added:
//   groupId String?
//   group   TicketGroup? @relation(fields: [groupId], references: [id], onDelete: SetNull)
//   @@index([groupId])
// back-relations added: User.ticketGroupsCreated, OfficeLocation.ticketGroups
```

**`backend/prisma/migrations/20260902120000_add_ticket_groups/migration.sql`** (new,
hand-authored — the container applies it via `prisma migrate deploy` on start). Additive:
creates the enum + `ticket_groups` table + indexes, adds `tickets.groupId`, adds FKs
(`tickets.groupId` → `SET NULL`; `createdById` → `RESTRICT`; `officeLocationId` → `SET NULL`).

### Backend

**`backend/src/validators/work-orders.validators.ts`** — added `TicketGroupTypeEnum`,
`TicketGroupIdParamSchema`, `GroupTicketParamSchema`, `TicketGroupQuerySchema`,
`CreateTicketGroupSchema` (`{ name, groupType, ticketIds[] }`), `RenameTicketGroupSchema`,
`AddGroupTicketsSchema`, `GroupStatusSchema` (`{ status, notes (always required), notifySubmitter? }`),
their `z.infer` types, and `groupId` + `ungroupedOnly` to `WorkOrderQuerySchema`.

**`backend/src/services/work-orders.service.ts`**
- Extracted the per-ticket body of `updateStatus` into
  `private applyStatusTransition(tx, ticket, toStatus, userId, notes, now)` — ticket row
  update (+ `closedAt`/`resolvedAt`), `TicketStatusHistory` row, and input-request dismissal
  on close. `updateStatus` calls it unchanged; `setTicketGroupStatus` loops it in one
  `$transaction`.
- `group` added to `WORK_ORDER_SUMMARY_INCLUDE` and `WORK_ORDER_DETAIL_INCLUDE`
  (`{ id, name, groupType }`).
- `getWorkOrders` `baseWhere` honours `groupId` and `ungroupedOnly` (`groupId: null`);
  `scopeWhere` (per-user location scoping) still ANDs on top.
- New methods: `listTicketGroups`, `getTicketGroup`, `createTicketGroup`,
  `renameTicketGroup`, `addTicketsToGroup`, `removeTicketFromGroup`,
  `setTicketGroupStatus`, `disbandTicketGroup`. Plus helpers `assertGroupManager`
  (creator or L4+), `loadAccessibleTickets` (exists + `assertTicketAccess` each),
  `canSeeGroup`, and `settleGroup` (stamps/clears `closedAt`; also called from
  single-ticket `updateStatus` when the ticket has a `groupId`).
- `listTicketGroups` avoids N+1: one `ticket.groupBy({ by: ['groupId', 'status'] })` for
  status counts + one `findMany` for member ids across all groups.

**`backend/src/controllers/work-orders.controller.ts`** — 8 handlers mirroring the existing
pattern (re-parse body with Zod, pull `id`/`permLevel`/`groups`, derive `maintenanceRole`,
delegate), plus a `mapGroup` helper that renames `ticketNumber → workOrderNumber` on the
nested member tickets.

**`backend/src/routes/work-orders.routes.ts`** — 8 routes registered **before** the `/:id`
block (so Express does not match "groups" as an id):

| Method | Path | Level |
|---|---|---|
| GET | `/groups` | 3 |
| POST | `/groups` | 3 |
| GET | `/groups/:groupId` | 3 |
| PATCH | `/groups/:groupId` | 3 (creator/L4 in service) |
| POST | `/groups/:groupId/tickets` | 3 |
| DELETE | `/groups/:groupId/tickets/:ticketId` | 3 |
| PUT | `/groups/:groupId/status` | 3 |
| DELETE | `/groups/:groupId` | 3 (creator/L4 in service) |

**`backend/src/__tests__/workorders-groups.test.ts`** (new) — 9 integration tests: create
stamps every member; an already-grouped ticket is moved not duplicated; bulk close writes
one history row each + dismisses input requests; already-at-target members are skipped; a
member outside the caller's scope blocks the whole bulk close (nothing changes); `closedAt`
stamped when the last member closes + group drops off the active list; disband nulls every
`groupId` and deletes the group; level < 3 can't create; a non-creator L3 can't disband.

### Shared + frontend types

**`shared/src/work-order.types.ts`** and **`frontend/src/types/work-order.types.ts`** (mirror)
— `WorkOrderGroupType`, `WorkOrderGroupRef`, `WorkOrderGroup`, `CreateWorkOrderGroupDto`,
`GroupStatusDto`, `GroupStatusResult`; `group: WorkOrderGroupRef | null` added to
`WorkOrderSummary` (inherited by `WorkOrderDetail`); `groupId` + `ungroupedOnly` added to
`WorkOrderQuery`.

### Frontend

**`frontend/src/services/work-order.service.ts`** — `getGroups`, `getGroup`, `createGroup`,
`renameGroup`, `addGroupTickets`, `removeGroupTicket`, `setGroupStatus`, `disbandGroup`;
`groupId`/`ungroupedOnly` appended to the list query string.

**`frontend/src/lib/queryKeys.ts`** — `workOrders.groupList(params?)`, `workOrders.group(id)`.

**`frontend/src/hooks/queries/useWorkOrders.ts`** — `useWorkOrderGroups`, `useWorkOrderGroup`.

**`frontend/src/hooks/mutations/useWorkOrderMutations.ts`** — `useCreateWorkOrderGroup`,
`useRenameWorkOrderGroup`, `useAddTicketsToGroup`, `useRemoveTicketFromGroup`,
`useSetWorkOrderGroupStatus`, `useDisbandWorkOrderGroup` — each invalidates
`queryKeys.workOrders.all` (matches the existing broad-invalidation convention).

**New components under `frontend/src/components/work-orders/`:**
- `WorkOrderGroupsPanel.tsx` — a `Paper` panel above the list (sibling of
  `InputRequestedPanel`), one collapsible `Collapse` row per active group: name (inline
  rename), type chip, member count, status breakdown, and **Close group** / **Rename** /
  **Disband**. Expanded rows list members with **View** / **Remove**. Renders nothing when
  there are no active groups or the viewer is below level 3.
- `CreateWorkOrderGroupDialog.tsx` — `ToggleButtonGroup` for mode (Category / Submitter /
  Manual); category/submitter modes fetch candidates via `useWorkOrderList` (open statuses,
  `limit: 200`, scoped by the current list filters) and pre-select all matches; a checkbox
  list lets the tech adjust; already-grouped tickets are flagged "will move". Name field
  prefilled from the pick.
- `CloseWorkOrderGroupDialog.tsx` — status select (Closed default), required Actions Taken,
  Notify submitters switch, a live "N will change · M skipped" line, and the server's
  all-or-nothing `ValidationError` surfaced in an `Alert`.

**`frontend/src/pages/WorkOrderListPage.tsx`** — mounts `<WorkOrderGroupsPanel />` under
`<InputRequestedPanel />`; adds a **Group tickets** button (level 3+) and a **Hide grouped
tickets** switch (stored in `useFilterParams` as `hideGrouped`, passes `ungroupedOnly`); a
"grouped" chip on rows whose ticket is in a group.

**`frontend/src/pages/WorkOrderDetailPage.tsx`** — a read-only **Group** field in the
details sidebar when `workOrder.group` is set.

### Workflow docs (new)

`.github/docs/subagent_docs/TICKET_GROUPING_spec.md`, `.github/docs/subagent_docs/TICKET_GROUPING_review.md`.

## Verification performed

`scripts/preflight.ps1` — **exit code 0**, all three stages:

- Backend image build — pass (shared `tsc` → `prisma generate` v7.9.0 → backend `tsc`)
- Frontend image build — pass (`tsc` under `strict` + `noUnusedLocals`/`noUnusedParameters` → `vite build`)
- `prisma migrate deploy` (applied `20260902120000_add_ticket_groups`) + `npx vitest run` —
  **76 tests passed (10 files)**, including the new `workorders-groups.test.ts` (**9/9**).
  No pre-existing tests regressed.

## Not changed (deliberately)

- **`updateStatus` public behaviour** — the extracted `applyStatusTransition` helper is
  called with the same arguments and produces the same history row / timestamps / email
  behaviour; existing work-order tests confirm no regression.
- **Category / submitter groups are NOT saved searches** — membership is a one-time
  snapshot. No sync job, no auto-join.
- **A ticket in multiple groups** — not supported; single `groupId`.
- **A dedicated `/work-orders/groups/:id` page** — out of scope; groups are operated from
  the list panel.
- **Group-level pagination** in the main table — the list still paginates flat; the panel
  carries the grouped tickets.
- **Adding a ticket to a group from the detail page** — out of scope for v1; the detail
  page only *displays* the group.
- **Deviations from the original plan (both more conservative):** `GET /groups` +
  `GET /groups/:groupId` require level 3, not level 1 (the panel is a technician tool);
  the detail page shows the group read-only with no remove button (remove is done from the
  panel).

## Still open (product decision, not a blocker)

Rename/disband is currently "creator **or** level 4+". The requester may want this changed
to creator-only, or opened to any level 3.

---

## Prompt to recreate this feature on upstream

Give an agent working in the upstream repo (no access to this conversation) the prompt
below verbatim. It is written to force investigation of the real code first.

```
Add a "ticket grouping" feature to the work order / ticket system. Investigate the actual
code before writing anything — the model, field, and function names below are what to look
for, not guarantees of exact shapes.

WHAT IT DOES
A technician bundles related work orders (which are the same underlying issue but not
duplicates) into a named group, collapses them to save list space, and closes the whole
group in one action — or closes members individually. Example: 10+ teachers report the
same device problem; the tech groups those tickets, resolves the issue, closes the group.

CONFIRMED BEHAVIOUR (do not deviate):
- Three ways to seed a group: by category, by submitter, or hand-picked ("manual"). All
  three create the SAME group entity; the "type" is descriptive metadata only.
- Membership is a SNAPSHOT taken at creation. New matching tickets do NOT auto-join. This
  is not a saved search — do not build any sync/auto-join mechanism.
- A ticket belongs to exactly one group at a time (a single nullable groupId column). It
  can be MOVED to another group (reassign the column); it is never in two. When a picked
  ticket is already in another group, move it and report how many were moved.
- A group persists until every member is closed (auto-stamp a closedAt timestamp and drop
  it from the active list) OR a manager disbands it (null out groupId on every member and
  delete the group row — members become standalone again).
- Bulk close is ALL-OR-NOTHING: re-check every member against the status-transition rules
  AND the per-ticket authorization/location-scope check FIRST; if any member is blocked,
  change nothing and return an error naming the blocked tickets. Members already at the
  target status are skipped (not an error). Each changed ticket must write its OWN status-
  history entry with the one shared "actions taken" note, and per-ticket close/notify
  emails must fire exactly as a single close does.
- Permissions: viewing groups, creating them, adding/removing members, and bulk status
  change all require the same permission level already required to change a single ticket's
  status. Rename and disband are limited to the group's creator OR a higher "lead" level.
  The existing per-ticket access check still applies to every member of every operation.

INVESTIGATE FIRST:
- The ticket model and its status-change service function. Find where a single status
  change updates the row, writes a status-history entry, dismisses any open "input/info
  request" rows on close, and fires the closed/long-term notification emails. You will
  reuse this exact logic for the bulk path.
- The list endpoint's query builder and how per-user location/permission scoping is
  applied (there is usually a "base where" from query params AND a "scope where" from the
  caller's permissions — your groupId filter goes in the base where; the scope where must
  still apply).
- The router: where single-resource routes like GET /:id live, and the convention for
  registering fixed sub-paths (e.g. /stats, /quick-fix) BEFORE /:id so they aren't matched
  as an id. Your /groups routes must go there.
- The validation layer (schema-per-endpoint with inferred types), the response mapper that
  renames any internal ticket-number field for the API, the shared types package, and
  whether the frontend mirrors those types locally.
- The frontend list page: any existing "panel" component rendered above the table (e.g. an
  "input requested" panel) — mirror that pattern for the groups panel. The row-selection
  pattern used elsewhere (a Set of ids + checkboxes). The collapsible-row pattern
  (framework Collapse component). The query-key factory and the mutation-hook invalidation
  convention.

BUILD:
1. Schema: one new enum (group type), one new model (id, name, group type, fiscal year or
   whatever scoping field tickets already carry, createdBy -> user, optional location for
   the label, createdAt/updatedAt, closedAt, tickets relation), and one nullable groupId
   column + index on the ticket model with an ON DELETE SET NULL foreign key. Add the
   back-relations. Hand-author the migration file in the project's migration format and
   commit it — do NOT run the migration-create command; the app applies committed
   migrations on deploy.
2. Refactor the single-ticket status-change function: extract the per-ticket work (row
   update + timestamps + history entry + input-request dismissal) into a private helper
   that takes a transaction client, so both single close and bulk close call identical
   logic. The single-close function's external behaviour must not change.
3. Service methods: list groups (active by default; one grouped-count query + one member
   query, NOT per-group N+1), get one group with members, create, rename, add tickets,
   remove one ticket, bulk set status, disband. Every method that touches members runs the
   per-ticket access check. Add a "settle" helper that stamps/clears closedAt based on
   whether all members are closed, and call it from the single-ticket status change too
   (when that ticket has a groupId) so reopening a member revives the group.
4. Controller + routes: one handler per method, following the existing thin-controller
   pattern; routes registered before /:id; the same auth + CSRF the rest of the router
   already applies.
5. Types: add the group types to the shared package AND the frontend mirror; add group to
   the ticket summary/detail response shape; add groupId + an "ungrouped only" flag to the
   list query type.
6. Frontend: API client methods, query keys, query hooks, mutation hooks (invalidate the
   broad work-orders key like the existing mutations). A groups panel above the list
   (collapsible per group: name w/ inline rename, member count, status breakdown, close-
   group / disband; expanded = members with view / remove). A create-group dialog (mode
   toggle; category/submitter modes fetch candidates scoped by the current list filters
   and pre-select matches; manual mode is a checkbox list; flag already-grouped tickets as
   "will move"). A close-group dialog (status select defaulting to closed, required notes,
   notify-submitters toggle, a "N will change / M skipped" line, and the server's all-or-
   nothing error surfaced inline). Wire into the list page: mount the panel, add a "group
   tickets" button and a "hide grouped tickets" toggle; show a small chip on grouped rows.
   Show the group name read-only on the ticket detail page.

TEST: add an integration test following the repo's existing pattern covering — create
stamps groupId on every member; an already-grouped ticket is moved not duplicated; bulk
close writes one history row per ticket and dismisses input requests; already-at-target
members are skipped; a member outside the caller's scope blocks the whole bulk close and
nothing changes; closedAt is stamped when the last member closes; disband nulls every
groupId and deletes the group; a below-threshold user can't create; a non-creator can't
disband.

CONSTRAINTS:
- Do NOT build: auto-refreshing category/submitter membership, multi-group membership, a
  standalone group page, group-level pagination, or add-to-group from the detail page.
- Match the existing layering and style exactly. Remove only imports/vars your own changes
  orphan; don't reformat adjacent code.
- Check the project's instructions for a forbidden-commands list (this app forbids
  destructive Prisma commands and running dev servers in the foreground) and for an
  approved preflight/build script. Use that script — it should run the real compile gates
  (a backend build that runs shared-types build + Prisma client generation + backend
  TypeScript compile; a frontend build that runs TypeScript compile + bundler build) and
  the test suite (with the schema migration applied) against a scoped/ephemeral test
  database, never the persistent dev database. Report the actual command output.
```
