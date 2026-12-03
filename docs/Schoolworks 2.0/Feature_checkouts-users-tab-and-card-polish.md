# Fix: No way to look up a user with no active checkout, and the user card looked bare

**Status:** Fixed and verified in this repo (Phase 3 review PASS, preflight passed, and
independently confirmed by rendering the real pages against seeded dev data).
**Where:** The Checkouts page (`/device-management/checkouts`) and the user
detail page it links to (`/device-management/checkouts/users/:userId/history`).

## Bug

The only way to reach a user's checkout-history/incident-history page was to click their
name on an active-assignment row in Active Checkouts. A user with no device currently (or
ever) checked out to them was unreachable from this page — there was no search, no
directory, no way in. Separately, the user detail page itself ("User Card") was visually
bare: a plain `PersonIcon`, a two-column CSS-grid of label/value text with no icons, a
bordered box for the incident count, and the grade level field printed the raw stored code
(`"05"`) instead of a readable label (`"Grade 5"`).

## Root cause

Not a regression — a gap. `CheckoutPage.tsx` only ever queried and rendered *active
assignments*; nothing on that page, or anywhere else in Device Management, ever queried
the full `User` table for browsing/lookup purposes. The only existing user-search surface
(`GET /users/search`, backing `DeviceManagementUserSearch`/`UserSearchAutocomplete`) is
capped at 50 results with no pagination — built for a type-ahead field embedded in a form,
not a browsable list. The one endpoint that *does* support real pagination
(`GET /users` → `UserService.findAll`) sits behind `router.use(requireAdmin)` and returns
admin-only fields (`role`, `entraId`, `isActive`, `lastSync`, `lastLogin`, room
assignments) — not something to expose to the broader set of users who can reach
Checkouts (Device Management access, not admin).

## Fix

### 1. Backend — new paginated, display-safe "user directory" endpoint

Added `GET /users/directory`, gated the same way the router's other two
Device-Management-scoped (not admin-only) endpoints already are —
`requireDeviceManagementAccess()`, declared *before* `router.use(requireAdmin)`:

- `backend/src/validators/user.validators.ts` — `UserDirectoryQuerySchema` (page, limit
  capped at 100, search, accountType, locationId, gradeLevel).
- `backend/src/services/user.service.ts` — `UserDirectoryItem` / `PaginatedUserDirectory`
  types and `findAllForDirectory()`. Mirrors `findAll()`'s `where`-building (search OR
  block, `accountType` email-suffix filter, `locationId` → `officeLocation` name lookup,
  `gradeLevel`), always filters `isActive: true` (mirrors `searchForAutocomplete`'s
  default), and `select`s only 9 display fields — never calls
  `formatUserWithPermissions`, never returns `role`/`entraId`/`isActive`/timestamps.
- `backend/src/controllers/user.controller.ts` — `getUserDirectory`, thin passthrough.
- `backend/src/routes/user.routes.ts` — the route itself, positioned in the same
  pre-admin-gate block as `/search`, `/:id/summary`, `/:id/incident-summary`.

### 2. Frontend — Users tab on the Checkouts page

- `frontend/src/services/userService.ts` — `UserDirectoryItem` type + `getUserDirectory()`.
- `frontend/src/components/DeviceManagement/UsersDirectoryTab.tsx` — new component: debounced
  search box, Student/Staff type filter, `ResponsiveTable` (avatar + name, type chip, grade,
  department, email), `TablePagination`. Own `useFilterParams` keys (`uSearch`, `uType`,
  `uPage`, `uRows`) so it never collides with the Active Checkouts tab's filter state in the
  URL. Row click / name link goes to the same `/device-management/checkouts/users/:id/history`
  route the Active Checkouts "Assignee" link already used.
- `frontend/src/pages/DeviceManagement/CheckoutPage.tsx` — added `Tabs` ("Active Checkouts" /
  "Users"), state in the URL (`tab` filter key). All pre-existing markup (filter bar, table,
  pagination, dialogs) left as-is, just wrapped under `activeTab === 0`; the four
  target-based dialogs (checkin, edit, charger, quick-fix) stay mounted unconditionally
  (outside the tab check) so switching tabs mid-dialog can't unmount an open one.

### 3. User Card visual polish (`UserCheckoutHistoryPage.tsx`)

Visual-only, no query/behavior changes:

- Header `PersonIcon` replaced with an `Avatar` (initials, colored by student/staff —
  inferred from email domain suffix, same rule the backend already applies and the Type
  chips elsewhere already use).
- Two-column label/value grid replaced with icon-labelled fields (`Email`, `Work`,
  `Business`, `Place`, `School`, `Devices` icons from `@mui/icons-material`, all already
  used elsewhere in this codebase).
