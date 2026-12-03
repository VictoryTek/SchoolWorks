# Feature: Device Management Dashboard revamp — new metrics, real charts, model-grouping bug fix

**Status:** Implemented and verified in this repo (`scripts/preflight.ps1`,
exit code 0 — mobile card-view guard, backend image build, frontend image
build, 12 backend test files / 73 tests). **Three files:**

- `backend/src/services/checkoutReport.service.ts` (~326 lines changed)
- `frontend/src/components/DeviceManagement/DashboardWidgets.tsx` (full rewrite)
- `frontend/src/types/checkoutReport.types.ts` (interface mirror)

**No new route, controller, frontend service method, dependency, Prisma schema
change, or migration.** The `/api/checkout-reports/dashboard` endpoint payload
was extended; the route file and controller were not touched.

This fix is **fully tracked** application code — it lives here only as a session
record, per request.

> Spec and review docs from the workflow that produced this:
> `.github/docs/subagent_docs/DEVICE_DASHBOARD_REVAMP_spec.md`
> `.github/docs/subagent_docs/DEVICE_DASHBOARD_REVAMP_review.md`

---

## Symptom / request

The Device Management Dashboard (`/device-management`, rendered by
`frontend/src/pages/DeviceManagement/index.tsx` → `DashboardWidgets`) was
visually flat and hard to read:

1. **Everything was rendered in the same red.** Every quantitative element —
   the monthly incident tiles, the "Top Damaged Models" chips, the
   "Damage by Grade" bars — used `error.main`. Nothing was ranked by
   importance and severity carried no visual meaning.
2. **"Top Damaged Models" repeated the same model five times.** The screenshot
   showed "Lenovo 82VL — 1" five times in a row.
3. **The monthly trend used raw `MM` labels** (`08`, `09`) and only emitted
   months that actually had incidents, so it had no stable shape.
4. **Under-used data.** Nothing about invoice collection, damage-type mix,
   severity mix, repair turnaround, or checkout activity was surfaced, even
   though all of it is already in the schema.

## Root cause

### The "Top Damaged Models" repetition is a real backend bug

`getDashboard()` step 6 was:

```ts
prisma.damageIncident.groupBy({
  by: ['equipmentId'],
  _count: { id: true },
  where: equipmentLocationFilter,
  orderBy: { _count: { id: 'desc' } },
  take: 5,
})
```

then a follow-up `equipment.findMany` mapped each `equipmentId` group to that
device's model name. Grouping is **per device**, but the label maps to the
**model** — so five different Lenovo 82VL laptops with one incident each render
as five identical "Lenovo 82VL — 1" rows. The widget title said "Models"; the
query aggregated devices.

Secondary: `topDamagedModels` was **all-time** while every other widget is
academic-year scoped — inconsistent, and drifts further from the rest of the
page each year.

### The rest is presentation

The widget file had two fully divergent mobile/desktop branches, hand-rolled
`<Box>` bars, and no charting library — even though `@mui/x-charts` v9.9.0 is
already installed and already used in `frontend/src/pages/ReportsPage.tsx`.

## Fix

### Backend — `checkoutReport.service.ts`

**`DashboardData` interface extended** with:
`openIncidentsCount`, `incidentsAwaitingInvoice`, `outstandingInvoiceCount`,
`overdueInvoiceCount`, `recentReturnsCount`, `avgRepairTurnaroundDays`
(`number | null`), `damageByType[]`, `damageBySeverity[]`, `checkoutActivity[]`,
`invoiceRecovery {billed, collected, outstanding, waived}`. `topDamagedModels`
rows gained `deviceCount`. `ZERO_DASHBOARD_DATA` gained matching empty values.

**Duplicated academic-year-start math extracted** into a module helper
`academicYearStart(now?)` (was inline in both `getDashboard` and
`getDamageByGrade`). Added `monthKey()`, `weekStart()`, `localDateKey()`
helpers and `OUTSTANDING_INVOICE_STATUSES` / `ACTIVITY_WEEKS` constants.

**`getDashboard()` rewritten.** The `Promise.all` went from 7 parallel queries
+ 1 sequential `equipment.findMany` follow-up to 15 parallel queries and no
follow-up:

