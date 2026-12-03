import { useCallback, useRef, useState } from 'react';
import { Link as RouterLink, useNavigate } from 'react-router-dom';
import {
  Alert,
  Box,
  Chip,
  FormControl,
  InputAdornment,
  InputLabel,
  Link,
  MenuItem,
  Paper,
  Select,
  TablePagination,
  TextField,
} from '@mui/material';
import SearchIcon from '@mui/icons-material/Search';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useFilterParams } from '@/hooks/useFilterParams';
import { useAutoFocusSearch } from '../../hooks/useAutoFocusSearch';
import { ResponsiveTable } from '../responsive';
import type { Column } from '../responsive';
import { ClearFiltersButton } from '../common/ClearFiltersButton';
import { UserAvatar } from './UserAvatar';
import { userService } from '../../services/userService';
import type { UserDirectoryItem } from '../../services/userService';
import { gradeLevelLabel } from '../../constants/gradeLevel';
import { isStudentEmail, userFullName } from '../../utils/userAccount';

const historyPath = (userId: string) => `/device-management/checkouts/users/${userId}/history`;

/**
 * Every active user, searchable and filterable by student/staff — the way into a user's
 * checkout/incident history when they have nothing checked out. Its URL keys (u*) are
 * distinct from the Active Checkouts tab's so switching tabs never clobbers the other
 * tab's filters.
 */
export function UsersDirectoryTab() {
  const navigate = useNavigate();
  const searchRef = useAutoFocusSearch();

  const [filters, setFilters] = useFilterParams({
    uSearch: '',
    uType:   '',
    uPage:   '0',
    uRows:   '25',
  });

  const search   = filters.uSearch;
  const page     = Number(filters.uPage) || 0;
  const pageSize = Number(filters.uRows) || 25;
  // A hand-edited URL must not turn into an invalid API request.
  const accountType = filters.uType === 'student' || filters.uType === 'staff' ? filters.uType : undefined;

  // Seeded from the URL so a restored search is queried without waiting on the debounce
  const [debouncedSearch, setDebouncedSearch] = useState(search);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const handleSearchChange = useCallback((val: string) => {
    setFilters({ uSearch: val, uPage: '0' });
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => setDebouncedSearch(val), 300);
  }, [setFilters]);

  const filtersActive = !!search || !!accountType;

  // Also resets the debounced search and cancels its pending timer, or the query
  // would keep using the old search text.
  const clearFilters = () => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    setDebouncedSearch('');
    setFilters({ uSearch: '', uType: '', uPage: '0' });
  };

  const { data, isLoading, isError } = useQuery({
    queryKey: ['user-directory', { page, pageSize, accountType, search: debouncedSearch }],
    queryFn: () =>
      userService.getUserDirectory({
        page:        page + 1,
        limit:       pageSize,
        search:      debouncedSearch.trim() || undefined,
        accountType,
      }),
    placeholderData: keepPreviousData, // no flash-of-empty between pages
  });

  const columns: Column<UserDirectoryItem>[] = [
    {
      key:       'name',
      label:     'Name',
      isPrimary: true,
      minWidth:  200,
      render:    (u) => (
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
          <UserAvatar user={u} />
          <Link
            component={RouterLink}
            to={historyPath(u.id)}
            onClick={(e) => e.stopPropagation()}
          >
            {userFullName(u)}
          </Link>
        </Box>
      ),
    },
    {
      key:         'type',
      label:       'Type',
      isSecondary: true,
      minWidth:    100,
      render:      (u) => {
        const student = isStudentEmail(u.email);
        return (
          <Chip
            label={student ? 'Student' : 'Staff'}
            size="small"
            color={student ? 'primary' : 'secondary'}
            variant="outlined"
            sx={{ whiteSpace: 'nowrap', flexShrink: 0 }}
          />
        );
      },
    },
    {
      key:          'gradeLevel',
      label:        'Grade',
      hideOnMobile: true,
      minWidth:     90,
      render:       (u) => (isStudentEmail(u.email) && u.gradeLevel
        ? <span>{gradeLevelLabel(u.gradeLevel)}</span>
        : <span>—</span>),
    },
    {
      key:          'title',
      label:        'Title / Department',
      hideOnMobile: true,
      minWidth:     150,
      render:       (u) => <span>{u.jobTitle || u.department || '—'}</span>,
    },
    {
      key:      'email',
      label:    'Email',
      minWidth: 200,
      render:   (u) => <span style={{ overflowWrap: 'anywhere' }}>{u.email}</span>,
    },
  ];

  const rows = data?.users ?? [];

  return (
    <Box>
      <Paper sx={{ p: 1.5, mb: 2, display: 'flex', gap: 2, flexWrap: 'wrap', alignItems: 'center' }}>
        <TextField
          inputRef={searchRef}
          label="Search by name or email"
          value={search}
          onChange={(e) => handleSearchChange(e.target.value)}
          size="small"
          sx={{ minWidth: { xs: '100%', sm: 280 } }}
          InputProps={{
            startAdornment: (
              <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment>
            ),
          }}
        />
        <FormControl size="small" sx={{ minWidth: { xs: '100%', sm: 160 } }}>
          <InputLabel id="users-tab-type-label">Account Type</InputLabel>
          <Select
            labelId="users-tab-type-label"
            value={accountType ?? ''}
            label="Account Type"
            onChange={(e) => setFilters({ uType: e.target.value, uPage: '0' })}
          >
            <MenuItem value="">All</MenuItem>
            <MenuItem value="student">Students</MenuItem>
            <MenuItem value="staff">Staff</MenuItem>
          </Select>
        </FormControl>
        <ClearFiltersButton active={filtersActive} onClear={clearFilters} />
      </Paper>

      {isError ? (
        <Alert severity="error">Failed to load users.</Alert>
      ) : (
        <>
          <ResponsiveTable
            columns={columns}
            rows={rows}
            getRowKey={(u) => u.id}
            onRowClick={(u) => navigate(historyPath(u.id))}
            loading={isLoading}
            emptyMessage={filtersActive ? 'No users match your filters.' : 'No users found.'}
          />
          <TablePagination
            component="div"
            count={data?.pagination.totalCount ?? 0}
            page={page}
            onPageChange={(_, p) => setFilters({ uPage: String(p) })}
            rowsPerPage={pageSize}
            onRowsPerPageChange={(e) => setFilters({ uRows: e.target.value, uPage: '0' })}
            rowsPerPageOptions={[10, 25, 50, 100]}
          />
        </>
      )}
    </Box>
  );
}
