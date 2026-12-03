/**
 * Small dashboard-style building blocks shared by the Device Management dashboard and the
 * Reports page: tone colours, a metric card, a titled panel, an empty-state line and ranked
 * horizontal bars. Colours come from theme palette tokens only (defined for light and dark in
 * theme.ts); `theme.vars` resolves to CSS variables, so they follow the colour scheme.
 */

import { Box, Card, CardContent, Typography, useTheme } from '@mui/material';

export function useTones() {
  const theme = useTheme();
  const p = (theme.vars ?? theme).palette;
  return {
    primary:         p.primary.main,
    warning:         p.warning.main,
    error:           p.error.main,
    statusOpen:      p.statusOpen.main,
    statusInProgress: p.statusInProgress.main,
    statusLongTerm:  p.statusLongTerm.main,
    statusOnHold:    p.statusOnHold.main,
    priorityLow:     p.priorityLow.main,
    priorityMedium:  p.priorityMedium.main,
    priorityHigh:    p.priorityHigh.main,
    priorityUrgent:  p.priorityUrgent.main,
  };
}
export type Tones = ReturnType<typeof useTones>;

export function StatCard({
  label, value, sub, sub2, tone, icon,
}: {
  label: string;
  value: React.ReactNode;
  sub: React.ReactNode;
  sub2?: React.ReactNode;
  tone: string;
  icon: React.ReactNode;
}) {
  return (
    <Card sx={{ height: '100%', borderTop: 3, borderTopStyle: 'solid', borderTopColor: tone }}>
      <CardContent>
        <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 1 }}>
          <Box sx={{ minWidth: 0 }}>
            <Typography variant="overline" color="text.secondary">{label}</Typography>
            <Typography variant="h4" fontWeight={700} sx={{ my: 0.5 }}>{value}</Typography>
          </Box>
          <Box
            aria-hidden
            sx={{
              width: 40, height: 40, borderRadius: '50%', flexShrink: 0,
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              color: tone,
              bgcolor: `color-mix(in srgb, ${tone} 16%, transparent)`,
            }}
          >
            {icon}
          </Box>
        </Box>
        <Typography variant="body2" color="text.secondary">{sub}</Typography>
        {sub2 && <Typography variant="body2" color="text.secondary">{sub2}</Typography>}
      </CardContent>
    </Card>
  );
}

export function WidgetCard({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <Card sx={{ height: '100%' }}>
      <CardContent>
        <Typography variant="overline" color="text.secondary">{title}</Typography>
        {children}
      </CardContent>
    </Card>
  );
}

export function EmptyText({ children }: { children: React.ReactNode }) {
  return <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>{children}</Typography>;
}

/** Horizontal bars ranked by value; the tone steps down with each rank. */
export function RankedBars({
  rows, tone,
}: {
  rows: { key: string; label: string; caption?: string; value: number }[];
  tone: string;
}) {
  const max = Math.max(...rows.map((r) => r.value), 1);
  return (
    <Box sx={{ mt: 1.5, display: 'flex', flexDirection: 'column', gap: 1.25 }}>
      {rows.map((row, rank) => (
        <Box key={row.key}>
          <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 1 }}>
            <Typography variant="body2" noWrap title={row.label}>{row.label}</Typography>
            <Typography variant="body2" fontWeight={700}>{row.value}</Typography>
          </Box>
          <Box sx={{ height: 10, borderRadius: 1, bgcolor: 'action.hover', overflow: 'hidden' }}>
            <Box
              sx={{
                height: '100%',
                width: `${Math.max(Math.round((row.value / max) * 100), 3)}%`,
                bgcolor: tone,
                opacity: Math.max(1 - rank * 0.15, 0.4),
                borderRadius: 1,
              }}
            />
          </Box>
          {row.caption && (
            <Typography variant="caption" color="text.secondary">{row.caption}</Typography>
          )}
        </Box>
      ))}
    </Box>
  );
}
