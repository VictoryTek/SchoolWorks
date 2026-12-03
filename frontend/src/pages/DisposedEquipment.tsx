/**
 * Disposed Equipment Page
 * View and manage all equipment that has been disposed or decommissioned
 */

import { useState, useEffect } from 'react';
import inventoryService from '../services/inventory.service';
import { locationService } from '../services/location.service';
import { categoriesService, modelsService, EquipmentModel, Category } from '../services/referenceDataService';
import { InventoryItem, InventoryFilters } from '../types/inventory.types';
import { ResponsiveTable, MobileFilterBar, Column } from '../components/responsive';
import { useIsMobile } from '../hooks/useResponsive';
import { useAutoFocusSearch } from '../hooks/useAutoFocusSearch';
import { PageBackButton } from '../components/layout/PageBackButton';
import PlainSelect from '../components/common/PlainSelect';
import MenuItem from '@mui/material/MenuItem';


interface PaginationModel {
  page: number;
  pageSize: number;
}

interface DisposedFilters {
  search: string;
  officeLocationId: string;
  categoryId: string;
  modelId: string;
  disposedDateFrom: string;
  disposedDateTo: string;
}

interface OfficeLocationOption {
  id: string;
  name: string;
}

const DisposedEquipment = () => {
  const [items, setItems] = useState<InventoryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [total, setTotal] = useState(0);
  const [paginationModel, setPaginationModel] = useState<PaginationModel>({
    page: 0,
    pageSize: 50,
  });

  // Reference data for dropdowns
  const [locations, setLocations] = useState<OfficeLocationOption[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [models, setModels] = useState<EquipmentModel[]>([]);

  // Filter state
  const [filters, setFilters] = useState<DisposedFilters>({
    search: '',
    officeLocationId: '',
    categoryId: '',
    modelId: '',
    disposedDateFrom: '',
    disposedDateTo: '',
  });

  // Export state
  const [exporting, setExporting] = useState(false);
  const [filterDrawerOpen, setFilterDrawerOpen] = useState(false);

  const isMobile = useIsMobile();
  const searchRef = useAutoFocusSearch();

  useEffect(() => {
    fetchDisposedItems();
  }, [paginationModel, filters]);

  useEffect(() => {
    fetchReferenceData();
  }, []);

  const fetchDisposedItems = async () => {
    setLoading(true);
    setError(null);
    try {
      const query: InventoryFilters = {
        page: paginationModel.page + 1,
        limit: paginationModel.pageSize,
        isDisposed: true,
        search: filters.search || undefined,
        officeLocationId: filters.officeLocationId || undefined,
        categoryId: filters.categoryId || undefined,
        modelId: filters.modelId || undefined,
        disposedDateFrom: filters.disposedDateFrom || undefined,
        disposedDateTo: filters.disposedDateTo || undefined,
      };
      const response = await inventoryService.getInventory(query);
      setItems(response.items);
      setTotal(response.total);
    } catch (err: unknown) {
      const e = err as { response?: { data?: { message?: string } }; message?: string };
      setError(e.response?.data?.message || e.message || 'Failed to fetch disposed equipment');
    } finally {
      setLoading(false);
    }
  };

  const fetchReferenceData = async () => {
    try {
      const [locData, catData, modelData] = await Promise.all([
        locationService.getAllLocations(),
        categoriesService.getAll({ limit: 500 }),
        modelsService.getAll({ limit: 500 }),
      ]);
      setLocations(locData.map((l) => ({ id: l.id, name: l.name })));
      setCategories(catData.items);
      setModels(modelData.items);
    } catch {
      // Silent fail — dropdowns will just be empty
    }
  };

  const handleReactivate = async (item: InventoryItem) => {
    if (!window.confirm(`Reactivate "${item.name}" (${item.assetTag})?`)) return;
    try {
      await inventoryService.updateItem(item.id, {
        isDisposed: false,
        status: 'active',
        disposedDate: null,
        disposedReason: null,
        disposalDate: null,
      });
      fetchDisposedItems();
    } catch (err: unknown) {
      const e = err as { response?: { data?: { message?: string } }; message?: string };
      alert(e.response?.data?.message || e.message || 'Failed to reactivate item');
    }
  };

  const handleExport = async () => {
    setExporting(true);
    try {
      const exportFilters: InventoryFilters = {
        isDisposed: true,
        search: filters.search || undefined,
        officeLocationId: filters.officeLocationId || undefined,
        categoryId: filters.categoryId || undefined,
        disposedDateFrom: filters.disposedDateFrom || undefined,
        disposedDateTo: filters.disposedDateTo || undefined,
      };
      await inventoryService.exportInventory({ format: 'xlsx', filters: exportFilters });
    } catch (err: unknown) {
      const e = err as { response?: { data?: { message?: string } }; message?: string };
      setError(e.response?.data?.message || e.message || 'Export failed');
    } finally {
      setExporting(false);
    }
  };

  const handleClearFilters = () => {
    setFilters({
      search: '',
      officeLocationId: '',
      categoryId: '',
      modelId: '',
      disposedDateFrom: '',
      disposedDateTo: '',
    });
    setPaginationModel({ ...paginationModel, page: 0 });
  };

  const formatDate = (dateStr: string | null | undefined): string => {
    if (!dateStr) return '—';
    return new Date(dateStr).toLocaleDateString();
  };

  const formatCurrency = (value: number | null | undefined): string => {
    if (value == null) return '—';
    return `$${Number(value).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  };

  // Count active filters for mobile badge
  const activeFilterCount = [
    filters.officeLocationId,
    filters.categoryId,
    filters.modelId,
    filters.disposedDateFrom,
    filters.disposedDateTo,
  ].filter(Boolean).length;
  const filtersActive = !!filters.search || activeFilterCount > 0;

  // Column definitions for ResponsiveTable
  const columns: Column<InventoryItem>[] = [
    {
      key: 'assetTag',
      label: 'Asset Tag',
      isPrimary: true,
      // Opaque token: let it wrap so the column can shrink instead of forcing
      // the table wider than its container.
      render: (item) => (
        <strong style={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{item.assetTag}</strong>
      ),
    },
    {
      key: 'name',
      label: 'Name',
      isSecondary: true,
    },
    {
      key: 'category',
      label: 'Category',
      render: (item) => item.category?.name || '—',
    },
    {
      key: 'brand',
      label: 'Brand',
      hideOnMobile: true,
      render: (item) => item.brand?.name || '—',
    },
    {
      key: 'model',
      label: 'Model',
      hideOnMobile: true,
      render: (item) => item.model?.name || '—',
    },
    {
      key: 'serialNumber',
      label: 'Serial #',
      hideOnMobile: true,
      render: (item) =>
        item.serialNumber ? (
          <span
            title={item.serialNumber}
            style={{
              fontFamily: 'monospace',
              fontSize: '0.8125rem',
              overflowWrap: 'anywhere',
            }}
          >
            {item.serialNumber}
          </span>
        ) : (
          <span style={{ color: 'var(--slate-400)' }}>—</span>
        ),
    },
    {
      key: 'officeLocation',
      label: 'Location',
      render: (item) => item.officeLocation?.name || '—',
    },
    {
      key: 'disposedDate',
      label: 'Disposal Date',
      render: (item) => formatDate(item.disposedDate || item.disposalDate),
    },
    {
      key: 'disposedReason',
      label: 'Disposal Reason',
      hideOnMobile: true,
      render: (item) =>
        item.disposedReason ? (
          <span title={item.disposedReason}>
            {item.disposedReason.length > 40
              ? `${item.disposedReason.slice(0, 40)}…`
              : item.disposedReason}
          </span>
        ) : (
          <span style={{ color: 'var(--slate-400)' }}>—</span>
        ),
    },
    {
      key: 'poNumber',
      label: 'PO #',
      hideOnMobile: true,
      render: (item) =>
        item.poNumber ? (
          <span
            title={item.poNumber}
            style={{
              fontFamily: 'monospace',
              fontSize: '0.8125rem',
              overflowWrap: 'anywhere',
            }}
          >
            {item.poNumber}
          </span>
        ) : (
          <span style={{ color: 'var(--slate-400)' }}>—</span>
        ),
    },
    {
      key: 'purchasePrice',
      label: 'Purchase Price',
      hideOnMobile: true,
      align: 'right',
      render: (item) => formatCurrency(item.purchasePrice),
    },
    {
      key: 'fundingSource',
      label: 'Funding Source',
      hideOnMobile: true,
      render: (item) => item.fundingSource || '—',
    },
    {
      key: 'purchaseDate',
      label: 'Purchase Date',
      hideOnMobile: true,
      render: (item) => formatDate(item.purchaseDate),
    },
  ];

  const rowActions = (item: InventoryItem) => (
    <button
      onClick={() => handleReactivate(item)}
      className="btn btn-sm btn-ghost"
      title="Reactivate equipment"
      style={{ color: 'var(--emerald-800)', minWidth: 44, minHeight: 44 }}
    >
      ♻️
    </button>
  );

  return (
    <>
      <main className="page-content">
        <div className="container">
          <PageBackButton />
          {/* Page Header */}
          <div className="page-header">
            <h2 className="page-title">Disposed Equipment</h2>
            <p className="page-description">View all equipment that has been disposed or decommissioned</p>
          </div>

          {/* Action Bar */}
          {isMobile ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', marginBottom: '1.5rem' }}>
              <button
                onClick={handleExport}
                className="btn btn-secondary"
                disabled={exporting}
                style={{ width: '100%' }}
              >
                {exporting ? '⏳ Exporting...' : '⬇️ Export Excel'}
              </button>
              <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                <button onClick={fetchDisposedItems} className="btn btn-ghost btn-sm" title="Refresh">
                  🔄
                </button>
              </div>
            </div>
          ) : (
            <div className="card mb-6">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem' }}>
                <button onClick={fetchDisposedItems} className="btn btn-ghost btn-sm" title="Refresh">
                  🔄 Refresh
                </button>
                <button onClick={handleExport} className="btn btn-secondary" disabled={exporting}>
                  {exporting ? '⏳ Exporting...' : '⬇️ Export Excel'}
                </button>
              </div>
            </div>
          )}

          {/* Error Message */}
          {error && (
            <div
              className="badge badge-error"
              style={{ padding: '1rem', display: 'block', marginBottom: '1.5rem' }}
            >
              {error}
            </div>
          )}

          {/* Filters */}
          {isMobile ? (
            <div className="mb-6">
              <MobileFilterBar
                searchValue={filters.search}
                onSearchChange={(value) => setFilters({ ...filters, search: value })}
                filterCount={activeFilterCount}
                onOpenFilters={() => setFilterDrawerOpen(!filterDrawerOpen)}
                searchPlaceholder="Asset tag, serial #, model, brand, PO#..."
              />
              {filterDrawerOpen && (
                <div className="card" style={{ marginTop: '0.5rem' }}>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                    <div>
                      <label className="form-label">Office Location</label>
                      <PlainSelect
                        value={filters.officeLocationId}
                        onChange={(e) => setFilters({ ...filters, officeLocationId: e.target.value })}
                      >
                        <MenuItem value="">All Locations</MenuItem>
                        {locations.map((loc) => (
                          <MenuItem key={loc.id} value={loc.id}>{loc.name}</MenuItem>
                        ))}
                      </PlainSelect>
                    </div>
                    <div>
                      <label className="form-label">Category</label>
                      <PlainSelect
                        value={filters.categoryId}
                        onChange={(e) => setFilters({ ...filters, categoryId: e.target.value })}
                      >
                        <MenuItem value="">All Categories</MenuItem>
                        {categories.map((cat) => (
                          <MenuItem key={cat.id} value={cat.id}>{cat.name}</MenuItem>
                        ))}
                      </PlainSelect>
                    </div>
                    <div>
                      <label className="form-label">Model</label>
                      <PlainSelect
                        value={filters.modelId}
                        onChange={(e) => setFilters({ ...filters, modelId: e.target.value })}
                      >
                        <MenuItem value="">All Models</MenuItem>
                        {models.map((m) => (
                          <MenuItem key={m.id} value={m.id}>{m.name}</MenuItem>
                        ))}
                      </PlainSelect>
                    </div>
                    <div>
                      <label className="form-label">Disposed Date From</label>
                      <input
                        type="date"
                        value={filters.disposedDateFrom}
                        onChange={(e) => setFilters({ ...filters, disposedDateFrom: e.target.value })}
                        className="form-input"
                      />
                    </div>
                    <div>
                      <label className="form-label">Disposed Date To</label>
                      <input
                        type="date"
                        value={filters.disposedDateTo}
                        onChange={(e) => setFilters({ ...filters, disposedDateTo: e.target.value })}
                        className="form-input"
                      />
                    </div>
                    {filtersActive && (
                      <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                        <button
                          onClick={() => { handleClearFilters(); setFilterDrawerOpen(false); }}
                          className="btn btn-secondary btn-sm"
                        >
                          Clear Filters
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="card mb-6">
              <div className="grid grid-cols-4 gap-4">
                <div style={{ gridColumn: '1 / 3' }}>
                  <label className="form-label">Search</label>
                  <input
                    ref={searchRef}
                    type="text"
                    placeholder="Asset tag, name, serial #, model, brand, vendor, PO#, barcode..."
                    value={filters.search}
                    onChange={(e) => setFilters({ ...filters, search: e.target.value })}
                    className="form-input"
                  />
                </div>
                <div>
                  <label className="form-label">Office Location</label>
                  <PlainSelect
                    value={filters.officeLocationId}
                    onChange={(e) => setFilters({ ...filters, officeLocationId: e.target.value })}
                  >
                    <MenuItem value="">All Locations</MenuItem>
                    {locations.map((loc) => (
                      <MenuItem key={loc.id} value={loc.id}>{loc.name}</MenuItem>
                    ))}
                  </PlainSelect>
                </div>
                <div>
                  <label className="form-label">Category</label>
                  <PlainSelect
                    value={filters.categoryId}
                    onChange={(e) => setFilters({ ...filters, categoryId: e.target.value })}
                  >
                    <MenuItem value="">All Categories</MenuItem>
                    {categories.map((cat) => (
                      <MenuItem key={cat.id} value={cat.id}>{cat.name}</MenuItem>
                    ))}
                  </PlainSelect>
                </div>
                <div>
                  <label className="form-label">Model</label>
                  <PlainSelect
                    value={filters.modelId}
                    onChange={(e) => setFilters({ ...filters, modelId: e.target.value })}
                  >
                    <MenuItem value="">All Models</MenuItem>
                    {models.map((m) => (
                      <MenuItem key={m.id} value={m.id}>{m.name}</MenuItem>
                    ))}
                  </PlainSelect>
                </div>
                <div>
                  <label className="form-label">Disposed Date From</label>
                  <input
                    type="date"
                    value={filters.disposedDateFrom}
                    onChange={(e) => setFilters({ ...filters, disposedDateFrom: e.target.value })}
                    className="form-input"
                  />
                </div>
                <div>
                  <label className="form-label">Disposed Date To</label>
                  <input
                    type="date"
                    value={filters.disposedDateTo}
                    onChange={(e) => setFilters({ ...filters, disposedDateTo: e.target.value })}
                    className="form-input"
                  />
                </div>
              </div>
              {filtersActive && (
                <div style={{ marginTop: '1rem', display: 'flex', justifyContent: 'flex-end' }}>
                  <button onClick={handleClearFilters} className="btn btn-secondary btn-sm">
                    Clear Filters
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Data Table */}
          <div className="card" style={{ padding: 0 }}>
            <ResponsiveTable<InventoryItem>
              columns={columns}
              rows={items}
              getRowKey={(item) => item.id}
              loading={loading}
              emptyMessage="No disposed equipment found matching current filters."
              rowActions={rowActions}
            />

            {/* Pagination Controls */}
            {!loading && items.length > 0 && (
              <div
                style={{
                  padding: '1rem 1.5rem',
                  borderTop: '1px solid var(--slate-200)',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  gap: '0.5rem',
                }}
              >
                <div style={{ fontSize: '0.875rem', color: 'var(--slate-600)' }}>
                  Showing {paginationModel.page * paginationModel.pageSize + 1} to{' '}
                  {Math.min((paginationModel.page + 1) * paginationModel.pageSize, total)} of{' '}
                  {total} items
                </div>
                <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap' }}>
                  {!isMobile && (
                    <>
                      <label className="form-label" style={{ marginBottom: 0 }}>
                        Rows per page:
                      </label>
                      <PlainSelect
                        value={paginationModel.pageSize}
                        onChange={(e) => setPaginationModel({ page: 0, pageSize: Number(e.target.value) })}
                        style={{ width: 'auto' }}
                      >
                        <MenuItem value={25}>25</MenuItem>
                        <MenuItem value={50}>50</MenuItem>
                        <MenuItem value={100}>100</MenuItem>
                      </PlainSelect>
                    </>
                  )}
                  <button
                    onClick={() => setPaginationModel({ ...paginationModel, page: paginationModel.page - 1 })}
                    disabled={paginationModel.page === 0}
                    className="btn btn-secondary btn-sm"
                  >
                    ← Previous
                  </button>
                  <span style={{ fontSize: '0.875rem', color: 'var(--slate-600)' }}>
                    Page {paginationModel.page + 1} of{' '}
                    {Math.max(1, Math.ceil(total / paginationModel.pageSize))}
                  </span>
                  <button
                    onClick={() => setPaginationModel({ ...paginationModel, page: paginationModel.page + 1 })}
                    disabled={(paginationModel.page + 1) * paginationModel.pageSize >= total}
                    className="btn btn-secondary btn-sm"
                  >
                    Next →
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </main>

    </>
  );
};

export default DisposedEquipment;
