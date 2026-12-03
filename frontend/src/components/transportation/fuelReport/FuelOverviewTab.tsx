/**
 * Overview tab: four headline cards, the gallons-per-week trend against the previous period,
 * what needs attention, the gas-limit pace, tank levels and trip fill-ups. The gas limit and the
 * tank levels describe right now; everything else describes the selected period.
 */

import { Box, Button, Grid, LinearProgress, Typography } from '@mui/material';
import AttachMoneyIcon from '@mui/icons-material/AttachMoney';
import LocalGasStationIcon from '@mui/icons-material/LocalGasStation';
import SpeedIcon from '@mui/icons-material/Speed';
import TrendingUpIcon from '@mui/icons-material/TrendingUp';
import type { FuelReportDto } from '@/types/fuelReport.types';
import { EmptyText, StatCard, WidgetCard, useTones } from '@/components/common/StatWidgets';
import { ActivityTrendChart } from '@/components/reports/ActivityTrendChart';
import { ChangeText } from '@/components/reports/ChangeText';
import { ReportPanel } from '@/components/reports/ReportPanel';
import { formatMoney, formatNumber } from '@/components/reports/reportFormat';
import { FuelLevelBar } from '../FuelLevelBar';
import { FuelAttentionList } from './FuelAttentionList';
import { daysLeftText, formatGallons, formatMpg, formatPrice, tankFuelLabel } from './fuelFormat';

function trendSentence(current: number, previous: number | null): string {
  if (previous === null) return `${formatGallons(current)} gallons used. There is nothing to compare with: no fill-ups in the previous period.`;
  if (current === 0 && previous === 0) return 'No fuel was used in this period or the one before it.';
  const diff = current - previous;
  if (diff === 0) return `${formatGallons(current)} gallons used, the same as the previous period.`;
  const share = previous > 0 ? ` (${Math.abs(Math.round((diff / previous) * 100))}%)` : '';
  return `${formatGallons(current)} gallons used, ${formatGallons(Math.abs(diff))} ${diff > 0 ? 'more' : 'fewer'} than the previous period${share}.`;
}

