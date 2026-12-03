/**
 * Fuel Reports — /transportation/reports
 *
 * Three tabs (Overview, Tanks & supply, Units & drivers) share one period picker. The tab and
 * period live in the URL so a bookmark or a shared link reopens the same view. Every number is
 * computed on the server with one set of definitions (see backend services/fuelReport.service.ts
 * and the "How these numbers are defined" section at the bottom of the page); a single request
 * serves all three tabs.
 */

import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Alert, Box, Button, CircularProgress, Tab, Tabs, Typography } from '@mui/material';
import EmailIcon from '@mui/icons-material/Email';
import RefreshIcon from '@mui/icons-material/Refresh';
import { FUEL_REPORT_RANGES, MAX_REPORT_DATE, MAX_REPORT_SPAN_DAYS, MIN_REPORT_DATE } from '@mgspe/shared-types';
import { PageBackButton } from '@/components/layout/PageBackButton';
import { useAuthStore } from '@/store/authStore';
import { useFilterParams } from '@/hooks/useFilterParams';
import { useFuelReport } from '@/hooks/queries/useFuelReport';
import { reportApi } from '@/services/transportation.service';
import { addDaysLocal, formatUpdated, localYmd } from '@/components/reports/reportFormat';
import { FuelDefinitions } from '@/components/transportation/fuelReport/FuelDefinitions';
import { FuelOverviewTab } from '@/components/transportation/fuelReport/FuelOverviewTab';
import { FuelPeriodFilters } from '@/components/transportation/fuelReport/FuelPeriodFilters';
import { FuelTanksTab } from '@/components/transportation/fuelReport/FuelTanksTab';
import { FuelUnitsTab } from '@/components/transportation/fuelReport/FuelUnitsTab';
import type { FuelReportParams, FuelReportRange } from '@/types/fuelReport.types';

const TABS = [
  { slug: 'overview', label: 'Overview' },
  { slug: 'tanks', label: 'Tanks & supply' },
  { slug: 'units', label: 'Units & drivers' },
] as const;
type TabSlug = (typeof TABS)[number]['slug'];

const DEFAULT_RANGE: FuelReportRange = 'thisMonth';
const DAY_MS = 86_400_000;

/** A real calendar day written YYYY-MM-DD (rejects 2033-13-45 and 2033-02-30). */
const isRealYmd = (value: string): boolean => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
};

/** "2026-11" → "November" */
const monthName = (month: string): string =>
  new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1, 1).toLocaleString('en-US', { month: 'long' });

