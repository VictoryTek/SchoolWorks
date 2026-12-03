/**
 * InputRequestedPanel
 *
 * Shown at the top of the Work Orders list: the input requests addressed to the current user
 * that have not been declined, cancelled or dismissed (the server already leaves those out).
 * Renders nothing when there are none.
 *
 * View opens the work order, which is read-only until the person clicks Respond there.
 * Decline (with a required reason) is offered only before the first answer; once they have
 * answered at least once the row shows "You responded" and Dismiss instead. They stay listed
 * across rounds, because they may come back with more input.
 *
 * The green tint is applied to an INNER Box, not to the Paper itself: tinting the Paper
 * replaces its own background.paper fill, so the translucent colour would composite against the
 * page instead of the paper surface a table row composites against, and the same alpha() would
 * render as a visibly different colour.
 */

import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Alert,
  Box,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  Paper,
  TextField,
  Typography,
  alpha,
  useTheme,
} from '@mui/material';
import { useMyInputRequests } from '@/hooks/queries/useWorkOrders';
import { useDeclineInputRequest, useDismissInputRequest } from '@/hooks/mutations/useWorkOrderMutations';
import { WorkOrderPriorityChip } from '@/components/work-orders/WorkOrderPriorityChip';
import type { MyInputRequest } from '@/types/work-order.types';

function formatRelativeAge(iso: string): string {
  const diffMs = Date.now() - new Date(iso).getTime();
  const diffMin = Math.floor(diffMs / 60000);
  if (diffMin < 1) return 'just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  return `${diffDay}d ago`;
}

export function InputRequestedPanel() {
  const theme = useTheme();
  const navigate = useNavigate();
  const { data: requests = [] } = useMyInputRequests();
  const dismissInputRequest = useDismissInputRequest();
  const declineInputRequest = useDeclineInputRequest();

  const [declineTarget, setDeclineTarget] = useState<MyInputRequest | null>(null);
  const [reason, setReason] = useState('');
  const [declineError, setDeclineError] = useState<string | null>(null);

  if (requests.length === 0) return null;

  const closeDecline = () => {
    setDeclineTarget(null);
    setReason('');
    setDeclineError(null);
  };

  const confirmDecline = async () => {
    if (!declineTarget || !reason.trim()) return;
    setDeclineError(null);
    try {
      await declineInputRequest.mutateAsync({
        workOrderId: declineTarget.workOrderId,
        requestId:   declineTarget.id,
        reason:      reason.trim(),
      });
      closeDecline();
    } catch (err: unknown) {
      const message = (err as { response?: { data?: { message?: string } } })?.response?.data?.message;
      setDeclineError(message ?? 'Could not decline the request. Please try again.');
    }
  };

  return (
    <Paper variant="outlined" sx={{ mb: 2, overflow: 'hidden' }}>
      <Box
        sx={{
          borderLeft: '4px solid',
          borderLeftColor: 'inputRequest.main',
          bgcolor: alpha(theme.palette.inputRequest.main, 0.08),
        }}
      >
        <Box sx={{ p: 2, pb: 1 }}>
          <Typography variant="subtitle1" fontWeight={600}>
            Input Requested From You
          </Typography>
        </Box>
        <Box sx={{ display: 'flex', flexDirection: 'column' }}>
          {requests.map((req) => {
            const answered = !!req.respondedAt;
            return (
              <Box
                key={req.id}
                sx={{
                  display: 'flex',
                  alignItems: { xs: 'flex-start', sm: 'center' },
                  flexDirection: { xs: 'column', sm: 'row' },
                  justifyContent: 'space-between',
                  gap: 1,
                  px: 2,
                  py: 1.5,
                  borderTop: '1px solid',
                  borderTopColor: 'divider',
                }}
              >
                <Box sx={{ minWidth: 0, flex: 1 }}>
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap', mb: 0.5 }}>
                    <Typography variant="body2" fontWeight={600}>
                      {req.workOrder.workOrderNumber}
                    </Typography>
                    <WorkOrderPriorityChip priority={req.workOrder.priority} />
                    {answered && (
                      <Chip label="You responded" size="small" color="inputRequest" variant="outlined" />
                    )}
                  </Box>
                  {req.workOrder.title && (
                    <Typography variant="body2" sx={{ mb: 0.5 }}>
                      {req.workOrder.title}
                    </Typography>
                  )}
                  <Typography variant="caption" color="text.secondary" display="block">
                    Requested by {req.requestedBy.displayName ?? req.requestedBy.email} · {formatRelativeAge(req.createdAt)}
                    {req.workOrder.officeLocation ? ` · ${req.workOrder.officeLocation.name}` : ''}
                  </Typography>
                  {req.message && (
                    <Typography variant="body2" sx={{ mt: 0.5, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
                      {req.message}
                    </Typography>
                  )}
                </Box>
                <Box sx={{ display: 'flex', gap: 1, flexShrink: 0 }}>
                  {/* Same convention as the main table's row action: the button itself changes
                      (filled / warning) rather than carrying a separate badge element. */}
                  <Button
                    size="small"
                    variant={req.hasUnreadComment || !answered ? 'contained' : 'outlined'}
                    color={req.hasUnreadComment ? 'warning' : 'primary'}
                    onClick={() => navigate(`/work-orders/${req.workOrderId}`)}
                    aria-label={req.hasUnreadComment ? 'View — new comment' : 'View'}
                  >
                    View
                  </Button>
                  {answered ? (
                    <Button
                      size="small"
                      variant="text"
                      disabled={dismissInputRequest.isPending}
                      onClick={() => dismissInputRequest.mutate({ workOrderId: req.workOrderId, requestId: req.id })}
                    >
                      Dismiss
                    </Button>
                  ) : (
                    <Button size="small" variant="text" color="inherit" onClick={() => setDeclineTarget(req)}>
                      Decline
                    </Button>
                  )}
                </Box>
              </Box>
            );
          })}
        </Box>
      </Box>

      <Dialog open={!!declineTarget} onClose={declineInputRequest.isPending ? undefined : closeDecline} fullWidth maxWidth="sm">
        <DialogTitle>Decline this request?</DialogTitle>
        <DialogContent>
          <DialogContentText sx={{ mb: 2 }}>
            {declineTarget?.requestedBy.displayName ?? declineTarget?.requestedBy.email} will see your reason.
            You will no longer have access to {declineTarget?.workOrder.workOrderNumber}.
          </DialogContentText>
          <TextField
            label="Reason"
            required
            autoFocus
            multiline
            minRows={2}
            fullWidth
            size="small"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            disabled={declineInputRequest.isPending}
            slotProps={{ htmlInput: { maxLength: 1000 } }}
          />
          {declineError && <Alert severity="error" sx={{ mt: 2 }}>{declineError}</Alert>}
        </DialogContent>
        <DialogActions>
          <Button onClick={closeDecline} disabled={declineInputRequest.isPending}>Cancel</Button>
          <Button
            variant="contained"
            color="error"
            onClick={() => void confirmDecline()}
            disabled={!reason.trim() || declineInputRequest.isPending}
          >
            Decline
          </Button>
        </DialogActions>
      </Dialog>
    </Paper>
  );
}

export default InputRequestedPanel;