- Queries 1–3, 5 (active checkouts, in-repair count, in-repair avg-days,
  outstanding invoice total) and the scope-name lookup are unchanged.
- **One consolidated academic-year `damageIncident.findMany`** with a narrow
  `select` (`reportedAt`, `damageType`, `severity`, `equipmentId`, and
  `equipment.{modelId, models.name, brands.name}`) now feeds four widgets:
  the monthly trend, damage-by-type, damage-by-severity, and top-damaged-models.
  This **replaces** the old separate trend `findMany`, the `groupBy`, and the
  unbounded `equipment.findMany` `include`.
- New: `damageIncident.count` for open incidents (`status in
  ['reported','in_repair']`) and awaiting-invoice (`status = 'reported'`);
  `damageInvoice.count` for outstanding-invoice count and overdue count
  (`dueDate < now`, `status in ['sent','collections']`);
  `deviceAssignment.count` for 30-day returns;
  `damageInvoice.findMany` (AY `createdAt`) for the recovery breakdown;
  `repairTicket.findMany` (AY `returnedAt`) for turnaround;
  two `deviceAssignment.findMany` (trailing 8 weeks) for checkout activity.
- **Every new query composes the existing `DashboardScope`** via
  `equipmentLocationFilter` / `invoiceLocationFilter` / `assignmentLocationFilter`.
  No new authorization surface; the route gate is unchanged.

**`damageIncidentsThisYear` is now zero-filled** across all 12 academic-year
months (`monthKey` seeded Aug→Jul, then incremented) so the trend chart keeps
12 buckets year-round.

**Top damaged models grouped by model.** Keyed on `equipment.modelId` (falling
back to `brand|model` name pair when `modelId` is null), tracking a `Set` of
distinct `equipmentId`s per bucket → `deviceCount`. Incidents with **no
`equipment`** (the wizard allows user-only incidents, e.g. missing charger) are
skipped for this panel only — they still count toward type/severity mixes.

### Frontend types — `checkoutReport.types.ts`

`DashboardData` mirrored exactly (this file already hand-duplicates the backend
interface; that convention was kept rather than migrating to
`@mgspe/shared-types`).

### Frontend widgets — `DashboardWidgets.tsx` (full rewrite)

- Two divergent mobile/desktop branches collapsed to **one set of widget
  components** with a layout-only responsive switch (`useIsMobile()` now only
  picks chart heights and Grid column counts). MUI Grid v7 `size={{...}}`.
- **Charts via `@mui/x-charts` v9** (`BarChart`, `PieChart`), matching the
  `ReportsPage.tsx` pattern.
- **Row 1 — KPI strip:** four `StatCard`s, each with an `@mui/icons-material`
  glyph in a tinted disc, a per-tile accent colour (`primary` / `warning` /
  `statusInProgress` / `error`), and a sub-line carrying a second fact
  (30-day returns; avg days + turnaround; awaiting-invoice count; invoice
  count + past-due count).
- **Row 2:** monthly trend `BarChart` (band x-axis, 12 months, `Aug`…`Jul`
  labels, `borderRadius`, series-level `barLabel` on non-zero bars, `hideLegend`)
  + damage-by-type donut `PieChart` (`innerRadius`, `paddingAngle`,
  `cornerRadius`, `highlightScope`).
- **Row 3:** Top Damaged Models (ranked bars, `across N devices` caption) +
  Damage by Grade (ranked by volume, tone steps down by rank) + Severity Mix
  (segmented bar + legend).
- **Row 4:** Checkout Activity (grouped `BarChart`, checked-out vs returned,
  8 weeks) + Invoice Recovery (headline collection-rate %, segmented bar,
  three dollar figures).
- **All colours from theme palette tokens only** (`primary`, `warning`,
  `error`, `statusOpen`, `statusInProgress`, `statusLongTerm`, `priorityLow/
  Medium/High/Urgent`, `statusOnHold`) — `frontend/src/theme/theme.ts` defines
  these for both light and dark schemes, so no hard-coded hex. Verified: no `#`
  literals in the widget file.
- `ScopeBanner` unchanged. Per-widget empty states.

