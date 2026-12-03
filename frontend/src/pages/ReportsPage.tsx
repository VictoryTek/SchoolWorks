/**
 * Reports — district-wide work order and device incident reporting.
 *
 * Three tabs (Overview, Work Orders, Device Incidents) share one filter bar (date preset or
 * custom dates, school, department). The tab and filters live in the URL so a bookmark or a
 * shared link reopens the same view. Every number is computed on the server with one set of
 * definitions (see backend/src/services/reports.service.ts and the "How these numbers are
 * defined" section at the bottom of the page); only the open tab's data is fetched.
 */

import { Alert, Box, Button, CircularProgress, Tab, Tabs, Typography } from '@mui/material';
import RefreshIcon from '@mui/icons-material/Refresh';
import { MAX_REPORT_DATE, MAX_REPORT_SPAN_DAYS, MIN_REPORT_DATE, REPORT_RANGES } from '@mgspe/shared-types';
import { PageBackButton } from '../components/layout/PageBackButton';
import { useFilterParams } from '../hooks/useFilterParams';
import {
  useDeviceIncidentsReport,
  useReportsOverview,
  useWorkOrdersReport,
} from '../hooks/queries/useReports';
import { DeviceIncidentsTab } from '../components/reports/DeviceIncidentsTab';
import { OverviewTab } from '../components/reports/OverviewTab';
import { ReportDefinitions } from '../components/reports/ReportDefinitions';
import { ReportFilters, type ReportFilterValues } from '../components/reports/ReportFilters';
import { WorkOrdersTab } from '../components/reports/WorkOrdersTab';
import { addDaysLocal, formatUpdated, localYmd } from '../components/reports/reportFormat';
import type { ReportRange, ReportsParams } from '../types/reports.types';

const TABS = [
  { slug: 'overview', label: 'Overview' },
  { slug: 'work-orders', label: 'Work Orders' },
  { slug: 'devices', label: 'Device Incidents' },
] as const;
type TabSlug = (typeof TABS)[number]['slug'];

const DEFAULT_RANGE: ReportRange = 'last30';
const DAY_MS = 86_400_000;

