# Schoolworks 2.0 reports page revamp proposal

**Status:** Proposed. Application changes are not implemented.
**Date:** November 11, 2026
**Primary page:** `frontend/src/pages/ReportsPage.tsx`

The reports page should help district leadership answer three questions: What needs attention? Are we improving? Which schools or departments need support? Build a concise overview with trends and actionable details, supported by focused work order and device incident reports.

## Current experience

The page has six summary cards followed by twelve vertically stacked chart and table sections. It supports start date, end date, and department filters, with CSV downloads for the two school summary tables. Most charts show category totals; there is no activity timeline, period comparison, school filter, or navigation from a metric to its underlying records.

The existing overview endpoint already supplies school breakdowns, assignee workloads, resolution times, severity distributions, repeat incident devices, and a generation timestamp. These provide a useful foundation for the redesign.

## Recommended experience

### A concise overview with focused tabs

Use three initial tabs: **Overview**, **Work Orders**, and **Device Incidents**. Keep the overview small enough to scan quickly. Put detailed breakdowns in the relevant tab and retain links to existing specialized reports.

| Overview area | Content | Purpose |
| --- | --- | --- |
| Header | Reports, last updated time, refresh, export | Establish scope and freshness |
| Filter bar | Date preset, custom dates, school, department, comparison | Make the report reusable |
| Summary cards | Active backlog, closed in period, aged backlog, median resolution | Show operational health |
| Activity trend | Work orders opened versus closed by week | Show whether incoming work exceeds completions |
| Needs attention | Old urgent work, unassigned tickets, schools with aged backlog | Direct follow-up |
| School comparison | Open, aged, closed, resolution time, change | Locate pressure across the district |

Use a two-column chart layout on desktop, a single column on phones, and the existing responsive table/card components for details. Use theme colors consistently, reserve warning colors for attention items, and pair every color indicator with text. Keep metric definitions accessible by keyboard and touch.

### Cards that explain change

Add context beneath each headline: its time scope, comparison period, and a link to details. For example, a resolution card can show the median duration, the number of completed tickets, and the change from the preceding period. A backlog card should explicitly say that it represents the current queue.

Show the average alongside the median in the detailed report so a few long-running tickets do not obscure typical turnaround. When the prior period has no records, display an unavailable comparison instead of an infinite percentage. Historical backlog comparisons require reliable status history or snapshots; do not infer them from current ticket status.

### Filters that match school operations

- Offer This month, Last 30 days, This school year, and Custom presets. Derive school-year boundaries from the application's established calendar convention.
- Add school/location filtering to the reporting API and apply it before aggregation.
- Offer assignee, priority, category, and status filters in the Work Orders tab.
- Label department as a work-order filter unless an explicit device incident mapping is introduced.
- Preserve the tab and filters in the URL so bookmarks and links reopen the same view.
- Distinguish an equal-length previous-period comparison from the same period last school year. Label partial periods clearly.

### Trends and actionable details

For work orders, prioritize weekly opened-versus-closed activity, current backlog age bands, and turnaround by category. Replace the prominent Closed Ticket Age chart with **Current Backlog Age**; move time since closure to a secondary report if it is still useful.

For devices, show incident trends, severity mix, schools with repeat incidents, and repeat incident equipment. Make school rows, asset tags, and chart segments open the matching detail view. Include a visible View records action for keyboard and mobile users.

Prefer an authorized detail table within Reports when the reader lacks access to the operational module. The existing Reports route intentionally allows district leaders to see incident aggregates without full Device Management access; a drill-down must respect that boundary.

### School comparisons with meaningful context

Allow sorting by backlog, aged tickets, turnaround, and incident volume. Add a compact visual indicator beside each number and show the underlying record count for time-based metrics.

Later, add incidents per 100 assigned devices when a reliable, period-appropriate device denominator is available. Show that denominator and how it was calculated. Raw totals alone should not be presented as school performance rankings because school sizes and workloads differ.

### Reports people can reuse

Start with consistent CSV exports for each detail table and a printable district summary. Include the selected dates, school, department applicability, generation time, and metric definitions. Export numeric hours and currency amounts in stable columns rather than mixing formatted hours and days in a single numeric column.

Later, add saved report presets such as Monthly district overview, Maintenance backlog, and School device incidents. Scheduled delivery can follow once recipients, access checks, and delivery behavior are defined. Reuse existing device reports for invoice aging and repair costs rather than introducing competing calculations in the overview.

## Data issues to address with the redesign

These findings come from the current page and `backend/src/services/reports.service.ts`.

