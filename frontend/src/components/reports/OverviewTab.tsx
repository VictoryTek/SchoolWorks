/**
 * Overview tab: four headline cards, the opened-vs-closed weekly trend, what needs attention,
 * how old the backlog is, and a school comparison. The backlog, attention and age numbers are
 * the queue right now; opened/closed/resolution describe the selected period.
 */

import { Box, Chip, Grid, Typography } from '@mui/material';
import InboxIcon from '@mui/icons-material/Inbox';
import TaskAltIcon from '@mui/icons-material/TaskAlt';
import TimerIcon from '@mui/icons-material/Timer';
import WarningAmberIcon from '@mui/icons-material/WarningAmber';
import type { ReportsOverviewDto, SchoolWorkOrderRow } from '../../types/reports.types';
import { StatCard, useTones } from '../common/StatWidgets';
import { ResponsiveTable } from '../responsive';
import type { Column } from '../responsive';
import { ActivityTrendChart } from './ActivityTrendChart';
import { ChangeText } from './ChangeText';
import { exportReportTable } from './exportHelpers';
import { ReportPanel } from './ReportPanel';
import { formatDuration, formatNumber, percent, roundHours } from './reportFormat';

const schoolColumns: Column<SchoolWorkOrderRow>[] = [
  { key: 'name', label: 'School', isPrimary: true, render: (r) => r.name },
  { key: 'active', label: 'Active', align: 'right', render: (r) => formatNumber(r.active) },
  {
    key: 'agedOver14Days',
    label: 'Over 14 days',
    align: 'right',
    render: (r) => (r.agedOver14Days > 0 ? <Chip size="small" color="warning" variant="outlined" label={r.agedOver14Days} /> : '0'),
  },
  { key: 'closed', label: 'Closed in period', align: 'right', render: (r) => formatNumber(r.closed) },
  { key: 'medianHours', label: 'Median resolution', align: 'right', render: (r) => formatDuration(r.medianHours) },
];

function insightSentence(opened: number, closed: number): string {
  if (opened === 0 && closed === 0) return 'No work orders were opened or closed in this period.';
  if (closed > opened) return `${formatNumber(closed)} closed, ${formatNumber(opened)} opened: completions exceeded new requests by ${formatNumber(closed - opened)}.`;
  if (opened > closed) return `${formatNumber(opened)} opened, ${formatNumber(closed)} closed: new requests exceeded completions by ${formatNumber(opened - closed)}.`;
  return `${formatNumber(opened)} opened and ${formatNumber(closed)} closed: completions matched new requests.`;
}

function AttentionRow({ label, count }: { label: string; count: number }) {
  return (
    <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 1, py: 1, borderBottom: 1, borderColor: 'divider', '&:last-child': { borderBottom: 0 } }}>
      <Typography variant="body2">{label}</Typography>
      {count > 0
        ? <Chip size="small" color="warning" label={formatNumber(count)} />
        : <Typography variant="body2" color="text.secondary">None</Typography>}
    </Box>
  );
}

