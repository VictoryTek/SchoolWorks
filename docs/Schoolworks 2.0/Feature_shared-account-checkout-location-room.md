# Feature: Per-checkout school + room for the shared substitute-teacher account

## Problem

Every substitute teacher in the district signs in as one shared account,
`ocsubs@ocboe.com`. That single user can hold dozens of concurrent device
checkouts at once, spread across different schools and different rooms — and
the placement changes over time, since a sub may cover one teacher for a week
and a different teacher across town for three months.

Nothing in the checkout record captured where any individual device physically
went. Looking up `ocsubs` showed a pile of devices with no way to tell which
school or room each one was actually sitting in, and no way to correct a room
when a sub moved.

### What already existed (and changed the shape of the fix)

Three things were already in place, which narrowed this from "build a
placement system" to "add one field":

- **School was already tracked on checkouts.** `DeviceAssignment.locationId`
  is an FK to `OfficeLocation`, set at checkout (falling back to the assignee's
  `User.officeLocation` when not supplied) and already editable on an open
  checkout through `updateAssignment` + `EditAssignmentDialog`. The active
  checkouts list already filtered on it via `campusId`.
- **`Room` was already a first-class model,** scoped to exactly one school by
  `@@unique([locationId, name])`, with a `GET /api/locations/:locationId/rooms`
  endpoint and a working cascading school→room picker in `RoomCheckoutPage`.
- **`equipment.roomId` already existed** — but as *inventory* placement.

The only genuine gap: `DeviceAssignment` had no room.

### The premise that was pushed back on

The original request asked to avoid a new column, on the grounds that it "would
take up space for only a few entries." That is not how PostgreSQL stores
nullable columns — a NULL occupies zero data bytes, tracked in a per-row null
bitmap that `device_assignments` already carries (the table has ~10 nullable
columns). At 19 columns the bitmap stays 3 bytes, so the column is free for the
overwhelming majority of checkouts that never use it.

Every alternative that avoided the column cost *more*, not less:

- **Reuse `equipment.roomId`** — zero migration, but `RoomCheckoutService.completeCheckout`
  rewrites `equipment.roomId` wholesale for a scanned room and unassigns every
  device not scanned. A room sweep would silently clobber checkout placement.
  It also carries no history: one mutable field can't answer "which room was
  this in during the Sept–Dec assignment."
- **A parallel pooled-assignment model + its own checkout page** — ~95% duplicate
  of `DeviceAssignment` (return flow, charger linkage, damage incidents,
  reporting joins) to dodge one nullable FK.
- **Free-text room in `notes`** — unqueryable, unfilterable.

On "should this get its own page": creating a sub checkout is identical work to
any other checkout (same scan, same condition, same charger), so a second
checkout page would only double maintenance. *Viewing* `ocsubs` is genuinely
different — one account, many devices, many schools — so that need was met by
growing the existing per-user history page rather than building a parallel flow.

## Change

### `backend/prisma/schema.prisma`

Three additions.

**`User.isSharedAccount Boolean @default(false)`** — marks a pooled identity.
Carries a doc comment recording that it is deliberately absent from the Entra
sync payload, so a future refactor of that payload reads as breaking.

**`DeviceAssignment.roomId String?`** — nullable FK to `Room`, `onDelete: SetNull`
to match the sibling `location` relation, plus `@@index([roomId])`. Doc-commented
as deliberately separate from `equipment.roomId`.

**`DeviceAssignmentRoomHistory`** — the move trail:

```prisma
model DeviceAssignmentRoomHistory {
  id           String   @id @default(uuid())
  assignmentId String
  fromRoomId   String?  // null on the initial placement recorded at checkout
  toRoomId     String
  changedById  String
  changedAt    DateTime @default(now())
  notes        String?
  ...
  @@index([assignmentId])
  @@index([changedAt])
  @@map("device_assignment_room_history")
}
```