## Bugs caught during self-review (all fixed before preflight)

1. **`barLabel` was placed as a `BarChart` prop.** MUI X Charts **v9** moved it
   onto the bar **series** object (`series: [{ ..., barLabel: (item) => ... }]`).
   The frontend `tsc` build caught it (`TS2322: Property 'barLabel' does not
   exist`). Verified against
   `https://mui.com/x/api/charts/bar-series/` and the v8→v9 migration notes.
2. **Week bucket keys built with `toISOString().slice(0,10)`** on local-midnight
   `Date`s. `toISOString` converts to UTC first, so under a positive UTC offset
   local Monday 00:00 serialises as the previous Sunday — bucket keys and lookup
   keys disagree and rows silently drop from the chart. Fixed with a
   `localDateKey()` helper that formats local Y-M-D directly.
3. **Device-less incidents polluting Top Damaged Models.** `equipmentId` is
   nullable; user-only incidents fell through `?? 'Unknown'` into a shared
   bucket that could outrank real models in a five-row panel. Fixed by skipping
   `!inc.equipment` when building model buckets (type/severity mixes still
   count them).

## Behaviour change to call out on redeploy

**`topDamagedModels` is now academic-year scoped** (was all-time). Counts will
look lower than before. This is deliberate — it matches every other widget.

## Verification

- `docker compose -f docker-compose.dev.yml build backend` — PASS
- `docker compose -f docker-compose.dev.yml build frontend` — PASS
- `scripts/preflight.ps1` — exit code 0 (mobile card-view guard + both image
  builds + 12 backend test files / 73 tests)
- **No live browser render was performed.** The build confirms compilation and
  types, not the visual layout — worth a manual pass after redeploy.

---

## Prompt to recreate this on upstream