export default function TransportationReportsPage() {
  const { user } = useAuthStore();
  const isAdmin = user?.roles?.includes('ADMIN');
  const permLevel = isAdmin ? 6 : (user?.permLevels?.TRANSPORTATION ?? 2);

  const [filters, setFilters] = useFilterParams({
    tab: 'overview',
    range: DEFAULT_RANGE as string,
    startDate: '',
    endDate: '',
  });

  // Anything unrecognised in the URL falls back to the default instead of breaking the page.
  const tab: TabSlug = TABS.find((t) => t.slug === filters.tab)?.slug ?? 'overview';
  const range: FuelReportRange = (FUEL_REPORT_RANGES as readonly string[]).includes(filters.range)
    ? (filters.range as FuelReportRange)
    : DEFAULT_RANGE;

  // A custom range needs both dates, in order, and not longer than the server allows.
  const customIncomplete = range === 'custom' && (!filters.startDate || !filters.endDate);
  let dateError: string | null = null;
  if (range === 'custom' && !customIncomplete) {
    if (!isRealYmd(filters.startDate) || !isRealYmd(filters.endDate)) {
      dateError = 'Enter dates as year-month-day, for example 2026-11-30.'; // e.g. a hand-edited link
    } else if (filters.startDate < MIN_REPORT_DATE || filters.endDate > MAX_REPORT_DATE) {
      dateError = `Choose dates between ${MIN_REPORT_DATE.slice(0, 4)} and ${MAX_REPORT_DATE.slice(0, 4)}.`;
    } else if (filters.startDate > filters.endDate) {
      dateError = 'The end date must be on or after the start date.';
    } else if ((Date.parse(filters.endDate) - Date.parse(filters.startDate)) / DAY_MS + 1 > MAX_REPORT_SPAN_DAYS) {
      dateError = `Choose a range of ${MAX_REPORT_SPAN_DAYS} days or fewer.`;
    }
  }
  const ready = !customIncomplete && !dateError;

  const params: FuelReportParams = {
    range,
    ...(range === 'custom' ? { startDate: filters.startDate, endDate: filters.endDate } : {}),
  };

  const report = useFuelReport(params, ready);
  const data = report.data;
  // While new numbers are loading (or the dates are incomplete) the old period and "Updated"
  // time would describe a report that isn't the one the filters now ask for.
  const dataIsCurrent = !!data && ready && !report.isPlaceholderData;

  const filtersActive = range !== DEFAULT_RANGE;

  const handleChange = (patch: { range?: FuelReportRange; startDate?: string; endDate?: string }) => {
    // Picking Custom starts from the last 30 days so the date boxes are never blank.
    if (patch.range === 'custom' && !filters.startDate && !filters.endDate) {
      const today = localYmd();
      setFilters({ range: 'custom', startDate: addDaysLocal(today, -29), endDate: today });
      return;
    }
    setFilters(patch);
  };

  const clearFilters = () => setFilters({ range: DEFAULT_RANGE, startDate: '', endDate: '' });

  // The monthly email goes to the finance director and needs level 3 (the server checks too).
  const [emailResult, setEmailResult] = useState<{ severity: 'success' | 'error' | 'warning'; text: string } | null>(null);
  const emailMonth = dataIsCurrent ? data.meta.emailMonth : null;
  const sendMutation = useMutation({
    mutationFn: (month: string) => reportApi.sendMonthlyReport(month),
    onSuccess: (result, month) =>
      setEmailResult(
        result.sent
          ? { severity: 'success', text: `The ${monthName(month)} report was emailed.` }
          : { severity: 'warning', text: `The report was not sent: ${result.reason ?? 'no recipient is set up'}.` },
      ),
    onError: (err: unknown) =>
      setEmailResult({ severity: 'error', text: err instanceof Error ? err.message : 'The report email could not be sent.' }),
  });

  return (
    <Box sx={{ p: { xs: 1, sm: 3 } }}>
      <PageBackButton />

      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 2, flexWrap: 'wrap' }}>
        <Box>
          <Typography variant="h4" component="h1" fontWeight={600}>Fuel Reports</Typography>
          <Typography variant="body2" color="text.secondary">Usage, spend and supply for the district fleet.</Typography>
        </Box>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
          {dataIsCurrent && (
            <Typography variant="caption" color="text.secondary" role="status">
              Updated {formatUpdated(data.meta.generatedAt)}
            </Typography>
          )}
          {permLevel >= 3 && emailMonth && (
            <Button
              size="small"
              variant="outlined"
              color="secondary"
              startIcon={<EmailIcon />}
              onClick={() => { setEmailResult(null); sendMutation.mutate(emailMonth); }}
              disabled={sendMutation.isPending}
            >
              Email {monthName(emailMonth)} report
            </Button>
          )}
          <Button
            size="small"
            variant="outlined"
            startIcon={report.isFetching ? <CircularProgress size={16} /> : <RefreshIcon />}
            onClick={() => { void report.refetch(); }}
            disabled={!ready || report.isFetching}
          >
            Refresh
          </Button>
        </Box>
      </Box>

      {emailResult && (
        <Alert severity={emailResult.severity} onClose={() => setEmailResult(null)} sx={{ mt: 2 }}>
          {emailResult.text}
        </Alert>
      )}

      <Tabs
        value={tab}
        onChange={(_event, next: TabSlug) => setFilters({ tab: next })}
        variant="scrollable"
        scrollButtons="auto"
        allowScrollButtonsMobile
        aria-label="Fuel report sections"
        sx={{ mt: 2, borderBottom: 1, borderColor: 'divider' }}
      >
        {TABS.map((t) => (
          <Tab
            key={t.slug}
            value={t.slug}
            label={t.label}
            id={`fuel-tab-${t.slug}`}
            aria-controls={`fuel-panel-${t.slug}`}
            sx={{ textTransform: 'none', minHeight: 48 }}
          />
        ))}
      </Tabs>

      <FuelPeriodFilters
        range={range}
        startDate={filters.startDate}
        endDate={filters.endDate}
        dateError={dateError}
        active={filtersActive}
        onChange={handleChange}
        onClear={clearFilters}
      />

      {dataIsCurrent && (
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          {data.meta.period.label}
          {data.meta.period.isPartial ? ' (to date)' : ''} · compared with {data.meta.previous.label}
        </Typography>
      )}

      <Box
        role="tabpanel"
        id={`fuel-panel-${tab}`}
        aria-labelledby={`fuel-tab-${tab}`}
        aria-busy={report.isFetching}
        sx={{ opacity: report.isPlaceholderData ? 0.6 : 1, transition: 'opacity 150ms' }}
      >
        {!ready ? (
          <Alert severity="info">{dateError ?? 'Choose a start date and an end date.'}</Alert>
        ) : report.isPending ? (
          <Box sx={{ display: 'flex', justifyContent: 'center', py: 6 }}>
            <CircularProgress aria-label="Loading report" />
          </Box>
        ) : report.isError && !data ? (
          <Alert
            severity="error"
            action={<Button color="inherit" size="small" onClick={() => { void report.refetch(); }}>Try again</Button>}
          >
            The report could not be loaded.
          </Alert>
        ) : data ? (
          <>
            {report.isError && (
              <Alert severity="warning" sx={{ mb: 2 }}>
                The latest numbers could not be loaded; this is the last report that did load.
              </Alert>
            )}
            {tab === 'overview' && <FuelOverviewTab data={data} onOpenTanks={() => setFilters({ tab: 'tanks' })} />}
            {tab === 'tanks' && <FuelTanksTab data={data} />}
            {tab === 'units' && <FuelUnitsTab data={data} />}
          </>
        ) : null}
      </Box>

      <FuelDefinitions />
    </Box>
  );
}
