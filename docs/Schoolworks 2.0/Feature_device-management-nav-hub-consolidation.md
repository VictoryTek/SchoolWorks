# Change: Device Management nav — 16 sidebar rows consolidated into 4 tabbed hubs

Not a bug fix. This is a navigation restructure of the Device Management sidebar
section, done in this session.

## Problem

`NAV_SECTIONS` in `frontend/src/components/layout/AppLayout.tsx` declared the
`Device Management` section as a **flat list of 16 items** (dashboard + 15
destinations):

```
DM Dashboard · Checkouts · Quick Check · Room Check Out · Bulk Checkout ·
Bulk Check-In · Cart Assignment · Checked-Out Carts · Incidents ·
Repair Tickets · Invoices · Component Prices · DM Reports ·
Barcode Generator · Intune Actions · Year Rollover
```

`NavSection`/`NavItem` have no nested-children support, so every destination
costs one sidebar row. This was the longest section in the app and forced
scrolling on mobile. Worse, several rows are variations on **one task** (five
different ways to check a device out or in) or **one lifecycle** (incident →
repair ticket → invoice), so the flat list gave no signal about which row to
pick.

User constraint: every page stays reachable. This is regrouping, not removal.

## Change

15 non-dashboard destinations grouped into **4 tabbed hub pages** driven by one
shared shell. Sidebar goes **16 rows → 5**.

| Hub | Path | Tabs (slug) |
|---|---|---|
| Checkouts | `/device-management/checkouts` | Individual (`individual`) · Quick Check (`quick-check`) · Bulk Checkout (`bulk-out`) · Bulk Check-In (`bulk-in`) · Room Check Out (`room`) |
| Carts | `/device-management/carts` | Checked-Out Carts (`checked-out`) · Assign Cart (`assign`) |
| Repairs & Billing | `/device-management/repairs` | Incidents (`incidents`) · Repair Tickets (`tickets`) · Invoices (`invoices`) · Component Prices (`prices`) |
| Tools & Reports | `/device-management/tools` | Reports (`reports`) · Barcode Generator (`barcodes`) · Intune Actions (`intune`) · Year Rollover (`rollover`) |

Resulting sidebar: **DM Dashboard · Checkouts · Carts · Repairs & Billing ·
Tools & Reports**.

### 1. `frontend/src/components/device-management/DmTabHub.tsx` — NEW

One shared shell, driven by a config array. Follows the `?tab=<slug>` pattern
already used by `frontend/src/pages/ReferenceDataManagement.tsx` (native
`<select>` on mobile, scrollable MUI `Tabs` on desktop).

```ts
export interface DmHubTab {
  /** ?tab= value — this is the deep-link contract, do not rename casually. */
  slug: string;
  label: string;
  /** Rendered only while this tab is active. */
  element: ReactNode;
  /** False hides the tab entirely for users without the permission. */
  visible: boolean;
}
```

Three behaviours that matter:

- **Filters to visible tabs before indexing.** A user who cannot see `prices`
  can never hold an index that resolves to it.
- **Renders only the active tab's element.** A hub costs exactly what the single
  page it shows used to cost — no page mounts or fires its queries until
  selected. No preloading.
- **Normalizes the URL.** Absent or unauthorized `?tab=` falls back to the first
  visible tab and rewrites with `replace: true`.

```tsx
  // A hub is reachable by any signed-in user; permission decides which tabs it
  // holds. If it holds none, the user has no business here — send them home
  // rather than showing an empty shell. (Backend authorization is unchanged and
  // remains the real gate.)
  if (visibleTabs.length === 0) return <Navigate to="/dashboard" replace />;
```

### 2. `frontend/src/pages/DeviceManagement/hubs/` — NEW (4 files)

`CheckoutsHubPage.tsx`, `CartsHubPage.tsx`, `RepairsHubPage.tsx`,
`ToolsHubPage.tsx`. Each reads its gates from `authStore` selectors and reuses
the **existing page components verbatim** as tab bodies:

```tsx
  const tabs: DmHubTab[] = [
    { slug: 'individual',  label: 'Individual',    element: <CheckoutPage />,       visible: canAccessDm },
    { slug: 'quick-check', label: 'Quick Check',   element: <QuickCheckPage />,     visible: canAccessDm },
    { slug: 'bulk-out',    label: 'Bulk Checkout', element: <BulkCheckoutPage />,   visible: canAccessDm },
    { slug: 'bulk-in',     label: 'Bulk Check-In', element: <BulkCheckinPage />,    visible: canAccessDm },
    { slug: 'room',        label: 'Room Check Out',element: <RoomCheckoutPage />,   visible: hasTechAccess },
  ];

  return <DmTabHub title="Checkouts" tabs={tabs} />;
```

