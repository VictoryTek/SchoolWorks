# Feature: work order input request lifecycle (respond workflow, repeatable rounds, styling)

**This document is the build instruction for adding the full input-request
lifecycle to the upstream Tech-V2 repo.** It describes the feature exactly as
it is configured and running in the local test copy, after several rounds of
user-driven correction. Hand the whole file to Claude working in the upstream
repo — or use the prompt at the bottom on its own if the upstream repo's
layout differs enough that the file-by-file instructions don't line up.

File paths, model names, and permission levels below are the ones in the repo
this was built in. Confirm each against the upstream repo before relying on
it.

---

## Prerequisite already in the upstream repo (not part of this session)

The base "Request Input" primitive already existed before this session:
`TicketInputRequest` model (`ticketId`, `requestedById`, `requestedOfId`,
`message`, `createdAt`, `dismissedAt`), a `requestInput` service method that
creates the row + a system comment + an email, a `dismissInputRequest`
method, and `hasActiveInputRequest` granting the recipient read access to the
ticket as a third path alongside reporter/assignee. **Confirm this exists
upstream before starting** — this document only covers what was built on top
of it.

## What it does

Before this session: a recipient could view a work order they'd been asked
about, and their *first* comment on it silently counted as "answering" the
request — no explicit action, no visual distinction, and once "answered" they
had unrestricted access to the ticket forever.

Now:

1. **Read-only until you explicitly respond.** A recipient with an
   unanswered request opens the ticket and sees it completely read-only — no
   comment box, no status/priority/assign controls — with a single
   **Respond** button. This applies to *everyone*, regardless of permission
   level, including an admin or the ticket's own assignee, as long as they
   have an open request addressed to them on that specific ticket.
2. **Respond only unlocks — it doesn't submit anything.** Clicking it reveals
   the *same* composer any other viewer with normal access sees (comment box
   + Update Status / Change Priority / Assign / Request Input chips).
   Whichever one they actually submit is what satisfies the request.
3. **The cycle repeats.** After they submit, the ticket locks back to
   read-only and the Respond button reappears — for every subsequent round,
   not just the first — for as long as the ticket stays open. They can keep
   coming back with more input any number of times.
4. **Every kind of response is visually flagged**, not just plain comments —
   a status change, a priority change, an assignment, or even sending a
   further input request all render with the same distinct green styling in
   the "Comments & Activity" feed when they were the action that resolved a
   round.
5. **The requester sees it too**, without a separate panel: any work order
   row where the viewer is still waiting on someone else's input is
   highlighted the same way, directly in their normal work order list.
6. Decline (with a required reason) and Cancel remain available before the
   first-ever response, and Dismiss archives a resolved request out of
   either party's view.

## Approaches that were tried and explicitly rejected

Worth knowing before rebuilding this, so the same detours aren't repeated:

- **A dedicated "leave a text reply" endpoint/mini-form**, separate from the
  normal composer. Replaced with: Respond only *acknowledges* (unlocks); the
  existing composer and its five normal actions are what actually resolve
  the round. The dedicated endpoint (`respondToInputRequest`) was deleted.
- **A permanent "outsiders never get write access, even after responding"
  restriction.** Built once, then explicitly reverted — the only rule is the
  per-round read-only gate. Once a recipient has clicked Respond for the
  current round, they get exactly what their normal permission level and
  scope would grant them on any other ticket. Nothing is permanently
  withheld for having arrived via an input request.
- **A one-time-unlock model** (`acknowledgedAt` set once, stays set forever).
  Replaced with the repeatable cycle described above — the recipient must
  click Respond again for every round.
- **A separate "Awaiting Input From Others" panel** for the requester,
  mirroring the recipient's panel. Removed as redundant — replaced with
  highlighting the relevant row directly in the requester's own existing
  work order list (see `getRowStyle` below).
- **A dot badge for unread comments** on the input-request panel's View
  button. Replaced with the same convention the main work order table
  already uses: the button itself changes to filled/warning-colored, no
  separate badge element.
