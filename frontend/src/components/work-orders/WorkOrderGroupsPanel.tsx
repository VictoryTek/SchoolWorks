/**
 * WorkOrderGroupsPanel
 *
 * Shown above the Work Orders list for level 3+ users. One collapsible row per
 * active group (a named bundle of related work orders): name with inline rename,
 * type, member count, status breakdown, and Close group / Rename / Disband.
 * Expanded, it lists the members with View / Remove. Renders nothing when there
 * are no active groups or the viewer is below level 3.
 *
 * The backend is the real gate; the level checks here only decide what to show.
 */

import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Alert,
  Box,
  Button,
  Chip,
  Collapse,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  IconButton,
  Paper,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import EditIcon from '@mui/icons-material/Edit';
import ExpandLessIcon from '@mui/icons-material/ExpandLess';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import GroupWorkIcon from '@mui/icons-material/GroupWork';
import { useWorkOrderGroups } from '@/hooks/queries/useWorkOrders';
import {
  useRenameWorkOrderGroup,
  useRemoveTicketFromGroup,
  useDisbandWorkOrderGroup,
} from '@/hooks/mutations/useWorkOrderMutations';
import { useAuthStore } from '@/store/authStore';
import { WorkOrderStatusChip } from '@/components/work-orders/WorkOrderStatusChip';
import { WorkOrderPriorityChip } from '@/components/work-orders/WorkOrderPriorityChip';
import { CloseWorkOrderGroupDialog } from '@/components/work-orders/CloseWorkOrderGroupDialog';
import { WORK_ORDER_STATUS_LABELS } from '@/types/work-order.types';
import type { WorkOrderGroup, WorkOrderStatus } from '@/types/work-order.types';

const TYPE_LABELS: Record<WorkOrderGroup['groupType'], string> = {
  CATEGORY:  'By category',
  SUBMITTER: 'By submitter',
  MANUAL:    'Manual',
};

const apiMessage = (err: unknown, fallback: string) =>
  (err as { response?: { data?: { message?: string } } })?.response?.data?.message ?? fallback;

