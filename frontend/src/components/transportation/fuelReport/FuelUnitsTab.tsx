/**
 * Units & drivers tab: fuel and estimated miles per gallon by unit, fuel by driver, and the
 * data checks behind the "needs attention" list (odometer readings that went down, fill-ups
 * with no cost, units not fueled for 30 days).
 */

import { Link as RouterLink } from 'react-router-dom';
import { Button, Chip, Grid, Typography } from '@mui/material';
import type {
  FuelDriverRowDto,
  FuelIdleUnitDto,
  FuelMissingCostDto,
  FuelOdometerDropDto,
  FuelReportDto,
  FuelUnitRowDto,
} from '@/types/fuelReport.types';
import { ReportPanel } from '@/components/reports/ReportPanel';
import { formatMoney, formatNumber } from '@/components/reports/reportFormat';
import { ResponsiveTable } from '@/components/responsive';
import type { Column } from '@/components/responsive';
import { exportFuelTable } from './fuelExport';
import { formatGallons, formatMpg, formatYmdDate, fuelHistoryLink, unitFuelLabel, unitTypeLabel } from './fuelFormat';

/** "↑ 38%" against the previous period; "—" when there is nothing to compare with. The arrow carries the direction, not the colour. */
function changeLabel(current: number, previous: number): string {
  if (previous === 0) return '—';
  const change = Math.round(((current - previous) / previous) * 100);
  if (change === 0) return 'Same';
  return `${change > 0 ? '↑' : '↓'} ${Math.abs(change)}%`;
}

const unitColumns: Column<FuelUnitRowDto>[] = [
  { key: 'unitNumber', label: 'Unit', isPrimary: true, render: (r) => <Typography variant="body2" fontWeight={700}>{r.unitNumber}</Typography> },
  { key: 'type', label: 'Type', isSecondary: true, render: (r) => `${unitTypeLabel(r.unitType)} · ${unitFuelLabel(r.fuelType)}` },
  { key: 'fillUps', label: 'Fill-ups', align: 'right', render: (r) => formatNumber(r.fillUps) },
  {
    key: 'gallons',
    label: 'Gallons',
    align: 'right',
    render: (r) => (r.kwh > 0 && r.gallons === 0 ? `${formatGallons(r.kwh)} kWh` : formatGallons(r.gallons)),
  },
  { key: 'cost', label: 'Cost', align: 'right', render: (r) => (r.cost > 0 ? formatMoney(r.cost) : '—') },
  {
    key: 'mpg',
    label: 'Est. mpg',
    align: 'right',
    render: (r) => (
      <>
        {formatMpg(r.mpg)}
        {r.lowMpg && <Chip size="small" color="warning" label="Low" sx={{ ml: 1 }} />}
      </>
    ),
  },
  { key: 'change', label: 'Gallons vs previous', align: 'right', render: (r) => changeLabel(r.gallons, r.previousGallons) },
];

const dropColumns: Column<FuelOdometerDropDto>[] = [
  { key: 'entryYmd', label: 'Date', isPrimary: true, render: (r) => formatYmdDate(r.entryYmd, true) },
  { key: 'unitNumber', label: 'Unit', isSecondary: true },
  { key: 'driverName', label: 'Entered by' },
  { key: 'mileage', label: 'Reading', align: 'right', render: (r) => r.mileage.toLocaleString('en-US') },
  { key: 'previousMileage', label: 'Previous reading', align: 'right', render: (r) => r.previousMileage.toLocaleString('en-US') },
  { key: 'open', label: '', align: 'right', render: (r) => <OpenLog to={fuelHistoryLink(r.unitId, r.entryYmd)} /> },
];

const missingCostColumns: Column<FuelMissingCostDto>[] = [
  { key: 'entryYmd', label: 'Date', isPrimary: true, render: (r) => formatYmdDate(r.entryYmd, true) },
  { key: 'unitNumber', label: 'Unit', isSecondary: true },
  { key: 'driverName', label: 'Entered by' },
  { key: 'gallons', label: 'Gallons', align: 'right', render: (r) => (r.gallons === null ? '—' : formatGallons(r.gallons)) },
  { key: 'open', label: '', align: 'right', render: (r) => <OpenLog to={fuelHistoryLink(r.unitId, r.entryYmd)} /> },
];

