/**
 * TodoDialog — add or edit a to-do.
 *
 * Fields: title, notes, priority (urgency), color label (the user's own, separate from
 * priority), due date, pin. This dialog is the only way to add from the card; there is
 * deliberately no quick-add text field (it could not set any of these options).
 *
 * Mount it only while open, so its fields start fresh each time.
 */

import { useState } from 'react';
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
  FormControlLabel,
  IconButton,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Tooltip,
  Typography,
} from '@mui/material';
import CheckIcon from '@mui/icons-material/Check';
import { useIsMobile } from '@/hooks/useResponsive';
import { TODO_COLORS, TODO_PRIORITIES } from '@mgspe/shared-types';
import type { TodoColor, TodoItemDto, TodoPriority } from '@mgspe/shared-types';
import { TODO_COLOR_HEX, TODO_PRIORITY_LABELS, localDate } from './todoHelpers';

export interface TodoFormValues {
  title: string;
  notes: string | null;
  priority: TodoPriority;
  color: TodoColor | null;
  isPinned: boolean;
  dueDate: string | null;
}

interface Props {
  /** The item being edited; omit to add a new one. */
  item?: TodoItemDto;
  onClose: () => void;
  /** Rejecting keeps the dialog open and shows the message. */
  onSave: (values: TodoFormValues) => Promise<void>;
}

export function TodoDialog({ item, onClose, onSave }: Props) {
  const isMobile = useIsMobile();
  const [title, setTitle] = useState(item?.title ?? '');
  const [notes, setNotes] = useState(item?.notes ?? '');
  const [priority, setPriority] = useState<TodoPriority>(item?.priority ?? 'MEDIUM');
  const [color, setColor] = useState<TodoColor | null>(item?.color ?? null);
  const [isPinned, setIsPinned] = useState(item?.isPinned ?? false);
  const [dueDate, setDueDate] = useState(item?.dueDate ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const canSave = title.trim().length > 0 && !saving;

  const handleSave = async () => {
    if (!canSave) return;
    setSaving(true);
    setError(null);
    try {
      await onSave({
        title: title.trim(),
        notes: notes.trim() ? notes.trim() : null,
        priority,
        color,
        isPinned,
        dueDate: dueDate || null,
      });
    } catch (err: unknown) {
      const message = (err as { response?: { data?: { message?: string } } })?.response?.data?.message;
      setError(message ?? 'Could not save the to-do. Please try again.');
      setSaving(false);
    }
  };

  return (
    <Dialog open onClose={saving ? undefined : onClose} fullWidth maxWidth="sm" fullScreen={isMobile}>
      <DialogTitle>{item ? 'Edit to-do' : 'Add to-do'}</DialogTitle>
      <DialogContent>
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2, pt: 1 }}>
          <TextField
            label="Title"
            required
            autoFocus
            fullWidth
            size="small"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            disabled={saving}
            slotProps={{ htmlInput: { maxLength: 200 } }}
          />

          <TextField
            label="Notes"
            multiline
            minRows={2}
            fullWidth
            size="small"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            disabled={saving}
            slotProps={{ htmlInput: { maxLength: 2000 } }}
          />

          <Box>
            <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 0.5 }}>
              Priority
            </Typography>
            <ToggleButtonGroup
              exclusive
              size="small"
              fullWidth
              value={priority}
              onChange={(_, v: TodoPriority | null) => { if (v) setPriority(v); }}
              disabled={saving}
              aria-label="Priority"
            >
              {TODO_PRIORITIES.map((p) => (
                <ToggleButton key={p} value={p} sx={{ minHeight: 40 }}>{TODO_PRIORITY_LABELS[p]}</ToggleButton>
              ))}
            </ToggleButtonGroup>
          </Box>

          <Box>
            <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 0.5 }}>
              Color label (optional)
            </Typography>
            <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>
              <Chip
                label="None"
                size="small"
                clickable
                variant={color === null ? 'filled' : 'outlined'}
                onClick={() => setColor(null)}
                disabled={saving}
                aria-pressed={color === null}
                sx={{ minHeight: 32 }}
              />
              {TODO_COLORS.map((c) => (
                <Tooltip key={c} title={c.charAt(0).toUpperCase() + c.slice(1)}>
                  <IconButton
                    aria-label={`Color ${c}`}
                    aria-pressed={color === c}
                    onClick={() => setColor(c)}
                    disabled={saving}
                    sx={{
                      width: { xs: 44, sm: 36 }, height: { xs: 44, sm: 36 }, bgcolor: TODO_COLOR_HEX[c], color: '#fff',
                      border: '2px solid', borderColor: color === c ? 'text.primary' : 'transparent',
                      '&:hover': { bgcolor: TODO_COLOR_HEX[c], opacity: 0.85 },
                    }}
                  >
                    {color === c && <CheckIcon fontSize="small" />}
                  </IconButton>
                </Tooltip>
              ))}
            </Box>
          </Box>

          <Box>
            <TextField
              label="Due date"
              type="date"
              fullWidth
              size="small"
              value={dueDate}
              onChange={(e) => setDueDate(e.target.value)}
              disabled={saving}
              slotProps={{ inputLabel: { shrink: true }, htmlInput: { 'aria-label': 'Due date' } }}
            />
            <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', mt: 1 }}>
              <Chip label="Today" size="small" clickable onClick={() => setDueDate(localDate(0))} disabled={saving} />
              <Chip label="Tomorrow" size="small" clickable onClick={() => setDueDate(localDate(1))} disabled={saving} />
              <Chip label="Next week" size="small" clickable onClick={() => setDueDate(localDate(7))} disabled={saving} />
              {dueDate && <Chip label="Clear date" size="small" variant="outlined" clickable onClick={() => setDueDate('')} disabled={saving} />}
            </Box>
          </Box>

          <FormControlLabel
            control={<Checkbox checked={isPinned} onChange={(e) => setIsPinned(e.target.checked)} disabled={saving} />}
            label="Pin to the top"
          />

          {error && <Alert severity="error">{error}</Alert>}
        </Box>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={saving}>Cancel</Button>
        <Button
          variant="contained"
          onClick={() => void handleSave()}
          disabled={!canSave}
          startIcon={saving ? <CircularProgress size={14} /> : undefined}
        >
          {item ? 'Save' : 'Add'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

export default TodoDialog;
