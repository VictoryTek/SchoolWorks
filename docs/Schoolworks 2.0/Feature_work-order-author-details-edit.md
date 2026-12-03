# Fix: Work order author could not correct Location, Room, Department/Program, or Category after submission

## Problem

Work orders (`Ticket` records, surfaced in the UI as "work orders") capture
Location, Room, Department/Program, and Category at creation time. Once
submitted, all four fields were rendered as plain read-only text on the work
order detail page (`frontend/src/pages/WorkOrderDetailPage.tsx`,
`WorkOrderDetailsFields`) — there was no edit affordance anywhere in the app.
If a reporter picked the wrong school, room, or category when filing the
work order, there was no way to fix it short of asking someone with
level-3+ `WORK_ORDERS` permission to intervene.

Investigation found a general update path already existed end-to-end but
wasn't usable by the reporter for this purpose:

- `PUT /api/work-orders/:id` (`backend/src/routes/work-orders.routes.ts`)
  is gated at `requireModule('WORK_ORDERS', 3)`. Most reporters (regular
  staff/students) hold `WORK_ORDERS` level 1-2, so they're blocked before
  the service is ever reached.
- Its Zod schema (`UpdateWorkOrderSchema`) and service method
  (`WorkOrdersService.updateWorkOrder`) already accept/persist `roomId`,
  `officeLocationId`, `departmentLocationId`, `categoryId`, `category` — but
  the service does no author check, only the shared `assertTicketAccess`
  scope check. Lowering this route's level would also expose priority and
  equipment fields on the same endpoint to low-permission reporters.
- The codebase had already solved the identical problem for the
  `description` field: `PUT /api/work-orders/:id/description` is a
  **separate, narrower, author-only endpoint** at
  `requireModule('WORK_ORDERS', 1)`, with the real authorization gate
  (`ticket.reportedById !== userId`) enforced inside
  `WorkOrdersService.updateDescription`. The route file had an explicit
  comment explaining this was deliberate — `PUT /:id` must stay off-limits
  to level-1/2 reporters specifically because it also exposes fields they
  shouldn't be able to touch.

That comment was the precedent to follow: don't loosen or reuse `PUT /:id`.
Add a new endpoint scoped to exactly the four author-editable fields,
shaped exactly like the description-edit feature.

The frontend's general-purpose `useUpdateWorkOrder` / `workOrderService.update`
mutation plumbing already existed too, but as **dead code** (defined, never
called from anywhere) — confirmed via `grep -rn "useUpdateWorkOrder\b"`
across the frontend. It was left unused; a new narrower hook was added
instead, matching the backend's narrower endpoint.

## Change

### Backend