const idleColumns: Column<FuelIdleUnitDto>[] = [
  { key: 'unitNumber', label: 'Unit', isPrimary: true, render: (r) => <Typography variant="body2" fontWeight={700}>{r.unitNumber}</Typography> },
  { key: 'unitType', label: 'Type', isSecondary: true, render: (r) => unitTypeLabel(r.unitType) },
  { key: 'lastFillYmd', label: 'Last fill-up', align: 'right', render: (r) => (r.lastFillYmd ? formatYmdDate(r.lastFillYmd, true) : 'Never') },
];

const driverColumns: Column<FuelDriverRowDto>[] = [
  { key: 'displayName', label: 'Driver', isPrimary: true },
  { key: 'fillUps', label: 'Fill-ups', align: 'right', render: (r) => formatNumber(r.fillUps) },
  { key: 'gallons', label: 'Gallons', align: 'right', render: (r) => formatGallons(r.gallons) },
  { key: 'gasolineGallons', label: 'Gasoline gallons', align: 'right', render: (r) => formatGallons(r.gasolineGallons) },
  { key: 'cost', label: 'Cost', align: 'right', render: (r) => (r.cost > 0 ? formatMoney(r.cost) : '—') },
];

function OpenLog({ to }: { to: string }) {
  return (
    <Button component={RouterLink} to={to} size="small" sx={{ minHeight: { xs: 40, sm: 30 } }}>
      Open fuel log
    </Button>
  );
}

