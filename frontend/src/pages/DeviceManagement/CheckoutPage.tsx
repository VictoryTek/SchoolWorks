import { useState, useRef, useCallback } from 'react';
import { useNavigate, useLocation, Link as RouterLink } from 'react-router-dom';
import { useGoBack } from '@/hooks/useGoBack';
import { useFilterParams } from '@/hooks/useFilterParams';
import { useAutoFocusSearch } from '../../hooks/useAutoFocusSearch';
import {
  Alert,
  Box,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControl,
  InputAdornment,
  InputLabel,
  Link,
  MenuItem,
  Paper,
  Select,
  Tab,
  TablePagination,
  Tabs,
  TextField,
  Typography,
} from '@mui/material';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import AssignmentReturnIcon from '@mui/icons-material/AssignmentReturn';
import BuildIcon from '@mui/icons-material/Build';
import EditIcon from '@mui/icons-material/Edit';
import PowerIcon from '@mui/icons-material/Power';
import ReportProblemIcon from '@mui/icons-material/ReportProblem';
import SearchIcon from '@mui/icons-material/Search';
import { ResponsiveTable, MobileFilterBar } from '../../components/responsive';
import type { Column } from '../../components/responsive';
import { useIsMobile } from '../../hooks/useResponsive';
import { ClearFiltersButton } from '../../components/common/ClearFiltersButton';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { deviceAssignmentService } from '../../services/deviceAssignment.service';
import { locationService } from '../../services/location.service';
import { DeviceStatusChip } from '../../components/DeviceManagement/DeviceStatusChip';
import { ConditionChip } from '../../components/DeviceManagement/ConditionChip';
import { CheckinForm } from '../../components/DeviceManagement/CheckinForm';
import { ChargerNotReturnedInvoiceDialog } from '../../components/DeviceManagement/ChargerNotReturnedInvoiceDialog';
import { EditAssignmentDialog } from '../../components/DeviceManagement/EditAssignmentDialog';
import { AssignChargerDialog } from '../../components/DeviceManagement/AssignChargerDialog';
import { QuickFixDialog } from '../../components/DeviceManagement/QuickFixDialog';
import { UsersDirectoryTab } from '../../components/DeviceManagement/UsersDirectoryTab';
import { GRADE_LEVELS, gradeLevelLabel, toDbGradeLevel } from '../../constants/gradeLevel';
import type { DeviceAssignment, DeviceAssignmentUser } from '../../types/deviceAssignment.types';

// Charger serials share a long common prefix — the trailing characters are what
// distinguish one charger from another, so mobile shows only the tail.
const CHARGER_SERIAL_TAIL_CHARS = 10;

function chargerSerialDisplay(serial: string, truncate: boolean): string {
  return truncate && serial.length > CHARGER_SERIAL_TAIL_CHARS
    ? `…${serial.slice(-CHARGER_SERIAL_TAIL_CHARS)}`
    : serial;
}

