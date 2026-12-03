import { Alert, Box, CircularProgress, Grid, Typography } from '@mui/material';
import { BarChart } from '@mui/x-charts/BarChart';
import { PieChart } from '@mui/x-charts/PieChart';
import LaptopMacIcon from '@mui/icons-material/LaptopMac';
import BuildIcon from '@mui/icons-material/Build';
import ReportProblemIcon from '@mui/icons-material/ReportProblem';
import AttachMoneyIcon from '@mui/icons-material/AttachMoney';
import type { DashboardData, DamageByGradeItem } from '../../types/checkoutReport.types';
import { gradeLevelLabel } from '../../constants/gradeLevel';
import { useIsMobile } from '../../hooks/useResponsive';
import { EmptyText, RankedBars, StatCard, WidgetCard, useTones, type Tones } from '../common/StatWidgets';
import { DAMAGE_TYPES, SEVERITIES } from './damageOptions';

interface DashboardWidgetsProps {
  data:          DashboardData | undefined;
  isLoading:     boolean;
  gradeData?:    DamageByGradeItem[];
  gradeLoading?: boolean;
}

// Colours (useTones), StatCard, WidgetCard, EmptyText and RankedBars live in
// components/common/StatWidgets.tsx so the Reports page can share them.

// ---------------------------------------------------------------------------
// Formatting helpers
// ---------------------------------------------------------------------------

const money = (value: string | number) =>
  Number(value).toLocaleString('en-US', { style: 'currency', currency: 'USD' });

const humanize = (key: string) =>
  key.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

const damageTypeLabel = (type: string) => DAMAGE_TYPES.find((t) => t.value === type)?.label ?? humanize(type);
const severityLabel   = (sev: string)  => SEVERITIES.find((s) => s.value === sev)?.label ?? humanize(sev);

/** 'YYYY-MM' → 'Aug' (built from the parts, never `new Date('YYYY-MM')`, which parses as UTC). */
function monthLabel(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleString('en-US', { month: 'short' });
}

/** 'YYYY-MM-DD' → 'Nov 3' */
function weekLabel(weekStart: string): string {
  const [y, m, d] = weekStart.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleString('en-US', { month: 'short', day: 'numeric' });
}

/** Index signature is required by @mui/x-charts' dataset typing. */
interface ChartDatum {
  [key: string]: unknown;
  label: string;
}

// ---------------------------------------------------------------------------
// Small building blocks
// ---------------------------------------------------------------------------

function ScopeBanner({ data }: { data: DashboardData }) {
  if (data.scopeStatus === 'unresolved') {
    return (
      <Alert severity="warning" sx={{ mb: 2 }}>
        No school is on file for your account — contact IT to have your office location set so
        your dashboard can show your school's data.
      </Alert>
    );
  }
  if (data.scopeStatus === 'scoped') {
    return (
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        Showing data for: {data.scopedLocationNames.join(', ')}
      </Typography>
    );
  }
  return null;
}

/** One bar split into proportional segments, with a legend underneath. */
function SegmentedBar({
  segments, format,
}: {
  segments: { key: string; label: string; value: number; color: string }[];
  format?: (value: number) => string;
}) {
  const total = segments.reduce((s, x) => s + x.value, 0);
  return (
    <Box sx={{ mt: 1.5 }}>
      <Box sx={{ display: 'flex', height: 14, borderRadius: 1, overflow: 'hidden', bgcolor: 'action.hover' }}>
        {segments.filter((s) => s.value > 0).map((s) => (
          <Box
            key={s.key}
            title={`${s.label}: ${format ? format(s.value) : s.value}`}
            sx={{ width: `${(s.value / total) * 100}%`, bgcolor: s.color }}
          />
        ))}
      </Box>
      <Box sx={{ mt: 1.5, display: 'flex', flexDirection: 'column', gap: 0.5 }}>
        {segments.map((s) => (
          <Box key={s.key} sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            <Box aria-hidden sx={{ width: 10, height: 10, borderRadius: '50%', bgcolor: s.color, flexShrink: 0 }} />
            <Typography variant="body2" sx={{ flex: 1 }}>{s.label}</Typography>
            <Typography variant="body2" fontWeight={600}>{format ? format(s.value) : s.value}</Typography>
          </Box>
        ))}
      </Box>
    </Box>
  );
}