**`backend/src/validators/work-orders.validators.ts`** — new schema, scoped
to exactly the four editable fields (all optional/nullable, matching the
existing `UpdateWorkOrderSchema`'s field types for these same fields):

```ts
export const UpdateWorkOrderDetailsSchema = z.object({
  officeLocationId: z.string().uuid('Invalid location ID').optional().nullable(),
  roomId:           z.string().uuid('Invalid room ID').optional().nullable(),
  departmentLocationId: z.string().uuid('Invalid department/program ID').optional().nullable(),
  category:         z.string().max(100).optional().nullable(),
  categoryId:       z.string().uuid('Invalid category ID').optional().nullable(),
});

export type UpdateWorkOrderDetailsDto = z.infer<typeof UpdateWorkOrderDetailsSchema>;
```

**`backend/src/services/work-orders.service.ts`** — new method, placed
directly after `updateDescription` and following its exact shape (load →
`assertTicketAccess` → explicit reporter check → business-rule check →
scoped `prisma.ticket.update`):

```ts
async updateWorkOrderDetails(
  id: string,
  data: UpdateWorkOrderDetailsDto,
  userId: string,
  permLevel: number,
  maintenanceRole?: MaintenanceRole,
) {
  const ticket = await this.prisma.ticket.findUnique({ where: { id } });
  if (!ticket) throw new NotFoundError('Work order', id);

  await this.assertTicketAccess(ticket, userId, permLevel, maintenanceRole);

  if (ticket.reportedById !== userId) {
    throw new AuthorizationError('You can only edit the location, room, department, and category of a work order you submitted');
  }

  if (ticket.status === 'CLOSED') {
    throw new ValidationError('Cannot edit location, room, department, or category on a closed work order', 'status');
  }

  const updated = await this.prisma.ticket.update({
    where: { id },
    data: {
      officeLocationId: data.officeLocationId,
      roomId:           data.roomId,
      departmentLocationId: data.departmentLocationId,
      category:         data.category,
      categoryId:       data.categoryId,
    },
    include: WORK_ORDER_DETAIL_INCLUDE,
  });

  loggers.workOrders.info('Work order details edited', { ticketId: id, userId });
  return updated;
}
```

**`backend/src/controllers/work-orders.controller.ts`** — new
`updateWorkOrderDetails` handler, mirroring the `updateDescription`
controller exactly (parse schema, pull `userId`/`permLevel`/
`maintenanceRole` off `req.user`, call the service, `res.json(mapTicket(...))`,
`catch` → `handleControllerError`).

**`backend/src/routes/work-orders.routes.ts`** — new route, registered
directly after `/:id/description`:

```ts
/**
 * PUT /api/work-orders/:id/details
 * Edit location, room, department/program, and category. Reporter-only,
 * enforced in the service. Deliberately a separate endpoint from PUT /:id
 * (level 3+) rather than a lowered level on that route, since PUT /:id also
 * exposes priority/equipment fields a level-1/2 reporter must not gain
 * access to — same reasoning as the /:id/description split above.
 */
router.put(
  '/:id/details',
  validateRequest(WorkOrderIdParamSchema, 'params'),
  validateRequest(UpdateWorkOrderDetailsSchema, 'body'),
  requireModule('WORK_ORDERS', 1),
  workOrdersController.updateWorkOrderDetails,
);
```

No Prisma schema changes and no migration — all four fields already existed
on `Ticket`.

### Frontend

**`frontend/src/types/work-order.types.ts`** — new DTO, mirroring the
backend schema:

```ts
export interface UpdateWorkOrderDetailsDto {
  officeLocationId?: string | null;
  roomId?: string | null;
  departmentLocationId?: string | null;
  category?: string | null;
  categoryId?: string | null;
}
```

**`frontend/src/services/work-order.service.ts`** — new call:

```ts
updateDetails: async (id: string, data: UpdateWorkOrderDetailsDto): Promise<WorkOrderDetail> => {
  const res = await api.put<WorkOrderDetail>(`${BASE}/${id}/details`, data);
  return res.data;
},
```

**`frontend/src/hooks/mutations/useWorkOrderMutations.ts`** — new hook,
same invalidation shape as `useUpdateWorkOrderDescription` (list rows show
location, so both detail and list caches need invalidating):

```ts
export function useUpdateWorkOrderDetails() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: UpdateWorkOrderDetailsDto }) =>
      workOrderService.updateDetails(id, data),
    onSuccess: (_, { id }) => {
      queryClient.invalidateQueries({ queryKey: queryKeys.workOrders.detail(id) });
      queryClient.invalidateQueries({ queryKey: queryKeys.workOrders.lists() });
    },
  });
}
```

**`frontend/src/pages/WorkOrderDetailPage.tsx`** — the bulk of the frontend
work:

- `WorkOrderDetailsFields` was refactored from a plain read-only field list
  into an edit-capable component, absorbing the "Details" heading that used
  to be duplicated at both its call sites (mobile combined card, desktop
  sidebar card) — one copy now instead of two. New props:
  `canEdit`, `isEditing`, `onEditStart`, `onSave`, `onCancel` — same shape
  as the existing `WorkOrderDescriptionSection`'s props. Renders an
  `EditIcon` button next to the heading when `canEdit && !isEditing`.
- New `DetailsEditForm` sub-component, shown in place of the read-only
  fields while editing. Reuses the exact grouped-Location /
  cascading-Room / Program / DB-or-fallback-Category pattern already
  built for the work order **creation** form (`NewWorkOrderPage.tsx`):
  - Location `Select` grouped into Schools / Departments / District Office
    via `ListSubheader`s, sourced from
    `useLocations(['SCHOOL', 'DEPARTMENT', 'DISTRICT_OFFICE'])`.
  - Room `Select`, cascading off the chosen location via
    `useRoomsByLocation(officeLocationId)`, reset to empty whenever the
    location changes.
  - Program `Select`, sourced from `useLocations(['PROGRAM'])`.
  - Category `Select`, sourced from `workOrderCategoryService.getAll({ module: workOrder.department, isActive: true, limit: 500 })`,
    falling back to the hardcoded `TECH_CATEGORIES`/`MAINT_CATEGORIES`
    arrays if the DB categories haven't loaded yet — identical dual-source
    logic to the creation form, so editing behaves the same as creating.
  - Save/Cancel buttons with inline API-error surfacing, matching the
    existing `InlineEditForm`'s error-handling shape used for description
    edits.
- In the page's main component: `canEditDetails = !!user && workOrder?.reportedBy?.id === user.id && workOrder?.status !== 'CLOSED'`
  (hides the edit icon once closed, rather than letting the reporter hit a
  dead-end server error), `isEditingDetails` state, and the
  `useUpdateWorkOrderDetails()` mutation wired into both call sites the
  same way `isEditingDescription`/`updateDescription` already were.

## Decisions worth knowing

**Editing is blocked once a work order reaches `CLOSED` status.** This was
an explicit product decision, confirmed with the user before implementation
(not assumed): the reporter can fix a wrong location/room/department/category
any time before the ticket is closed; once `CLOSED`, editing locks. No
restriction was added for other statuses (e.g. `IN_PROGRESS`/assigned) —
out of scope unless it becomes a real workflow problem later.

**Deliberately did not loosen or reuse `PUT /:id`.** The existing route
comment on `/:id/description` already documented why: that endpoint also
exposes priority/equipment fields a level-1/2 reporter must not gain access
to. A new, narrow, single-purpose endpoint was added instead — same
reasoning applied a second time, now noted on both routes.

**Category `Select`'s DB-or-fallback duplication was accepted, not
extracted.** The creation form (`NewWorkOrderPage.tsx`) already duplicates
its grouped-location markup a second time in the work order list filter
page — the codebase already tolerates this pattern being copy-pasted rather
than shared. Extracting a shared component was judged out of scope for this
change.

**Save button is disabled while the category list is still loading**, not
just while the mutation itself is pending. Without this, saving
immediately after opening the edit form (e.g. only changing Location) could
race the categories fetch: if the fetch hadn't resolved yet, the form would
treat "no DB categories loaded" as "use the legacy free-text category
field," which was empty, and submit `categoryId: null` — silently clearing
an already-set category the user never touched. Caught in review before
this reached the user.

## Verification

```
$ docker compose -f docker-compose.dev.yml build backend
✓ tsc build — no type errors
Image schoolworks-backend Built                        → exit 0

$ docker compose -f docker-compose.dev.yml build frontend
✓ tsc && vite build — no type errors
Image schoolworks-frontend Built                        → exit 0

$ docker compose -f docker-compose.dev.yml --profile test run --build --rm backend-test
✓ 9 test files, 67 tests — all passed
```

Not covered by the automated suite — worth clicking through manually: a
reporter opens their own open work order, edits Location/Room/Program/
Category, confirms the save persists and the list view's location column
updates; confirms the edit icon disappears once the ticket is `CLOSED`;
confirms a non-reporter viewing the same ticket never sees the edit icon.

## Files

```
backend/src/validators/work-orders.validators.ts                          (modified)
backend/src/services/work-orders.service.ts                               (modified)
backend/src/controllers/work-orders.controller.ts                         (modified)
backend/src/routes/work-orders.routes.ts                                  (modified)
frontend/src/types/work-order.types.ts                                    (modified)
frontend/src/services/work-order.service.ts                               (modified)
frontend/src/hooks/mutations/useWorkOrderMutations.ts                     (modified)
frontend/src/pages/WorkOrderDetailPage.tsx                                (modified)
.github/docs/subagent_docs/WORK_ORDER_AUTHOR_DETAILS_EDIT_spec.md         (new)
.github/docs/subagent_docs/WORK_ORDER_AUTHOR_DETAILS_EDIT_review.md       (new)
```

---

## Prompt for Claude — recreate this change upstream

Paste the block below to a Claude instance working directly in the upstream
Tech-V2 repo (this change was made in a local test copy and needs to be
reproduced there):

> Work orders currently let their author (the "reporter") edit the
> description after submission, but not the Location, Room,
> Department/Program, or Category fields — those render as plain read-only
> text on the work order detail page once the work order is created. If the
> reporter picked the wrong school, room, or category when filing it,
> there's no way for them to fix it themselves. Add the ability for the
> reporter to edit those four fields after creation, following the exact
> pattern already used for description editing.
>
> First, find the work order model, routes, controller, service, and
> validators (search for "work order" / "WorkOrder" / "Ticket" — in the
> repo this was developed in, work orders are backed by a `Ticket` Prisma
> model with a UI-layer rename, routes live under `/api/work-orders`).
> Confirm the actual names and locations in this repo rather than assuming
> they match. Specifically find:
> 1. The general update endpoint (`PUT /:id` or equivalent) — check what
>    permission level it requires and what fields its validation schema
>    accepts. In the source repo this endpoint already accepted the
>    location/room/department/category fields in its schema, but was gated
>    at a permission level regular reporters don't hold, so they couldn't
>    reach it at all.
> 2. The existing reporter-only description-edit endpoint (something like
>    `PUT /:id/description`) — this is the pattern to copy. Read its full
>    chain: route registration (what permission level, what doc comment
>    explains the split from the general update endpoint), controller
>    handler, and service method (specifically how it re-fetches the
>    record, calls whatever shared access-check helper the service uses,
>    then does an explicit `if (record.reportedById !== userId) throw ...`
>    check before mutating).
>
> Reproduce that same reporter-only pattern for a new endpoint scoped to
> just the four fields: Location (office/location FK), Room (FK, cascades
> from Location), Department/Program (FK), and Category (may be a legacy
> free-text field plus a newer FK — check which fields the general update
> endpoint's schema uses for category and mirror both). Concretely:
>
> - Add a new Zod validation schema containing only those fields, all
>   optional/nullable, matching the field types already used for them in
>   the general update schema (don't invent new validation rules for them).
> - Add a new service method, placed near the description-edit method,
>   that: loads the record, runs the same shared access-check the
>   description-edit method uses, then explicitly checks
>   `reportedById !== userId` and throws the same style of authorization
>   error the description-edit method throws. Additionally, block the edit
>   if the work order's status is the "closed" value in this repo's status
>   enum, throwing a validation error — reporters should only be able to
>   correct these fields while the work order is still open. (This
>   status-based restriction is new — the description-edit method has no
>   equivalent status check, so don't copy one from there; add it fresh,
>   after the reporter check, before the fields are written.) Then do a
>   scoped update touching only these four fields, with the same
>   `include`/response shape the description-edit method uses.
> - Add a controller handler mirroring the description-edit handler
>   exactly (parse the new schema, pull user/permLevel/maintenanceRole off
>   the request, call the new service method, map/return the response the
>   same way).
> - Register a new route (something like `PUT /:id/details`) directly after
>   the description-edit route, at the same low permission level (the real
>   gate is the reporter check inside the service, not the route-level
>   permission), with a doc comment explaining — same reasoning as the
>   description-edit route's own comment — that this is deliberately split
>   from the general update endpoint because that endpoint also exposes
>   fields (priority, equipment, etc.) a low-permission reporter must not
>   touch.
>
> Do **not** lower the general update endpoint's permission level or add
> the reporter check there instead — check first whether that endpoint's
> route/comment already explains why it's intentionally kept off-limits to
> low-permission users (it very likely does, mirroring the description
> endpoint's own comment); if so, that confirms a new narrow endpoint is
> the right call, not a shortcut.
>
> On the frontend: find the work order detail page and confirm whether a
> general-purpose "update work order" mutation hook/service call already
> exists but is unused (search for its usages — if it's defined but never
> called anywhere, it's dead code; check the source repo's finding of a
> `useUpdateWorkOrder` hook that existed but had zero callers). If so, add
> a new narrower DTO type, service call, and mutation hook for just these
> four fields instead of wiring up the unused general one — same reasoning
> as the backend split. Match whatever query-invalidation pattern the
> existing description-edit mutation hook uses (in the source repo this
> invalidates both the work order detail cache and the work order list
> cache, since the list view also displays location).
>
> On the detail page itself, find wherever Location/Room/Department/
> Category currently render as read-only fields (in the source repo this
> was a single shared component rendered at two call sites — a mobile
> combined card and a desktop sidebar card, each with its own duplicated
> "Details" heading above it). Add an edit affordance following the exact
> visual/interaction pattern already used for description editing (an edit
> icon shown only to the reporter, that swaps the read-only view for an
> editable form with Save/Cancel and inline error surfacing). If the
> component is duplicated at multiple call sites with a duplicated heading
> above each, consider folding the heading into the component itself so the
> new edit-icon logic only needs to be written once — check whether this
> matches the surrounding codebase's tolerance for that kind of
> consolidation before doing it.
>
> For the edit form's field controls, reuse whatever UI pattern the work
> order **creation** form already uses for these same four fields — do not
> invent new dropdown logic. In the source repo this meant: a Location
> select grouped into subheaders by location type (Schools / Departments /
> District Office), a Room select that cascades off the chosen Location and
> resets whenever Location changes, a Program select, and a Category select
> that prefers DB-backed categories (fetched by department/module) but
> falls back to a hardcoded category list if the DB categories haven't
> loaded yet. Copy this exact multi-source category logic rather than
> simplifying it, and make sure the resulting form's Save action can't fire
> while the category list is still loading — otherwise a fast save (e.g.
> right after only changing Location) can race the fetch, get treated as
> "no DB categories available," and silently null out an already-set
> category the user never intended to touch. Verify this specific race by
> reading how the category select's value is chosen based on whether DB
> categories have loaded, and make sure "still loading" and "confirmed
> empty" are handled as different states for the Save button.
>
> Gate the edit icon client-side on both "current user is the reporter" and
> "work order is not closed" (checking the actual field/enum names in this
> repo) — this is a UX nicety, not the real security boundary, but it
> avoids the user hitting a server error for an action they can't complete
> anyway. The real check must remain server-side in the service method.
>
> Follow this repo's own contribution workflow (spec → implement → review →
> build validation → commit message) if one is defined in its root
> `CLAUDE.md` or equivalent — including using an interactive check-in with
> the user before finalizing any status-based restriction decision, since
> that's a product call, not something to assume. Otherwise implement
> directly, confirm the build passes with whatever build/typecheck command
> this repo defines (look for a documented preflight/build script before
> assuming `npm run build`/`tsc` work directly on the host — some repos
> build exclusively inside Docker and have no host `node_modules`), and run
> whatever test suite exists before considering the work complete.
