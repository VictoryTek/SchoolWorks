/**
 * "↑ 18 more than the previous period (108)": how a number moved compared with the
 * previous period. The direction is always spelled out in words (colour is only a hint),
 * and when there is nothing to compare with it says so instead of showing a percentage.
 */

import { Box } from '@mui/material';

interface ChangeTextProps {
  current: number;
  /** null = nothing to compare with (e.g. no completed tickets in the previous period) */
  previous: number | null;
  /** Which direction is an improvement; neutral never uses the success colour. */
  better: 'higher' | 'lower' | 'neutral';
  format?: (n: number) => string;
  /** Shown when there is nothing to compare with. */
  noPreviousText?: string;
}

export function ChangeText({
  current,
  previous,
  better,
  format = (n) => String(n),
  noPreviousText = 'No comparison: nothing was completed in the previous period',
}: ChangeTextProps) {
  if (previous === null) {
    return <Box component="span">{noPreviousText}</Box>;
  }

  const diff = current - previous;
  // A difference too small to show (e.g. "0h") is no difference.
  if (diff === 0 || format(current) === format(previous)) {
    return <Box component="span">Same as the previous period ({format(previous)})</Box>;
  }

  const improved = (diff > 0 && better === 'higher') || (diff < 0 && better === 'lower');
  return (
    <Box component="span" sx={{ color: improved ? 'success.main' : 'text.secondary' }}>
      {diff > 0 ? '↑' : '↓'} {format(Math.abs(diff))} {diff > 0 ? 'more' : 'less'} than the previous period (
      {format(previous)})
    </Box>
  );
}
