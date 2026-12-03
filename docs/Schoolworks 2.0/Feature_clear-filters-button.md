# Feature: "Clear Filters" button on every filtered list page

**Status:** Implemented and verified in this repo (`scripts/preflight.ps1`,
exit code 0 — backend image build, frontend image build, 13 backend test
files / 79 tests). **Frontend only: 1 new file, 23 edited files.** **No
backend, shared-types, schema or migration change of any kind.**

This feature is **fully tracked** application code — it lives here only as a
session record, per request.

---

## Request

Add a button on each page that has filters, to clear those filters.

Scope decisions made with the user before implementing:

- **Which pages:** every page with a real filter bar (a search box or filter
  dropdowns). Pages filtered only by status tabs, or by a single School
  dropdown, were skipped.
- **When it shows:** only when at least one filter differs from its default.
- **What it resets to:** each page's own defaults, not blank. (Work Orders
  goes back to status "Open" and the user's default department; Transportation
  Units goes back to "Active Only"; Fuel History goes back to the current
  month.)

## Findings

- About 33 pages/panels have list filters. About half already had a Clear
  button, and several of those existed **only in the mobile filter drawer**
  (Work Orders, Users, Field Trips, Checkout, Invoices, Repair Tickets) —
  desktop had none.
- Several existing mobile clears reset only some fields: Checkout did not
  clear the search box, Invoices and Repair Tickets did not clear search,
  Work Orders reset the department to `''` instead of the user's default
  (`user.permLevels.defaultWorkOrderDepartment`).
- Users' mobile clear fired four separate `setFilters` calls in a row. With
  URL-backed filters (`useFilterParams`) that is a stale-state risk; it is
  now one call.
- Most list pages keep filters in the URL through
  `frontend/src/hooks/useFilterParams.ts`. `setFilters(patch)` already
  accepts a partial patch and drops values equal to their default, so clearing
  is just `setFilters({ ...allDefaults, page: '<first page>' })` — **the hook
  itself was not changed.**
- Pages with debounced search (Checkout, Checked-Out Carts, Email Queue,
  Provisioning audit log) hold a second piece of local state next to the URL
  value; Clear has to reset that too or the query keeps using the old search
  text.
- `@mui/icons-material` was already a dependency, but no icon is used on the
  button — it is a plain text button, matching the existing
  `<Button size="small" variant="text">Clear Filters</Button>` pattern.

## Fix

### 1. New shared component

`frontend/src/components/common/ClearFiltersButton.tsx`:

```tsx
import { Button } from '@mui/material';

interface ClearFiltersButtonProps {
  /** True when any filter differs from its default; the button is hidden otherwise. */
  active: boolean;
  onClear: () => void;
  label?: string;
}

export function ClearFiltersButton({ active, onClear, label = 'Clear Filters' }: ClearFiltersButtonProps) {
  if (!active) return null;
  return (
    <Button size="small" variant="text" onClick={onClear}>
      {label}
    </Button>
  );
}

export default ClearFiltersButton;
```

### 2. Per-page pattern

On each page: compute `filtersActive` (any filter field differs from its
default — page, rows, sort and tab keys are ignored), add a `clearFilters()`
that resets every filter to its default and the page to the first page, and
render the button at the end of the filter row (and inside the mobile filter
drawer where there is one).

### 3. Pages changed

All paths under `frontend/src/pages/`.

**Desktop button added; mobile clear fixed to reset every field**

| File | Notes |
|---|---|
| `WorkOrderListPage.tsx` | Department resets to `user?.permLevels?.defaultWorkOrderDepartment ?? ''`; status back to `open`; also clears priority, location, program, fiscal year, sort. Mobile and desktop share one `clearFilters`. |
| `Users.tsx` | One `setFilters({ search, accountType:'all', location, grade, status:'all', page:'1' })` replaces the four sequential calls. Uses the page's `btn btn-secondary btn-sm` style. |
| `FieldTrip/FieldTripListPage.tsx` | search + status. |
| `DeviceManagement/CheckoutPage.tsx` | Now also clears search, and resets the debounced search state and its timer. |
| `DeviceManagement/InvoicesPage.tsx` | Now also clears search; resets `overdue` to `'0'`. |
| `DeviceManagement/RepairTicketsPage.tsx` | Now also clears search. |

