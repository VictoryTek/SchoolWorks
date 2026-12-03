/**
 * Tanks & supply tab: every active tank with its level, daily use and run-out estimate, and the
 * deliveries made in the selected period. Levels are right now; deliveries follow the period.
 */

import { Link as RouterLink } from 'react-router-dom';
import { Box, Button, Chip, Grid, Typography } from '@mui/material';
import type { FuelDeliveryDto, FuelReportDto, FuelTankReportDto } from '@/types/fuelReport.types';
import { EmptyText, WidgetCard } from '@/components/common/StatWidgets';
import { ReportPanel } from '@/components/reports/ReportPanel';
import { formatMoney } from '@/components/reports/reportFormat';
import { ResponsiveTable } from '@/components/responsive';
import type { Column } from '@/components/responsive';
import { FuelLevelBar } from '../FuelLevelBar';
import { exportFuelTable } from './fuelExport';
import { daysLeftText, formatGallons, formatPrice, formatYmdDate, tankFuelLabel } from './fuelFormat';

const deliveryColumns: Column<FuelDeliveryDto>[] = [
  { key: 'deliveryYmd', label: 'Date', isPrimary: true, render: (r) => formatYmdDate(r.deliveryYmd, true) },
  { key: 'tank', label: 'Tank', isSecondary: true, render: (r) => `${r.stationName} · ${r.tankLabel}` },
  { key: 'gallons', label: 'Gallons', align: 'right', render: (r) => formatGallons(r.gallons) },
  { key: 'pricePerGallon', label: 'Price per gallon', align: 'right', render: (r) => formatPrice(r.pricePerGallon) },
  { key: 'totalCost', label: 'Total', align: 'right', render: (r) => (r.totalCost === null ? '—' : formatMoney(r.totalCost)) },
  { key: 'vendorName', label: 'Vendor', render: (r) => r.vendorName ?? '—' },
];

function TankCard({ tank }: { tank: FuelTankReportDto }) {
  return (
    <WidgetCard title={tank.stationName}>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 1, mb: 1 }}>
        <Typography variant="subtitle1" fontWeight={700}>
          {tankFuelLabel(tank.fuelType)}{tank.label ? ` · ${tank.label}` : ''}
        </Typography>
        {tank.belowAlert && <Chip size="small" color="error" label="Below alert level" />}
      </Box>
      <FuelLevelBar
        percentFull={tank.percentFull}
        threshold={tank.alertThresholdPercent}
        gallonsCurrent={tank.currentGallons}
        gallonsCapacity={tank.capacityGallons}
      />
      <Box component="dl" sx={{ m: 0, mt: 1.5, display: 'grid', gridTemplateColumns: 'auto 1fr', columnGap: 2, rowGap: 0.5 }}>
        <Typography component="dt" variant="body2" color="text.secondary">Alert level</Typography>
        <Typography component="dd" variant="body2" sx={{ m: 0, textAlign: 'right' }}>
          {tank.alertThresholdPercent}%{tank.alertEnabled ? '' : ' (alerts off)'}
        </Typography>
        <Typography component="dt" variant="body2" color="text.secondary">Used per day</Typography>
        <Typography component="dd" variant="body2" sx={{ m: 0, textAlign: 'right' }}>
          {tank.usePerDay === null ? 'No use in 30 days' : `${formatGallons(tank.usePerDay)} gal`}
        </Typography>
        <Typography component="dt" variant="body2" color="text.secondary">Supply lasts</Typography>
        <Typography component="dd" variant="body2" sx={{ m: 0, textAlign: 'right' }}>
          {daysLeftText(tank.daysLeft, tank.runOutYmd)}
        </Typography>
        <Typography component="dt" variant="body2" color="text.secondary">Last delivery</Typography>
        <Typography component="dd" variant="body2" sx={{ m: 0, textAlign: 'right' }}>
          {tank.lastDeliveryYmd
            ? `${formatYmdDate(tank.lastDeliveryYmd, true)}${tank.lastDeliveryGallons === null ? '' : ` · ${formatGallons(tank.lastDeliveryGallons)} gal`}`
            : 'None recorded'}
        </Typography>
      </Box>
    </WidgetCard>
  );
}

export function FuelTanksTab({ data }: { data: FuelReportDto }) {
  const { tanks, deliveries, meta } = data;

  const exportTanks = () =>
    exportFuelTable({
      title: 'Fuel tanks',
      fileSlug: 'fuel-tanks',
      meta,
      headers: ['Station', 'Fuel', 'Tank', 'Capacity (gal)', 'Current (gal)', 'Percent full', 'Alert level (%)', 'Used per day (gal)', 'Days left', 'Runs out', 'Last delivery', 'Last delivery (gal)'],
      rows: tanks.map((t) => [
        t.stationName, tankFuelLabel(t.fuelType), t.label, t.capacityGallons, t.currentGallons, t.percentFull,
        t.alertThresholdPercent, t.usePerDay, t.daysLeft, t.runOutYmd, t.lastDeliveryYmd, t.lastDeliveryGallons,
      ]),
    });

  const exportDeliveries = () =>
    exportFuelTable({
      title: 'Fuel deliveries',
      fileSlug: 'fuel-deliveries',
      meta,
      headers: ['Date', 'Station', 'Tank', 'Fuel', 'Gallons', 'Price per gallon', 'Total', 'Vendor'],
      rows: deliveries.map((d) => [d.deliveryYmd, d.stationName, d.tankLabel, tankFuelLabel(d.fuelType), d.gallons, d.pricePerGallon, d.totalCost, d.vendorName]),
    });

  return (
    <Grid container spacing={2}>
      <Grid size={12}>
        <ReportPanel
          title="Tanks right now"
          description="Level, use over the last 30 days and when each tank would run out at that rate"
          onExport={exportTanks}
          exportDisabled={tanks.length === 0}
        >
          {tanks.length === 0 ? (
            <EmptyText>No active tanks. Tanks are added on the Fuel Stations page.</EmptyText>
          ) : (
            <Grid container spacing={2}>
              {tanks.map((tank) => (
                <Grid key={tank.tankId} size={{ xs: 12, sm: 6, lg: 4 }}>
                  <TankCard tank={tank} />
                </Grid>
              ))}
            </Grid>
          )}
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1.5 }}>
            Levels are calculated (starting fill plus deliveries minus fuel logged), not measured.
          </Typography>
          <Button component={RouterLink} to="/transportation/fuel-stations" size="small" sx={{ mt: 1 }}>
            Manage tanks and log deliveries
          </Button>
        </ReportPanel>
      </Grid>

      <Grid size={12}>
        <ReportPanel
          title="Deliveries in this period"
          description="Fuel delivered to the tanks, with the price paid"
          onExport={exportDeliveries}
          exportDisabled={deliveries.length === 0}
        >
          <ResponsiveTable<FuelDeliveryDto>
            columns={deliveryColumns}
            rows={deliveries}
            getRowKey={(r) => r.id}
            emptyMessage="No deliveries in this period."
          />
        </ReportPanel>
      </Grid>
    </Grid>
  );
}
