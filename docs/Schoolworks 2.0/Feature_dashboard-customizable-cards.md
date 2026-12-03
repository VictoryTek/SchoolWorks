# Feature: Dashboard cards with live stats, drag-to-reorder, resize (1-3 x 1-3), saved per user

## Why

The main dashboard was a hand-written list of static launcher cards (icon, title, one
sentence, button). Only the To-Do card and the Field Trip Availability calendar showed live
data. The requester wanted:

1. Each module card to show a few basic stats about its section (open / closed / long-term
   work orders, purchase orders by stage, ...) **without making the card bigger**.
2. Cards that can be made larger or smaller in whole-card steps (wider, taller, or both).
3. Cards that can be rearranged, phone-icon style: pick a card up, the others move out of the
   way and close the gap.
4. The card options to appear **only on hover**, not as permanent buttons.

This note covers only this session's work (the dashboard revamp and the follow-up fixes made
during it). The earlier To-Do card feature is documented in
`Feature_dashboard-todo-card.md`.

## Confirmed behaviour (settled with the requester)

| Aspect | Decision |
|---|---|
| Where the layout is saved | **On the server, per user** (new table). Follows the user to any browser/computer |
| Size limits | Width **1-3 columns**, height **1-3 rows**. Width is clamped to the columns that fit the screen at render time; the chosen size is kept and comes back on a wider screen. Phones are effectively 1 column |
| Minimum sizes | **Field Trip Availability cannot go below 1 col x 2 rows.** All other cards 1x1 |
| Larger cards | Show more. **1x1** = the 2-3 key numbers. **Wider** = every number across one row. **Taller** = a bigger number grid that fills the height plus breakdown lists (side by side when the card is also wide) |
| Row height | Rows are a **fixed 270px** (about the old card height) and never grow with content, so one card can never stretch the cards beside or below it. Content that does not fit scrolls inside its card |
| To-Do card sizing | Default **1x1**. It grows only when its list needs the room, and only in **whole rows** (1 -> 2 -> 3), then shrinks back. It never ends up "between" sizes. The stored size is not changed by this |
| Card options | A small pill in the **top-right corner inside the card** with a drag handle and a resize button. Visible **only while hovering the card** (or keyboard-focused). On touch screens (no hover) a small "..." button in the same corner reveals them |
| Reset | A "Reset layout" text link, shown only once the layout has been customised, on the **same line as "School Works Management Portal"** so showing/hiding it never moves the cards. Hide/show of individual cards was deliberately **not** built |
| Descriptions | Each module card keeps its description line under the title ("Manage equipment and assets", ...), as before the stats were added |
| Hover outline | Every card, including the To-Do card, gets the hover outline (blue border, stronger shadow, top accent bar). No hover "lift" on dashboard cards (the corner tools would make it jump) |
| Work order numbers | **Open = OPEN + IN_PROGRESS + ON_HOLD.** Long-term is its own count (`LONG_TERM`). **Closed = closed in the last 30 days** (an all-time closed total is not useful) |
| Who sees which numbers | Work orders and purchase orders are limited to **what that user can see in the real lists** (same scope code). Inventory needs Technology level 2 (the level at which the card is shown). Users, Supervisors, Rooms and Reference Data are **admin only** |

## What was built

### Database - one table (+ hand-written migration, not run)

`backend/prisma/schema.prisma`: new model `DashboardCardLayout` -> table `dashboard_card_layouts`
(`id`, `userId` -> users ON DELETE CASCADE, `cardId` varchar(40), `position`, `colSpan`,
`rowSpan`, `updatedAt`; unique `(userId, cardId)`; index `userId`) and relation
`User.dashboardCardLayouts`. Rows rather than a JSON column. No rows for a user means "use the
default layout".

`backend/prisma/migrations/20261106130000_add_dashboard_card_layouts/migration.sql` written by
hand (the container applies it on start via `prisma migrate deploy`; no migration was run).

### Shared package