**Zero edits to the 15 page components themselves.**

### 3. `frontend/src/App.tsx`

Four hub routes replace the individual page routes. All detail routes are kept
(`/device-management/devices/:id`, `/checkouts/scan`,
`/checkouts/users/:userId/history`, `/repair-tickets/:id`, `/invoices/:id`,
`/incidents/new`, `/incidents/:id`).

Hub routes carry **no permission prop** — see Decisions below:

```tsx
        <Route
          path="/device-management/checkouts"
          element={
            <ProtectedRoute>
              <AppLayout>
                <CheckoutsHubPage />
              </AppLayout>
            </ProtectedRoute>
          }
        />
```

13 retired paths become redirects, so bookmarks, PWA shortcuts, emailed links,
and in-app `navigate()` calls keep working with **no call-site edits**:

```tsx
        <Route path="/device-management/quick-check" element={<Navigate to="/device-management/checkouts?tab=quick-check" replace />} />
        <Route path="/device-management/room-checkout" element={<Navigate to="/device-management/checkouts?tab=room" replace />} />
        <Route path="/device-management/checkouts/bulk" element={<Navigate to="/device-management/checkouts?tab=bulk-out" replace />} />
        <Route path="/device-management/checkouts/bulk-checkin" element={<Navigate to="/device-management/checkouts?tab=bulk-in" replace />} />
        <Route path="/device-management/carts/assign" element={<Navigate to="/device-management/carts?tab=assign" replace />} />
        <Route path="/incidents" element={<Navigate to="/device-management/repairs?tab=incidents" replace />} />
        <Route path="/device-management/repair-tickets" element={<Navigate to="/device-management/repairs?tab=tickets" replace />} />
        <Route path="/device-management/invoices" element={<Navigate to="/device-management/repairs?tab=invoices" replace />} />
        <Route path="/device-management/component-prices" element={<Navigate to="/device-management/repairs?tab=prices" replace />} />
        <Route path="/device-management/reports" element={<Navigate to="/device-management/tools?tab=reports" replace />} />
        <Route path="/device-management/barcode-pdf" element={<Navigate to="/device-management/tools?tab=barcodes" replace />} />
        <Route path="/device-management/intune-actions" element={<Navigate to="/device-management/tools?tab=intune" replace />} />
        <Route path="/device-management/rollover" element={<Navigate to="/device-management/tools?tab=rollover" replace />} />
```

`/device-management/checkouts` and `/device-management/carts` are **reused** as
hub roots (they already pointed at the page that became the default tab), so
those two need no redirect. Imports for the 15 now-orphaned page components were
removed and replaced with the four hub imports.

### 4. `frontend/src/components/layout/AppLayout.tsx`

```diff
       { label: 'DM Dashboard',   icon: '📱', path: '/device-management',               requireDashboardAccess: true },
-      { label: 'Checkouts',      icon: '📤', path: '/device-management/checkouts',      requireDeviceManagement: true },
-      { label: 'Quick Check',    icon: '⚡', path: '/device-management/quick-check',    requireDeviceManagement: true },
-      ... 13 more rows ...
-      { label: 'Year Rollover',  icon: '🔄', path: '/device-management/rollover',       adminOnly: true },
+      { label: 'Checkouts',         icon: '📤', path: '/device-management/checkouts',   requireDeviceManagementOrTech: true },
+      { label: 'Carts',             icon: '🛒', path: '/device-management/carts',       requireDeviceManagement: true },
+      { label: 'Repairs & Billing', icon: '🛠️', path: '/device-management/repairs',     requireDeviceManagement: true },
+      { label: 'Tools & Reports',   icon: '🧰', path: '/device-management/tools',       requireDeviceManagement: true },
```

Plus a new `NavItem` gate:

```diff
   requireDeviceManagementElevated?: boolean;
+  /** Visible with EITHER Device Management access or Tech access — used by hub
+   *  items whose tabs span both groups (Checkouts holds Room Check Out). */
+  requireDeviceManagementOrTech?: boolean;
   requireDashboardAccess?: boolean;
```

