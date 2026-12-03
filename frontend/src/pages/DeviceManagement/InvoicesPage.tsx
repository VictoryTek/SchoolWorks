import { useCallback, useRef, useState } from 'react';
import { useFilterParams } from '@/hooks/useFilterParams';
import { useAutoFocusSearch } from '@/hooks/useAutoFocusSearch';
import {
  Alert,
  Box,
  Button,
  Chip,
  FormControlLabel,
  InputAdornment,
  MenuItem,
  Paper,
  Select,
  TablePagination,
  TextField,
  Typography,
  Checkbox,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import PictureAsPdfIcon from '@mui/icons-material/PictureAsPdf';
import SendIcon from '@mui/icons-material/Send';
import SearchIcon from '@mui/icons-material/Search';
import { Link } from 'react-router-dom';
import { useGoBack } from '@/hooks/useGoBack';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { invoiceService } from '../../services/invoice.service';
import { ResponsiveTable, MobileFilterBar } from '../../components/responsive';
import type { Column } from '../../components/responsive';
import { useIsMobile } from '../../hooks/useResponsive';
import { ClearFiltersButton } from '../../components/common/ClearFiltersButton';
import CreateInvoiceDialog from '../../components/DeviceManagement/CreateInvoiceDialog';
import type { Invoice } from '../../types/invoice.types';
import type { InvoiceStatus } from '@mgspe/shared-types';

// ---------------------------------------------------------------------------
// Status chip
// ---------------------------------------------------------------------------

const STATUS_COLORS: Record<InvoiceStatus, 'default' | 'info' | 'success' | 'error' | 'warning'> = {
  draft:       'default',
  sent:        'info',
  paid:        'success',
  waived:      'warning',
  collections: 'error',
};

function InvoiceStatusChip({ status }: { status: InvoiceStatus }) {
  return (
    <Chip
      label={status.charAt(0).toUpperCase() + status.slice(1)}
      color={STATUS_COLORS[status] ?? 'default'}
      size="small"
      sx={{ whiteSpace: 'nowrap', flexShrink: 0 }}
    />
  );
}

// ---------------------------------------------------------------------------
// Main page
// ---------------------------------------------------------------------------

export default function InvoicesPage() {
  const goBack = useGoBack();
  const queryClient = useQueryClient();
  const isMobile = useIsMobile();

  // Filter state — lives in the URL so Back from an invoice returns to this view
  const searchRef = useAutoFocusSearch();
  const [filters, setFilters] = useFilterParams({
    status:  '',
    overdue: '0',
    search:  '',
    page:    '0',
    rows:    '25',
  });

  const statusFilter = filters.status;
  const overdueOnly  = filters.overdue === '1';
  const search       = filters.search;
  const page         = Number(filters.page) || 0;
  const pageSize     = Number(filters.rows) || 25;
  const [filterDrawerOpen, setFilterDrawerOpen] = useState(false);
  const [createOpen,   setCreateOpen]        = useState(false);
  const [actionError,  setActionError]       = useState<string | null>(null);

  // Seeded from the URL so a restored search is queried without waiting on the debounce
  const [debouncedSearch, setDebouncedSearch] = useState(search);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const handleSearchChange = useCallback((val: string) => {
    setFilters({ search: val, page: '0' });
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => setDebouncedSearch(val), 300);
  }, [setFilters]);

  const query = {
    page:  page + 1,
    limit: pageSize,
    ...(statusFilter && { status: statusFilter }),
    ...(overdueOnly  && { overdueOnly: true }),
    ...(debouncedSearch.trim() && { search: debouncedSearch.trim() }),
  };

  const { data, isLoading, isError } = useQuery({
    queryKey: ['invoices', query],
    queryFn:  () => invoiceService.getAll(query),
  });

  const sendMutation = useMutation({
    mutationFn: (id: string) => invoiceService.send(id),
    onSuccess:  () => {
      queryClient.invalidateQueries({ queryKey: ['invoices'] });
      setActionError(null);
    },
    onError: () => setActionError('Failed to send invoice.'),
  });

  const handleDownloadPdf = async (invoice: Invoice) => {
    try {
      const blob = await invoiceService.downloadPdf(invoice.id);
      const url  = URL.createObjectURL(blob);
      const a    = document.createElement('a');
      a.href     = url;
      a.download = `${invoice.invoiceNumber}.pdf`;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      setActionError('Failed to download PDF.');
    }
  };

  const columns: Column<Invoice>[] = [
    {
      key:       'invoiceNumber',
      label:     'Invoice #',
      isPrimary: true,
      render:    (inv) => <span style={{ fontFamily: 'monospace' }}>{inv.invoiceNumber}</span>,
    },
    {
      key:         'recipientName',
      label:       'Recipient',
      isSecondary: true,
      render:      (inv) => <span>{inv.recipientName ?? inv.recipientEmail}</span>,
    },
    {
      key:    'user',
      label:  'Student',
      render: (inv) => <span>{inv.user ? `${inv.user.firstName} ${inv.user.lastName}` : '—'}</span>,
    },
    {
      key:    'amount',
      label:  'Amount',
      render: (inv) => <span>${parseFloat(inv.amount).toFixed(2)}</span>,
    },
    {
      key:    'status',
      label:  'Status',
      width:  120,
      render: (inv) => <InvoiceStatusChip status={inv.status} />,
    },
    {
      key:          'dueDate',
      label:        'Due Date',
      hideOnMobile: true,
      render:       (inv) => {
        const isPast  = new Date(inv.dueDate) < new Date();
        const overdue = isPast && inv.status !== 'paid' && inv.status !== 'waived';
        return (
          <span style={{ color: overdue ? 'red' : undefined }}>
            {new Date(inv.dueDate).toLocaleDateString()}
            {overdue && ' ⚠'}
          </span>
        );
      },
    },
    {
      key:          'sentAt',
      label:        'Sent',
      hideOnMobile: true,
      render:       (inv) => inv.sentAt ? new Date(inv.sentAt).toLocaleDateString() : '—',
    },
    {
      key:    'actions',
      label:  '',
      render: (inv) => (
        <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', flexWrap: 'wrap' }}>
          <Button size="small" component={Link} to={`/device-management/invoices/${inv.id}`} onClick={(e) => e.stopPropagation()}>
            View
          </Button>
          {inv.status === 'draft' && (
            <Button size="small" startIcon={<SendIcon />}
              onClick={(e) => { e.stopPropagation(); sendMutation.mutate(inv.id); }}
              disabled={sendMutation.isPending}>
              Send
            </Button>
          )}
          <Button size="small" startIcon={<PictureAsPdfIcon />}
            onClick={(e) => { e.stopPropagation(); handleDownloadPdf(inv); }}>
            PDF
          </Button>
        </Box>
      ),
    },
  ];

  const activeFilterCount = (statusFilter ? 1 : 0) + (overdueOnly ? 1 : 0);
  const filtersActive = !!search || activeFilterCount > 0;

  // Also resets the debounced search and cancels its pending timer, or the query
  // would keep using the old search text.
  const clearFilters = () => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    setDebouncedSearch('');
    setFilters({ search: '', status: '', overdue: '0', page: '0' });
  };

  const rows = data?.items ?? [];

  return (
    <Box sx={{ p: { xs: 1, sm: 3 } }}>
      <Button startIcon={<ArrowBackIcon />} onClick={goBack} sx={{ mb: 2 }}>
        Back
      </Button>
      {/* Header */}
      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 1, mb: 3 }}>
        <Typography variant="h5">Invoices</Typography>
        <Button
          variant="contained"
          startIcon={<AddIcon />}
          onClick={() => setCreateOpen(true)}
          sx={{ ...(isMobile && { width: '100%' }) }}
        >
          Create Invoice
        </Button>
      </Box>

      {/* Filter bar */}
      {isMobile ? (
        <Box sx={{ mb: 2 }}>
          <MobileFilterBar
            searchValue={search}
            onSearchChange={handleSearchChange}
            filterCount={activeFilterCount}
            onOpenFilters={() => setFilterDrawerOpen(!filterDrawerOpen)}
            searchPlaceholder="Search invoices…"
          />
          {filterDrawerOpen && (
            <Paper sx={{ p: 2, mt: 1 }}>
              <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
                <Select size="small" displayEmpty value={statusFilter}
                  onChange={(e) => { setFilters({ status: e.target.value, page: '0' }); }} fullWidth>
                  <MenuItem value="">All Statuses</MenuItem>
                  <MenuItem value="draft">Draft</MenuItem>
                  <MenuItem value="sent">Sent</MenuItem>
                  <MenuItem value="paid">Paid</MenuItem>
                  <MenuItem value="waived">Waived</MenuItem>
                  <MenuItem value="collections">Collections</MenuItem>
                </Select>
                <FormControlLabel
                  control={<Checkbox checked={overdueOnly} onChange={(e) => { setFilters({ overdue: e.target.checked ? '1' : '0', page: '0' }); }} size="small" />}
                  label="Overdue only"
                />
                <ClearFiltersButton
                  active={filtersActive}
                  onClear={() => { clearFilters(); setFilterDrawerOpen(false); }}
                />
              </Box>
            </Paper>
          )}
        </Box>
      ) : (
        <Box sx={{ display: 'flex', gap: 2, mb: 2, flexWrap: 'wrap', alignItems: 'center' }}>
          <TextField
            inputRef={searchRef}
            size="small"
            placeholder="Search invoices…"
            value={search}
            onChange={(e) => handleSearchChange(e.target.value)}
            InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }}
            sx={{ minWidth: 220 }}
          />
          <Select value={statusFilter} onChange={(e) => { setFilters({ status: e.target.value, page: '0' }); }}
            displayEmpty size="small" sx={{ minWidth: 160 }}>
            <MenuItem value="">All statuses</MenuItem>
            <MenuItem value="draft">Draft</MenuItem>
            <MenuItem value="sent">Sent</MenuItem>
            <MenuItem value="paid">Paid</MenuItem>
            <MenuItem value="waived">Waived</MenuItem>
            <MenuItem value="collections">Collections</MenuItem>
          </Select>
          <FormControlLabel
            control={<Checkbox checked={overdueOnly} onChange={(e) => { setFilters({ overdue: e.target.checked ? '1' : '0', page: '0' }); }} />}
            label="Overdue only"
          />
          <ClearFiltersButton active={filtersActive} onClear={clearFilters} />
        </Box>
      )}

      {actionError && (
        <Alert severity="error" sx={{ mb: 2 }} onClose={() => setActionError(null)}>
          {actionError}
        </Alert>
      )}

      {isError && <Alert severity="error" sx={{ mb: 2 }}>Failed to load invoices.</Alert>}

      <ResponsiveTable
        columns={columns}
        rows={rows}
        getRowKey={(inv) => inv.id}
        loading={isLoading}
        emptyMessage="No invoices found."
      />
      <TablePagination
        component="div"
        count={data?.total ?? 0}
        page={page}
        onPageChange={(_, p) => setFilters({ page: String(p) })}
        rowsPerPage={pageSize}
        onRowsPerPageChange={(e) => { setFilters({ rows: e.target.value, page: '0' }); }}
        rowsPerPageOptions={[10, 25, 50]}
      />

      <CreateInvoiceDialog
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onCreated={() => queryClient.invalidateQueries({ queryKey: ['invoices'] })}
      />
    </Box>
  );
}