- Grade level now renders through `gradeLevelLabel()` (already existed in
  `constants/gradeLevel.ts`, already used on `CheckoutPage.tsx` — just wasn't applied here)
  instead of the raw stored code.
- Incident-count box restyled as a filled, rounded stat tile (same thresholds/colors as
  before — success/warning/error at the same counts) instead of a bordered white box.

## Verification performed

`scripts/preflight.ps1` — **exit code 0**: backend image build (shared `tsc` → `prisma
generate` → backend `tsc`), frontend image build (`tsc && vite build`), backend test suite
(**9 files, 67 tests, all passed**).

Beyond preflight, actually rendered both changed pages against this repo's real seeded dev
data (3,586 users) using a locally-signed JWT (same mechanism `dev-bypass/gen-nginx-conf.mjs`
already uses — a token signed with the dev `JWT_ACCESS_SECRET`, set as the `access_token`
cookie) driving headless Chromium: confirmed the Users tab lists/searches/paginates real
users, a user with no checkout history is reachable and renders correctly, a user with an
active checkout + a damage incident renders the polished card correctly on both its tabs,
and the Active Checkouts tab is pixel-for-pixel the same table it always was. No console
errors traceable to this change (one unrelated 400 surfaced, from a synthetic non-RFC4122
test user id hitting an unrelated endpoint's UUID validator — confirmed pre-existing/
unrelated, not touched by this fix).

## Not changed (deliberately)

- **Active Checkouts tab** — query, columns, filters, dialogs: untouched, just wrapped in a
  tab.
- **`GET /users` / `UserService.findAll`** (admin-only) — untouched; the new directory
  endpoint is a separate, narrower, non-admin surface, not a rewire of the admin one.
- **`GET /users/search` / `searchForAutocomplete`** — untouched; still backs the existing
  autocomplete field elsewhere in the app, still capped at 50, no pagination added to it.
- **No Prisma schema change, no migration** — the new endpoint is a `select`-scoped read
  query against the existing `User` table.
- **Tabs on `UserCheckoutHistoryPage` itself** (Checkout History / Incidents) — position,
  labels, and behavior unchanged; only the header above them was restyled.

---

## Prompt to recreate this fix on upstream

Give an agent working in the upstream repo (no access to this conversation) the prompt
below verbatim:

```
Two related gaps on the Checkouts page in Device Management:

1. There is no way to reach a user's checkout-history/incident-history detail
   page unless they currently have (or have had) a device checked out to them
   — the only entry point today is clicking a name on an active-assignment
   row. Add a second tab to the Checkouts page, alongside the existing
   active-checkouts table, that lists EVERY user (student or staff,
   regardless of checkout status), searchable by name/email and filterable by
   student/staff, where clicking a user goes straight to their existing
   detail page. The existing active-checkouts tab must stay functionally
   identical — same query, same columns, same filters, same dialogs — just
   now living under a tab instead of being the whole page.

2. That user detail page's header is visually bare — a generic person icon,
   a plain two-column text grid, and a raw stored grade-level code (e.g.
   "05") shown instead of a readable label. Give it a polish pass: an
   avatar with initials, icon-labelled fields, a proper stat tile for the
   incident count, and route the grade level through whatever
   human-readable grade-label helper already exists in the codebase (check
   for one before writing a new one — student grade levels are commonly
   already formatted elsewhere, e.g. in a filter dropdown).

Investigate before changing anything:

- Find the existing "get all users, paginated" endpoint/query. It most
  likely already exists for an admin user-management screen — check what
  permission middleware gates it. If it requires an admin-only permission
  tier stricter than what the Checkouts page itself requires, do NOT reuse
  it directly for this new tab; the new tab must be visible to the same,
  broader "Device Management access" permission level the rest of the
  Checkouts page already requires, not admin-only. Also check what fields
  that admin endpoint returns — if it includes sensitive fields not
  appropriate outside admin screens (auth provider ID, role, active/
  disabled flag, last-login/last-sync timestamps, internal room/location
  assignment objects), do not expose those fields on the new tab's data
  source.
- Find any existing lighter-weight user-search endpoint (often built for a
  type-ahead/autocomplete field elsewhere in the app). If one exists, check
  whether it already supports true pagination (page numbers, total count)
  or just returns a small capped list for a dropdown. If it's capped/
  unpaginated, do not try to stretch it into a full paginated browse list —
  add a new, separate paginated endpoint instead, gated at the same
  non-admin "Device Management access" permission level as the rest of the
  Checkouts page's own endpoints. Look for how that permission gate is
  applied to other non-admin-but-still-restricted endpoints on the same
  resource (there is likely at least one existing endpoint already
  positioned before a router-wide "require admin" gate specifically so it's
  reachable without admin rights) and follow that exact pattern rather than
  inventing a new one.
- Find the constants/helpers file backing this app's grade-level display
  (there is likely already a "raw stored value -> human label" function
  used by a grade filter dropdown somewhere). Reuse it; don't recreate grade
  formatting logic on the detail page.

Implement:

1. New backend endpoint: paginated user list (page, limit, free-text search
   over name/email, an account-type filter for student vs. staff, optional
   location and grade-level filters), gated at the same non-admin Device
   Management permission level the rest of the Checkouts page's own backend
   routes use — not the admin-only tier. Response fields limited to what's
   needed for a directory row: id, name fields, email, job title/department,
   office location, grade level, employee id. Explicitly exclude auth
   provider id, role, active-status flag, timestamps, and any nested room/
   location assignment objects — those belong only on the existing
   admin-only endpoint, not this one. No database schema change, no
   migration — this is a read-only, field-limited query against the
   existing users table.

2. New frontend: a component for the tab's content — debounced search
   input, a student/staff type filter, a table (avatar with initials colored
   by student/staff — infer student vs. staff the same way the rest of this
   app already does, almost certainly via email domain suffix rather than a
   stored flag — plus type chip, grade, department, email), and pagination.
   Give this its own URL-persisted filter state (distinct query-param names
   from whatever the active-checkouts tab already uses) so switching tabs
   never clobbers the other tab's filters. Row click / name click navigates
   to the SAME existing user-detail route the active-checkouts table's name
   links already use — do not create a second detail page.

3. Add a tabbed layout to the Checkouts page itself: "Active Checkouts" (the
   existing content, unchanged, just wrapped) and "Users" (the new
   component). Persist which tab is active in the URL, following whatever
   pattern this app already uses elsewhere for URL-persisted tab state (the
   user detail page itself likely already does this for its own two tabs —
   match that exact pattern). Any dialogs opened from the active-checkouts
   table's row actions must stay mounted regardless of which tab is
   selected, so switching tabs while one is open doesn't unmount it
   mid-interaction.

4. Polish pass on the user detail page's header card, visual-only:
   - Replace the generic person icon with an avatar showing initials,
     colored by student vs. staff using the same inference rule as step 2.
   - Replace the bare label/value text grid with icon-labelled fields
     (email, job title, department, office location, grade, current
     device — whichever of these the page already shows), using icons from
     whatever icon set this app already uses elsewhere (don't add a new
     icon library).
   - Route the grade-level value through the existing human-readable grade
     label helper found during investigation, instead of printing the raw
     stored value.
   - Restyle the incident-count number into a proper filled/rounded stat
     tile instead of a plain bordered box, keeping the exact same
     thresholds and severity coloring logic already in place — do not
     change when it turns warning/error, only how it looks.
   - Do not touch the tabs below the header (checkout history / incidents)
     or any of their data/behavior — this is a header-only visual pass.

Requirements and constraints:
- Do not change the existing active-checkouts query, its filters, its
  columns, or any of its row-action dialogs — the only change to that
  content is wrapping it in a tab.
- Do not reuse or modify the existing admin-only "get all users" endpoint —
  add a new, narrower, non-admin one instead, and do not weaken the
  existing admin gate on the original endpoint.
- Do not add pagination to the existing lightweight autocomplete/search
  endpoint if one exists — leave it exactly as-is for whatever form field
  already depends on it; add a separate endpoint for this feature instead.
- No new external dependencies — this should be buildable entirely from UI
  components, icons, and patterns already used elsewhere in this exact app
  area (the same table/pagination/search-with-debounce pattern the
  active-checkouts tab already implements, the same avatar pattern used
  anywhere else in the app that already shows a person with a colored
  circle-and-initials, etc.).
- Remove only imports/variables that your own changes make unused. Do not
  refactor or reformat adjacent code, and do not rename the existing "raw
  grade code" field if other pages still depend on reading it unformatted.

Before running any build/test/verification commands, check the project's
own instructions for a list of forbidden commands (this kind of app usually
forbids destructive database-migration commands and running the dev
database's own migrate/reset commands directly) and for an approved
preflight/build script; prefer that script if one exists. After it passes,
if you have a way to actually render the two changed screens (not just
compile/typecheck them) against real or seeded data — do so, and look at
the result — a passing compiler proves the code parses, not that the
feature looks or behaves correctly. Report actual command output rather
than asserting success without having run something, and say explicitly if
you could only verify by compiling and could not visually confirm the
rendered result.
```