Mirrors the existing `TicketStatusHistory` / `TicketPriorityHistory` shape: a
history table alongside a current-state column on the parent, not instead of it.
The current-state column keeps list queries and filters to a single indexed
lookup with no subquery.

### `backend/prisma/migrations/20260816120000_shared_account_checkout_room/migration.sql` (new)

Hand-written, per the repo's rule that migrations are authored manually and
applied by the container's `prisma migrate deploy` on redeploy. Adds the two
columns, creates the history table, and adds all four FKs with intended delete
rules: `assignmentId` CASCADE, `changedById` RESTRICT, `fromRoomId` SET NULL,
`toRoomId` RESTRICT.

### `backend/src/services/deviceAssignment.service.ts`

**New `resolveRoomLocation(tx, roomId, locationId)` helper.** Loads the room,
rejects inactive rooms, and rejects a room whose `locationId` doesn't match the
supplied school. Returns the room's own `locationId` so callers can adopt it
when no school was resolved. Since a room belongs to exactly one school, a
mismatch is always a client bug worth rejecting rather than silently reconciling.

**`checkout()`** now always loads the assignee (previously only when `locationId`
was absent) to read `isSharedAccount`:

- Shared account → both `locationId` and `roomId` are required; the
  `User.officeLocation` fallback is skipped entirely, since a pooled account's
  home office says nothing about where this particular device is going.
- Everyone else → unchanged fallback behaviour.
- Any checkout with a room → validated via `resolveRoomLocation`, adopting the
  room's school when none was resolved.

Persists `roomId` on the assignment and seeds the trail with a
`fromRoomId: null` history row so the timeline starts at checkout rather than
at the first move. Deliberately does **not** write `equipment.roomId`.

**`updateAssignment()`** — the "sub moved rooms" path. Validates against the
*effective* values (`data.X !== undefined ? data.X : assignment.X`) rather than
the current ones, so moving a shared account to another school without also
picking a room there is rejected instead of leaving a room pointing at the wrong
site. Appends a history row only when the room genuinely changed. Rejects
explicitly clearing the room on a shared-account checkout.

**Reads** — `roomId` filter added to both list queries; `room` added to every
include that already had `location` (including `getById` and `getByUser`);
`isSharedAccount` added to `userSelect`.

**New `getRoomHistory(assignmentId)`** — oldest-first so it reads as a timeline.
Selects each row's `fromRoom`/`toRoom` *with their location*, so the school is
derived rather than stored.

### `backend/src/controllers/deviceAssignment.controller.ts`, `routes/deviceAssignment.routes.ts`

`getRoomHistory` controller + `GET /:id/room-history`, registered before the
`/:id` wildcard per the file's existing ordering rule, behind the same
`authenticate` + `requireDeviceManagementAccess()` guards as its sibling reads.

### `backend/src/validators/deviceAssignment.validators.ts`

`roomId` added to `CheckoutSchema` (optional — the shared-account requirement
depends on the user record, so it's enforced in the service inside the checkout
transaction), to `UpdateAssignmentSchema` (`.nullable()` so a room can be
cleared, not just changed), and to `ListAssignmentsQuerySchema`.

### `backend/src/services/user.service.ts`, `controllers/user.controller.ts`, `routes/user.routes.ts`

`isSharedAccount` added to the `UserWithPermissions` interface, to
`formatUserWithPermissions`, and to the autocomplete `select` + `UserSearchResult`.
New `toggleSharedAccount` service method mirroring the existing `toggleStatus`,
exposed as `PUT /users/:id/toggle-shared-account` below the router-level
`authenticate` → `requireAdmin` → `validateCsrfToken` chain.

### `shared/src/types.ts`

`isSharedAccount: boolean` on the shared `User` interface.

### `frontend/src/components/DeviceManagement/PlacementFields.tsx` (new)

The cascading School → Room picker, extracted because it has two consumers and
non-trivial cascade behaviour: the room list is scoped to the chosen school and
the room clears whenever the school changes, so a stale room from the previous
school can't be submitted and bounced by the server. Takes `required` and
`showErrors` so the same component serves the always-optional edit case and the
required shared-account case.