> The Device Management Dashboard (`frontend/src/pages/DeviceManagement/index.tsx`
> → `frontend/src/components/DeviceManagement/DashboardWidgets.tsx`, backed by
> `GET /api/checkout-reports/dashboard` in
> `backend/src/services/checkoutReport.service.ts` `getDashboard()`) is visually
> flat — every metric is rendered in the same red, and the "Top Damaged Models"
> panel shows the same model repeated up to five times. Revamp it. Do this
> through the repo's standard phased workflow (spec → implement → review →
> preflight); do not skip the review or preflight phases.
>
> **Fix the backend "Top Damaged Models" bug first — it is a real defect.**
> `getDashboard()` groups damage incidents by `equipmentId` (per device) then
> labels each group with that device's model name, so five different laptops of
> the same model become five identical one-incident rows. Change it to group by
> the **model** — key on `equipment.modelId`, falling back to a
> `brand|model` name pair when `modelId` is null. Track the set of distinct
> `equipmentId`s per model bucket and return that as a `deviceCount` field on
> each row. **Skip incidents with no `equipment`** (the incident wizard allows
> user-only incidents, e.g. a missing charger) when building the model panel —
> they would otherwise pool into a meaningless "Unknown" row that can outrank
> real models. Also scope this panel to the **current academic year**
> (Aug 1 → Jul 31) for consistency with every other widget on the page; it is
> currently all-time. State in your summary that this scope change will make
> counts look lower after deploy.
>
> **Consolidate the incident queries.** `getDashboard()` currently runs a
> separate `findMany` for the monthly trend, a `groupBy` for top models, and a
> follow-up unbounded `equipment.findMany` with a full `include`. Replace all
> three with **one** academic-year `damageIncident.findMany` using a narrow
> `select` (`reportedAt`, `damageType`, `severity`, `equipmentId`, and
> `equipment.{modelId, models.name, brands.name}`) and derive the trend,
> damage-by-type, damage-by-severity, and top-models in memory from that one
> read. Extract the academic-year-start calculation (duplicated in
> `getDashboard` and `getDamageByGrade`) into a single module helper.
>
> **Zero-fill the monthly trend** across all 12 academic-year months so the
> chart keeps a stable 12-bucket shape instead of only emitting months that had
> incidents.
>
> **Add these fields to the `DashboardData` interface (backend service AND the
> hand-mirrored copy in `frontend/src/types/checkoutReport.types.ts`), plus
> matching empties in `ZERO_DASHBOARD_DATA`:**
> `openIncidentsCount` (incidents with `status in ['reported','in_repair']`),
> `incidentsAwaitingInvoice` (`status = 'reported'`),
> `outstandingInvoiceCount` and `overdueInvoiceCount`
> (`dueDate < now` and `status in ['sent','collections']`) from `damageInvoice`,
> `recentReturnsCount` (device assignments returned in the last 30 days),
> `avgRepairTurnaroundDays` (`number | null` — mean days
> `sentForRepairAt → returnedAt` for repairs completed this academic year, null
> when none),
> `damageByType` / `damageBySeverity` (`{type|severity, count}[]`, from the
> consolidated incident read),
> `checkoutActivity` (`{weekStart, checkedOut, returned}[]` — device assignments
> bucketed by week over the trailing 8 weeks),
> `invoiceRecovery` (`{billed, collected, outstanding, waived}` decimal strings
> — invoices raised this academic year, split by status: paid→collected,
> waived→waived, draft/sent/collections→outstanding).
> **Every new query must compose the existing `DashboardScope`** (the
> `equipmentLocationFilter` / invoice / assignment location filters already in
> the function) — do not add a new route, controller, frontend service method,
> or authorization path. No Prisma schema change, no migration, no new
> dependency.
>
> **When bucketing dates by week in the backend, do NOT use
> `date.toISOString().slice(0,10)` for the bucket key** — that converts to UTC
> first and shifts a local-midnight week boundary onto the previous day under a
> positive UTC offset, so bucket keys and lookup keys disagree and rows silently
> drop. Format the local year-month-day directly in a small helper.
>
> **Rewrite `DashboardWidgets.tsx`.** Collapse the two divergent
> mobile/desktop branches into one set of widget components with a layout-only
> responsive switch (chart heights + Grid columns). Use `@mui/x-charts` (already
> installed, already used in `frontend/src/pages/ReportsPage.tsx` — copy that
> pattern) for a `BarChart` monthly trend (band x-axis, real month-name labels
> like "Aug", `borderRadius`, `hideLegend`), a `PieChart` donut for damage-by-
> type (`innerRadius`, `paddingAngle`, `cornerRadius`, `highlightScope`), and a
> grouped `BarChart` for checkout activity. Render severity mix and invoice
> recovery as segmented horizontal bars with legends. Render Top Damaged Models
> and Damage by Grade as ranked bars where the tone steps down by rank.
> Lay it out as: a 4-tile KPI strip (Active Checkouts / In Repair / Open
> Incidents / Outstanding Balance, each with an `@mui/icons-material` glyph, a
> distinct accent colour, and a sub-line carrying a second fact), then the trend
> + type donut, then the three "where is the damage" panels, then checkout
> activity + invoice recovery. **All colours must come from theme palette
> tokens** (`primary`, `warning`, `error`, `statusOpen`, `statusInProgress`,
> `statusLongTerm`, `priorityLow/Medium/High/Urgent`, `statusOnHold`) — the
> theme defines these for both light and dark; no hard-coded hex anywhere in the
> file. Keep `ScopeBanner` and the per-widget empty states.
>
> **Important — `@mui/x-charts` v9 API:** `barLabel` is a property on the bar
> **series** object (`series: [{ dataKey, barLabel: (item) => item.value ? ... : null }]`),
> **not** a prop on `<BarChart>`. Placing it on the chart is a v8 pattern and
> will fail the TypeScript build in v9.
>
> Don't touch `frontend/src/pages/DeviceManagement/index.tsx` (no new queries
> needed), the route file, or the controller. After implementing, run the repo's
> full preflight/CI gate (`scripts/preflight.ps1` — Docker image builds + tests)
> and confirm exit code 0. State in your summary that no live browser render was
> performed — the build confirms compilation and types, not visual layout, which
> is worth a manual pass after redeploy.
>
> Windows/PowerShell note: do not pipe a preflight or build script through
> `2>&1` in Windows PowerShell 5.1 — it wraps native stderr in a
> NativeCommandError and reports a false non-zero exit code even on success.