export default function ReportsPage() {
  const [filters, setFilters] = useFilterParams({
    tab: 'overview',
    range: DEFAULT_RANGE as string,
    startDate: '',
    endDate: '',
    locationId: '',
    department: '',
  });

  // Anything unrecognised in the URL falls back to the default instead of breaking the page.
  const tab: TabSlug = TABS.find((t) => t.slug === filters.tab)?.slug ?? 'overview';
  const range: ReportRange = (REPORT_RANGES as readonly string[]).includes(filters.range)
    ? (filters.range as ReportRange)
    : DEFAULT_RANGE;
  const department: ReportFilterValues['department'] =
    filters.department === 'TECHNOLOGY' || filters.department === 'MAINTENANCE' ? filters.department : '';

  // A custom range needs both dates, in order, and not longer than the server allows.
  const customIncomplete = range === 'custom' && (!filters.startDate || !filters.endDate);
  let dateError: string | null = null;
  if (range === 'custom' && !customIncomplete) {
    if (filters.startDate < MIN_REPORT_DATE || filters.endDate > MAX_REPORT_DATE) {
      dateError = `Choose dates between ${MIN_REPORT_DATE.slice(0, 4)} and ${MAX_REPORT_DATE.slice(0, 4)}.`;
    } else if (filters.startDate > filters.endDate) {
      dateError = 'The end date must be on or after the start date.';
    } else if ((Date.parse(filters.endDate) - Date.parse(filters.startDate)) / DAY_MS + 1 > MAX_REPORT_SPAN_DAYS) {
      dateError = `Choose a range of ${MAX_REPORT_SPAN_DAYS} days or fewer.`;
    }
  }
  const ready = !customIncomplete && !dateError;

  const departmentApplies = tab !== 'devices';
  const params: ReportsParams = {
    range,
    ...(range === 'custom' ? { startDate: filters.startDate, endDate: filters.endDate } : {}),
    ...(filters.locationId ? { locationId: filters.locationId } : {}),
    ...(departmentApplies && department ? { department } : {}),
  };

  const overview = useReportsOverview(params, ready && tab === 'overview');
  const workOrders = useWorkOrdersReport(params, ready && tab === 'work-orders');
  const incidents = useDeviceIncidentsReport(params, ready && tab === 'devices');
  const active = tab === 'overview' ? overview : tab === 'work-orders' ? workOrders : incidents;
  const meta = active.data;
  // While new numbers are loading (or the dates are incomplete) the old period, school and
  // "Updated" time would describe a report that isn't the one the filters now ask for.
  const metaIsCurrent = !!meta && ready && !active.isPlaceholderData;

  const filtersActive = range !== DEFAULT_RANGE || !!filters.locationId || !!department;

  const handleChange = (patch: Partial<ReportFilterValues>) => {
    // Picking Custom starts from the last 30 days so the date boxes are never blank.
    if (patch.range === 'custom' && !filters.startDate && !filters.endDate) {
      const today = localYmd();
      setFilters({ range: 'custom', startDate: addDaysLocal(today, -29), endDate: today });
      return;
    }
    setFilters(patch);
  };

  const clearFilters = () =>
    setFilters({ range: DEFAULT_RANGE, startDate: '', endDate: '', locationId: '', department: '' });

  return (
    <Box sx={{ p: { xs: 1, sm: 3 } }}>
      <PageBackButton />

      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 2, flexWrap: 'wrap' }}>
        <Box>
          <Typography variant="h4" component="h1" fontWeight={600}>Reports</Typography>
          <Typography variant="body2" color="text.secondary">See what changed. Know where to focus.</Typography>
        </Box>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
          {metaIsCurrent && (
            <Typography variant="caption" color="text.secondary" role="status">
              Updated {formatUpdated(meta!.generatedAt)}
            </Typography>
          )}
          <Button
            size="small"
            variant="outlined"
            startIcon={active.isFetching ? <CircularProgress size={16} /> : <RefreshIcon />}
            onClick={() => { void active.refetch(); }}
            disabled={!ready || active.isFetching}
          >
            Refresh
          </Button>
        </Box>
      </Box>

      <Tabs
        value={tab}
        onChange={(_event, next: TabSlug) => setFilters({ tab: next })}
        variant="scrollable"
        scrollButtons="auto"
        allowScrollButtonsMobile
        aria-label="Report category"
        sx={{ mt: 2, borderBottom: 1, borderColor: 'divider' }}
      >
        {TABS.map((t) => (
          <Tab
            key={t.slug}
            value={t.slug}
            label={t.label}
            id={`reports-tab-${t.slug}`}
            aria-controls={`reports-panel-${t.slug}`}
            sx={{ textTransform: 'none', minHeight: 48 }}
          />
        ))}
      </Tabs>

      <ReportFilters
        range={range}
        startDate={filters.startDate}
        endDate={filters.endDate}
        locationId={filters.locationId}
        selectedSchoolName={meta?.filters.locationName ?? null}
        department={department}
        departmentApplies={departmentApplies}
        dateError={dateError}
        active={filtersActive}
        onChange={handleChange}
        onClear={clearFilters}
      />

      {metaIsCurrent && (
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          {meta!.period.label}
          {meta!.period.isPartial ? ' (to date)' : ''} · {meta!.filters.locationName ?? 'All schools'} · compared with{' '}
          {meta!.period.previous.label}
        </Typography>
      )}

      <Box
        role="tabpanel"
        id={`reports-panel-${tab}`}
        aria-labelledby={`reports-tab-${tab}`}
        aria-busy={active.isFetching}
        sx={{ opacity: active.isPlaceholderData ? 0.6 : 1, transition: 'opacity 150ms' }}
      >
        {!ready ? (
          <Alert severity="info">{dateError ?? 'Choose a start date and an end date.'}</Alert>
        ) : active.isPending ? (
          <Box sx={{ display: 'flex', justifyContent: 'center', py: 6 }}>
            <CircularProgress aria-label="Loading report" />
          </Box>
        ) : active.isError && !active.data ? (
          <Alert
            severity="error"
            action={<Button color="inherit" size="small" onClick={() => { void active.refetch(); }}>Try again</Button>}
          >
            The report could not be loaded.
          </Alert>
        ) : (
          <>
            {active.isError && (
              <Alert severity="warning" sx={{ mb: 2 }}>
                The latest numbers could not be loaded; this is the last report that did load.
              </Alert>
            )}
            {tab === 'overview' && overview.data && <OverviewTab data={overview.data} />}
            {tab === 'work-orders' && workOrders.data && <WorkOrdersTab data={workOrders.data} />}
            {tab === 'devices' && incidents.data && <DeviceIncidentsTab data={incidents.data} />}
          </>
        )}
      </Box>

      <ReportDefinitions />
    </Box>
  );
}