// ---------------------------------------------------------------------------
// Widgets
// ---------------------------------------------------------------------------

function KpiStrip({ data, tones }: { data: DashboardData; tones: Tones }) {
  return (
    <>
      <Grid size={{ xs: 12, sm: 6, md: 3 }}>
        <StatCard
          label="Active Checkouts"
          value={data.activeCheckoutsCount}
          sub="devices currently checked out"
          sub2={`${data.recentReturnsCount} returned in the last 30 days`}
          tone={tones.primary}
          icon={<LaptopMacIcon />}
        />
      </Grid>
      <Grid size={{ xs: 12, sm: 6, md: 3 }}>
        <StatCard
          label="In Repair"
          value={data.devicesInRepairCount}
          sub={`avg ${data.devicesInRepairAvgDays.toFixed(1)} days in shop`}
          sub2={
            data.avgRepairTurnaroundDays === null
              ? undefined
              : `${data.avgRepairTurnaroundDays.toFixed(1)} day average turnaround this year`
          }
          tone={tones.warning}
          icon={<BuildIcon />}
        />
      </Grid>
      <Grid size={{ xs: 12, sm: 6, md: 3 }}>
        <StatCard
          label="Open Incidents"
          value={data.openIncidentsCount}
          sub="not yet closed"
          sub2={`${data.incidentsAwaitingInvoice} awaiting invoice`}
          tone={tones.statusInProgress}
          icon={<ReportProblemIcon />}
        />
      </Grid>
      <Grid size={{ xs: 12, sm: 6, md: 3 }}>
        <StatCard
          label="Outstanding Balance"
          value={money(data.outstandingInvoiceTotal)}
          sub={`${data.outstandingInvoiceCount} unpaid invoice${data.outstandingInvoiceCount === 1 ? '' : 's'}`}
          sub2={`${data.overdueInvoiceCount} past due`}
          tone={tones.error}
          icon={<AttachMoneyIcon />}
        />
      </Grid>
    </>
  );
}

function MonthlyTrend({ data, tones, chartHeight }: { data: DashboardData; tones: Tones; chartHeight: number }) {
  const total = data.damageIncidentsThisYear.reduce((s, m) => s + m.count, 0);
  const dataset: (ChartDatum & { value: number })[] = data.damageIncidentsThisYear.map((m) => ({
    label: monthLabel(m.month),
    value: m.count,
  }));
  return (
    <WidgetCard title="Damage Incidents — Academic Year">
      {total === 0 ? (
        <EmptyText>No incidents this academic year</EmptyText>
      ) : (
        <BarChart
          dataset={dataset}
          xAxis={[{ dataKey: 'label', scaleType: 'band' }]}
          yAxis={[{ tickMinStep: 1 }]}
          series={[{
            dataKey:  'value',
            label:    'Incidents',
            color:    tones.statusOpen,
            barLabel: (item) => (item.value ? String(item.value) : null),
          }]}
          height={chartHeight}
          borderRadius={6}
          hideLegend
        />
      )}
    </WidgetCard>
  );
}