export function WorkOrderGroupsPanel() {
  const navigate = useNavigate();
  const { user } = useAuthStore();
  const level = user?.permLevels?.WORK_ORDERS ?? 0;
  const canUseGroups = level >= 3;

  const { data: groups = [] } = useWorkOrderGroups(canUseGroups);
  const renameGroup = useRenameWorkOrderGroup();
  const removeTicket = useRemoveTicketFromGroup();
  const disbandGroup = useDisbandWorkOrderGroup();

  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [draftName, setDraftName] = useState('');
  const [closeTarget, setCloseTarget] = useState<WorkOrderGroup | null>(null);
  const [disbandTarget, setDisbandTarget] = useState<WorkOrderGroup | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!canUseGroups || groups.length === 0) return null;

  const toggle = (id: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });

  const startRename = (group: WorkOrderGroup) => {
    setError(null);
    setRenamingId(group.id);
    setDraftName(group.name);
  };

  const saveRename = async (group: WorkOrderGroup) => {
    const name = draftName.trim();
    if (!name) return;
    if (name === group.name) { setRenamingId(null); return; }
    try {
      await renameGroup.mutateAsync({ groupId: group.id, name });
      setRenamingId(null);
    } catch (err) {
      setError(apiMessage(err, 'Could not rename the group.'));
    }
  };

  const handleRemove = async (group: WorkOrderGroup, ticketId: string) => {
    setError(null);
    try {
      await removeTicket.mutateAsync({ groupId: group.id, ticketId });
    } catch (err) {
      setError(apiMessage(err, 'Could not remove the work order from the group.'));
    }
  };

  const handleDisband = async () => {
    if (!disbandTarget) return;
    try {
      await disbandGroup.mutateAsync(disbandTarget.id);
      setDisbandTarget(null);
    } catch (err) {
      setError(apiMessage(err, 'Could not disband the group.'));
      setDisbandTarget(null);
    }
  };

  return (
    <Paper variant="outlined" sx={{ mb: 2 }}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, p: 2, pb: 1 }}>
        <GroupWorkIcon fontSize="small" color="action" />
        <Typography variant="subtitle1" fontWeight={600}>
          Groups
        </Typography>
        <Chip label={groups.length} size="small" />
      </Box>

      {error && (
        <Alert severity="error" onClose={() => setError(null)} sx={{ mx: 2, mb: 1 }}>
          {error}
        </Alert>
      )}

      {groups.map((group) => {
        const isOpen = expanded.has(group.id);
        const isRenaming = renamingId === group.id;
        // Rename / disband: the group's creator or a level 4+ lead (the server enforces it).
        const canManage = group.createdById === user?.id || level >= 4;
        const hidden = group.memberCount - group.tickets.length;

        return (
          <Box key={group.id} sx={{ borderTop: '1px solid', borderTopColor: 'divider' }}>
            <Box
              sx={{
                display: 'flex',
                alignItems: { xs: 'flex-start', md: 'center' },
                flexDirection: { xs: 'column', md: 'row' },
                gap: 1,
                px: 2,
                py: 1.25,
              }}
            >
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, minWidth: 0, flex: 1, flexWrap: 'wrap' }}>
                <IconButton
                  size="small"
                  aria-label={isOpen ? `Collapse ${group.name}` : `Expand ${group.name}`}
                  aria-expanded={isOpen}
                  onClick={() => toggle(group.id)}
                >
                  {isOpen ? <ExpandLessIcon /> : <ExpandMoreIcon />}
                </IconButton>

                {isRenaming ? (
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
                    <TextField
                      size="small"
                      autoFocus
                      value={draftName}
                      onChange={(e) => setDraftName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') void saveRename(group);
                        if (e.key === 'Escape') setRenamingId(null);
                      }}
                      inputProps={{ maxLength: 100, 'aria-label': 'Group name' }}
                      disabled={renameGroup.isPending}
                    />
                    <Button
                      size="small"
                      variant="contained"
                      onClick={() => void saveRename(group)}
                      disabled={renameGroup.isPending || !draftName.trim()}
                    >
                      Save
                    </Button>
                    <Button size="small" onClick={() => setRenamingId(null)} disabled={renameGroup.isPending}>
                      Cancel
                    </Button>
                  </Box>
                ) : (
                  <Typography variant="body1" fontWeight={600} sx={{ wordBreak: 'break-word' }}>
                    {group.name}
                  </Typography>
                )}

                <Chip label={TYPE_LABELS[group.groupType]} size="small" variant="outlined" />
                <Typography variant="body2" color="text.secondary">
                  {group.memberCount} work order{group.memberCount === 1 ? '' : 's'}
                  {group.officeLocation ? ` · ${group.officeLocation.name}` : ''}
                </Typography>
                {(Object.keys(group.statusCounts) as WorkOrderStatus[]).map((status) => (
                  <Chip
                    key={status}
                    size="small"
                    variant="outlined"
                    label={`${WORK_ORDER_STATUS_LABELS[status]}: ${group.statusCounts[status]}`}
                  />
                ))}
              </Box>

              <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, flexShrink: 0 }}>
                <Button size="small" variant="contained" onClick={() => setCloseTarget(group)}>
                  Close group
                </Button>
                {canManage && (
                  <>
                    <Tooltip title="Rename group">
                      <IconButton size="small" aria-label={`Rename ${group.name}`} onClick={() => startRename(group)}>
                        <EditIcon fontSize="small" />
                      </IconButton>
                    </Tooltip>
                    <Tooltip title="Disband group (the work orders stay open)">
                      <IconButton size="small" aria-label={`Disband ${group.name}`} onClick={() => setDisbandTarget(group)}>
                        <DeleteOutlineIcon fontSize="small" />
                      </IconButton>
                    </Tooltip>
                  </>
                )}
              </Box>
            </Box>

            <Collapse in={isOpen} unmountOnExit>
              <Box sx={{ px: 2, pb: 1.5 }}>
                {group.tickets.map((wo) => (
                  <Box
                    key={wo.id}
                    sx={{
                      display: 'flex',
                      alignItems: { xs: 'flex-start', sm: 'center' },
                      flexDirection: { xs: 'column', sm: 'row' },
                      justifyContent: 'space-between',
                      gap: 1,
                      py: 1,
                      borderTop: '1px dashed',
                      borderTopColor: 'divider',
                    }}
                  >
                    <Box sx={{ minWidth: 0, flex: 1 }}>
                      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
                        <Typography variant="body2" fontWeight={600}>{wo.workOrderNumber}</Typography>
                        <WorkOrderStatusChip status={wo.status} />
                        <WorkOrderPriorityChip priority={wo.priority} />
                        <Typography variant="caption" color="text.secondary">
                          {wo.officeLocation?.name ?? '—'} · {wo.reportedBy.displayName ?? wo.reportedBy.email}
                        </Typography>
                      </Box>
                      <Typography
                        variant="body2"
                        color="text.secondary"
                        sx={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '100%' }}
                      >
                        {wo.description}
                      </Typography>
                    </Box>
                    <Box sx={{ display: 'flex', gap: 1, flexShrink: 0 }}>
                      <Button size="small" variant="outlined" onClick={() => navigate(`/work-orders/${wo.id}`)}>
                        View
                      </Button>
                      <Button
                        size="small"
                        variant="text"
                        color="inherit"
                        disabled={removeTicket.isPending}
                        onClick={() => void handleRemove(group, wo.id)}
                      >
                        Remove
                      </Button>
                    </Box>
                  </Box>
                ))}
                {hidden > 0 && (
                  <Typography variant="caption" color="text.secondary" display="block" sx={{ pt: 1 }}>
                    {hidden} more work order{hidden === 1 ? ' is' : 's are'} in this group at locations you cannot see.
                  </Typography>
                )}
              </Box>
            </Collapse>
          </Box>
        );
      })}

      {closeTarget && (
        <CloseWorkOrderGroupDialog group={closeTarget} onClose={() => setCloseTarget(null)} />
      )}

      <Dialog open={!!disbandTarget} onClose={() => setDisbandTarget(null)} maxWidth="xs" fullWidth>
        <DialogTitle>Disband group?</DialogTitle>
        <DialogContent>
          <DialogContentText>
            “{disbandTarget?.name}” will be removed. Its {disbandTarget?.memberCount} work order
            {disbandTarget?.memberCount === 1 ? '' : 's'} stay open and go back to being individual work orders.
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDisbandTarget(null)} disabled={disbandGroup.isPending}>Cancel</Button>
          <Button color="error" variant="contained" onClick={() => void handleDisband()} disabled={disbandGroup.isPending}>
            Disband
          </Button>
        </DialogActions>
      </Dialog>
    </Paper>
  );
}

export default WorkOrderGroupsPanel;
