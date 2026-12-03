# Fix: Correcting a work order's location left it assigned to the wrong campus's worker

## Problem

A follow-up to the "author can edit Location/Room/Department/Category"
feature (`work-order-author-details-edit.md` in this same directory): work
orders are auto-assigned at creation via `WorkOrdersService.createWorkOrder`
→ `resolveAutoAssignee` (`backend/src/services/work-orders.service.ts`) —
given the ticket's `department` (`TECHNOLOGY`/`MAINTENANCE`) and
`officeLocationId`, it looks up the `LocationSupervisor` row at that
location whose `supervisorType` is `TECHNOLOGY_ASSISTANT` or
`MAINTENANCE_WORKER` and sets `assignedToId` directly — no comment or audit
trail is written for this initial auto-assignment.

Once the reporter-only location-edit feature shipped, editing a work
order's location never re-ran that assignment logic. If a work order was
auto-assigned to School A's tech assistant and the reporter then corrected
the location to School B (because they'd picked the wrong school when
filing it), the ticket kept showing School B but stayed assigned to School
A's tech assistant — nobody at School B ever saw it.

The one other place `assignedToId` changes is
`WorkOrdersService.assignWorkOrder` — the staff-only (level 4+) manual
(re)assignment endpoint. It always writes an internal `isSystem: true`
`TicketComment` recording the change:
`` `Work order assigned to ${assigneeName} by ${assignerName}` `` or
`` `Work order unassigned by ${assignerName}` ``. Confirmed via
`grep -n "isSystem:\s*true"` in `work-orders.service.ts` that this is the
only place writing those two comment shapes (the only other `isSystem`
comment writer is the unrelated `requestInput`, whose text reads
`Input requested from ... by ...`).

That distinction — auto-assignment writes no comment, manual assignment
always does — became the mechanism for solving the actual product question
here: **should a location correction always reassign, or only if nobody has
manually intervened?** Confirmed with the user before implementing: only
reassign if the ticket is still sitting with whoever the system originally
auto-assigned it to. A ticket a staff member has deliberately reassigned
since creation must be left alone, even if its location is corrected
afterward.

## Change

### `backend/src/services/work-orders.service.ts`

New private helper, placed directly after `resolveAutoAssignee`:

```ts
/**
 * Whether a ticket has ever been manually (re)assigned by staff since
 * creation, detected via the exact comment shapes assignWorkOrder writes
 * ("Work order assigned to ... by ..." / "Work order unassigned by ...").
 * Auto-assignment at creation writes no comment, so an untouched ticket
 * has no match here. Used to decide whether a location edit is allowed to
 * re-run auto-assignment (see updateWorkOrderDetails) without clobbering
 * a deliberate manual assignment.
 */
private async hasBeenManuallyAssigned(ticketId: string): Promise<boolean> {
  const comment = await this.prisma.ticketComment.findFirst({
    where: {
      ticketId,
      isSystem: true,
      OR: [
        { body: { startsWith: 'Work order assigned to' } },
        { body: { startsWith: 'Work order unassigned by' } },
      ],
    },
    select: { id: true },
  });
  return !!comment;
}
```

