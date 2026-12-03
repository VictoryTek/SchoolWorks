import { useParams, useNavigate, Link as RouterLink } from 'react-router-dom';
import { useGoBack } from '@/hooks/useGoBack';
import { useFilterParams } from '@/hooks/useFilterParams';
import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  Divider,
  Paper,
  Tab,
  Tabs,
  Typography,
} from '@mui/material';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import BusinessIcon from '@mui/icons-material/Business';
import DevicesIcon from '@mui/icons-material/Devices';
import EmailIcon from '@mui/icons-material/Email';
import PlaceIcon from '@mui/icons-material/Place';
import SchoolIcon from '@mui/icons-material/School';
import WorkIcon from '@mui/icons-material/Work';
import { useQuery } from '@tanstack/react-query';
import { userService } from '../../services/userService';
import { deviceAssignmentService } from '../../services/deviceAssignment.service';
import { damageIncidentService } from '../../services/damageIncident.service';
import { ConditionChip } from '../../components/DeviceManagement/ConditionChip';
import { UserAvatar } from '../../components/DeviceManagement/UserAvatar';
import { gradeLevelLabel } from '../../constants/gradeLevel';
import { ResponsiveTable } from '../../components/responsive';
import type { Column } from '../../components/responsive';
import type { CheckoutCondition } from '@mgspe/shared-types';
import type { ChargerReplaceReason, DeviceAssignment } from '../../types/deviceAssignment.types';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const SEVERITY_COLORS: Record<string, 'success' | 'warning' | 'error' | 'default'> = {
  minor:      'success',
  moderate:   'warning',
  severe:     'error',
  total_loss: 'error',
};

function fmtDate(iso: string) {
  return new Date(iso).toLocaleDateString('en-US', {
    month: 'short', day: 'numeric', year: 'numeric',
  });
}

function renderReturned(returnedAt: string | null, replacedReason?: ChargerReplaceReason) {
  if (replacedReason) {
    return (
      <Chip
        label={`${replacedReason === 'lost' ? 'Lost' : 'Broken'}${returnedAt ? ` · ${fmtDate(returnedAt)}` : ''}`}
        color={replacedReason === 'lost' ? 'error' : 'warning'}
        size="small"
        variant="outlined"
      />
    );
  }
  return returnedAt ? fmtDate(returnedAt) : (
    <Chip label="Active" color="info" size="small" variant="outlined" />
  );
}

/** One icon-labelled row of the user header card. */
function InfoRow({ icon, label, children }: { icon: React.ReactNode; label: string; children: React.ReactNode }) {
  return (
    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
      <Box aria-hidden sx={{ display: 'flex', color: 'text.secondary' }}>{icon}</Box>
      <Typography variant="body2" color="text.secondary" sx={{ width: 110, flexShrink: 0 }}>{label}</Typography>
      <Typography variant="body2" component="div" sx={{ minWidth: 0, overflowWrap: 'anywhere' }}>{children}</Typography>
    </Box>
  );
}

// ---------------------------------------------------------------------------
// Checkout History row types — a charger has no checkout record of its own
// (it's a child of the device checkout it rode in with, with independently
// nullable returnedAt), so its history row is synthesised from the parent
// device assignment's nested chargerAssignment and shown directly beneath it.
// ---------------------------------------------------------------------------

type HistoryRow =
  | ({ kind: 'device' } & DeviceAssignment)
  | {
      kind: 'charger';
      id: string;
      serialNumber: string;
      /** null for a replaced charger — its own checkout date isn't retained. */
      checkoutAt: string | null;
      returnedAt: string | null;
      /** Set when this charger was swapped out mid-checkout; returnedAt is then the replacement date. */
      replacedReason?: ChargerReplaceReason;
      parentEquipmentId?: string;
      parentAssetTag?: string;
    };