- `shared/src/schemas/dashboard.schema.ts` (new): `DASHBOARD_CARD_IDS`
  (`todo, inventory, purchaseOrders, workOrders, users, supervisors, rooms, referenceData,
  fieldTrips`), `DASHBOARD_MIN_SPAN = 1`, `DASHBOARD_MAX_SPAN = 3`, `DashboardCardLayoutSchema`,
  `SaveDashboardLayoutSchema` (Zod 4 `z.strictObject`; ids from the allow-list, `w`/`h` integers
  1-3, unique ids, 1-9 cards).
- `shared/src/dashboard.types.ts` (new): `DashboardLayoutDto`, `DashboardSummaryDto` and one
  summary type per module. Every section also carries `details: DashboardDetailGroup[]`
  (`{ title, rows: [{ label, value, unit?: 'usd' | 'days' }] }`) used by tall cards.
- Both re-exported from `shared/src/index.ts`.

### Backend

New endpoints, **authenticate only** (no `requireModule`), CSRF on every write:

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/dashboard/summary` | Per-module counts. A section is **omitted** when the caller has no access and `null` when its queries fail (logged), so one failure never blanks the dashboard |
| GET | `/api/dashboard/layout` | `{ cards: [...] }` in order; empty = defaults |
| PUT | `/api/dashboard/layout` | Replaces the whole layout in one transaction (delete + createMany) |
| DELETE | `/api/dashboard/layout` | Reset to default (returns `{ cards: [] }`) |

- `backend/src/routes/dashboard.routes.ts`, `controllers/dashboard.controller.ts`,
  `services/dashboard.service.ts`, `validators/dashboard.validators.ts` (re-exports the shared
  schema), `lib/logger.ts` (`loggers.dashboard`).
- **`backend/src/app.ts`: `/api/dashboard` is mounted before the bare `/api`
  `inventoryAuditRoutes` / `roomCheckoutRoutes`.** Those apply an unconditional
  `requireModule('TECHNOLOGY', 2)` to every `/api/*` request that reaches them, so any no-module
  route registered after them would be blocked for non-technology users (same reason as
  `/api/todos` and `/api/request-badges`).
- **Scope code shared with the lists (so card numbers always equal the list totals):**
  - `work-orders.service.ts`: the inline visibility block in `getWorkOrders` was extracted
    unchanged into `buildScopeWhere(userId, permLevel, maintenanceRole)`; `getWorkOrders` calls it.
    New `getDashboardCounts` uses it (plus the county-wide/director MAINTENANCE-only department
    rule) and returns `open, inProgress, onHold, longTerm, closedLast30Days, assignedToMe` and
    `details` (Open by priority; Activity: opened/closed last 7 days, oldest open ticket in days).
  - `purchaseOrder.service.ts`: the three-tier scope block in `getPurchaseOrders` was extracted
    unchanged into `buildUserScopeClause(userId, permLevel, userGroups, onlyMine?, quiet?)`. New
    `getDashboardCounts` returns `drafts, inApproval, issued, denied, inApprovalAmount` and
    `details` (submitted last 7 days, issued last 30 days, value issued last 30 days). The dashboard
    passes `quiet = true` so the "level-3 supervisor has no supervisor rows" warning is not logged on
    every 60s poll; the list still logs it.
  - `utils/groupAuth.ts`: `getMaintenanceRole(groups)` moved here from
    `work-orders.controller.ts` (which now imports it) so the dashboard applies the same role.
- `dashboard.service.ts` `levelFor()` copies `requireModule`'s rule (admins get
  `max(derived, minLevel)`, others must reach `minLevel`). Access: work orders `WORK_ORDERS >= 1`,
  purchase orders `REQUISITIONS >= 1`, inventory `TECHNOLOGY >= 2`, the rest admin only.
  Inventory/users/supervisors/rooms/reference-data use plain `count` / `groupBy` queries (the heavy
  `inventoryService.getStatistics` is deliberately not used). Nothing from Microsoft Graph or Entra
  group ids is returned.

### Backend tests - `backend/src/__tests__/dashboard.test.ts` (new, 17 tests)

401 without a token; 403 on PUT/DELETE without CSRF; a standard user sees only their own
work-order counts and `LONG_TERM` is counted (a 90-day-old closed ticket is excluded from the 30-day
number); another user's tickets are not leaked; a level-3 supervisor also sees tickets at their
supervised location; PO counts are per caller; admin-only/technology sections are omitted for a
standard user and present for an admin; **summary counts equal the real `GET /api/work-orders` and
`GET /api/purchase-orders` list totals** for staff / principal / county-wide users; a county-wide
maintenance worker counts only MAINTENANCE tickets; breakdown `details` agree with the headline
numbers; layout GET (empty) / PUT (order kept, replaced on second save) / DELETE; rejects unknown
card ids, duplicates, sizes 0 / 4 / 1.5, extra fields, empty list; layouts are private per user.

### Frontend

New dependency: **`@dnd-kit/core` ^6.3.1** (MIT, not deprecated, peer `react >= 16.8`). Chosen over
`@dnd-kit/react` (0.x, API still moving), `react-grid-layout` (free-form pixel layout, fights the
flow/permission-driven card set) and hand-rolled dragging. `frontend/package.json` and
`frontend/package-lock.json` updated (the lock was regenerated with `npm install
--package-lock-only` inside a throwaway `node:20-alpine` container because the host has no
node_modules; the repo-root `package-lock.json` was left untouched - no image build reads it).

- `pages/Dashboard.tsx`: now just the header + `<DashboardGrid />`; the "Reset layout" button sits in
  `.page-description-row` next to the description.
- `components/dashboard/` (new):
  - `DashboardGrid.tsx` - `DndContext`, layout resolution, column count, drag state. Live reorder on
    drag-over; saves on drop. The grid `<div>` **always renders** (skeletons inside while the layout
    loads) so its width is observed from the first paint.
  - `DashboardCardFrame.tsx` - places a card (`gridColumn: span`, `gridRow: span`), the hover pill
    (drag handle + resize popover with width/height steppers that respect the card's minimum), the
    touch "..." toggle, and a note when the To-Do card has grown itself.
  - `ModuleCard.tsx` - one generic stat card (replaces 7 copy-pasted blocks); layout follows size.
  - `dashboardCards.tsx` - registry (title, description, icon, route, which summary numbers). Tile
    values use compact notation ("12K", "$1M"); breakdown lists keep full values.
  - `dashboardLayout.ts` - pure helpers: `ROW_HEIGHT = 270`, `GRID_GAP = 24`, `DEFAULT_CARD_SIZES`
    (To-Do 1x1, Field Trips 1x2, rest 1x1), `MIN_CARD_SIZES` (Field Trips 1x2), `resolveLayout`
    (keeps saved order/sizes, drops cards the user can't see, appends new ones, raises sizes below the
    minimum), `moveCard`, `resizeCard`, `rowsForHeight`, `columnsForWidth`.
  - `useGridColumns.ts` (ResizeObserver on the grid), `useFlipAnimation.ts` (cards slide to their new
    spot; positions measured relative to the grid; honours reduced motion),
    `ResetLayoutButton.tsx`, `dashboardIcons.tsx` (icons moved out of `Dashboard.tsx`).
- `components/todo/TodoCard.tsx`: lost its hard-coded 2-column span; the list now scrolls inside a
  viewport; it measures `card.offsetHeight - viewport.clientHeight + content.offsetHeight` (observing
  card, viewport and content) and reports the whole rows it needs via `onNeededRows`; header has a
  `todo-card-header` class (extra right padding on touch so "Add" clears the "..." button).
- `components/DashboardFieldTripCalendar.tsx`: compact header (icon + title + caption, like the other
  cards) so 1x2 fits; the calendar now fills its card (rows share the height, columns use
  `minmax(0, 1fr)`, day circles 30px so the 7th column is not clipped at ~300px).
- `services/dashboard.service.ts`, `hooks/queries/useDashboard.ts` (`useDashboardSummary`: 30s stale,
  60s poll, refetch on focus; `useDashboardLayout`), `hooks/mutations/useDashboardMutations.ts`,
  `types/dashboard.types.ts`, `lib/queryKeys.ts` (`dashboard.{all,summary,layout}`).
  The save/reset mutations share `scope: { id: 'dashboard-layout' }` (saves run one after another;
  the server replaces all rows per save and two overlapping saves would hit the unique constraint),
  update the cache optimistically (rolled back on error) and only refetch when no other layout write
  is in flight.
- `pages/Dashboard.css` (appended sections, file uses CRLF): `.dashboard-grid` (`grid-auto-flow: row
  dense; grid-auto-rows: 270px`), `.dashboard-card-frame`, `.dashboard-card-tools` (pill, top 4px /
  right 6px, inside the card), the touch `@media (hover: none)` block, module-card / stat / breakdown
  styles, `.page-description-row`, `.dashboard-reset`. Colours use the existing CSS variables, so dark
  mode works.
- `changelog.ts`: highlight + change line added to the still-unreleased `1.9.11` entry (no version bump).

## Problems found and fixed along the way

| Problem | Fix |
|---|---|
| Grid stuck at 1 column on first load | The column observer attached before the grid element existed (skeleton early-return). The grid div now always renders |
| Touch "..." button pushed every card down | MUI/emotion's one-class styles beat the one-class CSS. Selectors are now `.dashboard-card-frame > .dashboard-card-more` (two classes) |
| Rows stretched by content (other cards in the row grew) | `grid-auto-rows` was `minmax(236px, auto)`. Now a fixed `270px` |
| Reset button added a row and shifted the cards | Moved onto the description line (fixed-height row) |
| Card options stayed visible after the mouse left | `:focus-within` kept them on after a click. Now `:has(:focus-visible)` (keyboard only) in its own rule |
| Cards "jumped" when the pointer reached the corner tools | No hover lift on dashboard cards (`.dashboard-card-frame > .card:hover { transform: none }`) |
| Stats wrapped onto the button at ~300px columns | 1x1 tiles are one row, equal widths (`grid-auto-flow: column`), compact numbers |
| Breakdown list top unreachable when scrolled | `space-evenly` + `overflow-y: auto` hides the start; replaced with `flex-start` + auto margins |
| Queued saves undid each other / lost a click | mutation `scope` + `refetchWhenIdle` (see above) |
| PO "no supervisor rows" warning logged every minute | `quiet` flag on the dashboard call only |
| Changelog build break | Unescaped apostrophes (`card's`, `can't`) inside single-quoted strings |

## Verification performed

- Final `scripts/preflight.ps1`: **exit code 0** - mobile-table guard, backend image build, frontend
  image build (tsc + vite), backend tests **22 files / 200 tests passed** (including the 17 new
  dashboard tests and the existing To-Do tests). The test database container was cleaned up.
- An independent reviewer subagent reviewed the work in several rounds (first rounds FAIL, last round
  PASS); every CRITICAL and RECOMMENDED finding was fixed. Two tiny edits made after the last PASS
  (compact numbers without decimals; escaping the changelog apostrophes) were not re-reviewed.
- Several mid-session preflight runs were reported as passing only because the wrapper command that
  launched them always exited 0; the real exit code was not being read. The changelog syntax error
  above was hiding behind that. All later runs captured the real exit code.

## Not verified / not done

- **Not seen in a running browser.** Docker builds produce images but do not update the running
  containers; deploying (`up -d`) is the user's decision. Drag behaviour, the 1x1 fit at ~300px column
  widths, 1x2 breakdown lists, the To-Do auto row-snap and the corner-pill placement were checked by
  code review and hand arithmetic, not by eye.
- The frontend has no test framework (adding one was out of scope), so the layout/drag/resize code has
  only the type check and build.
- The migration has not been applied; the container does that on start.
- `frontend/src/changelog.ts` still reads "1.9.11"; no version bump.

## Prompt to recreate this feature on upstream

```
Feature: customisable dashboard cards. The main dashboard (frontend/src/pages/Dashboard.tsx) is a static list of launcher cards (icon, title, one-line description, button) plus a Field Trip Availability calendar card (frontend/src/components/DashboardFieldTripCalendar.tsx). Rework it so that:
 - module cards show a few live stats about their section without getting taller at 1x1,
 - every card can be resized 1-3 columns wide and 1-3 rows tall and dragged to a new position (other cards move out of the way and close the gap),
 - the card controls appear only while hovering the card, inside its top-right corner,
 - each user's order and sizes are saved on the server.
If a personal To-Do card (frontend/src/components/todo/TodoCard.tsx) exists, it is one of the cards; if it does not exist, drop the 'todo' card id and skip the To-Do bullets below.

Project rules (CLAUDE.md): Express 5, Prisma 7, Zod 4, React 19, MUI v7, TanStack Query v5, Vite 8 - check current docs for the installed major version of anything you touch (use Context7 if available). Layering is route -> controller -> service (Prisma); Zod validators live in shared/src and are re-exported by backend/src/validators. All authorization lives in the backend. After editing schema.prisma you must hand-write the migration SQL at backend/prisma/migrations/<YYYYMMDDHHmmss>_<name>/migration.sql (never run prisma migrate). The host has no node_modules: validate ONLY through docker compose (`docker compose -f docker-compose.dev.yml build backend`, `... build frontend`, `docker compose -f docker-compose.dev.yml --profile test run --build --rm backend-test`, then `docker compose -f docker-compose.dev.yml --profile test rm -f -s db-test`, then `powershell -NoProfile -ExecutionPolicy Bypass -File scripts/preflight.ps1`). Run preflight in the foreground and read its REAL exit code (it must be 0); do not wrap it in a command that swallows the exit code. This is a Tier 3 change: plan first, wait for approval, get an independent review, fix every finding. Never run git add/commit/push/stash; end with one commit message in the project format.

DATABASE
- New Prisma model DashboardCardLayout -> table dashboard_card_layouts: id (uuid), userId (FK users, onDelete Cascade), cardId varchar(40), position Int, colSpan Int, rowSpan Int, updatedAt @updatedAt; @@unique([userId, cardId]), @@index([userId]). Add the relation field on User. Hand-write the migration (CREATE TABLE, unique index, plain index, FK with ON DELETE CASCADE ON UPDATE CASCADE). One row per card; no rows = default layout.

SHARED (shared/src, re-export from index.ts)
- schemas/dashboard.schema.ts: DASHBOARD_CARD_IDS = ['todo','inventory','purchaseOrders','workOrders','users','supervisors','rooms','referenceData','fieldTrips'] (this is also the default order), DASHBOARD_MIN_SPAN=1, DASHBOARD_MAX_SPAN=3, DashboardCardLayoutSchema = z.strictObject({ id: z.enum(ids), w: int 1..3, h: int 1..3 }), SaveDashboardLayoutSchema = z.strictObject({ cards: array(min 1, max ids.length) }) refined for unique ids.
- dashboard.types.ts: DashboardLayoutDto { cards }, DashboardDetailRow { label, value:number, unit?: 'usd'|'days' }, DashboardDetailGroup { title, rows }, one summary interface per module (each with details: DashboardDetailGroup[]) and DashboardSummaryDto with every section optional (absent = no access, null = failed to load).

BACKEND (authenticate only, no requireModule; validateCsrfToken on PUT/DELETE; user id only from req.user)
- GET /api/dashboard/summary, GET /api/dashboard/layout -> { cards } ordered by position, PUT /api/dashboard/layout (validateRequest(SaveDashboardLayoutSchema,'body'); replace all rows in one prisma.$transaction([deleteMany, createMany]); return the saved layout), DELETE /api/dashboard/layout -> { cards: [] }. Files: routes/dashboard.routes.ts, controllers/dashboard.controller.ts, services/dashboard.service.ts, validators/dashboard.validators.ts, a loggers.dashboard logger.
- MOUNT ORDER: in app.ts mount '/api/dashboard' BEFORE the bare app.use('/api', inventoryAuditRoutes) / roomCheckoutRoutes (they apply requireModule('TECHNOLOGY',2) to every /api/* request that reaches them). Put it next to /api/todos and /api/request-badges.
- Summary access (copy requireModule's rule via derivePermLevelFromGroups: admins get max(derived, minLevel), others must reach it): workOrders WORK_ORDERS>=1, purchaseOrders REQUISITIONS>=1, inventory TECHNOLOGY>=2, users/supervisors/rooms/referenceData admin only. Omit a section the caller can't see; wrap each section in a safe() that logs and returns null on failure. Never return raw Graph payloads or Entra group ids.
- Counts must equal what the user sees in the real lists. Do NOT re-implement the scope: extract the inline visibility logic of WorkOrderService.getWorkOrders into a private buildScopeWhere(userId, permLevel, maintenanceRole) (move it unchanged; getWorkOrders calls it) and the three-tier block of PurchaseOrderService.getPurchaseOrders into buildUserScopeClause(userId, permLevel, userGroups, onlyMine?, quiet=false) (the quiet flag skips the 'level-3 supervisor has no LocationSupervisor records' warning; only the dashboard passes true). Move getMaintenanceRole(groups) from the work-orders controller into utils/groupAuth.ts and import it in both places. Behaviour of the lists must not change.
- WorkOrderService.getDashboardCounts(userId, permLevel, maintenanceRole): apply the same department rule getWorkOrders uses (county_wide/director -> MAINTENANCE only) + buildScopeWhere; return open (= OPEN+IN_PROGRESS+ON_HOLD), inProgress, onHold, longTerm (LONG_TERM, which the existing getWorkOrderStats omits and gates at level 4 - do not reuse it), closedLast30Days (CLOSED with closedAt in the last 30 days), assignedToMe (assigned to the caller, not CLOSED), plus details: 'Open by priority' (Urgent, High, Medium, Low) and 'Activity' (opened last 7 days, closed last 7 days, oldest open ticket in days, unit 'days').
- PurchaseOrderService.getDashboardCounts(userId, permLevel, userGroups): drafts, inApproval (submitted, supervisor_approved, finance_director_approved, dos_approved), issued (po_issued), denied, inApprovalAmount (sum, number), details 'Recent activity' (submitted last 7 days, issued last 30 days, value issued last 30 days with unit 'usd').
- Inventory (total, active = not disposed, disposed, totalValue of non-disposed, top statuses; details: top 3 locations by name, added last 30 days), Users (active, inactive, admins, email notifications on; details: signed in last 7 days, new last 30 days), Supervisors (locations, with a primary supervisor, without, by type; details: locations by type), Rooms (active rooms, locations with rooms, top types; details: rooms by type, top 3 locations), Reference data (brands, vendors, models, categories, funding sources, vendors pending approval; details: brands with the most models). Use plain count/groupBy; do not call the heavy inventory statistics service. Label null groups 'Unspecified'/'Unassigned'.
- Tests (backend/src/__tests__/dashboard.test.ts, follow todo.test.ts / workorders-scope.test.ts helpers; set process.env group ids with ??= for principals and county-wide maintenance): 401 without token; 403 on PUT/DELETE without CSRF; standard user sees only own work orders, LONG_TERM counted, 90-day-old closed excluded; no leakage between users; level-3 supervisor sees supervised-location tickets; PO counts per caller; admin-only and technology sections omitted for a standard user and present for admin; summary counts EQUAL the real GET /api/work-orders?status=X&limit=1 and GET /api/purchase-orders?status=X&limit=1 totals for staff/principal/county-wide users; county-wide worker is unaffected by a TECHNOLOGY ticket and +1 for a MAINTENANCE ticket; details agree with headline numbers; layout round trip, replace, validation rejects (unknown id, duplicate, 0/4/1.5 sizes, extra fields, empty), per-user privacy, DELETE reset.

FRONTEND
- Add dependency @dnd-kit/core ^6.3.1 (read its changelog/advisories first). The frontend image uses `npm ci` with frontend/package-lock.json, so regenerate that lockfile: copy frontend/package.json + package-lock.json into a throwaway node:20-alpine container, `npm install --package-lock-only --ignore-scripts`, copy the lock back. Do not commit a noisy repo-root lockfile change.
- Types/service/hooks following the To-Do pattern: types/dashboard.types.ts (re-export shared), services/dashboard.service.ts, lib/queryKeys.ts (dashboard.all/summary/layout), hooks/queries/useDashboard.ts (summary: staleTime 30s, refetchInterval 60s, refetchOnWindowFocus; layout: staleTime 5min), hooks/mutations/useDashboardMutations.ts. Both layout mutations: same mutationKey and scope: { id: 'dashboard-layout' } (saves run serially - overlapping saves collide on the unique constraint); onMutate cancelQueries + optimistic setQueryData; onError rollback; onSettled invalidates ONLY when queryClient.isMutating({ mutationKey }) <= 1.
- components/dashboard/dashboardLayout.ts (pure): ROW_HEIGHT=270, GRID_GAP=24, DEFAULT_CARD_SIZES (todo 1x1, fieldTrips 1x2, others 1x1), MIN_CARD_SIZES (fieldTrips 1x2, others 1x1), clampSpan(n,min), rowsForHeight(px) = clampSpan(ceil((px-1+GAP)/(ROW+GAP))), resolveLayout(saved, visibleIds) (saved order/sizes, drop cards the user can't see, append unsaved visible cards in default order, raise sizes below the minimum), moveCard (remove + insert at the target's index), resizeCard (respects minimums), columnsForWidth, sameOrder.
- Grid (DashboardGrid.tsx): CSS grid with columns = repeat(cols, minmax(0,1fr)) where cols comes from a ResizeObserver hook (min column width 300px + 24px gap), grid-auto-flow: row dense, grid-auto-rows: 270px (FIXED - never minmax(...,auto), or one card stretches its row/column neighbours). Each card gets gridColumn: span min(w, cols) and gridRow: span shownRows. The grid element must ALWAYS render (skeletons inside it while the layout query loads) or the observer never attaches and every card stays 1 column. Use DndContext (PointerSensor distance 4 + KeyboardSensor), collisionDetection = pointerWithin falling back to rectIntersection, measuring droppable strategy Always, accessibility announcements, DragOverlay with a simple titled ghost sized to the dragged card. Live reorder in onDragOver with moveCard into a draft state (+ ref); save on drop; keep showing the draft until the save settles (clear it in the mutate onSettled only if no drag is active, and clear it in the resize handler); cancel reverts. Add a FLIP animation hook (Web Animations API, positions measured relative to the grid, skip if prefers-reduced-motion) keyed on a signature of ids + shown sizes + columns.
- Card frame (DashboardCardFrame.tsx): useDraggable + useDroppable on the frame; a toolbar pill with a drag handle (activator ref, touch-action none) and a resize button opening an MUI Popover with width/height steppers (+/-; disable at min/max; show 'Smallest size for this card' and a note when the card shows taller than chosen). The pill sits INSIDE the card at top: 4px; right: 6px (24px buttons) - not hanging off the edge. Visible on frame :hover, while the popover is open (.tools-open) and on keyboard focus via `.dashboard-card-frame:has(:focus-visible) > .dashboard-card-tools` in its OWN rule - do NOT use :focus-within (a mouse click leaves focus on the button and the pill would stay visible after the pointer leaves). On touch (@media (hover: none)) show a "..." toggle button in the corner that reveals the pill. Disable the global .card:hover lift inside frames (`.dashboard-card-frame > .card:hover { transform: none }`) or cards drop under the pointer when it reaches the pill. IMPORTANT: MUI/emotion styles are injected after the app CSS at one-class specificity, so CSS that targets an MUI component (e.g. the "..." IconButton) needs two-class selectors like `.dashboard-card-frame > .dashboard-card-more`.
- ModuleCard.tsx + dashboardCards.tsx registry (replace the copy-pasted blocks; move the SVG icons to dashboardIcons.tsx). Header = 44px icon + title + the card's DESCRIPTION under the title (13px, clamped to 3 lines - the longest, 'Manage brands, vendors, categories, models & funding sources', must still fit a 1x1 card at ~242px content width). Content follows size: 1x1 = primary tiles (<= 3) in ONE row (grid-auto-flow: column; grid-auto-columns: minmax(0,1fr)); wider = primary + extra tiles in one row; taller = 3 tiles per row (rows minmax(4.25rem,1fr); the number grid keeps its natural height on 2-row cards and stretches only on 3-row cards) plus the details lists (side by side when also wide; flex-start with auto margins on the first/last group - never space-evenly together with overflow-y:auto, which makes the top unreachable; overflow-y:auto as the fallback). Tile values use compact notation (>= 10,000 -> '12K'; money '$1M', no decimals); list rows keep full values via a formatDetailValue helper. Tiles: workOrders Open / Long-term / Closed (30d) + extras In progress / On hold / Assigned to me; purchaseOrders Drafts / In approval / Issued + Denied / Amount in approval; inventory Items / Active / Disposed + Value + top statuses; users Active / Inactive / Admins + Email alerts on; supervisors Locations / With supervisor / Without + by type; rooms Rooms / Locations + top types; referenceData Brands / Vendors / Models + Categories / Funding sources / Vendors pending.
- TodoCard: remove its hard-coded gridColumn span; give it an optional onNeededRows(rows) prop; wrap the list in a flex:1, minHeight:0, overflowY:auto viewport with an inner content div; in a useEffect with a ResizeObserver on the card, the viewport and the content compute rowsForHeight(card.offsetHeight - viewport.clientHeight + content.offsetHeight) and report it. The grid shows max(chosenRows, neededRows) clamped to 3 (only To-Do reports), so it grows in whole rows only and shrinks back. Keep its hover outline (do not override border/shadow/::before on .todo-card:hover; only transform: none). Give its header a todo-card-header class with extra right padding under (hover: none).
- Field Trip calendar: compact header (icon + title + caption like the other cards) so it fits 1 col x 2 rows (564px); calendar fills the card (flex column; rows container flex:1 with grid-template-rows repeat(n, minmax(0,1fr)); columns repeat(7, minmax(0,1fr)); 30px day circles).
- Page header: put the 'Reset layout' text button (shown only when the saved layout is non-empty) in a flex row with the page description ('School Works Management Portal'; row min-height equal to the description line height) so it never changes the height of that row or shifts the cards. Do not render it above the grid.
- Add a highlight + change line to the unreleased entry in frontend/src/changelog.ts. In single-quoted strings escape apostrophes (\'), or the frontend build fails.
- Every file that renders a raw MUI TableHead needs useIsMobile/ResponsiveTable (preflight guard) - none should be added here. Use CSS variables (not literal colours) so dark mode works.

Acceptance: fresh user sees the default layout (today's order, To-Do 1x1, Field Trips 1x2) with stats; hover shows the pill only inside the card's top-right and it disappears when the pointer leaves, including right after using the resize popover; dragging reorders live and persists across reloads/browsers; resizing persists; Field Trips can't go below 1x2; one card growing never changes other cards' heights; To-Do snaps 1x1 -> 1x2 -> 1x3 only; Reset layout restores defaults without moving the cards; a level-1/2 user's work order and PO numbers equal their own list totals; non-admins never receive admin sections.
```