export function FuelUnitsTab({ data }: { data: FuelReportDto }) {
  const { units, drivers, dataIssues, meta } = data;

  // The driver using the most gasoline, as the old report called out ("Top gas user").
  const topGasUser = drivers.reduce<FuelDriverRowDto | null>(
    (top, d) => (d.gasolineGallons > 0 && (top === null || d.gasolineGallons > top.gasolineGallons) ? d : top),
    null,
  );
  const driverColumnsWithTop: Column<FuelDriverRowDto>[] = driverColumns.map((c) =>
    c.key === 'displayName'
      ? {
          ...c,
          render: (r: FuelDriverRowDto) => (
            <>
              {r.displayName}
              {topGasUser?.userId === r.userId && <Chip size="small" color="warning" variant="outlined" label="Top gasoline user" sx={{ ml: 1 }} />}
            </>
          ),
        }
      : c,
  );

  const exportUnits = () =>
    exportFuelTable({
      title: 'Fuel by unit',
      fileSlug: 'fuel-by-unit',
      meta,
      headers: ['Unit', 'Type', 'Fuel', 'Fill-ups', 'Gallons', 'kWh', 'Cost', 'Estimated mpg', 'Usable fill-ups for mpg', 'Miles used for mpg', 'Low mpg', 'Gallons in previous period'],
      rows: units.map((u) => [u.unitNumber, unitTypeLabel(u.unitType), unitFuelLabel(u.fuelType), u.fillUps, u.gallons, u.kwh, u.cost, u.mpg, u.segmentCount, u.miles, u.lowMpg ? 'Yes' : 'No', u.previousGallons]),
    });

  const exportDrivers = () =>
    exportFuelTable({
      title: 'Fuel by driver',
      fileSlug: 'fuel-by-driver',
      meta,
      headers: ['Driver', 'Fill-ups', 'Gallons', 'Gasoline gallons', 'Cost'],
      rows: drivers.map((d) => [d.displayName, d.fillUps, d.gallons, d.gasolineGallons, d.cost]),
    });

  const exportDrops = () =>
    exportFuelTable({
      title: 'Odometer readings that went down',
      fileSlug: 'fuel-odometer-checks',
      meta,
      headers: ['Date', 'Unit', 'Entered by', 'Reading', 'Previous reading'],
      rows: dataIssues.odometerDrops.map((d) => [d.entryYmd, d.unitNumber, d.driverName, d.mileage, d.previousMileage]),
    });

  const exportMissingCost = () =>
    exportFuelTable({
      title: 'Fill-ups with no cost',
      fileSlug: 'fuel-missing-cost',
      meta,
      headers: ['Date', 'Unit', 'Entered by', 'Gallons'],
      rows: dataIssues.missingCost.map((m) => [m.entryYmd, m.unitNumber, m.driverName, m.gallons]),
    });

  const exportIdle = () =>
    exportFuelTable({
      title: 'Units not fueled in 30 days',
      fileSlug: 'fuel-idle-units',
      meta,
      headers: ['Unit', 'Type', 'Last fill-up'],
      rows: dataIssues.idleUnits.map((u) => [u.unitNumber, unitTypeLabel(u.unitType), u.lastFillYmd]),
    });

  return (
    <Grid container spacing={2}>
      <Grid size={12}>
        <ReportPanel
          title="Fuel by unit"
          description="Estimated miles per gallon comes from the odometer at each fill-up and assumes the tank is filled each time. A unit is marked Low when it is more than 25% below similar units."
          onExport={exportUnits}
          exportDisabled={units.length === 0}
        >
          <ResponsiveTable<FuelUnitRowDto>
            columns={unitColumns}
            rows={units}
            getRowKey={(r) => r.unitId}
            emptyMessage="No fill-ups in this period."
          />
        </ReportPanel>
      </Grid>

      <Grid size={12}>
        <ReportPanel
          title="Fuel by driver"
          description="Who entered the fill-ups in this period"
          onExport={exportDrivers}
          exportDisabled={drivers.length === 0}
        >
          <ResponsiveTable<FuelDriverRowDto>
            columns={driverColumnsWithTop}
            rows={drivers}
            getRowKey={(r) => r.userId}
            emptyMessage="No fill-ups in this period."
          />
        </ReportPanel>
      </Grid>

      <Grid size={12}>
        <ReportPanel
          title="Data checks: odometer readings that went down"
          description="Each reading is lower than the one before it on the same odometer (the same driver, or any driver for a county-wide vehicle), so its miles can't be used"
          onExport={exportDrops}
          exportDisabled={dataIssues.odometerDrops.length === 0}
        >
          <ResponsiveTable<FuelOdometerDropDto>
            columns={dropColumns}
            rows={dataIssues.odometerDrops}
            getRowKey={(r) => r.entryId}
            emptyMessage="No odometer problems in this period."
          />
        </ReportPanel>
      </Grid>

      <Grid size={12}>
        <ReportPanel
          title="Data checks: fill-ups with no cost"
          description={
            dataIssues.missingCostCount > dataIssues.missingCost.length
              ? `${formatNumber(dataIssues.missingCostCount)} fill-ups have no cost; the first ${formatNumber(dataIssues.missingCost.length)} are listed`
              : `${formatNumber(dataIssues.missingCostCount)} fill-up${dataIssues.missingCostCount === 1 ? '' : 's'} in this period with no cost recorded`
          }
          onExport={exportMissingCost}
          exportDisabled={dataIssues.missingCost.length === 0}
        >
          <ResponsiveTable<FuelMissingCostDto>
            columns={missingCostColumns}
            rows={dataIssues.missingCost}
            getRowKey={(r) => r.entryId}
            emptyMessage="Every fill-up in this period has a cost."
          />
        </ReportPanel>
      </Grid>

      <Grid size={12}>
        <ReportPanel
          title="Data checks: units not fueled in 30 days"
          description="Active units with no fill-up in the last 30 days, as of today (not the selected period)"
          onExport={exportIdle}
          exportDisabled={dataIssues.idleUnits.length === 0}
        >
          <ResponsiveTable<FuelIdleUnitDto>
            columns={idleColumns}
            rows={dataIssues.idleUnits}
            getRowKey={(r) => r.unitId}
            emptyMessage="Every active unit has been fueled in the last 30 days."
          />
        </ReportPanel>
      </Grid>
    </Grid>
  );
}
