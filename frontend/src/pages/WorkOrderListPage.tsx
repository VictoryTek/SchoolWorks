/**
 * WorkOrderListPage
 *
 * Paginated, filterable list of all work orders.
 * - Filter bar: search, department, status, priority
 * - MUI Table with clickable rows → WorkOrderDetailPage
 * - "New Work Order" button → NewWorkOrderPage
 * - WorkOrderStatusChip + WorkOrderPriorityChip for visual status/priority
 *
 * Route: /work-orders
 */

import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useFilterParams } from '@/hooks/useFilterParams';
import { useAutoFocusSearch } from '@/hooks/useAutoFocusSearch';
import {
  Alert,
  Box,
  Button,
  Chip,
  Divider,
  FormControlLabel,
  InputAdornment,
  ListSubheader,
  MenuItem,
  Paper,
  Select,
  Switch,
  TablePagination,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Tooltip,
  Typography,
  alpha,
  useTheme,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import SearchIcon from '@mui/icons-material/Search';
import ConfirmationNumberIcon from '@mui/icons-material/ConfirmationNumber';
import CalendarTodayIcon from '@mui/icons-material/CalendarToday';
import GroupWorkIcon from '@mui/icons-material/GroupWork';
import { useQuery } from '@tanstack/react-query';
import { useWorkOrderList } from '@/hooks/queries/useWorkOrders';
import { useLocations } from '@/hooks/queries/useLocations';
import { locationService } from '@/services/location.service';
import { useAuthStore } from '@/store/authStore';
import { WorkOrderStatusChip } from '@/components/work-orders/WorkOrderStatusChip';
import { WorkOrderPriorityChip } from '@/components/work-orders/WorkOrderPriorityChip';
import { InputRequestedPanel } from '@/components/work-orders/InputRequestedPanel';
import { WorkOrderGroupsPanel } from '@/components/work-orders/WorkOrderGroupsPanel';
import { CreateWorkOrderGroupDialog } from '@/components/work-orders/CreateWorkOrderGroupDialog';
import settingsService from '@/services/settingsService';
import { queryKeys } from '@/lib/queryKeys';
import AccessDenied from '@/pages/AccessDenied';
import { ResponsiveTable, MobileFilterBar, Column } from '@/components/responsive';
import { useIsMobile } from '@/hooks/useResponsive';
import { ClearFiltersButton } from '@/components/common/ClearFiltersButton';
import { PageBackButton } from '@/components/layout/PageBackButton';
import type { WorkOrderQuery, WorkOrderDepartment, WorkOrderPriority, WorkOrderStatus, WorkOrderSummary, WorkOrderSortField } from '@/types/work-order.types';

// ─── helpers ────────────────────────────────────────────────────────────────

const formatDate = (iso: string) =>
  new Date(iso).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });

type StatusBucket = 'open' | 'longTerm' | 'closed';

const BUCKET_STATUSES: Record<StatusBucket, WorkOrderStatus[]> = {
  open:     ['OPEN', 'IN_PROGRESS', 'ON_HOLD'],
  longTerm: ['LONG_TERM'],
  closed:   ['CLOSED'],
};

const SORT_FIELD_BY_COLUMN: Record<string, WorkOrderSortField> = {
  officeLocation:    'location',
  workOrderCategory: 'category',
  status:            'status',
  createdAt:         'createdAt',
};
const COLUMN_BY_SORT_FIELD = Object.fromEntries(
  Object.entries(SORT_FIELD_BY_COLUMN).map(([column, field]) => [field, column]),
) as Record<WorkOrderSortField, string>;

// ─── Component ───────────────────────────────────────────────────────────────