- **Color choices for the shared "input request" accent**: tried MUI's
  `warning` (looked muddy/brown in dark mode — alpha-blending orange onto a
  near-black surface always trends toward brown, independent of background
  hue), then `info` blue (functionally fine, but the app already leans
  heavily on blue for primary/status-open), then a dedicated pink
  (`#db2777`/`#f472b6` — explicitly disliked), then cyan/sky
  (`#0891b2`/`#22d3ee` — still read as "too close to blue"). **Landed on a
  green matching the product's own logo accent color**, identical in both
  light and dark mode (not a lighter dark-mode variant, unlike this theme's
  other custom colors) — see the theme section below.

## How it is configured now

### 1. Schema — `backend/prisma/schema.prisma`

Add to the existing `TicketInputRequest` model:

```prisma
model TicketInputRequest {
  // ...existing fields (id, ticketId, requestedById, requestedOfId, message, createdAt, dismissedAt)...

  /// Set when the recipient clicks "Respond" — lifts the read-only gate on
  /// the work order for them, distinct from respondedAt (which marks the
  /// request as actually answered, set as a side effect of whichever action
  /// they then take).
  acknowledgedAt    DateTime?
  respondedAt       DateTime?
  /// The comment that satisfied this request, if any — lets a "your reply"
  /// preview be shown without hunting the thread. Only ever the FIRST
  /// round's comment — later rounds don't overwrite it.
  responseCommentId String?   @unique
  declinedAt        DateTime?
  declineReason     String?   @db.Text
  cancelledAt       DateTime?

  responseComment TicketComment? @relation("InputRequestResponseComment", fields: [responseCommentId], references: [id], onDelete: SetNull)

  @@index([requestedOfId, dismissedAt])
  @@index([requestedById, dismissedAt])
}
```

Add a matching back-relation on `TicketComment`:

```prisma
model TicketComment {
  // ...
  /// Back-relation — set on the TicketInputRequest this comment satisfied, if any.
  answersInputRequest TicketInputRequest? @relation("InputRequestResponseComment")
}
```

Add a **separately-named** boolean to `TicketComment`, `TicketStatusHistory`,
and `TicketPriorityHistory` — this is what actually drives the "was this the
resolving action" styling on *every* round, since `responseCommentId` above
only ever tracks the first:

```prisma
model TicketComment {
  // ...
  /// True when this comment was the action that resolved an open input
  /// request round — drives its distinct styling in the activity feed. Set
  /// on every round, unlike TicketInputRequest.responseCommentId (which only
  /// ever points at the first round's comment).
  isInputRequestResponse Boolean @default(false)
}

model TicketStatusHistory {
  // ...
  isInputRequestResponse Boolean @default(false)
}

model TicketPriorityHistory {
  // ...
  isInputRequestResponse Boolean @default(false)
}
```

**Do not name the boolean the same as the back-relation field** —
`answersInputRequest` above is a Prisma *relation* (virtual, tied to the
single `responseCommentId`); the boolean needs its own name
(`isInputRequestResponse`) or Prisma will reject the duplicate field name.

### 2. Migrations — write them by hand, in this order

This repo forbids an agent from running `prisma migrate dev`; migrations are
hand-written SQL and the backend container applies them with
`prisma migrate deploy` on start. **Check the upstream repo's own policy**
before running any migrate command yourself.

1. `add_input_request_lifecycle` — `responseCommentId`, `declinedAt`,
   `declineReason`, `cancelledAt` columns + unique index + FK; swap the plain
   `requestedById` index for a `(requestedById, dismissedAt)` composite.
2. `add_input_request_acknowledged` — `acknowledgedAt` column.
3. `add_input_request_response_flag` — `isInputRequestResponse` on
   `ticket_comments`.