**Button added where there was none**

| File | Notes |
|---|---|
| `DeviceManagement/CheckedOutCartsPage.tsx` | search + status + location; resets debounced search. |
| `Transportation/TransportationUnitsPage.tsx` | `activeOnly` defaults to `'1'`, so "All" status counts as an active filter. New `Grid` cell for the button. |
| `Transportation/MyFuelHistoryPage.tsx` | Active when unit is set or month differs from `getCurrentMonth()`; resets to unit `''` and the current month. |
| `incidents/IncidentsPage.tsx` | Search only; search box and button share a flex row. |
| `RoomManagement.tsx` | Uses the existing `handleFilterChange` URL writer; default `isActive: true`. |
| `admin/AdminEmailQueueTab.tsx` | Clears status, applied search and the typed (not yet submitted) `searchInput`; page back to 0. |
| `admin/ProvisioningPage.tsx` (`AuditLogSection`) | Resets run-type chip, account-type chip, and both search states; page back to 1. |
| `ReportsPage.tsx` | Start date, end date, department. |
| `DeviceManagement/ReportsPage.tsx` | Date range clear on the date row; location clear on the Active Checkouts row, shown only when `canSeeAllLocations` (otherwise the location select is locked). The selected report tab is untouched. |
| `ReferenceDataManagement.tsx` | `CrudTableShell` computes active from `searchValue` / `showInactive`, and calls `onSearchChange('')` / `onShowInactiveChange?.(false)` itself — so **none of the seven tab call sites needed editing** except Rooms, which passes two new optional props (`extraFiltersActive`, `onClearExtraFilters`) for its location/type selects that live outside the shell. |
| `SupervisorManagement.tsx` | Locations tab type filter back to `'ALL'`. |
| `DeviceManagement/IntuneDeviceActionsPage.tsx` | One button beside each of the three text filters (device list, "in Intune only" list, results list); each also resets its own page to 0. The "in Intune only" field was wrapped in a `Stack` to hold the button. |

**Existing button kept, now shown only when a filter is active**

`PurchaseOrders/PurchaseOrderList.tsx` (mobile), `TransportationRequests/TransportationRequestsPage.tsx`
(mobile), `InventoryManagement.tsx` (both layouts), `DisposedEquipment.tsx`
(both layouts, active = any `filters` value non-empty),
`BulkDeleteDisposedPage.tsx` (both layouts, active = `filters.officeLocationId`).

### Deliberately not changed

- `EquipmentSearch.tsx` — already has a Clear on both layouts that resets all
  13 fields and the results; it sits beside Search/Export as an explicit action.
- `RoomAssignments/RoomAssignmentsPage.tsx` — already conditional; location is
  the page's scope, not an optional filter.
- `FieldTrip/FieldTripApprovalPage.tsx` — existing history date-range "Clear".
- Tab-only / single School select pages: DriverLicense, DotPhysicals,
  MvrRecords, InventoryAuditHistory, UnresolvedInventory, UserCheckoutHistory,
  and the wizard step 4 device picker.

### Files changed

- `frontend/src/components/common/ClearFiltersButton.tsx` (new)
- 23 existing files under `frontend/src/pages/` — those listed in the tables
  above, plus `PurchaseOrders/PurchaseOrderList.tsx`,
  `TransportationRequests/TransportationRequestsPage.tsx`,
  `InventoryManagement.tsx`, `DisposedEquipment.tsx`,
  `BulkDeleteDisposedPage.tsx`.

## Noticed, not fixed

- `incidents/IncidentsPage.tsx`: changing the search does not reset `page`.
- `DisposedEquipment.tsx`: changing a filter field does not reset the page.

(The new Clear buttons do reset the page on both.)

## Verification performed

- Full `scripts/preflight.ps1` — backend image build, frontend image build
  (`tsc && vite build`), and the full backend test suite (13 files / 79 tests)
  all passed, exit code 0.