export function OverviewTab({ data }: { data: ReportsOverviewDto }) {
  const tones = useTones();
  const { backlog, activity, resolution, schools } = data;
  const agedPercent = percent(backlog.agedOver14Days, backlog.active);
  const maxBand = Math.max(...backlog.ageBands.map((b) => b.count), 1);

  const exportSchools = () =>
    exportReportTable({
      title: 'Work orders by school',
      fileSlug: 'work-orders-by-school',
      meta: data,
      departmentApplies: true,
      headers: ['School', 'Active backlog', 'Long-term', 'Older than 14 days', 'Closed in period', 'Median resolution (hours)', 'Average resolution (hours)'],
      rows: schools.map((s) => [s.name, s.active, s.longTerm, s.agedOver14Days, s.closed, roundHours(s.medianHours), roundHours(s.averageHours)]),
    });

  return (
    <Grid container spacing={2}>
      <Grid size={{ xs: 12, sm: 6, md: 3 }}>
        <StatCard
          label="Active backlog"
          value={formatNumber(backlog.active)}
          sub={`Right now · ${backlog.open} open · ${backlog.inProgress} in progress · ${backlog.onHold} on hold`}
          sub2={`${formatNumber(backlog.longTerm)} long-term, counted separately`}
          tone={tones.statusOpen}
          icon={<InboxIcon />}
        />
      </Grid>
      <Grid size={{ xs: 12, sm: 6, md: 3 }}>
        <StatCard
          label="Closed in period"
          value={formatNumber(activity.closed)}
          sub={<ChangeText current={activity.closed} previous={activity.previousClosed} better="higher" format={formatNumber} />}
          sub2="Completed during the selected period"
          tone={tones.primary}
          icon={<TaskAltIcon />}
        />
      </Grid>
      <Grid size={{ xs: 12, sm: 6, md: 3 }}>
        <StatCard
          label="Older than 14 days"
          value={formatNumber(backlog.agedOver14Days)}
          sub={agedPercent === null ? 'No active work orders' : `${agedPercent}% of the active backlog`}
          sub2="Right now · needs review"
          tone={backlog.agedOver14Days > 0 ? tones.warning : tones.statusOpen}
          icon={<WarningAmberIcon />}
        />
      </Grid>
      <Grid size={{ xs: 12, sm: 6, md: 3 }}>
        <StatCard
          label="Median resolution"
          value={formatDuration(resolution.medianHours)}
          sub={
            resolution.medianHours === null
              ? 'No work orders were completed in this period'
              : (
                <ChangeText
                  current={resolution.medianHours}
                  previous={resolution.previousMedianHours}
                  better="lower"
                  format={formatDuration}
                />
              )
          }
          sub2={`${formatNumber(resolution.completedCount)} completed · average ${formatDuration(resolution.averageHours)}`}
          tone={tones.statusInProgress}
          icon={<TimerIcon />}
        />
      </Grid>

      <Grid size={12}>
        <ReportPanel title="Are we keeping up?" description="Work orders opened and closed each week of the selected period">
          {activity.weekly.length > 0 && (
            <ActivityTrendChart
              title="Work orders opened and closed per week"
              labels={activity.weekly.map((w) => w.label)}
              series={[
                // Two clearly different colours in light AND dark mode (statusOpen and primary are the same blue in dark mode)
                { id: 'opened', name: 'Opened', label: `Opened · ${formatNumber(activity.opened)}`, data: activity.weekly.map((w) => w.opened), color: tones.statusOpen },
                { id: 'closed', name: 'Closed', label: `Closed · ${formatNumber(activity.closed)}`, data: activity.weekly.map((w) => w.closed), color: tones.priorityLow },
              ]}
            />
          )}
          <Typography variant="body2" sx={{ mt: 1, p: 1, borderRadius: 1, bgcolor: 'action.hover' }}>
            {insightSentence(activity.opened, activity.closed)}
          </Typography>
        </ReportPanel>
      </Grid>

      <Grid size={{ xs: 12, md: 6 }}>
        <ReportPanel title="Needs attention" description="The queue right now, whatever period is selected">
          <AttentionRow label="Urgent work orders open more than 7 days" count={backlog.urgentOver7Days} />
          <AttentionRow label="Active work orders with nobody assigned" count={backlog.unassigned} />
          <AttentionRow label="Active work orders older than 14 days" count={backlog.agedOver14Days} />
        </ReportPanel>
      </Grid>
      <Grid size={{ xs: 12, md: 6 }}>
        <ReportPanel title="How old is the backlog?" description={`${formatNumber(backlog.active)} active work orders, by age`}>
          {backlog.active === 0 ? (
            <Typography variant="body2" color="text.secondary">No active work orders.</Typography>
          ) : (
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
              {backlog.ageBands.map((band) => (
                <Box key={band.key}>
                  <Box sx={{ display: 'flex', justifyContent: 'space-between' }}>
                    <Typography variant="body2">{band.label}</Typography>
                    <Typography variant="body2" fontWeight={700}>{formatNumber(band.count)}</Typography>
                  </Box>
                  <Box sx={{ height: 10, borderRadius: 1, bgcolor: 'action.hover', overflow: 'hidden' }}>
                    <Box
                      sx={{
                        height: '100%',
                        width: `${band.count === 0 ? 0 : Math.max(Math.round((band.count / maxBand) * 100), 3)}%`,
                        bgcolor: band.key === '15+d' ? tones.warning : tones.statusOpen,
                        borderRadius: 1,
                      }}
                    />
                  </Box>
                </Box>
              ))}
            </Box>
          )}
        </ReportPanel>
      </Grid>

      <Grid size={12}>
        <ReportPanel
          title="Where is support needed?"
          description="Active backlog now, and work orders closed in the selected period, by school"
          onExport={exportSchools}
          exportDisabled={schools.length === 0}
        >
          <ResponsiveTable<SchoolWorkOrderRow>
            columns={schoolColumns}
            rows={schools}
            getRowKey={(r) => r.locationId ?? 'none'}
            emptyMessage="No work orders match these filters."
          />
        </ReportPanel>
      </Grid>
    </Grid>
  );
}
