/**
 * Weekly trend line chart. The chart is a picture, so it carries a text alternative
 * (`title` + `desc` listing every week's numbers) and the callers also print the headline
 * sentence next to it.
 */

import { Box } from '@mui/material';
import { LineChart } from '@mui/x-charts/LineChart';
import { useIsMobile } from '../../hooks/useResponsive';

export interface TrendSeries {
  id: string;
  /** Plain name, used in the text description read by screen readers */
  name: string;
  /** Legend text (may include the period total) */
  label: string;
  /** null leaves a gap (the series has no value for that label) */
  data: (number | null)[];
  /** A theme palette colour (CSS variable), never a hex */
  color: string;
}

interface ActivityTrendChartProps {
  labels: string[];
  series: TrendSeries[];
  title: string;
}

export function ActivityTrendChart({ labels, series, title }: ActivityTrendChartProps) {
  const isMobile = useIsMobile();

  const desc = labels
    .map((label, i) => `${label}: ${series.map((s) => `${s.name} ${s.data[i] ?? 'no data'}`).join(', ')}`)
    .join('. ');

  return (
    <Box sx={{ width: '100%' }}>
      <LineChart
        height={isMobile ? 220 : 280}
        title={title}
        desc={desc}
        xAxis={[{ scaleType: 'point', data: labels }]}
        yAxis={[{ min: 0, tickMinStep: 1 }]}
        series={series.map((s) => ({
          id: s.id,
          label: s.label,
          data: s.data,
          color: s.color,
          showMark: true,
          curve: 'linear' as const,
        }))}
      />
    </Box>
  );
}
