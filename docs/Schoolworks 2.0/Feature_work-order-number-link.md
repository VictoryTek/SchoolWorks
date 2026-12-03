# Feature: Copy a work order link from the header + auto-link work order numbers

**Status:** Implemented and verified in this repo (`scripts/preflight.ps1`,
exit code 0 — backend image build, frontend image build, 15 backend test
files / 87 tests, including 5 new ones). Independent `reviewer` pass: PASS.
**8 files edited and 3 new (1 test, 1 page, 1 component). No schema,
migration, shared-types or dependency change.**

This feature is **fully tracked** application code — it lives here only as a
session record, per request.

---

## Request

1. From inside a work order, clicking the work order # in the top-left header
   copies it as a **hyperlink**, so it can be pasted elsewhere and links back
   to the ticket.
2. When pasted, it should show only the number (`TECH-2026-1162`), not a long
   URL, and clicking it should open that work order.
3. Follow-up: since SchoolWorks fields are plain text, a pasted number inside
   SchoolWorks would not be clickable. The user chose: **work order numbers
   written in work order text become links** (display-time only; stored text is
   unchanged).

## Findings

- The header number is a plain `Typography` in `WorkOrderDetailPage.tsx`.
  Route is `/work-orders/:id` (UUID); no router `basename`.
- A clipboard write can carry several formats at once. `text/html` holds the
  real hyperlink; `text/plain` is what plain-text targets use. The first
  version put the URL in `text/plain`, which is why the raw URL showed up when
  pasting into a plain-text target. Final version: `text/plain` is the number
  only, the link lives in `text/html`. Pasting into a plain-text field gives
  the bare number and no link — unavoidable.
- SchoolWorks has **no rich-text editor** (all fields are MUI multiline
  text boxes; no Tiptap/Quill/Lexical/Markdown renderer in
  `frontend/package.json`), so a pasted link is plain text inside the app.
  That is why in-app auto-linking was added.
- The detail page and every action on it use the UUID in the URL, so a number
  must first be resolved to the id. There was no number → id endpoint.
- Work order numbers are `TECH|MAINT-<year>-<4+ digit seq>`
  (`generateWorkOrderNumber`); `ticketNumber` is `@unique`. Repair tickets
  (`RT-…`) are not linked.
- Access rules live in `WorkOrderService.assertTicketAccess`, reused by the new
  lookup so it can't reveal more than `GET /:id` allows.

## What changed

### Header click-to-copy — `frontend/src/pages/WorkOrderDetailPage.tsx`

- New `linkCopyState` state and `handleCopyLink`: builds
  `${window.location.origin}/work-orders/${workOrder.id}` and writes a
  `ClipboardItem` with `text/html` (`<a href="url">NUMBER</a>`, number
  HTML-escaped) and `text/plain` (the number only). Falls back to
  `navigator.clipboard.writeText(number)` when `ClipboardItem` is missing.
