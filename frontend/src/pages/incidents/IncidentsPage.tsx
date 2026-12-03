import { useCallback, useEffect, useRef, useState } from 'react';
import { useFilterParams } from '@/hooks/useFilterParams';
import { useAutoFocusSearch } from '@/hooks/useAutoFocusSearch';
import { ClearFiltersButton } from '@/components/common/ClearFiltersButton';
import {
  Alert,
  Box,
  Chip,
  TablePagination,
  TextField,
  Typography,
  InputAdornment,
} from '@mui/material';
import SearchIcon from '@mui/icons-material/Search';
import { useQuery } from '@tanstack/react-query';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ResponsiveTable } from '../../components/responsive';
import type { Column } from '../../components/responsive';
import { incidentService } from '../../services/incident.service';
import type { DamageIncident } from '../../types/damageIncident.types';
import type { IncidentWorkflowStep, IncidentIntent } from '@mgspe/shared-types';
import { PageBackButton } from '../../components/layout/PageBackButton';

// ---------------------------------------------------------------------------
// Chip helpers
// ---------------------------------------------------------------------------

const INTENT_COLORS: Record<IncidentIntent, 'info' | 'error' | 'default'> = {
  accidental:      'info',
  intentional:     'error',
  not_user_caused: 'default',
};

const INTENT_LABELS: Record<IncidentIntent, string> = {
  accidental:      'Accidental',
  intentional:     'Intentional',
  not_user_caused: 'Not User-Caused',
};

const WORKFLOW_STEP_COLORS: Partial<Record<IncidentWorkflowStep | string, 'warning' | 'default' | 'primary' | 'secondary' | 'success' | 'error'>> = {
  DAMAGE_REPORTED: 'warning',
  PENDING_REPAIR:  'warning',
  IN_REPAIR:       'warning',
  REPAIR_COMPLETE: 'primary',
  INVOICED:        'secondary',
  CLOSED:          'success',
};

function IntentChip({ intent }: { intent: IncidentIntent | null }) {
  if (!intent) return <Chip size="small" label="—" />;
  return (
    <Chip
      size="small"
      label={INTENT_LABELS[intent]}
      color={INTENT_COLORS[intent]}
    />
  );
}

