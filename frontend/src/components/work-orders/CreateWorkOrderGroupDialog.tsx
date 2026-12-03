/**
 * CreateWorkOrderGroupDialog
 *
 * Bundle related work orders into a named group. Candidates are the open work
 * orders matching the list's current filters (up to 200). Category and Submitter
 * modes pre-select the matches for the chosen category / person; Manual starts
 * empty. The checkbox list always lets the technician adjust the selection.
 * Work orders already in another group are flagged "will move": a work order is
 * in at most one group, and adding it here takes it out of the old one.
 *
 * Membership is a snapshot: work orders filed later do not join automatically.
 * Mount it only while open, so its fields start fresh each time.
 */

import { useMemo, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControl,
  InputLabel,
  List,
  ListItem,
  ListItemButton,
  ListItemIcon,
  ListItemText,
  MenuItem,
  Select,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from '@mui/material';
import { useWorkOrderList } from '@/hooks/queries/useWorkOrders';
import { useCreateWorkOrderGroup } from '@/hooks/mutations/useWorkOrderMutations';
import { useIsMobile } from '@/hooks/useResponsive';
import { WorkOrderStatusChip } from '@/components/work-orders/WorkOrderStatusChip';
import type {
  WorkOrderGroupType,
  WorkOrderQuery,
  WorkOrderSummary,
  WorkOrderStatus,
} from '@/types/work-order.types';

const CANDIDATE_LIMIT = 200;
const OPEN_STATUSES: WorkOrderStatus[] = ['OPEN', 'IN_PROGRESS', 'ON_HOLD', 'LONG_TERM'];

/** Stable key + display name for the category a work order belongs to. */
const categoryOf = (wo: WorkOrderSummary) => {
  const name = (wo.workOrderCategory?.name ?? wo.category ?? '').replace(/_/g, ' ');
  return { key: wo.workOrderCategory?.id ?? wo.category ?? '', name };
};
const submitterName = (wo: WorkOrderSummary) => wo.reportedBy.displayName ?? wo.reportedBy.email;

interface Props {
  /** The list page's current filters (paging, status and sort are replaced here). */
  filters: WorkOrderQuery;
  onClose: () => void;
}

export function CreateWorkOrderGroupDialog({ filters, onClose }: Props) {
  const isMobile = useIsMobile();
  const createGroup = useCreateWorkOrderGroup();

  const [mode, setMode] = useState<WorkOrderGroupType>('CATEGORY');
  const [pickKey, setPickKey] = useState('');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [name, setName] = useState('');
  const [nameEdited, setNameEdited] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const candidateQuery: WorkOrderQuery = {
    ...filters,
    page: 1,
    limit: CANDIDATE_LIMIT,
    status: undefined,
    statuses: OPEN_STATUSES,
    ungroupedOnly: undefined,
    sortBy: 'createdAt',
    sortOrder: 'desc',
  };
  const { data, isLoading, error: loadError } = useWorkOrderList(candidateQuery);
  const candidates = useMemo(() => data?.items ?? [], [data]);

  // The distinct categories / submitters among the candidates, for the pick list.
  const options = useMemo(() => {
    const map = new Map<string, string>();
    for (const wo of candidates) {
      const entry = mode === 'CATEGORY'
        ? categoryOf(wo)
        : { key: wo.reportedBy.id, name: submitterName(wo) };
      if (entry.key && !map.has(entry.key)) map.set(entry.key, entry.name || '—');
    }
    return [...map.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [candidates, mode]);

  const matchesPick = (wo: WorkOrderSummary, key: string) =>
    mode === 'CATEGORY' ? categoryOf(wo).key === key : wo.reportedBy.id === key;

  const handleModeChange = (next: WorkOrderGroupType | null) => {
    if (next === null) return; // clicking the active button would otherwise leave no mode
    setMode(next);
    setPickKey('');
    setSelected(new Set());
    if (!nameEdited) setName('');
  };

  const handlePick = (key: string) => {
    setPickKey(key);
    setSelected(new Set(candidates.filter((wo) => matchesPick(wo, key)).map((wo) => wo.id)));
    if (!nameEdited) setName(options.find(([k]) => k === key)?.[1] ?? '');
  };

  const toggle = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });

  const moving = candidates.filter((wo) => selected.has(wo.id) && wo.group).length;
  const truncated = (data?.total ?? 0) > CANDIDATE_LIMIT;
  const canSubmit = name.trim().length > 0 && selected.size > 0 && !createGroup.isPending;

  const handleSubmit = async () => {
    if (!canSubmit) return;
    setError(null);
    try {
      await createGroup.mutateAsync({ name: name.trim(), groupType: mode, ticketIds: [...selected] });
      onClose();
    } catch (err: unknown) {
      const message = (err as { response?: { data?: { message?: string } } })?.response?.data?.message;
      setError(message ?? 'Could not create the group.');
    }
  };

  return (
    <Dialog open onClose={createGroup.isPending ? undefined : onClose} fullWidth maxWidth="md" fullScreen={isMobile}>
      <DialogTitle>Group work orders</DialogTitle>
      <DialogContent>
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2, pt: 1 }}>
          <Typography variant="body2" color="text.secondary">
            Bundle related work orders so they can be collapsed and closed together. Only the work orders
            listed now are added; ones filed later do not join automatically.
          </Typography>

          <ToggleButtonGroup
            exclusive
            size="small"
            fullWidth={isMobile}
            value={mode}
            onChange={(_, v: WorkOrderGroupType | null) => handleModeChange(v)}
            aria-label="How to pick the work orders"
          >
            <ToggleButton value="CATEGORY">By category</ToggleButton>
            <ToggleButton value="SUBMITTER">By submitter</ToggleButton>
            <ToggleButton value="MANUAL">Pick manually</ToggleButton>
          </ToggleButtonGroup>

          {mode !== 'MANUAL' && (
            <FormControl size="small" fullWidth>
              <InputLabel id="group-pick-label">{mode === 'CATEGORY' ? 'Category' : 'Submitter'}</InputLabel>
              <Select
                labelId="group-pick-label"
                label={mode === 'CATEGORY' ? 'Category' : 'Submitter'}
                value={pickKey}
                onChange={(e) => handlePick(e.target.value)}
                disabled={isLoading || options.length === 0}
              >
                {options.map(([key, label]) => (
                  <MenuItem key={key} value={key}>{label}</MenuItem>
                ))}
              </Select>
            </FormControl>
          )}

          <TextField
            label="Group name"
            required
            size="small"
            fullWidth
            value={name}
            onChange={(e) => { setName(e.target.value); setNameEdited(true); }}
            inputProps={{ maxLength: 100 }}
          />

          {truncated && (
            <Alert severity="info">
              Showing the newest {CANDIDATE_LIMIT} of {data?.total} open work orders. Narrow the list
              filters (for example the location) to see the rest.
            </Alert>
          )}
          {loadError && <Alert severity="error">Could not load the work orders.</Alert>}

          <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 1 }}>
            <Typography variant="subtitle2">
              {selected.size} selected{moving > 0 ? ` · ${moving} will move from another group` : ''}
            </Typography>
            <Box>
              <Button size="small" onClick={() => setSelected(new Set(candidates.map((wo) => wo.id)))} disabled={isLoading}>
                Select all
              </Button>
              <Button size="small" onClick={() => setSelected(new Set())} disabled={selected.size === 0}>
                Clear
              </Button>
            </Box>
          </Box>

          <Box sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 1, maxHeight: 320, overflowY: 'auto' }}>
            {isLoading ? (
              <Box sx={{ display: 'flex', justifyContent: 'center', p: 3 }}><CircularProgress size={24} /></Box>
            ) : candidates.length === 0 ? (
              <Typography variant="body2" color="text.secondary" sx={{ p: 2 }}>
                No open work orders match the current list filters.
              </Typography>
            ) : (
              <List dense disablePadding>
                {candidates.map((wo) => (
                  <ListItem key={wo.id} disablePadding divider>
                    <ListItemButton onClick={() => toggle(wo.id)}>
                      <ListItemIcon sx={{ minWidth: 36 }}>
                        <Checkbox
                          edge="start"
                          size="small"
                          checked={selected.has(wo.id)}
                          tabIndex={-1}
                          disableRipple
                          inputProps={{ 'aria-label': `Select ${wo.workOrderNumber}` }}
                        />
                      </ListItemIcon>
                      <ListItemText
                        primary={
                          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
                            <Typography variant="body2" fontWeight={600}>{wo.workOrderNumber}</Typography>
                            <WorkOrderStatusChip status={wo.status} />
                            {wo.group && (
                              <Chip size="small" color="warning" variant="outlined" label={`Will move from “${wo.group.name}”`} />
                            )}
                          </Box>
                        }
                        secondary={`${categoryOf(wo).name || '—'} · ${wo.officeLocation?.name ?? '—'} · ${submitterName(wo)}`}
                      />
                    </ListItemButton>
                  </ListItem>
                ))}
              </List>
            )}
          </Box>

          {error && <Alert severity="error">{error}</Alert>}
        </Box>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={createGroup.isPending}>Cancel</Button>
        <Button
          variant="contained"
          onClick={() => void handleSubmit()}
          disabled={!canSubmit}
          startIcon={createGroup.isPending ? <CircularProgress size={14} /> : undefined}
        >
          Create group
        </Button>
      </DialogActions>
    </Dialog>
  );
}

export default CreateWorkOrderGroupDialog;