function buildHistoryRows(assignments: DeviceAssignment[]): HistoryRow[] {
  const rows: HistoryRow[] = [];
  for (const a of assignments) {
    rows.push({ kind: 'device', ...a });
    const ca = a.chargerAssignment;
    if (ca) {
      rows.push({
        kind: 'charger',
        id: ca.id,
        serialNumber: ca.charger.serialNumber,
        checkoutAt: ca.checkoutAt ?? a.checkoutAt,
        returnedAt: ca.returnedAt,
        parentEquipmentId: a.equipment?.id,
        parentAssetTag: a.equipment?.assetTag,
      });
      for (const r of ca.replacements ?? []) {
        rows.push({
          kind: 'charger',
          id: r.id,
          serialNumber: r.oldCharger.serialNumber,
          checkoutAt: null,
          returnedAt: r.replacedAt,
          replacedReason: r.reason,
          parentEquipmentId: a.equipment?.id,
          parentAssetTag: a.equipment?.assetTag,
        });
      }
    }
  }
  return rows;
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export default function UserCheckoutHistoryPage() {
  const { userId } = useParams<{ userId: string }>();
  const navigate   = useNavigate();

  const goBack = useGoBack();
  // Tab lives in the URL so Back from a device or incident returns to the right tab
  const [filters, setFilters] = useFilterParams({ tab: '0' });
  const activeTab = Number(filters.tab) || 0;

  // ── Queries ───────────────────────────────────────────────────────────
  const {
    data: userSummary,
    isLoading: userLoading,
    isError:   userError,
  } = useQuery({
    queryKey: ['user-summary', userId],
    queryFn:  () => userService.getUserSummary(userId!),
    enabled:  !!userId,
  });

  const { data: incidentSummary, isLoading: incidentSummaryLoading } = useQuery({
    queryKey: ['user-incident-summary', userId],
    queryFn:  () => userService.getUserIncidentSummary(userId!),
    enabled:  !!userId,
  });

  const { data: assignments = [], isLoading: assignmentsLoading } = useQuery({
    queryKey: ['user-assignments', userId],
    queryFn:  () => deviceAssignmentService.getByUser(userId!),
    enabled:  !!userId,
  });

  const { data: incidentsData, isLoading: incidentsLoading } = useQuery({
    queryKey: ['user-incidents', userId],
    queryFn:  () => damageIncidentService.getAll({ userId, limit: 50 }),
    enabled:  !!userId && activeTab === 1,
  });

  // ── Loading / error ───────────────────────────────────────────────────
  if (userLoading) {
    return (
      <Box p={4} display="flex" justifyContent="center">
        <CircularProgress />
      </Box>
    );
  }
  if (userError || !userSummary) {
    return (
      <Box p={3}>
        <Alert severity="error">User not found or you do not have permission to view this page.</Alert>
      </Box>
    );
  }

  const displayName = [userSummary.firstName, userSummary.lastName].filter(Boolean).join(' ')
    || userSummary.displayName
    || userSummary.email;

  const activeCount   = incidentSummary?.activeCount   ?? 0;
  // Total Incidents on this page is a general count (all incidents involving this
  // user), not the wizard's device-excluded consultation-threshold count.
  const totalCount    = incidentSummary?.allTotalCount ?? 0;
  const incidentColor = totalCount >= 3 ? 'error' : totalCount >= 2 ? 'warning' : 'success';

  // ─────────────────────────────────────────────────────────────────────
  return (
    <Box sx={{ p: { xs: 1, sm: 3 } }}>

      {/* Back button */}
      <Button
        startIcon={<ArrowBackIcon />}
        onClick={goBack}
        sx={{ mb: 2 }}
      >
        Back to Checkouts
      </Button>

      {/* ── User Header ───────────────────────────────────────────────── */}
      <Paper sx={{ p: { xs: 2, sm: 3 }, mb: 3 }}>
        <Box sx={{ display: 'flex', alignItems: 'flex-start', flexWrap: 'wrap', gap: 2 }}>
          <Box sx={{ flex: 1, minWidth: 260 }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, mb: 1 }}>
              <UserAvatar user={userSummary} size={48} />
              <Typography variant="h5" fontWeight={700}>
                {displayName}
              </Typography>
              {!incidentSummaryLoading && (
                <Chip
                  label={`${activeCount} Active Incident${activeCount !== 1 ? 's' : ''}`}
                  color={incidentColor}
                  size="small"
                />
              )}
            </Box>

            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.75, mt: 1.5 }}>
              {userSummary.email && (
                <InfoRow icon={<EmailIcon fontSize="small" />} label="Email">{userSummary.email}</InfoRow>
              )}
              {userSummary.jobTitle && (
                <InfoRow icon={<WorkIcon fontSize="small" />} label="Title">{userSummary.jobTitle}</InfoRow>
              )}
              {userSummary.department && (
                <InfoRow icon={<BusinessIcon fontSize="small" />} label="Department">{userSummary.department}</InfoRow>
              )}
              {userSummary.officeLocation && (
                <InfoRow icon={<PlaceIcon fontSize="small" />} label="Location">{userSummary.officeLocation}</InfoRow>
              )}
              {userSummary.gradeLevel && (
                <InfoRow icon={<SchoolIcon fontSize="small" />} label="Grade">{gradeLevelLabel(userSummary.gradeLevel)}</InfoRow>
              )}
              {userSummary.assignedDevice && (
                <InfoRow icon={<DevicesIcon fontSize="small" />} label="Current Device">
                  <Box component="span" sx={{ fontFamily: 'monospace' }}>
                    {userSummary.assignedDevice.assetTag} — {userSummary.assignedDevice.name}
                  </Box>
                </InfoRow>
              )}
            </Box>
          </Box>

          {/* Incident summary stat box */}
          {!incidentSummaryLoading && incidentSummary && (
            <Box sx={{
              display: 'flex', flexDirection: 'column', alignItems: 'center',
              gap: 0.5, p: 2, borderRadius: 2, minWidth: 140,
              bgcolor: `${incidentColor}.main`,
              color: `${incidentColor}.contrastText`,
            }}>
              <Typography variant="h3" fontWeight={700}>
                {totalCount}
              </Typography>
              <Typography variant="caption" align="center">
                Total Incidents
              </Typography>
              {incidentSummary.schoolYear && (
                <Typography variant="caption">
                  {incidentSummary.yearCount} this year
                </Typography>
              )}
            </Box>
          )}
        </Box>
      </Paper>

      {/* ── Tabs ─────────────────────────────────────────────────────────── */}
      <Tabs value={activeTab} onChange={(_, v) => setFilters({ tab: String(v) })} sx={{ mb: 3 }}>
        <Tab label="Checkout History" />
        <Tab label="Incidents" />
      </Tabs>

      {/* ══ Tab 0 — Checkout History ══════════════════════════════════════ */}
      {activeTab === 0 && (
        <Box>
          {assignmentsLoading ? (
            <Box display="flex" justifyContent="center" p={4}><CircularProgress /></Box>
          ) : assignments.length === 0 ? (
            <Typography color="text.secondary" align="center" sx={{ py: 4 }}>
              No checkout history for this user.
            </Typography>
          ) : (
            <Paper>
              <ResponsiveTable<HistoryRow>
                columns={[
                  {
                    key: 'assetTag',
                    label: 'Asset Tag',
                    isPrimary: true,
                    render: (row) => {
                      if (row.kind === 'charger') {
                        return (
                          <Typography variant="body2" fontFamily="monospace" fontWeight={600}>
                            {row.serialNumber}
                          </Typography>
                        );
                      }
                      return row.equipment ? (
                        <RouterLink
                          to={`/inventory?search=${encodeURIComponent(row.equipment.assetTag)}`}
                          style={{ fontFamily: 'monospace', fontWeight: 600 }}
                          onClick={(e) => e.stopPropagation()}
                        >
                          {row.equipment.assetTag}
                        </RouterLink>
                      ) : (
                        <Typography variant="body2" fontFamily="monospace" color="text.secondary">
                          {row.equipmentId}
                        </Typography>
                      );
                    },
                  },
                  {
                    key: 'name',
                    label: 'Device Name',
                    isSecondary: true,
                    render: (row) => row.kind === 'charger' ? 'Charger' : (row.equipment?.name ?? '—'),
                  },
                  {
                    key: 'assigneeType',
                    label: 'Type',
                    render: (row) =>
                      row.kind === 'charger' ? (
                        <Chip label="Charger" size="small" variant="outlined" />
                      ) : (
                        <Chip
                          label={row.assigneeType === 'student' ? 'Student' : 'Staff'}
                          size="small"
                          color={row.assigneeType === 'student' ? 'primary' : 'secondary'}
                          variant="outlined"
                        />
                      ),
                  },
                  {
                    key: 'checkoutAt',
                    label: 'Checked Out',
                    render: (row) => (row.checkoutAt ? fmtDate(row.checkoutAt) : '—'),
                  },
                  {
                    key: 'checkoutCondition',
                    label: 'Condition Out',
                    hideOnMobile: true,
                    render: (row) =>
                      row.kind === 'charger' ? '—' : (
                        <ConditionChip condition={row.checkoutCondition as CheckoutCondition} />
                      ),
                  },
                  {
                    key: 'returnedAt',
                    label: 'Returned',
                    render: (row) =>
                      renderReturned(row.returnedAt, row.kind === 'charger' ? row.replacedReason : undefined),
                  },
                  {
                    key: 'returnCondition',
                    label: 'Condition In',
                    hideOnMobile: true,
                    render: (row) =>
                      row.kind === 'charger' ? '—' : (
                        row.returnCondition ? (
                          <ConditionChip condition={row.returnCondition as CheckoutCondition} />
                        ) : '—'
                      ),
                  },
                ] as Column<HistoryRow>[]}
                rows={buildHistoryRows(assignments)}
                getRowKey={(row) => row.kind === 'charger' ? `c-${row.id}` : `d-${row.id}`}
                onRowClick={(row) => {
                  const assetTag = row.kind === 'charger' ? row.parentAssetTag : row.equipment?.assetTag;
                  if (assetTag) navigate(`/inventory?search=${encodeURIComponent(assetTag)}`);
                }}
              />
            </Paper>
          )}
        </Box>
      )}

      {/* ══ Tab 1 — Incidents ════════════════════════════════════════════ */}
      {activeTab === 1 && (
        <Box>
          {incidentsLoading ? (
            <Box display="flex" justifyContent="center" p={4}><CircularProgress /></Box>
          ) : (incidentsData?.items ?? []).length === 0 ? (
            <Typography color="text.secondary" align="center" sx={{ py: 4 }}>
              No damage incidents found for this user.
            </Typography>
          ) : (
            <Paper>
              <ResponsiveTable<NonNullable<typeof incidentsData>['items'][number]>
                columns={[
                  {
                    key: 'incidentNumber',
                    label: 'Incident #',
                    isPrimary: true,
                    render: (inc) => (
                      <Typography variant="body2" fontFamily="monospace">
                        {inc.incidentNumber ?? '—'}
                      </Typography>
                    ),
                  },
                  {
                    key: 'type',
                    label: 'Type',
                    isSecondary: true,
                    render: (inc) => (
                      <Chip
                        label={inc.equipment ? '💻 Device' : '👤 User'}
                        size="small"
                        color={inc.equipment ? 'info' : 'secondary'}
                        variant="outlined"
                      />
                    ),
                  },
                  {
                    key: 'device',
                    label: 'Device',
                    render: (inc) =>
                      inc.equipment ? (
                        <Box component="span" sx={{ fontFamily: 'monospace', fontSize: '0.85rem' }}>
                          {inc.equipment.assetTag}
                        </Box>
                      ) : '—',
                  },
                  {
                    key: 'damageType',
                    label: 'Damage Type',
                    hideOnMobile: true,
                    render: (inc) => (
                      <span style={{ textTransform: 'capitalize' }}>
                        {String(inc.damageType).replace(/_/g, ' ')}
                      </span>
                    ),
                  },
                  {
                    key: 'severity',
                    label: 'Severity',
                    render: (inc) => (
                      <Chip
                        label={String(inc.severity).replace(/_/g, ' ')}
                        color={SEVERITY_COLORS[inc.severity] ?? 'default'}
                        size="small"
                        sx={{ textTransform: 'capitalize' }}
                      />
                    ),
                  },
                  {
                    key: 'reportedAt',
                    label: 'Date',
                    render: (inc) => fmtDate(inc.reportedAt),
                  },
                  {
                    key: 'status',
                    label: 'Status',
                    render: (inc) => (
                      <Chip
                        label={(inc.workflowStep ?? inc.status).replace(/_/g, ' ')}
                        size="small"
                        variant="outlined"
                        sx={{ textTransform: 'capitalize' }}
                      />
                    ),
                  },
                ] as Column<NonNullable<typeof incidentsData>['items'][number]>[]}
                rows={incidentsData?.items ?? []}
                getRowKey={(inc) => inc.id}
                onRowClick={(inc) => navigate(`/incidents/${inc.id}`)}
              />
            </Paper>
          )}
        </Box>
      )}

      <Divider sx={{ my: 4 }} />
    </Box>
  );
}