- Not independently verified: any live browser check. Nothing was run in a
  browser, so button visibility, layout (especially the new `Grid` cells in
  Transportation Units / Fuel History and the `Stack` wrappers on the Intune
  page), and the mobile drawers are unconfirmed visually. Needs a manual pass
  after redeploying the frontend: button hidden at defaults, appears when any
  filter is set, resets to defaults and page 1 on click, URL filter params
  disappear.
- The formal Phase 3 review was a self-review by the orchestrating agent; no
  separate reviewer was spawned.

## Local spec/review docs

- `.github/docs/subagent_docs/CLEAR_FILTERS_spec.md`
- `.github/docs/subagent_docs/CLEAR_FILTERS_review.md`

---

## Prompt for Claude — recreate this fix upstream

Paste the block below to a Claude instance working directly in the upstream
repo (this change was made in a local test copy and needs to be reproduced
there):

> This app has many list pages with filters (search boxes, dropdowns, date
> fields, toggles). Add a "Clear Filters" button to every page that has a real
> filter bar, so users can reset those filters in one click. Before changing
> anything, inventory the pages in the frontend yourself — search for
> `useFilterParams`, `MobileFilterBar`, and local `useState` filter objects —
> since the set of pages may differ from what's described here.
>
> **Behavior rules**
>
> 1. The button is shown **only when at least one filter differs from its
>    default**, and hidden otherwise. Ignore page number, rows-per-page, sort,
>    and tab keys when deciding that.
> 2. Clicking it resets **every** filter on that page to **that page's own
>    default** (not blank): e.g. a page whose status defaults to "open" goes
>    back to "open", a page defaulting to the user's department keeps that
>    default, a month filter goes back to the current month, an "active only"
>    toggle goes back on. Also reset the page number to the first page.
> 3. If the page debounces its search (separate local state next to the URL or
>    input value), reset that too and clear any pending debounce timer, or the
>    query will keep using the old search text.
> 4. Where a page has both a mobile filter drawer and a desktop toolbar, both
>    must have the button; the mobile one should also close the drawer. Where
>    an existing Clear button only exists on mobile, add the desktop one. Where
>    an existing Clear resets only some of the fields (commonly it forgets the
>    search box), fix it so it resets all of them.
> 5. If filters live in the URL via a hook like `useFilterParams`, reset them
>    with **one** `setFilters({...defaults, page})` call — not several in a
>    row, which can race on stale URL state. Do not modify the hook.
> 6. Skip pages whose only "filter" is status tabs or a single School/location
>    dropdown, and leave alone any existing Clear that already resets
>    everything and sits deliberately beside other actions (e.g. next to
>    Search/Export on an explicit-search page).
>
> **Implementation**
>
> Create one shared component, e.g.
> `frontend/src/components/common/ClearFiltersButton.tsx`, taking
> `{ active: boolean; onClear: () => void; label?: string }`, returning `null`
> when `!active`, otherwise an MUI `<Button size="small" variant="text">Clear
> Filters</Button>` (match whatever the repo's existing MUI clear buttons look
> like). On older pages that style toolbars with plain CSS classes
> (`btn btn-secondary btn-sm`), keep that styling instead so they match their
> neighbours. For a shared table shell used by many tabs (e.g. a
> `CrudTableShell` with a search box and "show inactive" checkbox), put the
> button inside the shell and have it reset its own props, so individual call
> sites don't need editing; add optional props only for filters held outside
> the shell. If a control is disabled/locked for some users (e.g. a location
> select fixed to the user's own location), don't count it as an active filter
> for them.
>
> Per page: add `filtersActive` and `clearFilters()`, render the button at the
> end of the filter row, keep the diff surgical, and import only what you use.
> Do not touch backend, shared types, or schema; no new dependencies.
>
> While you're in there, note (but do not fix unless asked) any filter whose
> change handler fails to reset the page number — two such cases were found
> in the source repo (an Incidents search box and a Disposed Equipment filter
> bar).
>
> After implementing, run this repo's own build/typecheck and its full
> CI/preflight gate if one is defined, and confirm it passes. Then
> manually check a representative set of pages on desktop and in the mobile
> drawer: button hidden at defaults, appears when any filter is set, click
> restores defaults and page 1, and URL filter params disappear. A compile
> pass does not verify layout, so check the pages where the button was added
> into an existing grid or stack.