### `frontend/src/pages/DeviceManagement/QuickCheckPage.tsx`

When the selected assignee is a shared account, an info callout and the
`PlacementFields` pair appear under the assignee search; the Check Out button
stays disabled until both are set. Placement state clears when the assignee
changes — placement belongs to the person, not the device. Non-shared users see
no change whatsoever to the fast-scan flow.

### `frontend/src/components/DeviceManagement/EditAssignmentDialog.tsx`

The plain single-location `Autocomplete` was replaced by `PlacementFields`, so
changing a room is an ordinary edit of the open checkout. `required` is driven
by `assignment.user?.isSharedAccount`.

### `frontend/src/pages/DeviceManagement/UserCheckoutHistoryPage.tsx`

A "School / Room" column, so looking up `ocsubs` shows where each device is.

### `frontend/src/pages/Users.tsx`, `hooks/mutations/useUserMutations.ts`, `services/userService.ts`

A "Mark Shared" / "Unmark Shared" row action behind a `window.confirm`, plus the
`useToggleSharedAccount` mutation. No optimistic update here (unlike
`useToggleUserStatus`): it's a rare admin action, and getting it wrong silently
changes whether checkout demands a school and room.

### `frontend/src/types/deviceAssignment.types.ts`, `services/deviceAssignment.service.ts`

`roomId`/`room` on `DeviceAssignment`, `locationId`/`roomId` on `CheckoutFormData`,
`roomId?: string | null` on `UpdateAssignmentRequest`, a new `AssignmentRoomChange`
type, and a `getRoomHistory` client method.

## Decisions worth knowing

**The school is not stored on history rows — it's derived from the room.** The
spec originally carried `fromLocationId`/`toLocationId` alongside the rooms.
Dropped during implementation: `Room` is scoped to exactly one `OfficeLocation`,
so `getRoomHistory` returns the school by selecting `fromRoom.location` /
`toRoom.location`, with identical information and two fewer denormalised columns
that could drift. Residual risk: if a `Room` row were ever re-pointed to a
different school, historical rows would retroactively show the new one. Rooms
are physical spaces inside a building, so this isn't a real scenario.

**Three assignment-creation paths deliberately bypass the requirement.**
`checkout()` is not the only writer of `DeviceAssignment` —
`deviceCart.service.ts` creates them when adding a device to a cart and when
committing a cart, and `damageIncident.service.ts` creates one for a walk-in
replacement. All three set `locationId` but no room, so a shared-account
checkout through those flows lands with `roomId` null. Closing them means adding
room selection to the cart wizard and the damage-incident wizard — a scope
expansion beyond the Quick Check flow that was asked for, and likely unwanted
(carts are staff-only bulk checkouts). Left open knowingly and reported, not
silently.

The failure mode is benign and self-healing: opening such a checkout in the Edit
Checkout dialog shows the required School/Room fields empty and blocks Save
until they're filled, which prompts the tech to supply the missing placement.

**Clearing a room is blocked, but only when explicitly requested.** The first
cut rejected any edit whose *effective* room was null on a shared-account
checkout — which would have blocked a notes-only edit on the cart-created
assignments described above, since those already have no room. The guard now
fires only on `data.roomId === null`, so unrelated edits still work while
clearing a room stays forbidden.

**`equipment.roomId` is never written by the checkout path.** Checkout placement
and inventory placement are kept independent by construction, so Room Check Out
sweeps cannot corrupt checkout data — this is the single most important reason
the new column exists rather than reusing the old one.

**Room↔school consistency is enforced server-side**, on both checkout and
update. The cascading picker prevents mismatches in the UI, but the backend is
authoritative, per the project rule that all authorization and validation lives
there.

**The Entra sync overwrite risk was verified, not assumed.** `UserSyncService.syncUser`
builds an explicit named `fields` object used for both halves of the upsert and
for the reissued-Entra-object recovery path — not a spread of the Graph payload
— so a column absent from that list survives every sync path. `isSharedAccount`
is absent.