4. `backfill_input_request_response_flag` — **do not skip this if any
   `TicketInputRequest` rows with a `responseCommentId` already exist**
   before this feature ships:
   ```sql
   UPDATE "ticket_comments" tc
   SET "isInputRequestResponse" = true
   FROM "ticket_input_requests" tir
   WHERE tir."responseCommentId" = tc.id AND tc."isInputRequestResponse" = false;
   ```
   Skipping this silently drops the styling on every comment that answered a
   request before the column existed — this exact regression happened once
   in this session and had to be backfilled after the fact.
5. `add_input_request_response_history_flags` — `isInputRequestResponse` on
   `ticket_status_history` and `ticket_priority_history`.

### 3. Service layer — `backend/src/services/work-orders.service.ts`

**Access control**, layered as three concerns (do not conflate them — this
session built and then had to unwind an over-restrictive version):

- `hasScopedTicketAccess(ticket, userId, permLevel, maintenanceRole)` — pure
  standing-claim check (reporter/assignee/location-scope/admin). No
  input-request awareness at all.
- `assertTicketAccess` (read) = `hasScopedTicketAccess` **OR**
  `hasActiveInputRequest` (the existing "third path", unchanged: any request
  with `dismissedAt: null` grants read access regardless of round state).
- `assertTicketWriteAccess` = **pure** `hasScopedTicketAccess`, nothing else.
  No special messaging or extra restriction for input-request recipients —
  once unlocked for the current round, they're evaluated exactly like anyone
  else without a standing claim (i.e. rejected only if they'd be rejected
  anyway, with the ordinary "you do not have access" message).
- `hasPendingIncomingRequest(ticketId, userId)` — the actual gate:
  ```ts
  ticketInputRequest.findFirst({
    where: {
      ticketId, requestedOfId: userId, dismissedAt: null,
      acknowledgedAt: null, declinedAt: null, cancelledAt: null,
    },
  })
  ```
  Deliberately **not** filtered on `respondedAt` — a request that's already
  been answered once is still "pending" again the moment `acknowledgedAt`
  resets, which is what makes the cycle repeat.
- `assertNoPendingInputRequest(ticketId, userId)` — throws if the above is
  true. Call at the top of **every** mutating method on a ticket, before its
  normal access check: `updateWorkOrder`, `updateStatus`, `updatePriority`,
  `assignWorkOrder`, `addComment` (and the shared `assertOwnComment` used by
  `updateComment`/`deleteComment`), `updateStatusHistoryNotes`,
  `updatePriorityHistoryNotes`, `updateDescription`, `requestInput`.

**The acknowledge endpoint** — new, replaces the old text-response endpoint
entirely:

```ts
async acknowledgeInputRequest(requestId: string, userId: string) {
  const request = await this.prisma.ticketInputRequest.findUnique({ where: { id: requestId }, include: {...} });
  if (!request) throw new NotFoundError('Input request', requestId);
  if (request.requestedOfId !== userId) throw new AuthorizationError('Only the recipient may acknowledge this input request');
  if (request.dismissedAt || request.declinedAt || request.cancelledAt) {
    throw new ValidationError('This input request has already been resolved');
  }
  if (request.acknowledgedAt) return request; // idempotent no-op mid-round
  return this.prisma.ticketInputRequest.update({ where: { id: requestId }, data: { acknowledgedAt: new Date() }, include: {...} });
}
```

No body, no comment, no email — purely the unlock signal. **Note it does
NOT check `respondedAt`** — that's what allows re-acknowledging for round 2,
3, etc.

**Resolving a round** — a small discriminated type identifies whatever
record the triggering action produced, so the right table gets flagged:

```ts
type ResolvingArtifact =
  | { kind: 'comment'; id: string }
  | { kind: 'statusHistory'; id: string }
  | { kind: 'priorityHistory'; id: string };

private async resolvePendingIncomingRequest(
  ticketId: string, userId: string, artifact?: ResolvingArtifact,
): Promise<void> {
  const request = await this.prisma.ticketInputRequest.findFirst({
    where: { ticketId, requestedOfId: userId, dismissedAt: null, declinedAt: null, cancelledAt: null },
  });
  if (!request) return;

  const responseCommentId = artifact?.kind === 'comment' ? artifact.id : null;

  // Function form of $transaction, not the tuple-array form — the array
  // overload's typing can't reconcile operations across four different
  // Prisma models in one array. This bit a real TypeScript build failure
  // during this session; use the callback form from the start.
  await this.prisma.$transaction(async (tx) => {
    await tx.ticketInputRequest.update({
      where: { id: request.id },
      data: {
        acknowledgedAt:    null, // re-lock — the round is over
        respondedAt:       request.respondedAt ?? new Date(),       // first round only
        responseCommentId: request.responseCommentId ?? responseCommentId, // first round only
      },
    });
    if (artifact?.kind === 'comment') {
      await tx.ticketComment.update({ where: { id: artifact.id }, data: { isInputRequestResponse: true } });
    } else if (artifact?.kind === 'statusHistory') {
      await tx.ticketStatusHistory.update({ where: { id: artifact.id }, data: { isInputRequestResponse: true } });
    } else if (artifact?.kind === 'priorityHistory') {
      await tx.ticketPriorityHistory.update({ where: { id: artifact.id }, data: { isInputRequestResponse: true } });
    }
  });

  // ...then the existing "input received" email to the requester, unchanged, sent every round.
}

// Never let a failure here fail the primary action, which has already succeeded.
private async resolvePendingIncomingRequestSafely(ticketId: string, userId: string, artifact?: ResolvingArtifact): Promise<void> {
  try { await this.resolvePendingIncomingRequest(ticketId, userId, artifact); }
  catch (err) { loggers.workOrders.warn('Failed to resolve pending input request after action', { ticketId, userId, error: ... }); }
}
```

Call `resolvePendingIncomingRequestSafely` after each of these five actions
succeeds, passing whatever artifact it produced (capture the created row's
`id` via an outer-scope variable set inside the `$transaction` callback,
since none of these transactions returned it before this change):

| Action | Artifact passed |
|---|---|
| `addComment` | `{ kind: 'comment', id: comment.id }` |
| `updateStatus` | `{ kind: 'statusHistory', id: statusHistoryEntry.id }` |
| `updatePriority` (value actually changes) | `{ kind: 'priorityHistory', id: priorityHistoryEntry.id }` |
| `updatePriority` (no-op — same value resubmitted) | no artifact (nothing created to flag; round still resolves) |
| `assignWorkOrder` | `{ kind: 'comment', id: assignComment.id }` — it already writes a system comment |
| `requestInput` | `{ kind: 'comment', id: requestComment.id }` — it already writes a system comment (delegating counts as a response) |

**Security fix, bundled into this same session:** `addComment` previously
never checked the caller's ticket access at all — add
`await this.assertTicketAccess(ticket, userId, permLevel, maintenanceRole)`
as the first check (it's the read-level check; the pending-request gate goes
right after it). Confirm this gap doesn't already exist upstream before
assuming it needs fixing.

### 4. Validators / controller / routes

- `DeclineInputRequestSchema = z.object({ reason: z.string().trim().min(1).max(1000) })`.
- No body schema needed for acknowledge/cancel — just the existing
  `InputRequestIdParamSchema` for params.
- Routes (all under `/work-orders/:id/input-requests/:requestId/...`, POST,
  `requireModule('WORK_ORDERS', 1)`, actual authorization enforced in the
  service): `/acknowledge`, `/cancel`, `/decline` (body: `{ reason }`),
  `/dismiss` (pre-existing, unchanged). `/respond` from before this session
  no longer exists.

### 5. Shared/frontend types

