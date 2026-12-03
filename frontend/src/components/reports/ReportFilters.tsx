/**
 * Filter bar for the Reports page: date preset (or custom dates), school and department.
 * Department is a work-order filter, so it is disabled with a note on the device incidents tab.
 */

import {
  Box,
  Divider,
  FormControl,
  FormHelperText,
  InputLabel,
  ListSubheader,
  MenuItem,
  Select,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
} from '@mui/material';
import type { ReportDepartment, ReportRange } from '../../types/reports.types';
import { ClearFiltersButton } from '../common/ClearFiltersButton';
import { useLocations } from '../../hooks/queries/useLocations';

export interface ReportFilterValues {
  range: ReportRange;
  startDate: string;
  endDate: string;
  locationId: string;
  department: '' | ReportDepartment;
}

interface ReportFiltersProps extends ReportFilterValues {
  /** Name of the school in the URL, for when it isn't in the (active) list: a bookmark to a closed school. */
  selectedSchoolName: string | null;
  /** False on the device incidents tab. */
  departmentApplies: boolean;
  dateError: string | null;
  active: boolean;
  onChange: (patch: Partial<ReportFilterValues>) => void;
  onClear: () => void;
}

const PRESETS: { value: ReportRange; label: string }[] = [
  { value: 'thisMonth', label: 'This month' },
  { value: 'last30', label: 'Last 30 days' },
  { value: 'schoolYear', label: 'This school year' },
  { value: 'custom', label: 'Custom' },
];

const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);

export function ReportFilters({
  range, startDate, endDate, locationId, selectedSchoolName, department, departmentApplies, dateError, active, onChange, onClear,
}: ReportFiltersProps) {
  const { data: locations = [] } = useLocations(['SCHOOL', 'DEPARTMENT', 'DISTRICT_OFFICE']);
  const schools = locations.filter((l) => l.type === 'SCHOOL' && l.isActive).sort(byName);
  const departments = locations.filter((l) => l.type === 'DEPARTMENT' && l.isActive).sort(byName);
  const districtOffice = locations.filter((l) => l.type === 'DISTRICT_OFFICE' && l.isActive).sort(byName);
  // A school in the URL that isn't in the list (still loading, or no longer active) still needs an
  // option, or the Select shows blank while the report is filtered to it.
  const listed = [...schools, ...departments, ...districtOffice].some((l) => l.id === locationId);

  return (
    <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 2, alignItems: 'flex-start', my: 2 }}>
      <ToggleButtonGroup
        exclusive
        size="small"
        value={range}
        aria-label="Report period"
        onChange={(_event, next: ReportRange | null) => { if (next) onChange({ range: next }); }}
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

      <FormControl size="small" sx={{ minWidth: 200 }}>
        <InputLabel id="report-school-label">School</InputLabel>
        <Select
          labelId="report-school-label"
          label="School"
          value={locationId}
          onChange={(e) => onChange({ locationId: e.target.value })}
        >
          <MenuItem value="">All schools</MenuItem>
          {locationId && !listed && <MenuItem value={locationId}>{selectedSchoolName ?? 'Selected school'}</MenuItem>}
          {schools.length > 0 && <ListSubheader>Schools</ListSubheader>}
          {schools.map((l) => <MenuItem key={l.id} value={l.id}>{l.name}</MenuItem>)}
          {departments.length > 0 && <Divider />}
          {departments.length > 0 && <ListSubheader>Departments</ListSubheader>}
          {departments.map((l) => <MenuItem key={l.id} value={l.id}>{l.name}</MenuItem>)}
          {districtOffice.length > 0 && <Divider />}
          {districtOffice.length > 0 && <ListSubheader>District Office</ListSubheader>}
          {districtOffice.map((l) => <MenuItem key={l.id} value={l.id}>{l.name}</MenuItem>)}
        </Select>
      </FormControl>

      <FormControl size="small" sx={{ minWidth: 200 }} disabled={!departmentApplies}>
        <InputLabel id="report-department-label">Department</InputLabel>
        <Select
          labelId="report-department-label"
          label="Department"
          value={departmentApplies ? department : ''}
          onChange={(e) => onChange({ department: e.target.value as '' | ReportDepartment })}
        >
          <MenuItem value="">All departments</MenuItem>
          <MenuItem value="TECHNOLOGY">Technology</MenuItem>
          <MenuItem value="MAINTENANCE">Maintenance</MenuItem>
        </Select>
        <FormHelperText>Applies to work orders only</FormHelperText>
      </FormControl>

      <ClearFiltersButton active={active} onClear={onClear} />
    </Box>
  );
}