`updateWorkOrderDetails` (the reporter-only location/room/department/category
edit endpoint from the prior fix) was extended: when `officeLocationId` is
actually changing (present in the payload and different from the ticket's
current value — distinguishing "not sent" from "explicitly cleared to
`null`") and the ticket is untouched, it recomputes the auto-assignee for
the *new* location and folds it into the same update:

```ts
const locationChanging = data.officeLocationId !== undefined && data.officeLocationId !== ticket.officeLocationId;
let newAssigneeId: string | null | undefined; // undefined = leave assignedToId as-is
let newAssigneeName: string | null = null;

if (locationChanging && !(await this.hasBeenManuallyAssigned(id))) {
  const resolved = await this.resolveAutoAssignee(ticket.department, data.officeLocationId);
  if (resolved !== ticket.assignedToId) {
    newAssigneeId = resolved;
    if (resolved) {
      const assignee = await this.prisma.user.findUnique({
        where: { id: resolved },
        select: { displayName: true, firstName: true, lastName: true },
      });
      newAssigneeName = (assignee?.displayName
        ?? `${assignee?.firstName ?? ''} ${assignee?.lastName ?? ''}`.trim())
        || 'Unknown';
    }
  }
}
```

The `resolved !== ticket.assignedToId` guard skips the write/comment/email
entirely when the new location happens to resolve to the same worker as
before (e.g. two schools sharing one tech assistant) — a genuine no-op, not
just an optimization.

The rest of the method was wrapped in `$transaction` (it previously did a
plain `ticket.update`) so the field update and the new audit comment commit
together, mirroring `assignWorkOrder`'s existing transaction shape:

```ts
const updated = await this.prisma.$transaction(async (tx) => {
  const result = await tx.ticket.update({
    where: { id },
    data: {
      officeLocationId: data.officeLocationId,
      roomId:           data.roomId,
      departmentLocationId: data.departmentLocationId,
      category:         data.category,
      categoryId:       data.categoryId,
      assignedToId:     newAssigneeId !== undefined ? newAssigneeId : undefined,
    },
    include: WORK_ORDER_DETAIL_INCLUDE,
  });

  if (newAssigneeId !== undefined) {
    // Deliberately doesn't reuse assignWorkOrder's "assigned to ... by ..." /
    // "unassigned by ..." comment wording — hasBeenManuallyAssigned matches
    // on those exact prefixes to detect a *manual* change, and a ticket
    // that's still eligible for auto-reassignment should stay eligible
    // after a second system-driven correction.
    let commentBody: string;
    if (newAssigneeId) {
      commentBody = `Work order auto-reassigned to ${newAssigneeName} after the location was corrected to ${result.officeLocation?.name ?? 'a new location'}`;
    } else if (result.officeLocation) {
      commentBody = `Work order automatically unassigned after the location was corrected to ${result.officeLocation.name} (no worker configured there)`;
    } else {
      commentBody = 'Work order automatically unassigned after its location was cleared';
    }

    await tx.ticketComment.create({
      data: { ticketId: id, authorId: userId, body: commentBody, isInternal: true, isSystem: true },
    });
  }

  return result;
});

if (newAssigneeId) {
  this.sendAssignmentEmail(id, updated.ticketNumber, updated.department, updated.priority, updated.officeLocationId, newAssigneeId, userId, updated.notInInventory).catch(() => {});
}
```

The new comment's wording is deliberately distinct from `assignWorkOrder`'s
— that's not cosmetic, it's what keeps `hasBeenManuallyAssigned` from
mistaking the tool's own prior auto-correction for a manual one, so a
ticket can be auto-corrected more than once (e.g. reporter picks the wrong
school twice in a row) without getting "stuck" after the first correction.

`sendAssignmentEmail` (already used by both `createWorkOrder` and
`assignWorkOrder`) is reused as-is, fire-and-forget, so the newly assigned
worker gets the same notification a manual assignment would trigger. No
notification is sent to whoever was unassigned — matches `createWorkOrder`'s
own behavior, which never notifies anyone about a "previous" assignee since
there isn't one at creation time.

### `backend/src/__tests__/workorders-auto-reassign-on-location-edit.test.ts` (new)

Four integration tests, following the existing `supertest` +
`helpers/db`/`helpers/auth` pattern already used by
`workorders-unread-comments.test.ts` and `request-badges.test.ts`:

1. Reassigns to the new location's worker when the ticket is untouched
   since auto-assign (and the audit comment is written).
2. Leaves a manually-reassigned ticket's assignee untouched on a location
   edit — reassigns via the real `PUT /:id/assign` endpoint first (as
   admin) so the detection comment is written exactly the way production
   writes it, then edits the location as the reporter and asserts the
   manual assignee is unchanged.
3. Unassigns when the new location has no configured worker.
4. Leaves the assignee alone entirely when the location isn't actually
   changing (only other fields are edited).

`LocationSupervisor` test rows use `supervisorType: 'TECHNOLOGY_ASSISTANT'`
to match `createTestWorkOrder`'s default `department: 'TECHNOLOGY'` — the
existing `assignLocationSupervisor` test helper hardcodes a different
`supervisorType` (`'SCHOOL_MAINTENANCE'`, for a different existing test
suite's scope-testing purposes) so these rows are inserted directly via
`getTestPrisma().locationSupervisor.create(...)` instead of that helper.

## Decisions worth knowing

**"Untouched since auto-assign" is detected via comment-text matching, not
a dedicated field.** This table has no assignment-history model (unlike
`TicketStatusHistory`/`TicketPriorityHistory`), so the existing
`assignWorkOrder` comment text is the only audit trail available. This is
an accepted, explicitly-flagged tradeoff: if `assignWorkOrder`'s comment
wording ever changes, `hasBeenManuallyAssigned`'s prefix match needs to be
updated alongside it, or the detection silently breaks (stops recognizing
manual assignments — the exact failure mode would be too-aggressive
auto-reassignment on tickets that actually were manually assigned).

**No notification to the previous assignee.** Only the newly assigned
worker gets an email. If it turns out the previous assignee needs to know
their ticket moved off their plate, that's a natural follow-up, not part of
this change — flagged rather than assumed.

**Reassignment is silently skipped (not surfaced to the reporter) when the
ticket has been manually assigned.** The reporter editing the location sees
their edit succeed either way; there's no UI indication that "this would
normally reassign, but didn't, because staff already handled it manually."
Judged unnecessary complexity for what the product decision actually asked
for — worth knowing if it turns out reporters are confused by the
assignee not changing.

## Verification

```
$ docker compose -f docker-compose.dev.yml build backend
✓ tsc — no type errors
Image schoolworks-backend Built                        → exit 0

$ docker compose -f docker-compose.dev.yml --profile test run --build --rm backend-test
✓ 10 test files, 71 tests — all passed (includes the 4 new tests above,
  plus the full pre-existing suite as a regression check)

$ docker compose -f docker-compose.dev.yml build frontend
Image schoolworks-frontend Built                        → exit 0   (fully cached — no frontend files touched)
```

## Files

```
backend/src/services/work-orders.service.ts                                          (modified)
backend/src/__tests__/workorders-auto-reassign-on-location-edit.test.ts               (new)
.github/docs/subagent_docs/WORK_ORDER_AUTO_REASSIGN_ON_LOCATION_EDIT_spec.md          (new)
.github/docs/subagent_docs/WORK_ORDER_AUTO_REASSIGN_ON_LOCATION_EDIT_review.md        (new)
```

---

## Prompt for Claude — recreate this change upstream

Paste the block below to a Claude instance working directly in the upstream
Tech-V2 repo (this change was made in a local test copy and needs to be
reproduced there). This assumes the reporter-only Location/Room/Department/
Category edit feature (see `work-order-author-details-edit.md`'s own
upstream prompt in this directory) has already been recreated upstream
first — this fix builds directly on it.

> Work orders get auto-assigned to a location's tech/maintenance worker at
> creation — find that logic (search for where a newly created work order's
> assignee gets set based on its location; in the source repo this was a
> private method that looks up a "location supervisor" style table for a
> user with the right role — technology assistant or maintenance worker —
> at the ticket's location, called once from the work-order creation
> method). Confirm the actual method/table/field names in this repo rather
> than assuming they match, since this is being reproduced in a different
> checkout.
>
> Now find the reporter-only endpoint that lets a work order's author edit
> its location/room/department/category after creation (this should already
> exist if the companion feature was implemented first — if not, stop and
> implement that first, since this fix extends it). Confirm: does editing
> the location currently touch the assignee at all? In the source repo it
> did not — correcting a mis-filed school left the ticket assigned to the
> original (now wrong) location's worker, with no way to fix it short of a
> staff member noticing and manually reassigning.
>
> Fix this so that when the reporter edits the location, and the ticket
> hasn't been manually (re)assigned by staff since it was created, the
> assignee is automatically re-resolved for the new location. A ticket that
> HAS been manually reassigned since creation must be left untouched — this
> was a specific product decision, not an assumption, so treat it as a hard
> requirement, not a nice-to-have.
>
> The key design problem to solve: how does the system know whether a
> ticket has been "manually touched" since its auto-assignment, if there's
> no dedicated field for that? Before inventing a new column/migration for
> this, check whether the existing manual-(re)assignment endpoint (the
> staff-only one, distinct from the reporter-only description/details
> endpoints) already leaves some kind of audit trail when it changes the
> assignee — in the source repo, the manual-assignment endpoint always
> writes an internal system-flagged comment recording who assigned the
> ticket to whom (and a different one when unassigning), while the original
> auto-assignment at ticket creation writes no comment at all. If this repo
> has the same asymmetry, that's your signal: "no matching system comment
> exists for this ticket" means "still on its original auto-assignment,
> safe to re-run." Grep for exactly what text/shape that manual-assignment
> comment takes in this repo (don't guess the wording) so you can match it.
>
> Implement a helper that checks for the presence of that specific kind of
> system comment on a ticket (matching only the manual-assignment comment's
> specific wording/prefix — not just "any system comment," since this repo
> likely has other unrelated system-generated comments too that must not
> count, e.g. one for a comment-triggered notification or an input-request
> feature). Wire it into the location-edit method: when the location field
> is actually changing (make sure you can tell "the caller didn't send this
> field, leave it alone" apart from "the caller explicitly cleared it to
> null" — check how this repo's validation layer represents that
> distinction) and the helper says the ticket is untouched, re-run the
> auto-assignment resolution for the NEW location and fold the result into
> the same database write as the other field changes. Skip the write
> entirely if the newly resolved assignee is identical to the current one
> (e.g. two locations that happen to share the same default worker) — don't
> generate a needless audit trail or notification for a no-op.
>
> When the assignee does change as a result, write a new audit comment of
> your own — but do NOT reuse the exact wording the manual-assignment
> endpoint uses. This matters mechanically, not just stylistically: your
> detection helper is keyed on that exact wording meaning "manually
> touched," so if your own auto-generated comment accidentally matches it,
> a SECOND location correction on the same ticket would incorrectly be
> treated as already having been manually handled and would stop
> re-assigning. Use distinctly different wording for (a) reassigned to a
> new worker, (b) unassigned because the new location has nobody configured,
> and (c) unassigned because the location was cleared entirely (word these
> as separate cases — don't reuse the same fallback text for "no worker at
> this location" and "there is no location," since that reads as
> nonsensical to whoever reads the ticket history later). Whatever
> notification mechanism the manual-assignment endpoint uses to email the
> newly assigned worker, reuse it here too (fire-and-forget, don't block or
> fail the request if the email fails) so the new assignee actually finds
> out. Don't add a notification to whoever was previously assigned — check
> whether the original auto-assignment-at-creation flow notifies a
> "previous" assignee (it shouldn't, since there isn't one at creation) and
> match that same scope here, i.e. don't add new notification surface area
> beyond what's needed.
>
> Wrap the ticket field update and the new audit comment (when one is
> written) in the same database transaction, matching whatever transaction
> pattern the manual-assignment endpoint already uses for its own
> update+comment pair — don't invent a new pattern for this.
>
> Write integration tests for at least these four cases, following whatever
> existing test patterns this repo has for hitting its own API endpoints in
> tests (look for existing work-order test files and copy their auth-token/
> CSRF-handling setup rather than inventing new test infrastructure):
> 1. An untouched auto-assigned ticket gets reassigned to the new location's
>    worker when its location is edited, and the new audit comment is
>    written.
> 2. A ticket that was manually reassigned (via the real manual-assignment
>    endpoint, so the detection comment is written exactly like production
>    would) keeps its manual assignee when its location is edited
>    afterward.
> 3. Editing the location to one with no configured worker unassigns the
>    ticket rather than leaving the stale assignee.
> 4. Editing a field OTHER than location (only room/department/category)
>    does not touch the assignee at all.
>
> Before writing this repo's own version of "assign a worker to a
> location for testing," check whether an existing test helper for that
> already exists — if it does, check very carefully whether it hardcodes a
> role/type value that matches what your auto-assignment logic actually
> looks up (in the source repo, an existing helper for a *different*
> test suite's purposes hardcoded an unrelated role value, so it couldn't
> be reused as-is for this feature's tests without silently testing the
> wrong thing). If it doesn't match, insert the needed row directly via
> whatever raw database client the test helpers expose, rather than
> mis-using or rewriting the existing helper.
>
> Follow this repo's own contribution workflow (spec → implement → review →
> build validation → commit message) if one is defined in its root
> `CLAUDE.md` or equivalent, including using an interactive check-in with
> the user before assuming the "only reassign if untouched since
> auto-assign" behavior versus simpler alternatives (always reassign
> regardless of manual changes; only reassign if currently unassigned) —
> this is a product decision with real consequences (silently overwriting a
> staff member's deliberate reassignment would be a real regression), not
> something to pick silently. Otherwise implement directly, confirm the
> build passes with whatever build/typecheck command this repo defines
> (look for a documented preflight/build script before assuming
> `npm run build`/`tsc` work directly on the host — some repos build
> exclusively inside Docker and have no host `node_modules`), and run
> whatever test suite exists — including your new tests — before
> considering the work complete.