| Finding | Why it matters | Proposed correction |
| --- | --- | --- |
| End dates become midnight UTC through `new Date(endDate).toISOString()`, and the backend uses `lte`. | The selected final day is not included in full. | Define the district reporting timezone and query from the start date through an exclusive start of the day after the end date. Validate that start is not after end. |
| Most work order aggregates filter on `createdAt`. | Closed Work Orders means currently closed tickets created in the range, not tickets closed during the range. | Define event-based measures separately: opened by creation date, completed by completion date, current backlog as of now. Label any creation-cohort report explicitly. |
| The overdue query replaces `ticketWhere.createdAt` with the age threshold. | Its date scope differs from neighboring cards. | Make aged backlog explicitly current-state, or intersect the requested range when a creation-cohort report is intended. |
| The overall open count excludes `LONG_TERM`, but the school table counts every non-closed status as open. The chart omits both `ON_HOLD` and `LONG_TERM`. | Cards, charts, and school totals can disagree. | Define Active, On hold, Long term, and Closed consistently; document which statuses contribute to backlog and workload. |
| Department filters affect work orders but not device incidents. | A page-wide filter appears broader than it is. | Scope the filter visibly to work orders or establish a supported cross-module rule. |
| Closed Ticket Age measures time since closure. | Readers could mistake it for time taken to resolve a ticket. | Rename it Time since closure if retained; use a separate resolution-duration distribution. |
| Missing incident estimated costs are converted to zero. | Average cost conflates unknown estimates with actual zero-cost incidents. | Label the measure Estimated incident cost and show known-cost coverage; calculate averages over known values. |
| The resolution chart helper turns missing averages into zero. | Missing observations can look like instantaneous resolution. | Preserve missing values and show No completed records. |

Define the meaning of resolution timestamps centrally, including legacy `resolvedAt` values and `closedAt` fallback. Any future reopened-ticket analysis needs explicit lifecycle rules.

## Delivery priorities

| Stage | Deliverables | Data work |
| --- | --- | --- |
| 1 | Correct definitions and filters; add tabs, compact card layout, freshness indicator, clearer empty/error states, consistent exports | Correct existing aggregation and date behavior; reuse the current payload where possible |
| 2 | School filters, opened/closed trends, backlog aging, median turnaround, period comparisons, authorized drill-downs | Extend API filters, aggregations, and detail queries; verify historical data before adding backlog trends |
| 3 | Saved views, printable leadership reports, optional scheduled delivery, normalized school comparisons | Preference storage and delivery workflow; validated denominators and snapshot/history strategy |

The strongest initial release combines Stage 1 with the activity trend and school filtering from Stage 2. It improves trust, readability, and usefulness without requiring a general-purpose report builder.

## Implementation direction

- Keep the existing MUI and MUI X Charts components and reuse the visual patterns in the revamped Device Management dashboard.
- Split the page into a filter bar, metric cards, overview, work order report, and incident report components. Keep metric calculations on the server so exports and screens agree.
- Extend `frontend/src/types/reports.types.ts`, the frontend reports service, and the backend validator/controller/service together when the response contract changes.
- Fetch detailed datasets on demand. Prefer database aggregation and paginated record views as report volume grows.
- Preserve `REPORTS` authorization and explicitly authorize any new detail or export endpoint. Access to an aggregate must not silently grant access to underlying sensitive records.

## Acceptance criteria for implementation

- Summary cards, chart totals, school totals, and exports reconcile under the same metric definitions and applicable filters.
- A report includes the entire selected end date in the reporting timezone, including across daylight-saving transitions, and rejects reversed ranges.
- Tickets created before the selected period but closed within it appear in completed-in-period metrics.
- Current backlog and selected-period activity are visibly distinguished.
- Empty results, missing cost estimates, and unavailable comparisons are distinct from zero.
- Drill-down records match the selected metric and the user's authorized scope.
- Filters survive refresh and shared links; the layout works on phones, with keyboard navigation, and in dark mode.
- Focused backend tests verify date boundaries, status definitions, aggregation, comparisons, and access scope. UI checks cover filters, navigation, responsive layout, and export behavior.

## Relevant source files

- [Reports page](../../frontend/src/pages/ReportsPage.tsx)
- [Reports types](../../frontend/src/types/reports.types.ts)
- [Reports aggregation service](../../backend/src/services/reports.service.ts)
- [Reports query validation](../../backend/src/validators/reports.validators.ts)
- [Reports access gate](../../backend/src/routes/reports.routes.ts)
- [Device Management reports](../../frontend/src/pages/DeviceManagement/ReportsPage.tsx)
- [Device Management dashboard revamp](./Feature_device-management-dashboard-revamp.md)
