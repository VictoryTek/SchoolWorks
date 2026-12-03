import { useRef, useState } from 'react';
import {
  Alert,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControl,
  FormControlLabel,
  FormLabel,
  Radio,
  RadioGroup,
  TextField,
  Typography,
} from '@mui/material';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { deviceAssignmentService } from '../../services/deviceAssignment.service';
import type { ChargerReplaceReason, DeviceAssignment } from '../../types/deviceAssignment.types';

interface AssignChargerDialogProps {
  assignment: DeviceAssignment;
  open: boolean;
  onClose: () => void;
  /** Called after a successful replace when the old charger was lost, so the caller can start the invoice. */
  onLost?: (info: { oldSerial: string }) => void;
}

function getApiErrorMessage(error: unknown): string | undefined {
  if (error && typeof error === 'object' && 'response' in error) {
    return (error as { response?: { data?: { message?: string } } }).response?.data?.message;
  }
  return undefined;
}

export function AssignChargerDialog({ assignment, open, onClose, onLost }: AssignChargerDialogProps) {
  const queryClient = useQueryClient();
  const [serialNumber, setSerialNumber] = useState('');
  const [reason, setReason] = useState<ChargerReplaceReason | ''>('');
  const [notes, setNotes] = useState('');
  const serialInputRef = useRef<HTMLInputElement>(null);

  const isReplacing = !!assignment.chargerAssignment && !assignment.chargerAssignment.returnedAt;
  const oldSerial = assignment.chargerAssignment?.charger.serialNumber ?? '';
  const canSubmit = !!serialNumber.trim() && (!isReplacing || !!reason);

  // The reason sent is passed as the mutation variable so onSuccess acts on what
  // was actually submitted, even if the radio is changed while the request runs.
  const assignMutation = useMutation({
    mutationFn: (replace?: { reason: ChargerReplaceReason; notes?: string }) =>
      deviceAssignmentService.assignCharger(assignment.id, serialNumber.trim(), replace),
    retry: false,
    onSuccess: (_data, replace) => {
      queryClient.invalidateQueries({ queryKey: ['device-assignments'] });
      queryClient.invalidateQueries({ queryKey: ['user-assignments'] });
      onClose();
      if (replace?.reason === 'lost') onLost?.({ oldSerial });
    },
  });

  const submit = () => {
    if (!canSubmit || assignMutation.isPending) return;
    assignMutation.mutate(isReplacing && reason ? { reason, notes: notes.trim() || undefined } : undefined);
  };

  return (
    <Dialog open={open} onClose={onClose} maxWidth="xs" fullWidth>
      <DialogTitle>{isReplacing ? 'Replace Charger' : 'Assign Charger'}</DialogTitle>

      <DialogContent dividers sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
        {isReplacing && (
          <Typography variant="body2" color="text.secondary">
            Currently assigned: <strong>{oldSerial}</strong>. Scanning a new serial number below will take this
            charger out of use and pair the new one.
          </Typography>
        )}

        {isReplacing && (
          <FormControl>
            <FormLabel id="replace-reason-label">Why is it being replaced?</FormLabel>
            <RadioGroup
              aria-labelledby="replace-reason-label"
              value={reason}
              onChange={(e) => {
                setReason(e.target.value as ChargerReplaceReason);
                // Hand focus straight to the serial field so the next scan needs no click.
                // Deferred so the radio's own focus handling doesn't take it back.
                setTimeout(() => serialInputRef.current?.focus(), 0);
              }}
            >
              <FormControlLabel value="broken" control={<Radio />} label="Broken — does not work" />
              <FormControlLabel value="lost" control={<Radio />} label="Lost" />
            </RadioGroup>
          </FormControl>
        )}

        {isReplacing && reason === 'lost' && (
          <Alert severity="info">
            After the new charger is saved, an invoice for the lost charger will open.
          </Alert>
        )}

        <TextField
          label={isReplacing ? 'New Charger Serial Number' : 'Charger Serial Number'}
          size="small"
          fullWidth
          // When replacing, the reason is answered first; focus moves here once it's picked.
          autoFocus={!isReplacing}
          inputRef={serialInputRef}
          value={serialNumber}
          onChange={(e) => setSerialNumber(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') submit();
          }}
        />

        {isReplacing && (
          <TextField
            label="Notes (optional)"
            size="small"
            fullWidth
            multiline
            minRows={2}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            slotProps={{ htmlInput: { maxLength: 500 } }}
          />
        )}

        {assignMutation.isError && (
          <Alert severity="error">
            {getApiErrorMessage(assignMutation.error) ?? 'Failed to assign charger. Please try again.'}
          </Alert>
        )}
      </DialogContent>

      <DialogActions>
        <Button onClick={onClose} disabled={assignMutation.isPending}>Cancel</Button>
        <Button
          variant="contained"
          color="primary"
          disabled={assignMutation.isPending || !canSubmit}
          onClick={submit}
        >
          {assignMutation.isPending ? 'Saving…' : isReplacing ? 'Replace Charger' : 'Assign Charger'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

export default AssignChargerDialog;