```diff
     (!item.requireDeviceManagementElevated || canAccessDeviceManagementElevated) &&
+    (!item.requireDeviceManagementOrTech || canAccessDeviceManagement || hasTechAccess) &&
```

No backend, Prisma schema, migration, or dependency changes.

## Decisions worth knowing

**Hub routes are gated per tab, not per route.** `requireTech`
(`TECHNOLOGY >= 2`) and `requireDeviceManagement` (`user.canAccessDeviceManagement`,
an Entra allowlist) are **disjoint groups, not nested tiers**. The Checkouts hub
holds Room Check Out (`requireTech`) alongside four `requireDeviceManagement`
tabs, so no single route-level gate is correct — `requireDeviceManagement` would
lock out a tech-only user who could previously reach Room Check Out. Permission
moved into `DmTabHub`, which hides unusable tabs and redirects to `/dashboard`
when that leaves zero. **Backend authorization is untouched and remains the real
gate**; per project convention frontend checks are display-only.

The sidebar needed the same either/or logic, hence the new
`requireDeviceManagementOrTech` flag — `NavItem` gates are AND-only.

## Known follow-ups (deliberately not done)

1. **Duplicated page chrome.** Each embedded page still renders its own title and
   `useGoBack` back button under the tab bar. Suppressing it needs an
   `embedded?: boolean` prop threaded through 13 page files; deferred so this
   pass stays a pure navigation change with no risk to page behaviour.
2. **Sidebar highlight on DM detail routes.** `findMatchingNavItem` is
   longest-prefix, so `/device-management/repair-tickets/:id` now matches *DM
   Dashboard* rather than a Repair Tickets row. Pre-existing behaviour for
   `/device-management/devices/:id`; now extends to ticket and invoice details.

## Verification

Both commands are what `scripts/preflight.ps1` runs, in order:

```
$ docker compose -f docker-compose.dev.yml build frontend
✓ built in 453ms
PWA v1.3.0 — precache 6 entries (2612.78 KiB)
Image schoolworks-frontend Built                       → exit 0

$ docker compose -f docker-compose.dev.yml build backend
Image schoolworks-backend Built                        → exit 0
```

The frontend image build runs `tsc` before `vite build`, so the route rewrite,
import swap, and all five new components type-check clean.

Not verified by the build, and worth clicking through manually: each of the 13
redirects actually resolving to the right hub and tab.

## Files

```
frontend/src/components/device-management/DmTabHub.tsx              (new)
frontend/src/pages/DeviceManagement/hubs/CheckoutsHubPage.tsx       (new)
frontend/src/pages/DeviceManagement/hubs/CartsHubPage.tsx           (new)
frontend/src/pages/DeviceManagement/hubs/RepairsHubPage.tsx         (new)
frontend/src/pages/DeviceManagement/hubs/ToolsHubPage.tsx           (new)
frontend/src/App.tsx                                                (modified)
frontend/src/components/layout/AppLayout.tsx                        (modified)
.github/docs/subagent_docs/DM_NAV_CONSOLIDATION_spec.md             (new)
.github/docs/subagent_docs/DM_NAV_CONSOLIDATION_review.md           (new)
```

---

## Prompt for Claude — recreate this change upstream

Paste the block below to a Claude instance working directly in the upstream
Tech-V2 repo (this change was made in a local test copy and needs to be
reproduced there):

