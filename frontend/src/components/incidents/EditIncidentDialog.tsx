import { useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControl,
  FormControlLabel,
  FormLabel,
  InputLabel,
  MenuItem,
  Radio,
  RadioGroup,
  Select,
  TextField,
} from '@mui/material';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { DamageSeverity, DamageType, IncidentIntent } from '@mgspe/shared-types';
import { damageIncidentService } from '../../services/damageIncident.service';
import { DAMAGE_TYPES, SEVERITIES, goesStraightToInvoice } from '../DeviceManagement/damageOptions';
import type { CreateDamageIncidentData, DamageIncident } from '../../types/damageIncident.types';

// Mount only while open (the parent renders it conditionally) so the form
// seeds fresh from the incident each time and background refetches can't
// overwrite in-progress edits.
interface EditIncidentDialogProps {
  open:     boolean;
  onClose:  () => void;
  incident: DamageIncident;
}

interface FormState {
  damageDate:    string; // YYYY-MM-DD
  intent:        IncidentIntent | '';
  damageType:    DamageType;
  severity:      DamageSeverity;
  estimatedCost: string;
  description:   string;
}

function toLocalDateString(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function toFormState(incident: DamageIncident): FormState {
  return {
    damageDate:    incident.damageDate ? toLocalDateString(new Date(incident.damageDate)) : '',
    intent:        incident.intent ?? '',
    damageType:    incident.damageType,
    severity:      incident.severity,
    estimatedCost: incident.estimatedCost ?? '',
    description:   incident.description ?? '',
  };
}

export default function EditIncidentDialog({ open, onClose, incident }: EditIncidentDialogProps) {
  const queryClient = useQueryClient();
  const [form, setForm] = useState<FormState>(() => toFormState(incident));
  const [apiError, setApiError] = useState<string | null>(null);

  const patch = (p: Partial<FormState>) => setForm((f) => ({ ...f, ...p }));

  const mutation = useMutation({
    mutationFn: () => {
      const initial = toFormState(incident);
      const data: Partial<CreateDamageIncidentData> = {};
      // Only send what changed so an untouched date keeps its stored time-of-day.
      // Local noon avoids the UTC-midnight day roll-back (same pattern as IncidentWizard).
      if (form.damageDate && form.damageDate !== initial.damageDate) {
        data.damageDate = new Date(form.damageDate + 'T12:00:00').toISOString();
      }
      if (form.intent && form.intent !== initial.intent) data.intent = form.intent;
      if (form.damageType !== initial.damageType) data.damageType = form.damageType;
      if (form.severity !== initial.severity) data.severity = form.severity;
      if (form.description !== initial.description) data.description = form.description;
      // The API only accepts a number >= 0, so a blank cost is left unchanged.
      if (form.estimatedCost !== '' && parseFloat(form.estimatedCost) !== parseFloat(initial.estimatedCost || 'NaN')) {
        data.estimatedCost = parseFloat(form.estimatedCost);
      }
      return damageIncidentService.update(incident.id, data);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['damage-incidents'] });
      onClose();
    },
    onError: () => setApiError('Failed to save changes. Please try again.'),
  });

  const costInvalid = form.estimatedCost !== '' && (isNaN(parseFloat(form.estimatedCost)) || parseFloat(form.estimatedCost) < 0);
  const routeChanged = goesStraightToInvoice(form) !== goesStraightToInvoice(incident);

  return (
    <Dialog open={open} onClose={mutation.isPending ? undefined : onClose} fullWidth maxWidth="sm">
      <DialogTitle>Edit Incident Details</DialogTitle>
      <DialogContent>
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2.5, mt: 1 }}>
          {apiError && <Alert severity="error">{apiError}</Alert>}

          <TextField
            label="Damage Date"
            type="date"
            size="small"
            value={form.damageDate}
            onChange={(e) => patch({ damageDate: e.target.value })}
            slotProps={{
              inputLabel: { shrink: true },
              htmlInput:  { max: toLocalDateString(new Date()) },
            }}
          />

          <FormControl>
            <FormLabel id="edit-incident-intent-label">Intent</FormLabel>
            <RadioGroup
              row
              aria-labelledby="edit-incident-intent-label"
              value={form.intent}
              onChange={(e) => patch({ intent: e.target.value as IncidentIntent })}
            >
              <FormControlLabel value="accidental"      control={<Radio />} label="Accidental" />
              <FormControlLabel value="intentional"     control={<Radio />} label="Intentional" />
              <FormControlLabel value="not_user_caused" control={<Radio />} label="Not User-Caused" />
            </RadioGroup>
          </FormControl>

          <FormControl size="small">
            <InputLabel id="edit-incident-type-label">Damage Type</InputLabel>
            <Select
              labelId="edit-incident-type-label"
              value={form.damageType}
              label="Damage Type"
              onChange={(e) => patch({ damageType: e.target.value as DamageType })}
            >
              {DAMAGE_TYPES.map(({ value, label }) => (
                <MenuItem key={value} value={value}>{label}</MenuItem>
              ))}
            </Select>
          </FormControl>

          <FormControl size="small">
            <InputLabel id="edit-incident-severity-label">Severity</InputLabel>
            <Select
              labelId="edit-incident-severity-label"
              value={form.severity}
              label="Severity"
              onChange={(e) => patch({ severity: e.target.value as DamageSeverity })}
            >
              {SEVERITIES.map(({ value, label }) => (
                <MenuItem key={value} value={value}>{label}</MenuItem>
              ))}
            </Select>
          </FormControl>

          <TextField
            label="Estimated Cost"
            type="number"
            size="small"
            value={form.estimatedCost}
            onChange={(e) => patch({ estimatedCost: e.target.value })}
            error={costInvalid}
            helperText={costInvalid ? 'Must be 0 or more' : undefined}
            slotProps={{ htmlInput: { min: 0, step: '0.01' } }}
          />

          <TextField
            label="Description"
            size="small"
            multiline
            rows={3}
            value={form.description}
            onChange={(e) => patch({ description: e.target.value })}
            slotProps={{ htmlInput: { maxLength: 2000 } }}
            helperText={`${form.description.length}/2000`}
          />

          {routeChanged && (
            <Alert severity="warning">
              {goesStraightToInvoice(form)
                ? 'With these values the incident goes straight to invoice — no repair ticket is needed.'
                : 'With these values the incident goes through repair before invoice.'}
              {' '}Existing repair tickets and invoices are not changed.
            </Alert>
          )}
        </Box>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={mutation.isPending}>Cancel</Button>
        <Button
          variant="contained"
          onClick={() => { setApiError(null); mutation.mutate(); }}
          disabled={mutation.isPending || costInvalid}
        >
          {mutation.isPending ? 'Saving…' : 'Save'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