**Whether `ocsubs@ocboe.com` exists as a `User` row was never verified.** That's
a live-data question with no access from outside the container. The flag
defaults to `false`, so the entire feature is inert until an admin marks the
account.

## Verification

`scripts/preflight.ps1` could not be invoked directly — it's a PowerShell script
and the host had no `pwsh`/`powershell` — so its three steps were run verbatim
as individual `docker compose` commands.

```
$ docker compose -f docker-compose.dev.yml build backend
✓ shared tsc → prisma generate (v7.9.0) → backend tsc, no errors
Image schoolworks-backend Built                        → exit 0

$ docker compose -f docker-compose.dev.yml build frontend
✓ frontend tsc + vite build, no errors
Image schoolworks-frontend Built                        → exit 0

$ docker compose -f docker-compose.dev.yml --profile test run --build --rm backend-test
✓ prisma migrate deploy applied 20260816120000_shared_account_checkout_room
✓ 9 test files, 67 tests — all passed                   → exit 0

$ docker compose -f docker-compose.dev.yml --profile test rm -f -s db-test
  (cleanup, as preflight does)
```

The migration was then inspected in the test database rather than assumed:
`device_assignment_room_history` present with all 7 columns, PK, both indexes and
all 4 FKs with the intended delete rules; `device_assignments.roomId` present and
nullable.

No new tests were added — the backend suite has no existing coverage of the
device-assignment service, so the 67 passing tests serve as a regression check
only.

## Files

```
backend/prisma/schema.prisma                                                     (modified)
backend/prisma/migrations/20260816120000_shared_account_checkout_room/migration.sql (new)
backend/src/services/deviceAssignment.service.ts                                 (modified)
backend/src/services/user.service.ts                                             (modified)
backend/src/controllers/deviceAssignment.controller.ts                           (modified)
backend/src/controllers/user.controller.ts                                       (modified)
backend/src/routes/deviceAssignment.routes.ts                                    (modified)
backend/src/routes/user.routes.ts                                                (modified)
backend/src/validators/deviceAssignment.validators.ts                            (modified)
shared/src/types.ts                                                              (modified)
frontend/src/components/DeviceManagement/PlacementFields.tsx                     (new)
frontend/src/components/DeviceManagement/EditAssignmentDialog.tsx                (modified)
frontend/src/components/DeviceManagement/UserSearchAutocomplete.tsx              (modified)
frontend/src/pages/DeviceManagement/QuickCheckPage.tsx                           (modified)
frontend/src/pages/DeviceManagement/UserCheckoutHistoryPage.tsx                  (modified)
frontend/src/pages/Users.tsx                                                     (modified)
frontend/src/hooks/mutations/useUserMutations.ts                                 (modified)
frontend/src/services/deviceAssignment.service.ts                                (modified)
frontend/src/services/userService.ts                                             (modified)
frontend/src/types/deviceAssignment.types.ts                                     (modified)
.github/docs/subagent_docs/SHARED_ACCOUNT_CHECKOUT_spec.md                       (new)
.github/docs/subagent_docs/SHARED_ACCOUNT_CHECKOUT_review.md                     (new)
```

---

## Prompt for Claude — recreate this change upstream

Paste the block below to a Claude instance working directly in the upstream
Tech-V2 repo (this change was made in a local test copy and needs to be
reproduced there). It is written to be re-derived rather than copied: confirm
the actual model, field and component names in that checkout instead of trusting
the ones named here.