export default function WorkOrderListPage() {
  const navigate = useNavigate();
  const theme = useTheme();
  const { user } = useAuthStore();

  // Filter state — lives in the URL so Back from a work order returns to this view
  const searchRef = useAutoFocusSearch();
  const [filters, setFilters, hasFilterParam] = useFilterParams({
    search: '',
    department: user?.permLevels?.defaultWorkOrderDepartment ?? '',
    status: 'open',
    priority: '',
    location: '',
    // Tracks whether the user has explicitly picked a location (including
    // "All Locations", which is the same empty string as the unset default) so
    // Back navigation can tell that apart from "home-school default not yet
    // applied" — see effect below.
    locationChosen: '',
    departmentLocation: '',
    fiscalYear: '',
    // '1' = leave work orders that are in a group out of the table (the groups panel shows them)
    hideGrouped: '',
    page: '0',
    rows: '25',
    sortBy: 'createdAt',
    sortOrder: 'desc',
  });

  const search = filters.search;
  // Groups are a level 3+ tool (the backend enforces it; this only decides what to show).
  const canGroup = (user?.permLevels?.WORK_ORDERS ?? 0) >= 3;
  // Users who cannot see the groups panel also have no switch to undo this, so a shared
  // ?hideGrouped=1 link must not hide their grouped tickets (nor count as an active filter).
  const hideGrouped = canGroup && filters.hideGrouped === '1';
  const department = filters.department as WorkOrderDepartment | '';
  const statusBucket: StatusBucket =
    filters.status === 'closed' || filters.status === 'longTerm' ? filters.status : 'open';
  const priority = filters.priority as WorkOrderPriority | '';
  const locationFilter = filters.location;
  const departmentLocationFilter = filters.departmentLocation;
  const fiscalYearFilter = filters.fiscalYear;
  const page = Number(filters.page) || 0;
  const rowsPerPage = Number(filters.rows) || 25;
  const sortBy: WorkOrderSortField =
    filters.sortBy in COLUMN_BY_SORT_FIELD ? (filters.sortBy as WorkOrderSortField) : 'createdAt';
  const sortOrder = filters.sortOrder === 'asc' ? 'asc' : 'desc';

  const [filterDrawerOpen, setFilterDrawerOpen] = useState(false);
  const [groupDialogOpen, setGroupDialogOpen] = useState(false);
  const defaultLocationApplied = useRef(false);

  const isMobile = useIsMobile();

  // Fetch system settings for current fiscal year badge
  const { data: settingsData } = useQuery({
    queryKey: queryKeys.settingsCurrent,
    queryFn: settingsService.getCurrent,
  });

  // Fetch locations for the location filter dropdown (schools + departments + district office)
  const { data: locations = [] } = useLocations(['SCHOOL', 'DEPARTMENT', 'DISTRICT_OFFICE']);
  // Fetch program locations for the Program filter dropdown
  const { data: departmentLocations = [] } = useLocations(['PROGRAM']);
  // Grouped, sorted sub-lists for the Location filter (Schools, Departments, District Office)
  const schoolLocations = locations.filter((l) => l.type === 'SCHOOL' && l.isActive).sort((a, b) => a.name.localeCompare(b.name));
  const departmentTypeLocations = locations.filter((l) => l.type === 'DEPARTMENT' && l.isActive).sort((a, b) => a.name.localeCompare(b.name));
  const districtOfficeLocations = locations.filter((l) => l.type === 'DISTRICT_OFFICE' && l.isActive).sort((a, b) => a.name.localeCompare(b.name));

  // Technology Assistants: default the school filter to their assigned location
  const { data: supervisedLocations = [] } = useQuery({
    queryKey: queryKeys.locations.supervisedByMe(),
    queryFn: () => locationService.getUserSupervisedLocations(user?.id ?? ''),
    enabled: !!user?.id,
    staleTime: 5 * 60 * 1000,
  });

  const isAdmin = user?.roles?.includes('ADMIN') ?? false;

  useEffect(() => {
    if (isAdmin) return;
    // An explicit location in the URL — chosen by the user, or restored by Back —
    // outranks this default. `locationChosen` covers "All Locations", whose value
    // ('') is otherwise indistinguishable from "not yet defaulted".
    if (hasFilterParam('location') || hasFilterParam('locationChosen')) return;
    if (supervisedLocations.length > 0 && !defaultLocationApplied.current) {
      defaultLocationApplied.current = true;
      const techAssignments = supervisedLocations.filter((a) => a.supervisorType === 'TECHNOLOGY_ASSISTANT');
      if (techAssignments.length > 0) {
        const match = techAssignments.find((a) => a.isPrimary) ?? techAssignments[0];
        setFilters({ location: match.locationId });
      }
    }
  }, [supervisedLocations, isAdmin, hasFilterParam, setFilters]);

  // Fetch distinct work order fiscal years for dropdown
  const { data: workOrderFiscalYears = [] } = useQuery({
    queryKey: queryKeys.fiscalYear.workOrderList(),
    queryFn: settingsService.getDistinctWorkOrderFiscalYears,
  });

  // Determine active fiscal year (explicit filter OR current year default)
  const activeFiscalYear = fiscalYearFilter || settingsData?.currentFiscalYear || '';

  // Build query params
  const query: WorkOrderQuery = {
    page: page + 1,
    limit: rowsPerPage,
    ...(search.trim() && { search: search.trim() }),
    ...(department && { department }),
    statuses: BUCKET_STATUSES[statusBucket],
    ...(priority && { priority }),
    ...(locationFilter && { officeLocationId: locationFilter }),
    ...(departmentLocationFilter && { departmentLocationId: departmentLocationFilter }),
    ...(activeFiscalYear && { fiscalYear: activeFiscalYear }),
    ...(hideGrouped && { ungroupedOnly: true }),
    sortBy,
    sortOrder,
  };

  // Poll as a fallback for users who get the email but not the push (usePushRefresh covers push);
  // TanStack Query pauses interval refetching while the tab is hidden.
  const { data, isLoading, error } = useWorkOrderList(query, { refetchInterval: 60_000 });

  const applySort = (field: WorkOrderSortField, direction: 'asc' | 'desc') => {
    setFilters({ sortBy: field, sortOrder: direction, page: '0' });
  };

  // If the main data query returned 403 — user lacks permissions
  const is403 = (error as any)?.response?.status === 403;
  if (is403) return <AccessDenied />;

  const rows = data?.items ?? [];
  const totalCount = data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(totalCount / rowsPerPage));

  const handleRowClick = (id: string) => navigate(`/work-orders/${id}`);

  // Column definitions for ResponsiveTable
  const woColumns: Column<WorkOrderSummary>[] = [
    {
      key: 'workOrderNumber',
      label: 'Work Order #',
      isPrimary: true,
      render: (wo) => (
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, flexWrap: 'wrap' }}>
          <span style={{ fontWeight: 600, color: 'var(--primary)' }}>{wo.workOrderNumber}</span>
          {wo.group && (
            <Tooltip title={`Group: ${wo.group.name}`}>
              <Chip label="Grouped" size="small" variant="outlined" sx={{ whiteSpace: 'nowrap' }} />
            </Tooltip>
          )}
          {wo.notInInventory && (
            <Chip label="Not in Inventory" size="small" color="warning" sx={{ whiteSpace: 'nowrap' }} />
          )}
        </Box>
      ),
    },
    {
      key: 'department',
      label: 'Department',
      hideOnMobile: true,
      render: (wo) => (
        <Chip
          label={wo.department === 'TECHNOLOGY' ? 'Tech' : 'Maint.'}
          size="small"
          color={wo.department === 'TECHNOLOGY' ? 'primary' : 'secondary'}
          variant="outlined"
          sx={{ whiteSpace: 'nowrap', flexShrink: 0 }}
        />
      ),
    },
    {
      key: 'status',
      label: 'Status',
      isSecondary: true,
      width: 120,
      sortable: true,
      render: (wo) => <WorkOrderStatusChip status={wo.status} />,
    },
    {
      key: 'priority',
      label: 'Priority',
      width: 100,
      render: (wo) => <WorkOrderPriorityChip priority={wo.priority} />,
    },
    {
      key: 'workOrderCategory',
      label: 'Category',
      sortable: true,
      render: (wo) => (wo.workOrderCategory?.name ?? wo.category ?? '—').replace(/_/g, ' '),
    },
    {
      key: 'officeLocation',
      label: 'Location',
      // Outranks Work Order #/Status/Priority so the narrowest desktop layout
      // still answers where the work order is.
      priority: -3,
      sortable: true,
      showWhenCollapsed: true,
      render: (wo) =>
        locationFilter ? (
          <span>{wo.room?.name ?? '—'}</span>
        ) : (
          <span>
            {wo.officeLocation?.name ?? '—'}
            {wo.room ? ` / ${wo.room.name}` : ''}
          </span>
        ),
    },
    {
      key: 'description',
      label: 'Description',
      priority: -3,
      render: (wo) =>
        isMobile ? (
          <Box
            sx={{
              display: '-webkit-box',
              WebkitLineClamp: 3,
              WebkitBoxOrient: 'vertical',
              overflow: 'hidden',
            }}
          >
            {wo.description}
          </Box>
        ) : (
          <Tooltip title={wo.description} placement="top" arrow>
            <Box
              sx={{
                maxWidth: 220,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {wo.description}
            </Box>
          </Tooltip>
        ),
    },
    {
      key: 'reportedBy',
      label: 'Submitted By',
      priority: -3,
      showWhenCollapsed: true,
      render: (wo) => wo.reportedBy?.displayName ?? wo.reportedBy?.email ?? '—',
    },
    {
      key: 'assignedTo',
      label: 'Assigned To',
      hideOnMobile: true,
      render: (wo) => wo.assignedTo?.displayName ?? wo.assignedTo?.email ?? '—',
    },
    {
      key: 'createdAt',
      label: 'Created',
      sortable: true,
      render: (wo) => formatDate(wo.createdAt),
    },
  ];

  const activeFilterCount =
    (department ? 1 : 0) + (priority ? 1 : 0) +
    (locationFilter ? 1 : 0) + (departmentLocationFilter ? 1 : 0) + (fiscalYearFilter ? 1 : 0) +
    (hideGrouped ? 1 : 0);

  // "Active" means differs from this page's own defaults; page, rows and sort don't count.
  const defaultDepartment = user?.permLevels?.defaultWorkOrderDepartment ?? '';
  const filtersActive =
    !!search || department !== defaultDepartment || statusBucket !== 'open' ||
    !!priority || !!locationFilter || !!departmentLocationFilter || !!fiscalYearFilter || hideGrouped;

  // One setFilters call (React Router does not queue successive URL updates).
  // locationChosen '1' keeps "All Locations" sticky: without it a non-admin
  // technician's home-school default would be re-applied on the next reload.
  const clearFilters = () => {
    setFilters({
      search: '',
      department: defaultDepartment,
      status: 'open',
      priority: '',
      location: '',
      locationChosen: '1',
      departmentLocation: '',
      fiscalYear: '',
      hideGrouped: '',
      page: '0',
      sortBy: 'createdAt',
      sortOrder: 'desc',
    });
  };

  const hideGroupedSwitch = (
    <FormControlLabel
      control={
        <Switch
          size="small"
          checked={hideGrouped}
          onChange={(e) => setFilters({ hideGrouped: e.target.checked ? '1' : '', page: '0' })}
        />
      }
      label={<Typography variant="body2">Hide grouped tickets</Typography>}
      sx={{ m: 0 }}
    />
  );

  return (
    <Box sx={{ p: { xs: 2, sm: 3 } }}>
      <PageBackButton />
      {/* Page header */}
      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 1, mb: 3 }}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
          <ConfirmationNumberIcon color="primary" />
          <Typography variant="h5" fontWeight={600}>
            Work Orders
          </Typography>
          {settingsData?.currentFiscalYear && (
            <Chip
              icon={<CalendarTodayIcon />}
              label={`FY ${activeFiscalYear || settingsData.currentFiscalYear}`}
              size="small"
              color="default"
              variant="outlined"
              sx={{ ml: 1 }}
            />
          )}
          {statusBucket === 'open' && (
            <Chip
              label={`${isLoading ? '…' : totalCount} Open`}
              size="small"
              color="statusOpen"
              sx={{ ml: 1, fontWeight: 600 }}
            />
          )}
          {statusBucket === 'longTerm' && (
            <Chip
              label={`${isLoading ? '…' : totalCount} Long Term`}
              size="small"
              color="statusLongTerm"
              sx={{ ml: 1, fontWeight: 600 }}
            />
          )}
          {statusBucket === 'closed' && (
            <Chip
              label={`${isLoading ? '…' : totalCount} Closed`}
              size="small"
              variant="outlined"
              color="statusClosed"
              sx={{ ml: 1, fontWeight: 600 }}
            />
          )}
        </Box>
        <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', ...(isMobile && { width: '100%' }) }}>
          {canGroup && (
            <Button
              variant="outlined"
              startIcon={<GroupWorkIcon />}
              onClick={() => setGroupDialogOpen(true)}
              sx={{ ...(isMobile && { flex: 1 }) }}
            >
              Group tickets
            </Button>
          )}
          <Button
            variant="contained"
            startIcon={<AddIcon />}
            onClick={() => navigate('/work-orders/new')}
            sx={{ ...(isMobile && { flex: 1 }) }}
          >
            New Work Order
          </Button>
        </Box>
      </Box>

      <InputRequestedPanel />
      <WorkOrderGroupsPanel />

      {groupDialogOpen && (
        <CreateWorkOrderGroupDialog filters={query} onClose={() => setGroupDialogOpen(false)} />
      )}

      {/* Filter bar */}
      {isMobile ? (
        <Box sx={{ mb: 2 }}>
          <MobileFilterBar
            searchValue={search}
            onSearchChange={(value) => { setFilters({ search: value, page: '0' }); }}
            filterCount={activeFilterCount}
            onOpenFilters={() => setFilterDrawerOpen(!filterDrawerOpen)}
            searchPlaceholder="Search work orders…"
          />
          {filterDrawerOpen && (
            <Paper sx={{ p: 2, mt: 1 }}>
              <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
                <Select
                  size="small"
                  displayEmpty
                  value={department}
                  onChange={(e) => { setFilters({ department: e.target.value, page: '0' }); }}
                  fullWidth
                >
                  <MenuItem value="">All Departments</MenuItem>
                  <MenuItem value="TECHNOLOGY">Technology</MenuItem>
                  <MenuItem value="MAINTENANCE">Maintenance</MenuItem>
                </Select>
                <ToggleButtonGroup
                  exclusive
                  value={statusBucket}
                  onChange={(_, v) => { if (v !== null) { setFilters({ status: v, page: '0' }); } }}
                  size="small"
                  fullWidth
                >
                  <ToggleButton value="open">Open</ToggleButton>
                  <ToggleButton value="longTerm">Long Term</ToggleButton>
                  <ToggleButton value="closed">Closed</ToggleButton>
                </ToggleButtonGroup>
                <Select
                  size="small"
                  displayEmpty
                  value={priority}
                  onChange={(e) => { setFilters({ priority: e.target.value, page: '0' }); }}
                  fullWidth
                >
                  <MenuItem value="">All Priorities</MenuItem>
                  <MenuItem value="LOW">Low</MenuItem>
                  <MenuItem value="MEDIUM">Medium</MenuItem>
                  <MenuItem value="HIGH">High</MenuItem>
                  <MenuItem value="URGENT">Urgent</MenuItem>
                </Select>
                <Select
                  size="small"
                  displayEmpty
                  value={locationFilter}
                  onChange={(e) => { setFilters({ location: e.target.value, locationChosen: '1', page: '0' }); }}
                  fullWidth
                >
                  <MenuItem value="">All Locations</MenuItem>
                  {schoolLocations.length > 0 && <ListSubheader>Schools</ListSubheader>}
                  {schoolLocations.map((loc) => (
                    <MenuItem key={loc.id} value={loc.id}>{loc.name}</MenuItem>
                  ))}
                  {departmentTypeLocations.length > 0 && <Divider />}
                  {departmentTypeLocations.length > 0 && <ListSubheader>Departments</ListSubheader>}
                  {departmentTypeLocations.map((loc) => (
                    <MenuItem key={loc.id} value={loc.id}>{loc.name}</MenuItem>
                  ))}
                  {districtOfficeLocations.length > 0 && <Divider />}
                  {districtOfficeLocations.length > 0 && <ListSubheader>District Office</ListSubheader>}
                  {districtOfficeLocations.map((loc) => (
                    <MenuItem key={loc.id} value={loc.id}>{loc.name}</MenuItem>
                  ))}
                </Select>
                <Select
                  size="small"
                  displayEmpty
                  value={departmentLocationFilter}
                  onChange={(e) => { setFilters({ departmentLocation: e.target.value, page: '0' }); }}
                  fullWidth
                >
                  <MenuItem value="">All Programs</MenuItem>
                  {departmentLocations
                    .filter((loc) => loc.isActive)
                    .sort((a, b) => a.name.localeCompare(b.name))
                    .map((loc) => (
                      <MenuItem key={loc.id} value={loc.id}>{loc.name}</MenuItem>
                    ))}
                </Select>
                <Select size="small" value={sortBy}
                        onChange={(e) => applySort(e.target.value as WorkOrderSortField, sortOrder)} fullWidth>
                  <MenuItem value="createdAt">Sort by Date Created</MenuItem>
                  <MenuItem value="location">Sort by Location</MenuItem>
                  <MenuItem value="category">Sort by Category</MenuItem>
                  <MenuItem value="status">Sort by Status</MenuItem>
                </Select>
                <ToggleButtonGroup exclusive value={sortOrder}
                                   onChange={(_, v) => { if (v !== null) applySort(sortBy, v); }}
                                   size="small" fullWidth>
                  <ToggleButton value="asc">Ascending</ToggleButton>
                  <ToggleButton value="desc">Descending</ToggleButton>
                </ToggleButtonGroup>
                {canGroup && hideGroupedSwitch}
                <ClearFiltersButton
                  active={filtersActive}
                  onClear={() => { clearFilters(); setFilterDrawerOpen(false); }}
                />
              </Box>
            </Paper>
          )}
        </Box>
      ) : (
        <Box sx={{ display: 'flex', gap: 2, mb: 2, flexWrap: 'wrap' }}>
          <TextField
            inputRef={searchRef}
            size="small"
            placeholder="Search work orders…"
            value={search}
            onChange={(e) => { setFilters({ search: e.target.value, page: '0' }); }}
            InputProps={{
              startAdornment: (
                <InputAdornment position="start">
                  <SearchIcon fontSize="small" />
                </InputAdornment>
              ),
            }}
            sx={{ minWidth: 220 }}
          />

          <Select
            size="small"
            displayEmpty
            value={department}
            onChange={(e) => { setFilters({ department: e.target.value, page: '0' }); }}
            sx={{ minWidth: 160 }}
          >
            <MenuItem value="">All Departments</MenuItem>
            <MenuItem value="TECHNOLOGY">Technology</MenuItem>
            <MenuItem value="MAINTENANCE">Maintenance</MenuItem>
          </Select>

          <ToggleButtonGroup
            exclusive
            value={statusBucket}
            onChange={(_, v) => { if (v !== null) { setFilters({ status: v, page: '0' }); } }}
            size="small"
          >
            <ToggleButton value="open">Open</ToggleButton>
            <ToggleButton value="longTerm">Long Term</ToggleButton>
            <ToggleButton value="closed">Closed</ToggleButton>
          </ToggleButtonGroup>

          <Select
            size="small"
            displayEmpty
            value={priority}
            onChange={(e) => { setFilters({ priority: e.target.value, page: '0' }); }}
            sx={{ minWidth: 140 }}
          >
            <MenuItem value="">All Priorities</MenuItem>
            <MenuItem value="LOW">Low</MenuItem>
            <MenuItem value="MEDIUM">Medium</MenuItem>
            <MenuItem value="HIGH">High</MenuItem>
            <MenuItem value="URGENT">Urgent</MenuItem>
          </Select>

          <Select
            size="small"
            displayEmpty
            value={locationFilter}
            onChange={(e) => { setFilters({ location: e.target.value, locationChosen: '1', page: '0' }); }}
            sx={{ minWidth: 180 }}
          >
            <MenuItem value="">All Locations</MenuItem>
            {schoolLocations.length > 0 && <ListSubheader>Schools</ListSubheader>}
            {schoolLocations.map((loc) => (
              <MenuItem key={loc.id} value={loc.id}>{loc.name}</MenuItem>
            ))}
            {departmentTypeLocations.length > 0 && <Divider />}
            {departmentTypeLocations.length > 0 && <ListSubheader>Departments</ListSubheader>}
            {departmentTypeLocations.map((loc) => (
              <MenuItem key={loc.id} value={loc.id}>{loc.name}</MenuItem>
            ))}
            {districtOfficeLocations.length > 0 && <Divider />}
            {districtOfficeLocations.length > 0 && <ListSubheader>District Office</ListSubheader>}
            {districtOfficeLocations.map((loc) => (
              <MenuItem key={loc.id} value={loc.id}>{loc.name}</MenuItem>
            ))}
          </Select>

          <Select
            size="small"
            displayEmpty
            value={departmentLocationFilter}
            onChange={(e) => { setFilters({ departmentLocation: e.target.value, page: '0' }); }}
            sx={{ minWidth: 200 }}
          >
            <MenuItem value="">All Programs</MenuItem>
            {departmentLocations
              .filter((loc) => loc.isActive)
              .sort((a, b) => a.name.localeCompare(b.name))
              .map((loc) => (
                <MenuItem key={loc.id} value={loc.id}>{loc.name}</MenuItem>
              ))}
          </Select>

          {workOrderFiscalYears.length > 0 && (
            <Select
              size="small"
              displayEmpty
              value={activeFiscalYear}
              onChange={(e) => { setFilters({ fiscalYear: e.target.value, page: '0' }); }}
              sx={{ minWidth: 160 }}
            >
              <MenuItem value="">All Years</MenuItem>
              {workOrderFiscalYears.map((fy) => (
                <MenuItem key={fy} value={fy}>{fy}</MenuItem>
              ))}
            </Select>
          )}

          {canGroup && hideGroupedSwitch}

          <ClearFiltersButton active={filtersActive} onClear={clearFilters} />
        </Box>
      )}

      {/* Error */}
      {error && (
        <Alert severity="error" sx={{ mb: 2 }}>
          Failed to load work orders. Please try again.
        </Alert>
      )}

      {/* Table / Cards */}
      <Paper variant="outlined">
        <ResponsiveTable<WorkOrderSummary>
          columns={woColumns}
          rows={rows}
          getRowKey={(wo) => wo.id}
          onRowClick={(wo) => handleRowClick(wo.id)}
          // Green tint + left border while the viewer is still waiting on someone's input
          getRowStyle={(wo) =>
            wo.hasOutgoingInputRequest
              ? {
                  backgroundColor: alpha(theme.palette.inputRequest.main, 0.08),
                  borderLeft: `4px solid ${theme.palette.inputRequest.main}`,
                }
              : undefined
          }
          collapsible
          loading={isLoading}
          emptyMessage="No work orders found."
          sort={{ key: COLUMN_BY_SORT_FIELD[sortBy], direction: sortOrder }}
          onSortChange={(s) => {
            const field = SORT_FIELD_BY_COLUMN[s.key];
            if (field) applySort(field, s.direction);
          }}
          rowActions={(wo) => (
            <Tooltip title={wo.hasUnreadComments ? 'New comment' : ''}>
              <Button
                size="small"
                variant={wo.hasUnreadComments ? 'contained' : 'outlined'}
                color={wo.hasUnreadComments ? 'warning' : 'primary'}
                onClick={() => navigate(`/work-orders/${wo.id}`)}
              >
                View
              </Button>
            </Tooltip>
          )}
        />
      </Paper>

      {isMobile ? (
        <Box
          sx={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: 1,
            py: 1.5,
          }}
        >
          <Typography variant="body2" color="text.secondary">
            {totalCount === 0
              ? 0
              : `${page * rowsPerPage + 1}–${Math.min((page + 1) * rowsPerPage, totalCount)}`}
            {' of '}
            {totalCount}
          </Typography>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
            <Button
              variant="outlined"
              onClick={() => setFilters({ page: String(page - 1) })}
              disabled={page === 0}
              sx={{ minHeight: 44, minWidth: 96 }}
              aria-label="Go to previous page"
            >
              ‹ Prev
            </Button>
            <Typography variant="body2" sx={{ fontWeight: 600 }}>
              {page + 1} / {totalPages}
            </Typography>
            <Button
              variant="outlined"
              onClick={() => setFilters({ page: String(page + 1) })}
              disabled={page + 1 >= totalPages}
              sx={{ minHeight: 44, minWidth: 96 }}
              aria-label="Go to next page"
            >
              Next ›
            </Button>
          </Box>
        </Box>
      ) : (
        <TablePagination
          component="div"
          count={totalCount}
          page={page}
          rowsPerPage={rowsPerPage}
          rowsPerPageOptions={[10, 25, 50, 100]}
          onPageChange={(_, p) => setFilters({ page: String(p) })}
          onRowsPerPageChange={(e) => { setFilters({ rows: e.target.value, page: '0' }); }}
        />
      )}
    </Box>
  );
}