- The header number is wrapped in an MUI `Tooltip` ("Copy link to this work
  order" → "Link copied!" / "Couldn't copy link", reset after 2 s). It is
  `role="button"`, `tabIndex={0}`, works with Enter/Space, underlines on hover
  and shows a small `ContentCopyIcon`.
- New imports: `Tooltip`, `ContentCopyIcon`.

### Number → id lookup (backend)

- `backend/src/validators/work-orders.validators.ts` — `WorkOrderNumberParamSchema`
  (`^(TECH|MAINT)-\d{4}-\d{4,}$`).
- `backend/src/services/work-orders.service.ts` — `resolveWorkOrderNumber()`:
  `findUnique` by `ticketNumber` → `NotFoundError` if missing →
  `assertTicketAccess(...)` → returns `{ id }`. No `ticketView` upsert.
- `backend/src/controllers/work-orders.controller.ts` — thin
  `resolveWorkOrderNumber` handler (same shape as `getWorkOrderById`).
- `backend/src/routes/work-orders.routes.ts` —
  `GET /api/work-orders/by-number/:number`, `requireModule('WORK_ORDERS', 1)`,
  registered **before** `/:id`. GET only, so CSRF is unaffected.
- Response codes: 200 `{ id }`, 400 malformed number, 403 no access, 404
  unknown number. (Numbers are sequential, so a user can tell which exist; no
  ids or details leak.)

### Linking numbers in text (frontend)

- `frontend/src/components/work-orders/LinkifiedText.tsx` (new) — splits text
  on `/\b((?:TECH|MAINT)-\d{4}-\d{4,})\b/g` (capture group → matches at odd
  indexes) and renders matches as MUI `Link` + `RouterLink` to
  `/work-orders/number/<n>`; everything else is plain React text. No HTML is
  injected.
- `frontend/src/pages/WorkOrderByNumberPage.tsx` (new) — route
  `/work-orders/number/:number`: calls `workOrderService.resolveNumber`, then
  `<Navigate replace>` to `/work-orders/<id>`. Spinner while loading; Alert
  "Work order X was not found, or you don't have access to it." on error.
- `frontend/src/App.tsx` — the new route (`ProtectedRoute` + `AppLayout`),
  placed before `/work-orders/:id`.
- `frontend/src/services/work-order.service.ts` — `resolveNumber(number)`.
- `frontend/src/lib/queryKeys.ts` — `queryKeys.workOrders.byNumber(n)` (review
  recommendation: use the shared key root so invalidating `workOrders.all`
  also clears cached lookups).
- `WorkOrderDetailPage.tsx` — `<LinkifiedText>` used in 4 places: comment
  body, status-history notes, priority-history notes, description.

### Tests

- `backend/src/__tests__/workorders-by-number.test.ts` (new, 5 tests): admin
  200 `{ id }`; level-3 user at the location 200; level-3 user at another
  location 403; unknown number 404; malformed number 400. The shared
  `createTestWorkOrder` helper makes `TEST-…` numbers, so the test renames its
  tickets to `TECH-9998/9999-<6 digits>` via `getTestPrisma()`.

## Side notes from this session (not part of the feature)

- **Empty migration folder removed.** `backend/prisma/migrations/20261029120000_add_ticket_attachments/`
  was an empty, untracked directory (no `migration.sql`), which made
  `prisma migrate deploy` fail with `P3015` and broke preflight's backend test
  step. It was deleted. It was never tracked, so it is not in the commit and
  has nothing to do with the upstream change. (If the work-order-attachments
  feature is revived, it needs a real `migration.sql`.)
- **Dev-bypass user missing after `docker compose down -v`.** After wiping the
  volume and restoring a backup, work orders listed but would not open: the
  backend logged `Foreign key constraint violated on the constraint:
  ticket_views_userId_fkey` (and `request_section_views_userId_fkey`). The
  nginx dev-bypass logs every request in as user
  `11111111-1111-1111-1111-111111111111`, which the backup did not contain.
  Fixed by running `bash dev-bypass/seed-user.sh` (idempotent single-row
  upsert). Do this after any volume wipe + restore.
- A private browser window does **not** help in dev-bypass — the session comes
  from nginx, not a browser cookie.

## Files

Edited:
- `backend/src/validators/work-orders.validators.ts`
- `backend/src/services/work-orders.service.ts`
- `backend/src/controllers/work-orders.controller.ts`
- `backend/src/routes/work-orders.routes.ts`
- `frontend/src/App.tsx`
- `frontend/src/lib/queryKeys.ts`
- `frontend/src/services/work-order.service.ts`
- `frontend/src/pages/WorkOrderDetailPage.tsx`

New:
- `backend/src/__tests__/workorders-by-number.test.ts`
- `frontend/src/components/work-orders/LinkifiedText.tsx`
- `frontend/src/pages/WorkOrderByNumberPage.tsx`

## Verification

`scripts/preflight.ps1` → exit 0 (backend + frontend image builds; 15 test
files / 87 tests). Not browser-tested by Claude: the user should rebuild and
redeploy backend **and** frontend, open a work order, click the number (tooltip
"Link copied!"), paste into Outlook/Teams/Word (clickable `TECH-…`), paste into
a SchoolWorks comment (plain text), and type a work order number in a comment
and click it.

---

## Prompt to recreate this on upstream

> Add two small related features to the work order detail experience. Follow
> CLAUDE.md (Tier 3: plan first, then implement, independent review, preflight
> as the final gate). Check the installed versions' docs for Express 5, Zod 4,
> React Router v7, TanStack Query v5 and MUI v7 before coding.
>
> **1. Click-to-copy link in the header.** In `WorkOrderDetailPage.tsx`, make
> the work order number in the header (the `h5` next to the status chips) a
> button: click, Enter or Space copies a hyperlink to
> `${window.location.origin}/work-orders/${workOrder.id}`. Use
> `navigator.clipboard.write([new ClipboardItem({...})])` with **`text/html`** =
> `<a href="URL">NUMBER</a>` (HTML-escape the number) and **`text/plain`** = the
> bare work order number only — not the URL — so rich-text apps paste a
> clickable number and plain-text targets paste just the number. If
> `ClipboardItem` is unavailable, fall back to `writeText(number)`. Wrap it in an
> MUI `Tooltip` ("Copy link to this work order" → "Link copied!" / "Couldn't
> copy link", back to idle after 2 s), give it `role="button"`, `tabIndex={0}`,
> a pointer cursor, hover underline, and a small `ContentCopyIcon`. Only the
> header number changes (not the breadcrumb). There is no toast system; use the
> tooltip.
>
> **2. Auto-link work order numbers in text.** SchoolWorks has no rich-text
> fields, so numbers pasted into comments are plain text. Make any work order
> number (`TECH-YYYY-NNNN` / `MAINT-YYYY-NNNN`, regex
> `/\b((?:TECH|MAINT)-\d{4}-\d{4,})\b/g`) shown on the work order detail page a
> link that opens that work order. Display-time only; do not change stored
> text, the schema, or add dependencies.
>
> *Backend:* add `GET /api/work-orders/by-number/:number` (registered **before**
> `/:id`; `requireModule('WORK_ORDERS', 1)`; validator
> `WorkOrderNumberParamSchema` with `^(TECH|MAINT)-\d{4}-\d{4,}$`). Service
> `resolveWorkOrderNumber(number, userId, permLevel, maintenanceRole)`:
> `prisma.ticket.findUnique({ where: { ticketNumber } })` (select the fields
> `assertTicketAccess` needs) → `NotFoundError` if missing → the existing
> `assertTicketAccess(...)` (so it can never reveal more than `GET /:id`) →
> return `{ id }` only; do not record a ticket view. Keep the controller thin
> (same shape as `getWorkOrderById`, using `getMaintenanceRole`). Add
> `backend/src/__tests__/workorders-by-number.test.ts` modelled on
> `workorders-scope.test.ts`: admin 200 `{ id }`, level-3 user at the location
> 200, level-3 user at another location 403, unknown number 404, malformed
> number 400 (the `createTestWorkOrder` helper creates `TEST-…` numbers, so
> rename the tickets to real-format numbers via `getTestPrisma()` in
> `beforeAll`).
>
> *Frontend:* add `workOrderService.resolveNumber(number)`; add
> `queryKeys.workOrders.byNumber(n)` under the existing `workOrders.all` root;
> add `components/work-orders/LinkifiedText.tsx` (split on the regex above —
> with one capture group, matches are at odd indexes — rendering matches as MUI
> `Link component={RouterLink} to={`/work-orders/number/${n}`}` and the rest as
> plain React text; never inject HTML); add `pages/WorkOrderByNumberPage.tsx`
> (route `/work-orders/number/:number`, wrapped in `ProtectedRoute` +
> `AppLayout`, declared in `App.tsx`; `useQuery` with `retry: false`, then
> `<Navigate to={`/work-orders/${id}`} replace />`; spinner while loading; Alert
> "Work order X was not found, or you don't have access to it." with a Back to
> Work Orders button on error); and use `<LinkifiedText>` for the comment body,
> status-history notes, priority-history notes and description on the detail
> page. Do not change other pages.
>
> Run the full preflight (exit code must be 0), have the `reviewer` subagent
> review the diff, fix findings, then give one commit message. If the working
> tree contains any empty or half-created migration directory without a
> `migration.sql`, report it rather than guessing.
