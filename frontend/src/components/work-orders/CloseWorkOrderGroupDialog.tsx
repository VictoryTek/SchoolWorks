/**
 * CloseWorkOrderGroupDialog
 *
 * Change the status of every work order in a group at once (Closed by default).
 * All-or-nothing on the server: if any member cannot make the move, nothing
 * changes and the blocking work orders are named in the error shown here.
 * Members already at the chosen status are skipped.
 *
 * Mount it only while open (the panel does), so its fields start fresh each time.
 */

import { useState } from 'react';
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControl,
  FormControlLabel,
  InputLabel,
  MenuItem,
  Select,
  Switch,
  TextField,
  Typography,
} from '@mui/material';
import { useSetWorkOrderGroupStatus } from '@/hooks/mutations/useWorkOrderMutations';
import { useIsMobile } from '@/hooks/useResponsive';
import { WORK_ORDER_STATUS_LABELS } from '@/types/work-order.types';
import type { WorkOrderGroup, WorkOrderStatus } from '@/types/work-order.types';

const STATUS_ORDER: WorkOrderStatus[] = ['OPEN', 'IN_PROGRESS', 'ON_HOLD', 'LONG_TERM', 'CLOSED'];

interface Props {
  group: WorkOrderGroup;
  onClose: () => void;
}

export function CloseWorkOrderGroupDialog({ group, onClose }: Props) {
  const isMobile = useIsMobile();
  const setStatus = useSetWorkOrderGroupStatus();

  const [status, setStatusValue] = useState<WorkOrderStatus>('CLOSED');
  const [notes, setNotes] = useState('');
  const [notifySubmitter, setNotifySubmitter] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const skipped = group.statusCounts[status] ?? 0;
  const willChange = group.memberCount - skipped;
  const canSubmit = notes.trim().length > 0 && willChange > 0 && !setStatus.isPending;

  const handleSubmit = async () => {
    if (!canSubmit) return;
    setError(null);
    try {
      await setStatus.mutateAsync({
        groupId: group.id,
        data: {
          status,
          notes: notes.trim(),
          // Closing always emails the submitter, as a single close does; only Long Term is optional.
          ...(status === 'LONG_TERM' && { notifySubmitter }),
        },
      });
      onClose();
    } catch (err: unknown) {
      const message = (err as { response?: { data?: { message?: string } } })?.response?.data?.message;
      setError(message ?? 'Could not update the group. Nothing was changed.');
    }
  };

  return (
    <Dialog open onClose={setStatus.isPending ? undefined : onClose} fullWidth maxWidth="sm" fullScreen={isMobile}>
      <DialogTitle>Update group: {group.name}</DialogTitle>
      <DialogContent>
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2, pt: 1 }}>
          <FormControl size="small" fullWidth>
            <InputLabel id="group-status-label">New status</InputLabel>
            <Select
              labelId="group-status-label"
              label="New status"
              value={status}
              onChange={(e) => setStatusValue(e.target.value as WorkOrderStatus)}
              disabled={setStatus.isPending}
            >
              {STATUS_ORDER.map((s) => (
                <MenuItem key={s} value={s}>{WORK_ORDER_STATUS_LABELS[s]}</MenuItem>
              ))}
            </Select>
          </FormControl>

          <TextField
            label="Actions Taken"
            required
            multiline
            minRows={3}
            fullWidth
            size="small"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            disabled={setStatus.isPending}
            inputProps={{ maxLength: 1000 }}
            helperText="Recorded on every work order in the group."
          />

          {status === 'LONG_TERM' && (
            <FormControlLabel
              control={
                <Switch
                  size="small"
                  checked={notifySubmitter}
                  onChange={(e) => setNotifySubmitter(e.target.checked)}
                  disabled={setStatus.isPending}
                />
              }
              label={<Typography variant="body2">Notify the submitters</Typography>}
            />
          )}

          <Typography variant="body2" color={willChange > 0 ? 'text.primary' : 'text.secondary'}>
            {willChange} will change · {skipped} skipped (already {WORK_ORDER_STATUS_LABELS[status]})
          </Typography>

          {error && <Alert severity="error">{error}</Alert>}
        </Box>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={setStatus.isPending}>Cancel</Button>
        <Button
          variant="contained"
          onClick={() => void handleSubmit()}
          disabled={!canSubmit}
          startIcon={setStatus.isPending ? <CircularProgress size={14} /> : undefined}
        >
          {status === 'CLOSED' ? 'Close group' : 'Update group'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

export default CloseWorkOrderGroupDialog;