function WorkflowStepChip({ step }: { step: IncidentWorkflowStep | null }) {
  if (!step) return <Chip size="small" label="—" />;
  const label = step.replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
  return (
    <Chip
      size="small"
      label={label}
      color={WORKFLOW_STEP_COLORS[step] ?? 'default'}
    />
  );
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

export default function IncidentsPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  // Filter state — lives in the URL so Back from an incident returns to this view
  const searchRef = useAutoFocusSearch();
  const [filters, setFilters] = useFilterParams({
    search: '',
    page:   '0',
    rows:   '25',
  });

  const search   = filters.search;
  const page     = Number(filters.page) || 0;
  const pageSize = Number(filters.rows) || 25;

  // Seeded from the URL so a restored search is queried without waiting on the debounce
  const [debouncedSearch, setDebouncedSearch] = useState(search);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const handleSearchChange = useCallback((val: string) => {
    setFilters({ search: val, page: '0' });
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => setDebouncedSearch(val), 300);
  }, [setFilters]);

  // Also resets the debounced search and cancels its pending timer, or the query
  // would keep using the old search text.
  const clearFilters = () => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    setDebouncedSearch('');
    setFilters({ search: '', page: '0' });
  };

  // If arriving with prefill params (e.g. from Checkout page), redirect straight to wizard
  useEffect(() => {
    const equipmentId  = searchParams.get('equipmentId');
    const userId       = searchParams.get('userId');
    const assignmentId = searchParams.get('assignmentId');
    if (equipmentId || userId) {
      const params = new URLSearchParams();
      if (equipmentId)  params.set('equipmentId',  equipmentId);
      if (userId)       params.set('userId',        userId);
      if (assignmentId) params.set('assignmentId',  assignmentId);
      navigate(`/incidents/new?${params.toString()}`, { replace: true });
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const { data, isLoading, isError } = useQuery({
    // Shares the 'damage-incidents' prefix with every other incident-mutating
    // call site (IncidentWizard, CreateInvoiceDialog, RepairTicketsPage,
    // RepairTicketDetailPage) so their invalidateQueries calls reach this list.
    queryKey: ['damage-incidents', 'list', { page, pageSize, search: debouncedSearch }],
    queryFn:  () =>
      incidentService.getIncidents({
        page:   page + 1,
        limit:  pageSize,
        search: debouncedSearch.trim() || undefined,
      }),
    // Keep the Workflow Step column current on its own while the page stays
    // open, without requiring a manual refresh.
    refetchInterval: 30_000,
  });

  const rows = data?.items ?? [];

  const columns: Column<DamageIncident>[] = [
    {
      key:       'incidentNumber',
      label:     'Incident #',
      isPrimary: true,
      render:    (row) => (
        <Typography variant="body2" fontWeight={600}>
          {row.incidentNumber ?? '—'}
        </Typography>
      ),
    },
    {
      key:    'user',
      label:  'User',
      render: (row) =>
        row.user
          ? <Typography variant="body2">{row.user.firstName} {row.user.lastName}</Typography>
          : <Typography variant="body2" color="text.secondary">—</Typography>,
    },
    {
      key:         'device',
      label:       'Device',
      isSecondary: true,
      render:      (row) =>
        row.equipment
          ? <Typography variant="body2">{row.equipment.assetTag} — {row.equipment.name}</Typography>
          : <Typography variant="body2" color="text.secondary">—</Typography>,
    },
    {
      key:    'damageDate',
      label:  'Damage Date',
      render: (row) => (
        <Typography variant="body2">
          {row.damageDate ? new Date(row.damageDate).toLocaleDateString() : '—'}
        </Typography>
      ),
    },
    {
      key:    'intent',
      label:  'Intent',
      render: (row) => <IntentChip intent={row.intent} />,
    },
    {
      key:    'workflowStep',
      label:  'Workflow Step',
      render: (row) => (
        <Box sx={{ display: 'flex', gap: 0.5, flexWrap: 'wrap' }}>
          <WorkflowStepChip step={row.workflowStep} />
          {row.workflowStep === 'DAMAGE_REPORTED'
            && (row._count?.repairTickets ?? 0) === 0
            && (row._count?.invoices ?? 0) === 0 && (
            <Chip size="small" label="Incomplete" color="error" variant="outlined" />
          )}
        </Box>
      ),
    },
    {
      key:          'createdAt',
      label:        'Created',
      hideOnMobile: true,
      render:       (row) => (
        <Typography variant="body2">
          {new Date(row.createdAt).toLocaleDateString()}
        </Typography>
      ),
    },
  ];

  return (
    <Box sx={{ p: { xs: 1.5, sm: 3 } }}>
      <PageBackButton />
      {/* Header */}
      <Box sx={{ mb: 3 }}>
        <Typography variant="h5" fontWeight={700}>Incidents</Typography>
      </Box>

      {/* Search */}
      <Box sx={{ mb: 2, display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
        <TextField
          inputRef={searchRef}
          size="small"
          placeholder="Search by incident #, asset tag, or user…"
          value={search}
          onChange={(e) => handleSearchChange(e.target.value)}
          sx={{ width: { xs: '100%', sm: 360 } }}
          InputProps={{
            startAdornment: (
              <InputAdornment position="start">
                <SearchIcon fontSize="small" />
              </InputAdornment>
            ),
          }}
        />
        <ClearFiltersButton active={!!search} onClear={clearFilters} />
      </Box>

      {/* Table (desktop) / Card list (mobile) */}
      {isError ? (
        <Alert severity="error">Failed to load incidents.</Alert>
      ) : (
        <>
          <ResponsiveTable
            columns={columns}
            rows={rows}
            getRowKey={(row) => row.id}
            onRowClick={(row) => navigate(`/incidents/${row.id}`)}
            loading={isLoading}
            emptyMessage="No incidents found."
          />
          <TablePagination
            component="div"
            count={data?.total ?? 0}
            page={page}
            onPageChange={(_e, p) => setFilters({ page: String(p) })}
            rowsPerPage={pageSize}
            onRowsPerPageChange={(e) => { setFilters({ rows: e.target.value, page: '0' }); }}
            rowsPerPageOptions={[10, 25, 50, 100]}
          />
        </>
      )}
    </Box>
  );
}