function DamageTypeDonut({ data, tones, chartHeight }: { data: DashboardData; tones: Tones; chartHeight: number }) {
  const ramp = [
    tones.statusOpen, tones.priorityHigh, tones.statusLongTerm, tones.statusInProgress,
    tones.priorityMedium, tones.priorityUrgent, tones.statusOnHold, tones.priorityLow,
  ];
  const slices = data.damageByType.map((t, i) => ({
    id:    t.type,
    label: damageTypeLabel(t.type),
    value: t.count,
    color: ramp[i % ramp.length],
  }));
  return (
    <WidgetCard title="Damage by Type">
      {slices.length === 0 ? (
        <EmptyText>No data</EmptyText>
      ) : (
        <>
          <PieChart
            series={[{
              data:           slices,
              innerRadius:    chartHeight * 0.22,
              paddingAngle:   2,
              cornerRadius:   4,
              highlightScope: { fade: 'global', highlight: 'item' },
            }]}
            height={chartHeight}
            hideLegend
          />
          <Box sx={{ mt: 1, display: 'flex', flexDirection: 'column', gap: 0.5 }}>
            {slices.map((s) => (
              <Box key={s.id} sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                <Box aria-hidden sx={{ width: 10, height: 10, borderRadius: '50%', bgcolor: s.color, flexShrink: 0 }} />
                <Typography variant="body2" sx={{ flex: 1 }}>{s.label}</Typography>
                <Typography variant="body2" fontWeight={600}>{s.value}</Typography>
              </Box>
            ))}
          </Box>
        </>
      )}
    </WidgetCard>
  );
}

function TopModels({ data, tones }: { data: DashboardData; tones: Tones }) {
  return (
    <WidgetCard title="Top Damaged Models — Academic Year">
      {data.topDamagedModels.length === 0 ? (
        <EmptyText>No data</EmptyText>
      ) : (
        <RankedBars
          tone={tones.statusInProgress}
          rows={data.topDamagedModels.map((m, i) => ({
            key:     `${i}-${m.brandName ?? ''}-${m.modelName}`,
            label:   m.brandName ? `${m.brandName} ${m.modelName}` : m.modelName,
            caption: `across ${m.deviceCount} device${m.deviceCount === 1 ? '' : 's'}`,
            value:   m.incidentCount,
          }))}
        />
      )}
    </WidgetCard>
  );
}

function GradeBars({
  gradeData, gradeLoading, tones,
}: { gradeData?: DamageByGradeItem[]; gradeLoading?: boolean; tones: Tones }) {
  // Ranked by volume (the API returns grade order); ties keep grade order.
  const ranked = [...(gradeData ?? [])].sort((a, b) => b.incidentCount - a.incidentCount);
  return (
    <WidgetCard title="Damage by Grade — Academic Year">
      {gradeLoading ? (
        <Box sx={{ display: 'flex', justifyContent: 'center', mt: 2 }}><CircularProgress size={24} /></Box>
      ) : ranked.length === 0 ? (
        <EmptyText>No grade-level data this academic year</EmptyText>
      ) : (
        <RankedBars
          tone={tones.statusLongTerm}
          rows={ranked.map((r) => ({
            key:   String(r.gradeLevel),
            label: gradeLevelLabel(r.gradeLevel),
            value: r.incidentCount,
          }))}
        />
      )}
    </WidgetCard>
  );
}

function SeverityMix({ data, tones }: { data: DashboardData; tones: Tones }) {
  const colors: Record<string, string> = {
    minor:      tones.priorityLow,
    moderate:   tones.priorityMedium,
    severe:     tones.priorityHigh,
    total_loss: tones.priorityUrgent,
  };
  return (
    <WidgetCard title="Severity Mix">
      {data.damageBySeverity.length === 0 ? (
        <EmptyText>No data</EmptyText>
      ) : (
        <SegmentedBar
          segments={data.damageBySeverity.map((s) => ({
            key:   s.severity,
            label: severityLabel(s.severity),
            value: s.count,
            color: colors[s.severity] ?? tones.statusOnHold,
          }))}
        />
      )}
    </WidgetCard>
  );
}

