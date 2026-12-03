/**
 * Work Orders tab: where the work sits right now (priority, assignee) and how long completed
 * work took (by category and department, median and average side by side).
 */

import { Grid, Typography } from '@mui/material';
import type { TurnaroundRow, WorkOrdersReportDto } from '../../types/reports.types';
import { EmptyText, RankedBars, useTones } from '../common/StatWidgets';
import { ResponsiveTable } from '../responsive';
import type { Column } from '../responsive';
import { exportReportTable } from './exportHelpers';
import { ReportPanel } from './ReportPanel';
import { formatDuration, formatNumber, humanize, roundHours } from './reportFormat';

const turnaroundColumns = (firstColumn: string): Column<TurnaroundRow>[] => [
  { key: 'label', label: firstColumn, isPrimary: true, render: (r) => r.label },
  { key: 'closed', label: 'Closed', align: 'right', render: (r) => formatNumber(r.closed) },
  { key: 'medianHours', label: 'Median', align: 'right', render: (r) => formatDuration(r.medianHours) },
  { key: 'averageHours', label: 'Average', align: 'right', render: (r) => formatDuration(r.averageHours) },
];

export function WorkOrdersTab({ data }: { data: WorkOrdersReportDto }) {
  const tones = useTones();
  const { resolution, activeByPriority, assigneeWorkload, turnaroundByCategory, turnaroundByDepartment } = data;
  const activeTotal = activeByPriority.reduce((sum, p) => sum + p.count, 0);

  const exportTurnaround = (title: string, fileSlug: string, firstColumn: string, rows: TurnaroundRow[]) =>
    exportReportTable({
      title,
      fileSlug,
      meta: data,
      departmentApplies: true,
      headers: [firstColumn, 'Closed in period', 'Median resolution (hours)', 'Average resolution (hours)'],
      rows: rows.map((r) => [r.label, r.closed, roundHours(r.medianHours), roundHours(r.averageHours)]),
    });

  const exportWorkload = () =>
    exportReportTable({
      title: 'Current workload by assignee',
      fileSlug: 'workload-by-assignee',
      meta: data,
      departmentApplies: true,
      headers: ['Assignee', 'Active work orders'],
      rows: assigneeWorkload.map((r) => [r.name, r.active]),
    });

  return (
    <Grid container spacing={2}>
      <Grid size={12}>
        <Typography variant="body2" color="text.secondary">
          Workload and priority show the queue right now. Turnaround covers work orders closed in the selected period:{' '}
          {resolution.completedCount === 0
            ? 'none were completed.'
            : `${formatNumber(resolution.completedCount)} completed, median ${formatDuration(resolution.medianHours)}, average ${formatDuration(resolution.averageHours)}.`}
        </Typography>
      </Grid>

      <Grid size={{ xs: 12, md: 6 }}>
        <ReportPanel title="Active work by priority" description={`${formatNumber(activeTotal)} active work orders right now`}>
          {activeTotal === 0 ? (
            <EmptyText>No active work orders.</EmptyText>
          ) : (
            <RankedBars
              tone={tones.statusOpen}
              rows={activeByPriority
                .filter((p) => p.count > 0)
                .map((p) => ({ key: p.priority, label: humanize(p.priority.toLowerCase()), value: p.count }))}
            />
          )}
        </ReportPanel>
      </Grid>

      <Grid size={{ xs: 12, md: 6 }}>
        <ReportPanel
          title="Current workload by assignee"
          description="Active work orders per person, including work nobody has picked up"
          onExport={exportWorkload}
          exportDisabled={assigneeWorkload.length === 0}
        >
          {assigneeWorkload.length === 0 ? (
            <EmptyText>No active work orders.</EmptyText>
          ) : (
            <RankedBars
              tone={tones.statusInProgress}
              rows={assigneeWorkload.map((r) => ({ key: r.assignedToId ?? 'unassigned', label: r.name, value: r.active }))}
            />
          )}
        </ReportPanel>
      </Grid>

      <Grid size={{ xs: 12, md: 6 }}>
        <ReportPanel
          title="Turnaround by category"
          description="Work orders closed in the selected period"
          onExport={() => exportTurnaround('Turnaround by category', 'turnaround-by-category', 'Category', turnaroundByCategory)}
          exportDisabled={turnaroundByCategory.length === 0}
        >
          <ResponsiveTable<TurnaroundRow>
            columns={turnaroundColumns('Category')}
            rows={turnaroundByCategory}
            getRowKey={(r) => r.key}
            emptyMessage="No work orders were completed in this period."
          />
        </ReportPanel>
      </Grid>

      <Grid size={{ xs: 12, md: 6 }}>
        <ReportPanel
          title="Turnaround by department"
          description="Work orders closed in the selected period"
          onExport={() => exportTurnaround('Turnaround by department', 'turnaround-by-department', 'Department', turnaroundByDepartment)}
          exportDisabled={turnaroundByDepartment.length === 0}
        >
          <ResponsiveTable<TurnaroundRow>
            columns={turnaroundColumns('Department')}
            rows={turnaroundByDepartment}
            getRowKey={(r) => r.key}
            emptyMessage="No work orders were completed in this period."
          />
        </ReportPanel>
      </Grid>
    </Grid>
  );
}
