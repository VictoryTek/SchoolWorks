/**
 * Period picker for the Fuel Reports page: a preset (This month, Last month, Last 30 days,
 * This school year) or custom dates.
 */

import { Box, TextField, ToggleButton, ToggleButtonGroup } from '@mui/material';
import { ClearFiltersButton } from '@/components/common/ClearFiltersButton';
import type { FuelReportRange } from '@/types/fuelReport.types';

interface FuelPeriodFiltersProps {
  range: FuelReportRange;
  startDate: string;
  endDate: string;
  dateError: string | null;
  /** True when anything differs from the default (This month) */
  active: boolean;
  onChange: (patch: { range?: FuelReportRange; startDate?: string; endDate?: string }) => void;
  onClear: () => void;
}

const PRESETS: { value: FuelReportRange; label: string }[] = [
  { value: 'thisMonth', label: 'This month' },
  { value: 'lastMonth', label: 'Last month' },
  { value: 'last30', label: 'Last 30 days' },
  { value: 'schoolYear', label: 'This school year' },
  { value: 'custom', label: 'Custom' },
];

export function FuelPeriodFilters({ range, startDate, endDate, dateError, active, onChange, onClear }: FuelPeriodFiltersProps) {
  return (
    <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 2, alignItems: 'flex-start', my: 2 }}>
      <ToggleButtonGroup
        exclusive
        size="small"
        value={range}
        aria-label="Report period"
        onChange={(_event, next: FuelReportRange | null) => { if (next) onChange({ range: next }); }}
        sx={{ flexWrap: 'wrap' }}
      >
        {PRESETS.map((p) => (
          <ToggleButton key={p.value} value={p.value} sx={{ textTransform: 'none', minHeight: { xs: 44, sm: 36 } }}>
            {p.label}
          </ToggleButton>
        ))}
      </ToggleButtonGroup>

      {range === 'custom' && (
        <>
          <TextField
            label="Start date"
            type="date"
            size="small"
            value={startDate}
            onChange={(e) => onChange({ startDate: e.target.value })}
            slotProps={{ inputLabel: { shrink: true } }}
            error={!!dateError}
          />
          <TextField
            label="End date"
            type="date"
            size="small"
            value={endDate}
            onChange={(e) => onChange({ endDate: e.target.value })}
            slotProps={{ inputLabel: { shrink: true } }}
            error={!!dateError}
            helperText={dateError ?? undefined}
          />
        </>
      )}

      <ClearFiltersButton active={active} onClear={onClear} />
    </Box>
  );
}