> Every substitute teacher in our district shares one login,
> `ocsubs@ocboe.com`. That one account can hold dozens of device checkouts at
> the same time, at different schools and in different rooms, and the placement
> changes over time — a sub may cover one teacher for a week and another for
> three months. Right now there's no way to tell where any individual device
> checked out to that account physically is, and no way to correct a room when
> a sub moves.
>
> Before writing anything, research what already exists, because this is
> probably a much smaller change than it sounds. Specifically check:
> (a) does the device-checkout record already have a school/campus/location
> field, and is it already editable on an open checkout? (b) is there a `Room`
> model, is it scoped to a single location, and is there already an endpoint
> that lists rooms for a location? (c) is there already a cascading
> location→room picker anywhere in the UI you can copy the pattern from? (d)
> does the equipment/asset table have its own room field, and what writes it?
> In the source repo, (a)–(c) were all already true and the *only* missing
> piece was a room on the checkout record itself. Report what you find before
> proposing a design.
>
> Then implement, roughly:
>
> 1. A boolean flag on the user record marking a pooled/shared account, default
>    false, with an admin toggle in the users admin page. Critically: check how
>    your Entra/Graph user sync writes user rows. If it spreads the Graph
>    payload into the update, this flag will be wiped on every sync and you need
>    a different approach — in the source repo the sync built an explicit named
>    field object, so a column absent from that list was safe. Verify this; do
>    not assume it.
>
> 2. A nullable room FK on the checkout/assignment record, plus an index.
>    Do NOT reuse the equipment/asset table's own room field for this, and make
>    sure you understand why before you decide: find whatever "room check out"
>    or room-reconciliation feature writes that field, and confirm whether it
>    rewrites rooms wholesale for a scanned room (unassigning devices that
>    weren't scanned). If it does, it will silently clobber checkout placement,
>    which is the whole reason for a separate column. If someone objects that a
>    new column wastes space: a NULL in PostgreSQL costs zero data bytes via the
>    per-row null bitmap the table already carries.
>
> 3. A small history table recording each room move on a checkout
>    (assignment id, from-room nullable, to-room, who, when), following whatever
>    status/priority-history table pattern already exists in the schema — a
>    history table *alongside* the current-state column, not instead of it.
>    Don't store the school on the history row; derive it by joining through the
>    room, since a room belongs to exactly one school. Seed the trail with an
>    initial row at checkout so the timeline starts there.
>
> 4. At checkout: when the assignee is a shared account, require both school and
>    room, and skip whatever "default the location from the user's office
>    location" fallback exists — a pooled account's home office says nothing
>    about where this device is going. Everyone else's flow must be completely
>    unchanged; do not add fields to the fast-scan path for the 95% case.
>
> 5. On the existing "edit an open checkout" dialog, add the same cascading
>    school→room picker so a room move is an ordinary edit. Validate the room
>    against the *effective* school (the one the checkout will end up with, not
>    the one it has), so moving to another school without also picking a room
>    there is rejected rather than leaving a room pointing at the wrong site.
>    Append a history row only when the room actually changed.
>
> 6. Enforce room↔school consistency server-side on both checkout and update,
>    and reject inactive rooms. The picker prevents mismatches in the UI but the
>    backend must be authoritative.
>
> 7. Add school/room to the per-user checkout list so looking up the shared
>    account shows where each device is, and a read endpoint for one checkout's
>    room history.
>
> Two things to watch for that bit in the source repo:
>
> - The checkout function is probably not the only writer of assignment rows.
>   Search for every direct create of that model — in the source repo, cart
>   flows and a damage-incident walk-in-replacement flow each created
>   assignments directly, bypassing the new requirement. Do NOT expand scope to
>   cover those; just find them, confirm the failure mode is benign (an empty
>   required field the edit dialog will prompt to fill), and report them.
> - When you block clearing the room on a shared account, fire that guard only
>   on an *explicit* clear, not whenever the effective room is null — otherwise
>   you'll block unrelated edits (like notes) on assignments created through
>   those bypass paths, which already have no room.
>
> Write the migration SQL by hand into the migrations directory and include it
> in the same commit — do not run any migrate command against a live database.
> Validate with the repo's preflight script, or its steps individually if it
> can't run on your platform, and confirm the migration actually applied by
> inspecting the resulting schema rather than assuming it did.