Add to `WorkOrderInputRequestSummary` (both `shared/src/work-order.types.ts`
and the frontend's local mirror): `acknowledgedAt`, `declinedAt`,
`declineReason`, `cancelledAt` is intentionally **not** exposed to clients
(cancelled requests are archived instantly and never returned to any
client). Add `isInputRequestResponse: boolean` to `WorkOrderComment`,
`WorkOrderStatusHistoryEntry`, `WorkOrderPriorityHistoryEntry`.

### 6. Theme — `frontend/src/theme/theme.ts`

Add a dedicated palette color, following this theme's existing
`statusOpen`/`priorityLow`/etc. custom-color pattern (module augmentation of
`Palette`/`PaletteOptions` + `ChipPropsColorOverrides`):

```ts
inputRequest: { main: '#16a34a', contrastText: '#ffffff' }, // light
inputRequest: { main: '#16a34a', contrastText: '#ffffff' }, // dark — deliberately the SAME value, not a lighter variant
```

Pick whatever color fits the upstream product's own branding — the point is
a color that (a) isn't the app's already-dominant primary color, (b) isn't
easily confused with an existing priority/status color, and (c) is
*identical* across light/dark rather than theme-adjusted, per explicit user
preference in this session.

### 7. Frontend — list page

`frontend/src/components/responsive/ResponsiveTable.tsx` and `MobileCard.tsx`
gained an optional `getRowStyle?: (row: T) => CSSProperties | undefined` prop
— additive, every other table using these components is unaffected. Applied
on `WorkOrderListPage.tsx`:

```tsx
getRowStyle={(wo) =>
  wo.hasOutgoingInputRequest
    ? { backgroundColor: alpha(theme.palette.inputRequest.main, 0.08), borderLeft: `4px solid ${theme.palette.inputRequest.main}` }
    : undefined
}
```

`hasOutgoingInputRequest` is a new per-row boolean from `getWorkOrders`:
batch-computed (one extra `findMany`, alongside the existing unread-comment
batch query — no N+1) for whether the viewer has a still-pending request
they sent on that ticket.

`InputRequestedPanel.tsx` ("Input Requested From You"): the tint must be
applied to an **inner** `Box`, not the outer `Paper` itself — tinting the
`Paper` directly replaces its own `background.paper` fill, so the
translucent color composites against the *page* background instead of the
paper surface the table row composites against, producing a visibly
different final color for the identical `alpha()` call. Wrap:

```tsx
<Paper variant="outlined" sx={{ mb: 2, overflow: 'hidden' }}>
  <Box sx={{ borderLeft: '4px solid', borderLeftColor: 'inputRequest.main', bgcolor: alpha(theme.palette.inputRequest.main, 0.08) }}>
    {/* existing panel content */}
  </Box>
</Paper>
```

The panel's **View** button follows the same convention as the main work
order table's row action — no `Badge`/dot:

```tsx
<Button
  variant={req.hasUnreadComment || !isAnswered ? 'contained' : 'outlined'}
  color={req.hasUnreadComment ? 'warning' : 'primary'}
  onClick={() => navigate(`/work-orders/${req.workOrderId}`)}
>
  View
</Button>
```

Recipient panel shows **Decline** (pending) or a "You responded" chip +
**Dismiss** (answered at least once) — note "answered at least once" persists
across rounds (don't re-filter it out), it only clears when the recipient
dismisses it or the ticket closes.

### 8. Frontend — detail page (`WorkOrderDetailPage.tsx`)

```tsx
const myPendingRequest = workOrder?.inputRequests.find(
  (r) => r.requestedOf.id === user?.id && !r.declinedAt && !r.cancelledAt && !r.dismissedAt,
); // deliberately NOT filtered on respondedAt — stays "open" across many rounds

const acknowledgeInputRequest = useAcknowledgeInputRequest();

// ...

{myPendingRequest && !myPendingRequest.acknowledgedAt ? (
  <Alert severity="info" action={<Button onClick={handleAcknowledge}>Respond</Button>}>
    <strong>{requesterName}</strong> asked for your input. You have read-only access until you respond.
  </Alert>
) : (
  <Box>
    {myPendingRequest && (
      <Alert severity="info">
        <strong>{requesterName}</strong> asked for your input. Post a comment, or take any other action below, to respond.
      </Alert>
    )}
    {/* the existing full composer: comment box + Update Status / Change Priority / Assign / Request Input chips, unchanged */}
  </Box>
)}
```

`CommentCard`, `StatusHistoryCard`, and `PriorityHistoryCard` each take an
`isInputResponse?: boolean` prop, driven directly by the entry's own
`isInputRequestResponse` field (`entry.item.isInputRequestResponse` in the
merged activity-feed render), and apply identical styling when true:

```tsx
sx={{
  borderLeft: isInputResponse ? '3px solid' : 'none',
  borderColor: 'inputRequest.main',
  pl: isInputResponse ? 1.5 : 0,
  bgcolor: isInputResponse ? alpha(theme.palette.inputRequest.main, 0.08) : 'transparent',
}}
```
plus a `<Chip label="Requested Input" size="small" color="inputRequest" variant="outlined" />`
next to the entry's header line when `isInputResponse` is true.

**Do not use a literal `'warning.50'`/`'info.50'` string for the tinted
background** — MUI's palette colors only expose `main`/`light`/`dark`/
`contrastText`, there's no numeric Tailwind-style shade scale, so that string
silently fails to resolve and produces no visible background at all. This
exact bug shipped once in this session (the pre-existing "Internal comment"
styling had the same latent bug) — always use `alpha(theme.palette.X.main,
opacity)`.

The top-of-page banner for the viewer's own requests
(`activeInputRequestsForViewer`) is unaffected by any of the above — it
still filters to `!dismissedAt && !declinedAt && !cancelledAt` and shows
Cancel (requester, still fully pending) / Decline (recipient, still fully
pending) / Dismiss (requester, answered at least once), all keyed off
`respondedAt` in the traditional "ever answered" sense — that logic doesn't
need to know about rounds at all.

---

## Verification performed

- `docker compose -f docker-compose.dev.yml build backend` and `... build
  frontend` — clean, after fixing one real TypeScript error along the way
  (the `$transaction` tuple-array typing issue described above).
- Full `scripts/preflight.ps1` (both image builds + `prisma migrate deploy`
  against a fresh test database + `npx vitest run` inside Docker) — **9 test
  files / 67 tests, all passed**, on every iteration after each round of
  fixes in this session, including the final one.
- Manually seeded test `TicketInputRequest` rows via direct SQL against the
  running dev database (`docker exec` + `psql`) to exercise the full
  multi-round cycle, the decline flow, and the color rendering in both
  light/dark themes, as a human reviewer in a real browser session — not
  just the automated suite.
- **Not independently verified:** no automated test file exists yet
  specifically for this feature (`getMyInputRequests`/`acknowledgeInputRequest`/
  `resolvePendingIncomingRequest` etc.) — coverage is indirect, via the
  existing scope/permission suites (`workorders-scope`,
  `workorders-maintenance-director-scope`, `workorders-unread-comments`,
  `csrf`) staying green through the access-control refactor. Recommended
  before considering this fully verified upstream: add a dedicated test file
  covering at minimum — the read-only gate blocking an admin with a pending
  request, the cycle re-locking after each of the five resolving actions,
  and decline/cancel each rejecting once `respondedAt` is set.

## Local spec/review docs

- `.github/docs/subagent_docs/work_order_input_request_lifecycle_spec.md`
- `.github/docs/subagent_docs/work_order_input_request_lifecycle_review.md`
- `.github/docs/subagent_docs/work_order_input_request_lifecycle_v2_spec.md`
- `.github/docs/subagent_docs/work_order_input_request_lifecycle_v2_review.md`
- `.github/docs/subagent_docs/work_order_input_request_lifecycle_v3_spec.md`

---

## Prompt for Claude — recreate this fix upstream

Paste the block below to a Claude instance working directly in the upstream
repo (this feature was built and iterated on in a local test copy and needs
to be reproduced there). It assumes the upstream repo already has the base
"Request Input" primitive — a model granting a named recipient read access to
a ticket, with a create and a dismiss action — see the prerequisite note at
the top of this document. If that doesn't exist yet, build it first; this
prompt only covers what's layered on top of it.

> This app has a basic "Request Input" feature on work orders: a user can
> request input from another user on a ticket, which grants that recipient
> read access to it as a third path alongside reporter/assignee. Currently
> the recipient's first comment on the ticket silently counts as "answering"
> the request, with no explicit action and no visual distinction, and once
> they've commented once they have unrestricted access to the ticket
> forever. I want to replace this with a proper, repeatable
> read-only-until-respond lifecycle. Read the whole request below before
> starting — several design choices matter and are easy to get subtly wrong
> on the first pass.
>
> **The core behavior:** a recipient with an unanswered input request on a
> ticket sees it completely read-only — no comment box, no status/priority/
> assignment controls, nothing — with a single "Respond" button. This applies
> regardless of the recipient's own permission level, including an admin or
> the ticket's own assignee — the ONLY thing that grants write access back is
> clicking Respond for the current round. Clicking Respond does not submit
> anything by itself — it just unlocks the *existing* normal composer/action
> UI (comment box, status change, priority change, assignment, or sending a
> further input request — whatever this app's ticket detail view already
> offers to a normal user with full access). Whichever one the recipient
> actually submits is what satisfies that round. Immediately after they
> submit, the ticket locks back to read-only and the Respond button
> reappears — this must repeat for as long as the ticket stays open, not just
> the first round. Model this as two independent, orthogonal timestamps on
> the input-request record: one for "currently unlocked for this round"
> (reset to null every time a round resolves) and a separate one for "has
> this recipient EVER answered, at least once" (set only the first time,
> never overwritten — used for a "they replied" summary elsewhere, not for
> gating).
>
> **Do not build a separate dedicated endpoint for "leave a text reply."**
> The unlock action (call it acknowledge) takes no payload and does nothing
> except flip the round-open flag. The actual resolution is a side effect
> bolted onto whichever of this app's existing ticket-mutation actions
> (comment/status/priority/assign/re-request) the recipient chooses, called
> after that action already succeeds. Design that side-effect function to
> accept a small tagged union describing whatever record the triggering
> action produced (a comment id, or whichever history-entry id, etc.), so
> each of those different actions can flag its own kind of record.
>
> **Extend "was this the answer" styling to every action type, not just
> comments.** If this app's activity feed renders comments, status changes,
> and priority changes as separate card/row components, each of those needs
> its own boolean flag (on its own table) and its own visual treatment when
> that flag is true — not just the comment one. This is an easy thing to
> half-implement: if you only flag comments, a recipient who resolves a round
> by changing status or priority instead of commenting will correctly have
> the round close and re-lock, but that status/priority entry will render
> with no visual distinction at all, which reads as a bug even though the
> access-control behavior is correct. Also flag any system-generated comment
> your app already writes for assignment/delegation actions, if those exist
> — resolving a round via "assign this to someone else instead" or
> "delegate by asking someone else for input" should count too, and should
> be styled too.
>
> **Every mutating action on the ticket must check the round-lock, not just
> the composer's obvious actions.** Go through this app's ticket service
> layer and find every method that writes to the ticket or its
> comments/history (field edits, comment edit/delete, history-note edits,
> description edits, sending a new input request) — each needs the same
> "is there a currently-locked round for this user on this ticket" check at
> the top, before its normal permission check, even ones that aren't exposed
> in the primary composer UI.
>
> **Do not add a permanent extra restriction for input-request recipients.**
> The round-lock is the only special rule. Once a recipient has unlocked the
> current round, whether they can perform a given action is governed purely
> by their own normal permission level/scope rules for this app — exactly as
> if they'd reached the ticket some other way. Do not build (or if you find
> yourself building) a rule like "a recipient who only has access via an
> input request can never get write access even after responding" — that is
> explicitly NOT wanted; it was tried and rejected during this feature's
> development.
>
> **Security check while you're in this code:** find this app's "add a
> comment to a ticket" method specifically and confirm it actually checks
> the caller's read access to that ticket before writing. If it doesn't,
> that's a real gap independent of everything else in this request — anyone
> who knows a ticket's ID could comment on tickets they have no access to.
> Fix it the same way this app's other ticket-mutating methods already
> check access, if a gap is found.
>
> **UI details, get these right the first time:**
> - The recipient-facing list of "input requested from you" should show a
>   request whenever it hasn't been declined/cancelled/dismissed — don't
>   filter it out of the list just because the recipient has answered before;
>   they may come back with more rounds. Give it a "View" action (not
>   "Respond" — reading the ticket and choosing to
>   respond are two separate steps) and, once they've replied at least once,
>   also a "Dismiss" action and a small chip/badge indicating they've
>   responded. Show "Decline" (with a required text reason, distinct from a
>   silent dismiss) only while still on the very first, never-yet-answered
>   round.
> - For the requester's side, do not build a whole separate "requests I
>   sent" panel. Instead, highlight the relevant row directly in the
>   requester's own existing work order list/table (a colored left border +
>   tinted row background) for any ticket where they're still waiting on
>   someone else's input for this round. If this app's list is a reusable
>   table component, add an optional per-row styling callback prop to it
>   rather than duplicating table markup.
> - If this app has an existing "new/unread comment" indicator convention
>   elsewhere in its UI (e.g. a button that changes color/fill instead of a
>   separate dot/badge element), reuse that exact convention for the input
>   request list's own unread indicator — don't invent a new visual pattern
>   for the same concept.
> - Pick ONE accent color for all three touchpoints (the recipient's request
>   list, the requester's row highlight, and the "this was the response"
>   entry styling in the activity feed) and use it consistently — literally
>   the same theme token/color value in all three places, not three separate
>   choices that happen to look similar. Do not reuse a color already heavily
>   used elsewhere in this app for something else (a primary/brand color, or
>   a color already meaning a specific status/priority level) — pick
>   something clearly distinct. If this app has a warning/alert-style
>   semantic color already used for something else (e.g. "internal-only"
>   content), don't reuse that one either, to keep the two meanings visually
>   separable when they can appear near each other. If you're rendering this
>   as a translucent tint (a semi-transparent color layered over a normal
>   surface) rather than an opaque background, make sure it's layered over
>   the SAME kind of underlying surface everywhere it's used (e.g. don't tint
>   a top-level card/panel component directly if doing so replaces that
>   component's own background — instead tint an element nested inside an
>   otherwise-untouched instance of that same component, so the translucent
>   color composites against the same base surface a plain table row inside
>   a similar container would) — otherwise the same nominal color renders as
>   visibly different final colors in different spots, especially between
>   light and dark themes. Also: if this app's UI framework's theme system
>   distinguishes named semantic colors (e.g. "warning", "info") from their
>   literal palette values, don't hardcode a partial/shade-numbered version
>   of one of those names for a background tint (e.g. a string like
>   "warning.50") without first confirming that syntax is actually meaningful
>   in this app's theming system — if it isn't, the background will silently
>   render as fully transparent with no visible tint at all, while an
>   adjacent border/accent using the base color name still renders fine,
>   making the bug easy to miss. Use whatever this app's proper "take a
>   theme color and apply it at N% opacity" utility is instead.
>
> **After building this, run this repo's full build/test/CI gate** (check
> `CLAUDE.md`, `README`, or `package.json` for the actual command — likely a
> full image build plus test suite, not just a host-side `tsc`) and confirm
> zero regressions in this repo's existing permission/scope/access-control
> test suites specifically, since this feature touches the same
> access-control code path those tests exercise. If you add a
> `$transaction` call spanning more than one distinct database
> model/table with conditional branches (e.g. "update this row, AND
> conditionally update one of three different other tables depending on
> which kind of action resolved this round"), use the callback/function form
> of that transaction API rather than passing an array of prepared
> operations — the array form's type inference can fail to compile once more
> than one distinct row type is mixed into it conditionally, which is a real
> build failure this exact feature hit during development.
