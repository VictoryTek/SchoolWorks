/**
 * Device Incidents tab: incidents reported in the period, how they compare with the previous
 * period, severity and status mix, schools, repeat devices, and estimated cost (averaged over
 * the incidents that have an estimate, with how many that is).
 */

import { Alert, Grid } from '@mui/material';
import BuildIcon from '@mui/icons-material/Build';
import PaidIcon from '@mui/icons-material/Paid';
import ReportProblemIcon from '@mui/icons-material/ReportProblem';
import type { DeviceIncidentsReportDto, IncidentSchoolRow, RepeatEquipmentRow } from '../../types/reports.types';
import { EmptyText, RankedBars, StatCard, useTones } from '../common/StatWidgets';
import { ResponsiveTable } from '../responsive';
import type { Column } from '../responsive';
import { ActivityTrendChart } from './ActivityTrendChart';
import { ChangeText } from './ChangeText';
import { exportReportTable } from './exportHelpers';
import { ReportPanel } from './ReportPanel';
import { formatDuration, formatMoney, formatNumber, humanize, roundHours } from './reportFormat';

const schoolColumns: Column<IncidentSchoolRow>[] = [
  { key: 'name', label: 'School', isPrimary: true, render: (r) => r.name },
  { key: 'incidents', label: 'Incidents', align: 'right', render: (r) => formatNumber(r.incidents) },
  { key: 'resolvedCount', label: 'Resolved', align: 'right', render: (r) => formatNumber(r.resolvedCount) },
  { key: 'medianHours', label: 'Median resolution', align: 'right', render: (r) => formatDuration(r.medianHours) },
  {
    key: 'averageKnownCost',
    label: 'Avg. estimate',
    align: 'right',
    render: (r) => (r.averageKnownCost === null ? '—' : `${formatMoney(r.averageKnownCost)} (${r.knownCostCount} known)`),
  },
];

const equipmentColumns: Column<RepeatEquipmentRow>[] = [
  { key: 'assetTag', label: 'Asset tag', isPrimary: true, render: (r) => r.assetTag },
  { key: 'name', label: 'Device', isSecondary: true, render: (r) => r.name },
  { key: 'incidentCount', label: 'Incidents', align: 'right', render: (r) => formatNumber(r.incidentCount) },
];