// Local date components rather than toISOString(), which computes "today" in UTC
// and can be off by a day near midnight in any US timezone.
function todayLocal(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

// Active checkouts page — /device-management/checkouts
export default function CheckoutPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const goBack = useGoBack();
  const queryClient = useQueryClient();
  const isMobile = useIsMobile();
  const searchRef = useAutoFocusSearch();

  // Filter state — lives in the URL so Back returns to this view
  const [filters, setFilters] = useFilterParams({
    view:     '0',
    search:   '',
    assignee: '',
    location: '',
    grade:    '',
    page:     '0',
    rows:     '25',
  });

  // 0 = Active Checkouts, 1 = Users. Lives in the URL so Back from a user returns to the right tab.
  // Not named `tab`: that param belongs to the Checkouts hub (?tab=individual) this page is a tab of.
  const activeTab        = filters.view === '1' ? 1 : 0;
  const search           = filters.search;
  const assigneeFilter   = filters.assignee;
  const locationFilter   = filters.location;
  const gradeLevelFilter = filters.grade;
  const page              = Number(filters.page) || 0;
  const pageSize          = Number(filters.rows) || 25;
  const [filterDrawerOpen, setFilterDrawerOpen] = useState(false);

  // Seeded from the URL so a restored search is queried without waiting on the debounce
  const [debouncedSearch, setDebouncedSearch] = useState(search);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Owns the page reset: MobileFilterBar's onSearchChange is a bare (value: string) => void,
  // so a handler that doesn't reset the page here would silently lose the reset on mobile.
  const handleSearchChange = useCallback((val: string) => {
    setFilters({ search: val, page: '0' });
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => setDebouncedSearch(val), 300);
  }, [setFilters]);

  // Handed to the incident wizard so that, once it FINISHES (not Cancel/Back),
  // it can return here with the search cleared instead of restoring a query
  // for a device that's no longer checked out (see IncidentWizardPage).
  const returnToParams = new URLSearchParams(location.search);
  returnToParams.delete('search');
  returnToParams.delete('page');
  const returnToQuery = returnToParams.toString();
  const wizardReturnState = {
    returnTo: `${location.pathname}${returnToQuery ? `?${returnToQuery}` : ''}`,
  };

  // Checkin dialog state
  // True only for a row whose device side closed but whose paired charger did not.
  // getActiveAssignments keeps such rows listed so the outstanding charger stays visible.
  const isChargerOutstandingOnly = (r: DeviceAssignment) =>
    !!r.returnedAt && !!r.chargerAssignment && !r.chargerAssignment.returnedAt;

  const [checkinTarget, setCheckinTarget] = useState<DeviceAssignment | null>(null);
  const [chargerCheckinTarget, setChargerCheckinTarget] = useState<DeviceAssignment | null>(null);
  const [editTarget, setEditTarget] = useState<DeviceAssignment | null>(null);
  const [chargerTarget, setChargerTarget] = useState<DeviceAssignment | null>(null);
  const [quickFixTarget, setQuickFixTarget] = useState<DeviceAssignment | null>(null);
  const [chargerInvoiceTarget, setChargerInvoiceTarget] = useState<{
    equipmentId: string;
    userId?: string;
    assignmentId: string;
    chargerAssignmentId?: string;
    chargerSerialNumber: string;
    notes?: string;
  } | null>(null);

  // ── Query: locations for filter dropdown ─────────────────────────────
  const { data: locations } = useQuery({
    queryKey: ['locations'],
    queryFn: () => locationService.getAllLocations(),
  });

  // ── Query: active assignments ──────────────────────────────────────────
  const {
    data,
    isLoading,
    isError,
  } = useQuery({
    queryKey: ['device-assignments', 'active', { page, pageSize, assigneeFilter, locationFilter, gradeLevelFilter, debouncedSearch }],
    queryFn: () =>
      deviceAssignmentService.getActive({
        page:         page + 1,
        limit:        pageSize,
        assigneeType: (assigneeFilter && assigneeFilter !== 'cart') ? assigneeFilter : undefined,
        sourceType:   assigneeFilter === 'cart' ? 'cart' : undefined,
        search:       debouncedSearch || undefined,
        campusId:     locationFilter  || undefined,
        gradeLevel:   gradeLevelFilter ? toDbGradeLevel(gradeLevelFilter) : undefined,
      }),
  });

  // ── Mutation: checkin ──────────────────────────────────────────────────
  const checkinMutation = useMutation({
    mutationFn: () => Promise.resolve(), // handled inside CheckinForm
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['device-assignments', 'active'] });
    },
  });

  // ── Mutation: charger-only checkin ─────────────────────────────────────
  const chargerCheckinMutation = useMutation({
    mutationFn: (id: string) => deviceAssignmentService.checkinCharger(id),
    onSuccess: () => {
      setChargerCheckinTarget(null);
      queryClient.invalidateQueries({ queryKey: ['device-assignments', 'active'] });
    },
  });

  // ── Columns ────────────────────────────────────────────────────────────
  const columns: Column<DeviceAssignment>[] = [
    {
      key:       'assigneeName',
      label:     'Assignee',
      isPrimary: true,
      minWidth:  140,
      render:    (r) => {
        const u = r.user;
        if (!u) return <span>{r.userId}</span>;
        return (
          <Link
            component={RouterLink}
            to={`/device-management/checkouts/users/${u.id}/history`}
            onClick={(e) => e.stopPropagation()}
          >
            {u.firstName} {u.lastName}
          </Link>
        );
      },
    },
    {
      key:         'assigneeType',
      label:       'Type',
      isSecondary: true,
      // Chip labels never wrap, so the column cannot shrink to its header.
      minWidth:    100,
      render:      (r) => (
        <Chip
          label={r.assigneeType === 'student' ? 'Student' : 'Staff'}
          size="small"
          color={r.assigneeType === 'student' ? 'primary' : 'secondary'}
          variant="outlined"
          sx={{ whiteSpace: 'nowrap', flexShrink: 0 }}
        />
      ),
    },
    {
      key:          'gradeLevel',
      label:        'Grade',
      hideOnMobile: true,
      minWidth:     90,
      render:       (r) => {
        const gl = r.user?.gradeLevel;
        if (r.assigneeType !== 'student' || !gl) return <span>—</span>;
        return <span>{gradeLevelLabel(gl)}</span>;
      },
    },
    {
      key:      'assetTag',
      label:    'Device',
      // Asset tag plus device name — far wider than the "Device" header.
      minWidth: 150,
      render:   (r) => {
        const eq = r.equipment;
        if (!eq) return <span>{r.equipmentId}</span>;
        return (
          <span>
            <Link
              component={RouterLink}
              to={`/inventory?search=${encodeURIComponent(eq.assetTag)}`}
              sx={{ fontFamily: 'monospace', fontWeight: 600 }}
              onClick={(e) => e.stopPropagation()}
            >
              {eq.assetTag}
            </Link>
            {' — '}{eq.name}
          </span>
        );
      },
    },
    {
      key:      'charger',
      label:    'Charger',
      minWidth: 170,
      render:   (r) => {
        const serial = r.chargerAssignment?.charger.serialNumber;
        return serial
          ? (
            // A serial is an opaque token, not a word, so `anywhere` is the right
            // break here: it keeps the column's min-content width low enough for
            // the fit calculation to hold, and the title tooltip has the full value.
            <span title={serial} style={{ fontFamily: 'monospace', overflowWrap: 'anywhere' }}>
              {chargerSerialDisplay(serial, isMobile)}
            </span>
          )
          : <span>—</span>;
      },
    },
    {
      key:          'location',
      label:        'Location',
      hideOnMobile: true,
      minWidth:     150,
      render:       (r) => <span>{r.location?.name ?? '—'}</span>,
    },
    {
      key:          'checkoutAt',
      label:        'Checked Out',
      hideOnMobile: true,
      // Keeps "Aug 5, 2026" on one line.
      minWidth:     110,
      render:       (r) =>
        new Date(r.checkoutAt).toLocaleDateString('en-US', {
          month: 'short', day: 'numeric', year: 'numeric',
        }),
    },
    {
      key:      'checkoutCondition',
      label:    'Condition',
      minWidth: 100,
      render:   (r) => <ConditionChip condition={r.checkoutCondition} />,
    },
    {
      key:      'status',
      label:    'Status',
      minWidth: 120,
      // The equipment's real status is "active"/available once the device is back,
      // which would read as contradictory on a row still sitting in this list.
      render:   (r) =>
        isChargerOutstandingOnly(r)
          ? <Chip label="Charger Outstanding" size="small" color="warning" />
          : <DeviceStatusChip status={r.equipment?.status ?? 'checked_out'} />,
    },
    {
      key:      'actions',
      label:    '',
      // An empty header would otherwise budget the floor width for labelled
      // buttons; 180 fits the widest one once the group wraps to a single column.
      minWidth: 180,
      // Acting on a checkout is the point of this page, so the buttons are the
      // last thing to leave the row rather than the first.
      priority: -3,
      render:   (r) => {
        const hasOpenCharger = !!r.chargerAssignment && !r.chargerAssignment.returnedAt;

        // Every action below targets the device side, which is already closed for
        // these rows — and the plain Check In button would hit checkin()'s 409.
        if (isChargerOutstandingOnly(r)) {
          return (
            <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', flexWrap: 'wrap' }}>
              <Button
                size="small"
                startIcon={<PowerIcon />}
                onClick={(e) => { e.stopPropagation(); setChargerCheckinTarget(r); }}
                sx={{ whiteSpace: 'nowrap' }}
              >
                Check In Charger
              </Button>
            </Box>
          );
        }

        return (
          <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', flexWrap: 'wrap' }}>
            <Button size="small" startIcon={<AssignmentReturnIcon />} onClick={(e) => { e.stopPropagation(); setCheckinTarget(r); }}>
              Check In
            </Button>
            <Button size="small" startIcon={<EditIcon />} onClick={(e) => { e.stopPropagation(); setEditTarget(r); }}>
              Edit
            </Button>
            <Button size="small" startIcon={<PowerIcon />} onClick={(e) => { e.stopPropagation(); setChargerTarget(r); }} sx={{ whiteSpace: 'nowrap' }}>
              {hasOpenCharger ? 'Replace Charger' : 'Assign Charger'}
            </Button>
            <Button
              size="small"
              startIcon={<BuildIcon />}
              onClick={(e) => { e.stopPropagation(); setQuickFixTarget(r); }}
              sx={{ whiteSpace: 'nowrap' }}
            >
              Quick Fix
            </Button>
            <Button
              size="small"
              startIcon={<ReportProblemIcon />}
              component={RouterLink}
              to={`/incidents/new?equipmentId=${r.equipmentId}&userId=${r.userId ?? ''}&assignmentId=${r.id}&damageDate=${todayLocal()}`}
              state={wizardReturnState}
              onClick={(e) => e.stopPropagation()}
              sx={{ whiteSpace: 'nowrap' }}
            >
              Create Incident
            </Button>
          </Box>
        );
      },
    },
  ];

  const activeFilterCount = (assigneeFilter ? 1 : 0) + (locationFilter ? 1 : 0) + (gradeLevelFilter ? 1 : 0);
  const filtersActive = !!search || activeFilterCount > 0;

  // Also resets the debounced search and cancels its pending timer, or the query
  // would keep using the old search text.
  const clearFilters = () => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    setDebouncedSearch('');
    setFilters({ search: '', assignee: '', location: '', grade: '', page: '0' });
  };

  const rows = data?.items ?? [];

  return (
    <Box sx={{ p: { xs: 1, sm: 3 } }}>
      <Button startIcon={<ArrowBackIcon />} onClick={goBack} sx={{ mb: 2 }}>
        Back
      </Button>
      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 2, flexWrap: 'wrap', gap: 1 }}>
        <Typography variant="h5" fontWeight={600}>
          Checkouts
        </Typography>
      </Box>

      <Tabs
        value={activeTab}
        onChange={(_, v: number) => setFilters({ view: String(v) })}
        aria-label="Checkout views"
        sx={{ mb: 2 }}
      >
        <Tab label="Active Checkouts" id="checkouts-tab-0" aria-controls="checkouts-panel-0" />
        <Tab label="Users" id="checkouts-tab-1" aria-controls="checkouts-panel-1" />
      </Tabs>

      {activeTab === 1 && (
        <Box role="tabpanel" id="checkouts-panel-1" aria-labelledby="checkouts-tab-1">
          <UsersDirectoryTab />
        </Box>
      )}

      {/* Active Checkouts tab — the pre-existing content, unchanged (not re-indented to keep the diff small) */}
      {activeTab === 0 && (
      <Box role="tabpanel" id="checkouts-panel-0" aria-labelledby="checkouts-tab-0">
      {isError && (
        <Alert severity="error" sx={{ mb: 2 }}>
          Failed to load checkouts.
        </Alert>
      )}

      {/* Filter bar */}
      {isMobile ? (
        <Box sx={{ mb: 2 }}>
          <MobileFilterBar
            searchValue={search}
            onSearchChange={handleSearchChange}
            filterCount={activeFilterCount}
            onOpenFilters={() => setFilterDrawerOpen(!filterDrawerOpen)}
            searchPlaceholder="Search by name, asset tag, or charger serial…"
          />
          {filterDrawerOpen && (
            <Paper sx={{ p: 2, mt: 1 }}>
              <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
                <Select size="small" displayEmpty value={assigneeFilter}
                  onChange={(e) => setFilters({ assignee: e.target.value, page: '0' })} fullWidth>
                  <MenuItem value="">All Types</MenuItem>
                  <MenuItem value="student">Students</MenuItem>
                  <MenuItem value="staff">Staff</MenuItem>
                  <MenuItem value="cart">Cart Checkouts</MenuItem>
                </Select>
                <Select size="small" displayEmpty value={locationFilter}
                  onChange={(e) => setFilters({ location: e.target.value, page: '0' })} fullWidth>
                  <MenuItem value="">All Locations</MenuItem>
                  {locations?.filter((loc) => loc.type === 'SCHOOL' || loc.type === 'DISTRICT_OFFICE')
                    .map((loc) => <MenuItem key={loc.id} value={loc.id}>{loc.name}</MenuItem>)}
                </Select>
                <Select size="small" displayEmpty value={gradeLevelFilter}
                  onChange={(e) => setFilters({ grade: e.target.value, page: '0' })} fullWidth>
                  <MenuItem value="">All Grades</MenuItem>
                  {GRADE_LEVELS.map((g) => <MenuItem key={g} value={g}>{gradeLevelLabel(g)}</MenuItem>)}
                </Select>
                <ClearFiltersButton
                  active={filtersActive}
                  onClear={() => { clearFilters(); setFilterDrawerOpen(false); }}
                />
              </Box>
            </Paper>
          )}
        </Box>
      ) : (
        <Paper sx={{ p: 1.5, mb: 2, display: 'flex', gap: 2, flexWrap: 'wrap', alignItems: 'center' }}>
          <TextField
            inputRef={searchRef}
            label="Search by name, asset tag, or charger serial"
            value={search}
            onChange={(e) => handleSearchChange(e.target.value)}
            size="small"
            sx={{ minWidth: 250 }}
            InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }}
          />
          <FormControl size="small" sx={{ minWidth: 160 }}>
            <InputLabel>Assignee Type</InputLabel>
            <Select value={assigneeFilter} onChange={(e) => setFilters({ assignee: e.target.value, page: '0' })} label="Assignee Type">
              <MenuItem value="">All</MenuItem>
              <MenuItem value="student">Students</MenuItem>
              <MenuItem value="staff">Staff</MenuItem>
              <MenuItem value="cart">Cart Checkouts</MenuItem>
            </Select>
          </FormControl>
          <FormControl size="small" sx={{ minWidth: 200 }}>
            <InputLabel>Location</InputLabel>
            <Select value={locationFilter} onChange={(e) => setFilters({ location: e.target.value, page: '0' })} label="Location">
              <MenuItem value="">All Locations</MenuItem>
              {locations?.filter((loc) => loc.type === 'SCHOOL' || loc.type === 'DISTRICT_OFFICE')
                .map((loc) => <MenuItem key={loc.id} value={loc.id}>{loc.name}</MenuItem>)}
            </Select>
          </FormControl>
          <FormControl size="small" sx={{ minWidth: 150 }}>
            <InputLabel>Grade</InputLabel>
            <Select value={gradeLevelFilter} onChange={(e) => setFilters({ grade: e.target.value, page: '0' })} label="Grade">
              <MenuItem value="">All Grades</MenuItem>
              {GRADE_LEVELS.map((g) => <MenuItem key={g} value={g}>{gradeLevelLabel(g)}</MenuItem>)}
            </Select>
          </FormControl>
          <ClearFiltersButton active={filtersActive} onClear={clearFilters} />
        </Paper>
      )}

      <ResponsiveTable
        columns={columns}
        rows={rows}
        getRowKey={(r) => r.id}
        loading={isLoading}
        emptyMessage="No active checkouts found."
      />
      <TablePagination
        component="div"
        count={data?.total ?? 0}
        page={page}
        onPageChange={(_, p) => setFilters({ page: String(p) })}
        rowsPerPage={pageSize}
        onRowsPerPageChange={(e) => setFilters({ rows: e.target.value, page: '0' })}
        rowsPerPageOptions={[10, 25, 50]}
      />
      </Box>
      )}

      {/* Dialogs stay mounted whichever tab is selected, so switching tabs never unmounts an open one */}
      {/* Checkin dialog */}
      <Dialog
        open={!!checkinTarget}
        onClose={() => setCheckinTarget(null)}
        maxWidth="sm"
        fullWidth
      >
        <DialogContent>
          {checkinTarget && !checkinTarget.user && (
            <Alert severity="error">Assignment data incomplete — user not found.</Alert>
          )}
          {checkinTarget && checkinTarget.user && (
            <CheckinForm
              assignmentId={checkinTarget.id}
              assignee={checkinTarget.user as DeviceAssignmentUser}
              hasOpenCharger={!!checkinTarget.chargerAssignment && !checkinTarget.chargerAssignment.returnedAt}
              onSuccess={(shouldCreateIncident, shouldCreateChargerIncident, chargerAssignmentId) => {
                const target = checkinTarget;
                setCheckinTarget(null);
                if (shouldCreateChargerIncident && target?.chargerAssignment && chargerAssignmentId) {
                  setChargerInvoiceTarget({
                    equipmentId: target.equipmentId,
                    userId: target.userId ?? undefined,
                    assignmentId: target.id,
                    chargerAssignmentId,
                    chargerSerialNumber: target.chargerAssignment.charger.serialNumber,
                  });
                } else if (shouldCreateIncident && target) {
                  navigate(
                    `/incidents/new?equipmentId=${target.equipmentId}&userId=${target.userId ?? ''}&assignmentId=${target.id}&damageDate=${todayLocal()}`,
                    { state: wizardReturnState },
                  );
                }
                checkinMutation.mutate();
              }}
              onCancel={() => setCheckinTarget(null)}
            />
          )}
        </DialogContent>
      </Dialog>

      {/* Charger-only checkin confirm */}
      <Dialog
        open={!!chargerCheckinTarget}
        onClose={() => setChargerCheckinTarget(null)}
        maxWidth="xs"
        fullWidth
      >
        <DialogTitle>Check In Charger</DialogTitle>
        <DialogContent>
          {chargerCheckinMutation.isError && (
            <Alert severity="error" sx={{ mb: 2 }}>
              Failed to check in the charger. Please try again.
            </Alert>
          )}
          <Typography variant="body2">
            Mark charger{' '}
            <strong>{chargerCheckinTarget?.chargerAssignment?.charger.serialNumber}</strong>{' '}
            as returned by{' '}
            <strong>
              {chargerCheckinTarget?.user
                ? `${chargerCheckinTarget.user.firstName} ${chargerCheckinTarget.user.lastName}`
                : chargerCheckinTarget?.userId}
            </strong>
            ?
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setChargerCheckinTarget(null)}>Cancel</Button>
          <Button
            variant="contained"
            disabled={chargerCheckinMutation.isPending}
            onClick={() => chargerCheckinTarget && chargerCheckinMutation.mutate(chargerCheckinTarget.id)}
          >
            Check In Charger
          </Button>
        </DialogActions>
      </Dialog>

      {chargerInvoiceTarget && (
        <ChargerNotReturnedInvoiceDialog
          open
          onClose={() => setChargerInvoiceTarget(null)}
          onCreated={() => setChargerInvoiceTarget(null)}
          equipmentId={chargerInvoiceTarget.equipmentId}
          userId={chargerInvoiceTarget.userId}
          assignmentId={chargerInvoiceTarget.assignmentId}
          chargerAssignmentId={chargerInvoiceTarget.chargerAssignmentId}
          chargerSerialNumber={chargerInvoiceTarget.chargerSerialNumber}
          notes={chargerInvoiceTarget.notes}
        />
      )}

      {editTarget && (
        <EditAssignmentDialog
          assignment={editTarget}
          open={true}
          onClose={() => setEditTarget(null)}
        />
      )}

      {chargerTarget && (
        <AssignChargerDialog
          assignment={chargerTarget}
          open={true}
          onClose={() => setChargerTarget(null)}
          onLost={({ oldSerial }) =>
            setChargerInvoiceTarget({
              equipmentId: chargerTarget.equipmentId,
              userId: chargerTarget.userId ?? undefined,
              assignmentId: chargerTarget.id,
              chargerSerialNumber: oldSerial,
              notes: `Charger lost — S/N: ${oldSerial}`,
            })
          }
        />
      )}

      {quickFixTarget && (
        <QuickFixDialog
          assignment={quickFixTarget}
          open={true}
          onClose={() => setQuickFixTarget(null)}
        />
      )}
    </Box>
  );
}