function CheckoutActivity({ data, tones, chartHeight }: { data: DashboardData; tones: Tones; chartHeight: number }) {
  const total = data.checkoutActivity.reduce((s, w) => s + w.checkedOut + w.returned, 0);
  const dataset: (ChartDatum & { checkedOut: number; returned: number })[] = data.checkoutActivity.map((w) => ({
    label:      weekLabel(w.weekStart),
    checkedOut: w.checkedOut,
    returned:   w.returned,
  }));
  return (
    <WidgetCard title="Checkout Activity — Last 8 Weeks">
      {total === 0 ? (
        <EmptyText>No checkouts or returns in the last 8 weeks</EmptyText>
      ) : (
        <BarChart
          dataset={dataset}
          xAxis={[{ dataKey: 'label', scaleType: 'band' }]}
          yAxis={[{ tickMinStep: 1 }]}
          series={[
            { dataKey: 'checkedOut', label: 'Checked out', color: tones.statusOpen },
            { dataKey: 'returned',   label: 'Returned',    color: tones.statusLongTerm },
          ]}
          height={chartHeight}
          borderRadius={4}
        />
      )}
    </WidgetCard>
  );
}

function InvoiceRecovery({ data, tones }: { data: DashboardData; tones: Tones }) {
  const { billed, collected, outstanding, waived } = data.invoiceRecovery;
  const collectible = Number(collected) + Number(outstanding); // waived invoices are not owed
  const rate = collectible > 0 ? Math.round((Number(collected) / collectible) * 100) : null;
  return (
    <WidgetCard title="Invoice Recovery — Academic Year">
      {Number(billed) === 0 ? (
        <EmptyText>No invoices this academic year</EmptyText>
      ) : (
        <>
          <Box sx={{ display: 'flex', alignItems: 'baseline', gap: 1, mt: 1 }}>
            <Typography variant="h4" fontWeight={700}>{rate === null ? '—' : `${rate}%`}</Typography>
            <Typography variant="body2" color="text.secondary">of billed amount collected (waived excluded)</Typography>
          </Box>
          <SegmentedBar
            format={(v) => money(v)}
            segments={[
              { key: 'collected',   label: 'Collected',   value: Number(collected),   color: tones.priorityLow },
              { key: 'outstanding', label: 'Outstanding', value: Number(outstanding), color: tones.priorityMedium },
              { key: 'waived',      label: 'Waived',      value: Number(waived),      color: tones.statusOnHold },
            ]}
          />
        </>
      )}
    </WidgetCard>
  );
}

// ---------------------------------------------------------------------------
// Dashboard
// ---------------------------------------------------------------------------

export function DashboardWidgets({ data, isLoading, gradeData, gradeLoading }: DashboardWidgetsProps) {
  const isMobile = useIsMobile();
  const tones = useTones();

  if (isLoading) {
    return (
      <Box sx={{ display: 'flex', justifyContent: 'center', mt: 4 }}>
        <CircularProgress />
      </Box>
    );
  }

  if (!data) return null;

  // The only mobile/desktop difference is layout-level: chart heights.
  const chartHeight = isMobile ? 220 : 280;

  return (
    <Box>
      <ScopeBanner data={data} />
      <Grid container spacing={isMobile ? 2 : 3}>
        <KpiStrip data={data} tones={tones} />

        <Grid size={{ xs: 12, md: 8 }}>
          <MonthlyTrend data={data} tones={tones} chartHeight={chartHeight} />
        </Grid>
        <Grid size={{ xs: 12, md: 4 }}>
          <DamageTypeDonut data={data} tones={tones} chartHeight={isMobile ? 200 : 220} />
        </Grid>

        <Grid size={{ xs: 12, md: 4 }}>
          <TopModels data={data} tones={tones} />
        </Grid>
        <Grid size={{ xs: 12, md: 4 }}>
          <GradeBars gradeData={gradeData} gradeLoading={gradeLoading} tones={tones} />
        </Grid>
        <Grid size={{ xs: 12, md: 4 }}>
          <SeverityMix data={data} tones={tones} />
        </Grid>

        <Grid size={{ xs: 12, md: 7 }}>
          <CheckoutActivity data={data} tones={tones} chartHeight={chartHeight} />
        </Grid>
        <Grid size={{ xs: 12, md: 5 }}>
          <InvoiceRecovery data={data} tones={tones} />
        </Grid>
      </Grid>
    </Box>
  );
}