export function FuelOverviewTab({ data, onOpenTanks }: { data: FuelReportDto; onOpenTanks: () => void }) {
  const tones = useTones();
  const { totals, previousTotals, gasLimit, efficiency, trend, trips, tanks } = data;
  const diesel = efficiency.find((e) => e.fuelType === 'DIESEL');
  const gasoline = efficiency.find((e) => e.fuelType === 'GASOLINE');

  const gallonsDetail = [
    `Diesel ${formatGallons(totals.dieselGallons)}`,
    `Gasoline ${formatGallons(totals.gasolineGallons)}`,
    ...(totals.otherGallons > 0 ? [`Other ${formatGallons(totals.otherGallons)}`] : []),
  ].join(' · ');

  const paceTone =
    gasLimit === null ? tones.statusOpen : gasLimit.percentProjected >= 100 ? tones.error : gasLimit.percentProjected >= 90 ? tones.warning : tones.statusOpen;
  const overBy = gasLimit ? gasLimit.projectedGallons - gasLimit.limitGallons : 0;

  const trendSeries = [
    // Two clearly different colours in light AND dark mode (primary and statusOpen are the same blue in dark mode)
    { id: 'current', name: 'This period', label: `This period · ${formatGallons(totals.gallons)} gal`, data: trend.current, color: tones.statusOpen },
    { id: 'previous', name: 'Previous period', label: `Previous period · ${previousTotals ? formatGallons(previousTotals.gallons) : 'no fill-ups'}`, data: trend.previous, color: tones.priorityLow },
  ];

  return (
    <Grid container spacing={2}>
      <Grid size={{ xs: 12, sm: 6, md: 3 }}>
        <StatCard
          label="Gallons used"
          value={formatGallons(totals.gallons)}
          sub={
            <ChangeText
              current={totals.gallons}
              previous={previousTotals ? previousTotals.gallons : null}
              better="neutral"
              format={formatGallons}
              noPreviousText="No comparison: no fill-ups in the previous period"
            />
          }
          sub2={
            totals.fillUps === 0
              ? 'No fill-ups in this period'
              : `${gallonsDetail}${totals.kwh > 0 ? ` · Electric ${formatGallons(totals.kwh)} kWh (not in gallons)` : ''}`
          }
          tone={tones.statusOpen}
          icon={<LocalGasStationIcon />}
        />
      </Grid>
      <Grid size={{ xs: 12, sm: 6, md: 3 }}>
        <StatCard
          label="Fuel spend"
          value={formatMoney(totals.cost)}
          sub={
            <ChangeText
              current={totals.cost}
              previous={previousTotals ? previousTotals.cost : null}
              better="neutral"
              format={formatMoney}
              noPreviousText="No comparison: no fill-ups in the previous period"
            />
          }
          sub2={
            totals.fillUps === 0
              ? 'No fill-ups in this period'
              : `${totals.costPerGallon === null ? '' : `${formatPrice(totals.costPerGallon)} per gallon · `}Cost recorded on ${formatNumber(totals.fillUpsWithCost)} of ${formatNumber(totals.fillUps)} fill-ups`
          }
          tone={tones.priorityLow}
          icon={<AttachMoneyIcon />}
        />
      </Grid>
      <Grid size={{ xs: 12, sm: 6, md: 3 }}>
        <StatCard
          label="Gas limit, this month"
          value={gasLimit ? `${Math.round(gasLimit.percentUsed)}%` : '—'}
          sub={
            gasLimit
              ? `${formatGallons(gasLimit.usedGallons)} of ${formatGallons(gasLimit.limitGallons)} gal used so far`
              : 'No gas limit is set'
          }
          sub2={
            gasLimit
              ? `On pace for ${formatGallons(gasLimit.projectedGallons)} gal (${Math.round(gasLimit.percentProjected)}%) by month end`
              : 'A transportation director can set one in Settings'
          }
          tone={paceTone}
          icon={<TrendingUpIcon />}
        />
      </Grid>
      <Grid size={{ xs: 12, sm: 6, md: 3 }}>
        <StatCard
          label="Diesel efficiency (est.)"
          value={diesel?.mpg == null ? '—' : <>{formatMpg(diesel.mpg)}<Typography component="span" variant="body1" color="text.secondary"> mpg</Typography></>}
          sub={
            diesel?.mpg == null
              ? 'Not enough fill-ups with odometer readings'
              : (
                <ChangeText
                  current={diesel.mpg}
                  previous={diesel.previousMpg}
                  better="higher"
                  format={formatMpg}
                  noPreviousText="No comparison: not enough data in the previous period"
                />
              )
          }
          sub2={`${formatNumber(diesel?.unitsMeasured ?? 0)} diesel unit${diesel?.unitsMeasured === 1 ? '' : 's'} measured${gasoline?.mpg == null ? '' : ` · Gasoline ${formatMpg(gasoline.mpg)} mpg`}`}
          tone={tones.statusInProgress}
          icon={<SpeedIcon />}
        />
      </Grid>

      <Grid size={12}>
        <ReportPanel title="Are we using more fuel?" description="Gallons used in each 7-day block of the period, against the previous period">
          {trend.labels.length > 0 && (
            <ActivityTrendChart title="Gallons of fuel used per 7-day block" labels={trend.labels} series={trendSeries} />
          )}
          <Typography variant="body2" sx={{ mt: 1, p: 1, borderRadius: 1, bgcolor: 'action.hover' }}>
            {trendSentence(totals.gallons, previousTotals ? previousTotals.gallons : null)}
          </Typography>
        </ReportPanel>
      </Grid>

      <Grid size={{ xs: 12, md: 7 }}>
        <ReportPanel title="Needs attention" description="Low tanks, odd readings and missing costs">
          <FuelAttentionList data={data} />
        </ReportPanel>
      </Grid>
      <Grid size={{ xs: 12, md: 5 }}>
        <ReportPanel title="Gas limit pace" description="Gasoline used so far this month against the limit in Settings">
          {gasLimit === null ? (
            <Typography variant="body2" color="text.secondary">No gas limit is set.</Typography>
          ) : (
            <Box>
              <Box sx={{ position: 'relative', pt: 1 }}>
                <LinearProgress
                  variant="determinate"
                  value={Math.min(gasLimit.percentUsed, 100)}
                  aria-label="Gasoline used this month"
                  aria-valuetext={`${formatGallons(gasLimit.usedGallons)} of ${formatGallons(gasLimit.limitGallons)} gallons`}
                  sx={{ height: 12, borderRadius: 6 }}
                />
                {/* Where the month is heading at the current daily rate */}
                <Box
                  aria-hidden
                  sx={{
                    position: 'absolute', top: 0, bottom: -4, width: 3, borderRadius: 1, bgcolor: paceTone,
                    left: `calc(${Math.min(gasLimit.percentProjected, 100)}% - 1.5px)`,
                  }}
                />
              </Box>
              <Box sx={{ display: 'flex', justifyContent: 'space-between', mt: 0.5 }}>
                <Typography variant="caption" color="text.secondary">0</Typography>
                <Typography variant="caption" color="text.secondary">Limit {formatGallons(gasLimit.limitGallons)} gal</Typography>
              </Box>
              <Typography variant="body2" sx={{ mt: 1, p: 1, borderRadius: 1, bgcolor: 'action.hover' }}>
                {overBy > 0
                  ? `At this rate gasoline ends the month about ${formatGallons(overBy)} gal over the limit.`
                  : `At this rate gasoline ends the month about ${formatGallons(Math.abs(overBy))} gal under the limit.`}
              </Typography>
              <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5 }}>
                Day {gasLimit.daysElapsed} of {gasLimit.daysInMonth}. The marker is the projection; the bar is use so far.
              </Typography>
            </Box>
          )}
        </ReportPanel>
      </Grid>

      <Grid size={{ xs: 12, md: 7 }}>
        <ReportPanel title="Tank levels" description="Right now. Days left use the last 30 days of fuel dispensed.">
          {tanks.length === 0 ? (
            <Typography variant="body2" color="text.secondary">No active tanks. Tanks are added on the Fuel Stations page.</Typography>
          ) : (
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
              {tanks.map((tank) => (
                <Box key={tank.tankId}>
                  <Box sx={{ display: 'flex', justifyContent: 'space-between', gap: 1 }}>
                    <Typography variant="body2" fontWeight={600}>
                      {tank.stationName} · {tankFuelLabel(tank.fuelType)}{tank.label ? ` (${tank.label})` : ''}
                    </Typography>
                    <Typography variant="body2" color="text.secondary" sx={{ textAlign: 'right' }}>
                      {daysLeftText(tank.daysLeft, tank.runOutYmd)}
                    </Typography>
                  </Box>
                  <FuelLevelBar
                    percentFull={tank.percentFull}
                    threshold={tank.alertThresholdPercent}
                    gallonsCurrent={tank.currentGallons}
                    gallonsCapacity={tank.capacityGallons}
                  />
                </Box>
              ))}
              <Button size="small" onClick={onOpenTanks} sx={{ alignSelf: 'flex-start' }}>
                Open Tanks &amp; supply
              </Button>
            </Box>
          )}
        </ReportPanel>
      </Grid>
      <Grid size={{ xs: 12, md: 5 }}>
        <WidgetCard title="Trip fill-ups (outside stations)">
          <Typography variant="h4" fontWeight={700} sx={{ my: 0.5 }}>{formatNumber(trips.count)}</Typography>
          <Typography variant="body2" color="text.secondary">
            <ChangeText
              current={trips.count}
              previous={trips.previousCount > 0 ? trips.previousCount : null}
              better="neutral"
              format={formatNumber}
              noPreviousText="No trip fill-ups in the previous period"
            />
          </Typography>
          {trips.count === 0 ? (
            <EmptyText>No trip fill-ups in this period.</EmptyText>
          ) : (
            <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
              {formatGallons(trips.gallons)} gal known
              {trips.missingGallons > 0 ? ` · ${formatNumber(trips.missingGallons)} with no amount recorded` : ''}
              {trips.cost > 0 ? ` · ${formatMoney(trips.cost)}` : ''}
            </Typography>
          )}
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>
            Not included in the district totals above.
          </Typography>
        </WidgetCard>
      </Grid>
    </Grid>
  );
}