export function DeviceIncidentsTab({ data }: { data: DeviceIncidentsReportDto }) {
  const tones = useTones();
  const { total, previousTotal, resolution, cost, severity, status, bySchool, repeatEquipment, weekly } = data;

  const exportSchools = () =>
    exportReportTable({
      title: 'Device incidents by school',
      fileSlug: 'device-incidents-by-school',
      meta: data,
      departmentApplies: false,
      headers: ['School', 'Incidents', 'Resolved', 'Median resolution (hours)', 'Incidents with an estimate', 'Average estimate (USD)'],
      rows: bySchool.map((s) => [s.name, s.incidents, s.resolvedCount, roundHours(s.medianHours), s.knownCostCount, s.averageKnownCost === null ? null : Math.round(s.averageKnownCost * 100) / 100]),
    });

  const exportEquipment = () =>
    exportReportTable({
      title: 'Devices with repeat incidents',
      fileSlug: 'repeat-incident-devices',
      meta: data,
      departmentApplies: false,
      headers: ['Asset tag', 'Device', 'Incidents'],
      rows: repeatEquipment.map((r) => [r.assetTag, r.name, r.incidentCount]),
    });

  return (
    <Grid container spacing={2}>
      <Grid size={12}>
        <Alert severity="info" icon={false}>
          Incidents are counted by the date they were reported. The department filter applies to work orders only.
        </Alert>
      </Grid>

      <Grid size={{ xs: 12, sm: 4 }}>
        <StatCard
          label="Incidents reported"
          value={formatNumber(total)}
          sub={<ChangeText current={total} previous={previousTotal} better="lower" format={formatNumber} />}
          sub2="Reported during the selected period"
          tone={tones.warning}
          icon={<ReportProblemIcon />}
        />
      </Grid>
      <Grid size={{ xs: 12, sm: 4 }}>
        <StatCard
          label="Median resolution"
          value={formatDuration(resolution.medianHours)}
          sub={
            total === 0
              ? 'No incidents were reported in this period'
              : resolution.resolvedCount === 0
                ? 'None of these incidents is resolved yet'
                : `${formatNumber(resolution.resolvedCount)} of ${formatNumber(total)} resolved`
          }
          sub2={resolution.resolvedCount === 0 ? undefined : `Average ${formatDuration(resolution.averageHours)}`}
          tone={tones.statusInProgress}
          icon={<BuildIcon />}
        />
      </Grid>
      <Grid size={{ xs: 12, sm: 4 }}>
        <StatCard
          label="Estimated cost"
          value={cost.averageKnown === null ? '—' : formatMoney(cost.averageKnown)}
          sub={cost.knownCount === 0 ? 'No estimates recorded' : `Average of ${formatNumber(cost.knownCount)} incident${cost.knownCount === 1 ? '' : 's'} with an estimate`}
          sub2={cost.unknownCount > 0 ? `${formatNumber(cost.unknownCount)} without an estimate (not counted as $0)` : undefined}
          tone={tones.primary}
          icon={<PaidIcon />}
        />
      </Grid>

      <Grid size={12}>
        <ReportPanel title="Incidents per week" description="Device incidents reported each week of the selected period">
          {total === 0 ? (
            <EmptyText>No incidents were reported in this period.</EmptyText>
          ) : (
            <ActivityTrendChart
              title="Device incidents reported per week"
              labels={weekly.map((w) => w.label)}
              series={[{ id: 'incidents', name: 'Incidents', label: `Incidents · ${formatNumber(total)}`, data: weekly.map((w) => w.count), color: tones.warning }]}
            />
          )}
        </ReportPanel>
      </Grid>

      <Grid size={{ xs: 12, md: 6 }}>
        <ReportPanel title="Severity" description="How serious the reported incidents were">
          {severity.length === 0 ? (
            <EmptyText>No incidents were reported in this period.</EmptyText>
          ) : (
            <RankedBars tone={tones.warning} rows={severity.map((r) => ({ key: r.key, label: humanize(r.key), value: r.count }))} />
          )}
        </ReportPanel>
      </Grid>
      <Grid size={{ xs: 12, md: 6 }}>
        <ReportPanel title="Status" description="Where those incidents stand now">
          {status.length === 0 ? (
            <EmptyText>No incidents were reported in this period.</EmptyText>
          ) : (
            <RankedBars tone={tones.statusInProgress} rows={status.map((r) => ({ key: r.key, label: humanize(r.key), value: r.count }))} />
          )}
        </ReportPanel>
      </Grid>

      <Grid size={12}>
        <ReportPanel
          title="Incidents by school"
          description="By the school where the device was checked out, or the device's own school when that isn't recorded"
          onExport={exportSchools}
          exportDisabled={bySchool.length === 0}
        >
          <ResponsiveTable<IncidentSchoolRow>
            columns={schoolColumns}
            rows={bySchool}
            getRowKey={(r) => r.schoolId ?? 'none'}
            emptyMessage="No incidents were reported in this period."
          />
        </ReportPanel>
      </Grid>

      <Grid size={12}>
        <ReportPanel
          title="Devices with repeat incidents"
          description="Devices reported more than once in the selected period (top 10)"
          onExport={exportEquipment}
          exportDisabled={repeatEquipment.length === 0}
        >
          <ResponsiveTable<RepeatEquipmentRow>
            columns={equipmentColumns}
            rows={repeatEquipment}
            getRowKey={(r) => r.equipmentId}
            emptyMessage="No device had more than one incident in this period."
          />
        </ReportPanel>
      </Grid>
    </Grid>
  );
}