> The Device Management section of the app's sidebar navigation has grown to 16
> flat rows — a dashboard plus 15 destinations — which is the longest section in
> the app and forces scrolling on mobile. Consolidate the 15 non-dashboard
> destinations into **4 tabbed hub pages** so the section shows 5 rows. Every
> page must remain reachable: this is regrouping, not removal.
>
> Start by locating the nav definition (search for a `NAV_SECTIONS`-style array
> or the string `Device Management` in the app layout / sidebar component;
> confirm the actual path in this repo rather than assuming — it was at
> `frontend/src/components/layout/AppLayout.tsx` in the repo this was developed
> in) and the router file that declares the corresponding routes (was
> `frontend/src/App.tsx`). Read both before editing, and take the actual current
> item list and paths from the repo — do not assume the list below matches
> exactly.
>
> Group them as follows, by task rather than by page:
>
> - **Checkouts** at the existing individual-checkouts path — tabs: Individual,
>   Quick Check, Bulk Checkout, Bulk Check-In, Room Check Out. (Every "move a
>   device to or from a person" flow.)
> - **Carts** at the existing checked-out-carts path — tabs: Checked-Out Carts,
>   Assign Cart.
> - **Repairs & Billing** at a new path — tabs: Incidents, Repair Tickets,
>   Invoices, Component Prices. (The damage lifecycle, in the order it happens,
>   plus the price list invoices are computed from.)
> - **Tools & Reports** at a new path — tabs: Reports, Barcode Generator, Intune
>   Actions, Year Rollover. (Periodic and administrative utilities, not
>   day-to-day work.)
>
> Reuse the two hub roots that already exist as page paths rather than inventing
> new ones for them, so two of the four hubs need no redirect.
>
> **Build one shared hub shell component**, not four bespoke tabbed pages. Drive
> it from a config array where each entry has a URL slug, a label, the element to
> render, and a boolean visibility flag. Check whether this repo already has a
> tabbed page that syncs its active tab to the URL — it very likely does (look
> for `useSearchParams` with a `?tab=` param, e.g. a reference-data or admin
> settings page) — and copy that existing pattern including its mobile fallback
> (a native `<select>` rather than tabs on narrow viewports) rather than
> inventing a new convention.
>
> Three behaviours the shell must have:
>
> 1. **Filter to visible tabs before indexing into the array.** If you index the
>    full array and then hide entries, a user without permission for a tab can
>    still land on it via a crafted or stale `?tab=` value. Filter first, index
>    second.
> 2. **Render only the active tab's element.** These pages fire real queries on
>    mount; rendering all tabs eagerly would turn one page load into four or five
>    and is a genuine performance regression versus the current behaviour.
> 3. **Normalize the URL** when it names no tab or a tab this user cannot see —
>    fall back to the first visible tab and rewrite the URL with `replace: true`
>    so it always reflects what's on screen.
>
> **Do not modify the 15 existing page components.** Import and reuse them
> verbatim as tab bodies. They will each still render their own title and back
> button under the tab bar — that's redundant chrome, but suppressing it means
> threading an `embedded` prop through 13 files, which turns a navigation change
> into a risky wide diff. Leave it; note it as a follow-up.
>
> **Critical — do not put a permission gate on the hub routes without checking
> the gates first.** In this app the checkout-family pages use two *disjoint*
> permission groups, not nested tiers: most use a Device Management allowlist
> flag, but Room Check Out uses a Technology permission level. A user can hold
> one without the other. Putting the Device Management gate on the Checkouts hub
> route would silently lock a tech-only user out of a page they can reach today.
> Verify how the relevant gates actually relate in this repo (read the auth store
> selectors and the route guard component), and if they are disjoint, move
> permission into the per-tab visibility flags and leave the hub route with only
> the plain signed-in guard. Have the shell redirect to the dashboard when a user
> has zero visible tabs, so no one sees an empty shell. Backend authorization
> must not change — frontend checks here are display-only convenience, and the
> backend remains the real gate.
>
> The sidebar needs the same treatment: if this repo's nav item gates are
> AND-only booleans, the consolidated Checkouts row needs an either/or gate.
> Prefer adding one narrow, well-named optional flag for that specific case over
> building a general predicate system — a single hub needs it.
>
> **Add a redirect for every path you retire.** Do not simply delete the old
> routes. Each retired path should become a redirect to its new hub plus tab
> query param, using whatever redirect element this repo's router already uses
> for retired paths (check for an existing precedent — this repo already had one
> redirecting a retired path to a `?tab=` destination). This is what keeps
> bookmarks, installed-PWA shortcuts, emailed links, and every existing in-app
> programmatic navigation call working without editing a single call site. Be
> careful with any path that is also the prefix of a detail route: redirect the
> exact list path only, and confirm the detail routes (`/…/new`, `/…/:id`, scan
> and history sub-routes) are still declared and still resolve.
>
> Finally, remove the imports your change orphans in the router file, but do not
> touch unrelated dead code.
>
> Verify with whatever build/typecheck command this repo defines — it runs
> TypeScript before bundling, which will catch the route rewrite and import swap.
> The build cannot verify the redirects, so state plainly that each retired path
> should be clicked through manually. Follow this repo's own contribution
> workflow (spec → implement → review → build validation → commit message) if one
> is defined in its root `CLAUDE.md` or equivalent; otherwise implement directly
> and confirm the build passes before considering the work complete.
