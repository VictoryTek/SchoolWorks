/**
 * AddToTodoButton — put the record on the signed-in user's To-Do list.
 *
 * Not on the list yet: a popover (optional "why" note, due preset, priority) then Add.
 * Already on the list (open or snoozed, found from the cached lists — no extra endpoint):
 * a green "On your To-Do list" button with Mark done / View on dashboard / Remove.
 *
 * Renders nothing unless the user may use the To-Do list (Tech Assistants and the site
 * admin for now); the API enforces it as well.
 */

import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Alert,
  Box,
  Button,
  Menu,
  MenuItem,
  Popover,
  Snackbar,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from '@mui/material';
import CheckCircleOutlineIcon from '@mui/icons-material/CheckCircleOutline';
import PlaylistAddIcon from '@mui/icons-material/PlaylistAdd';
import { useTodos } from '@/hooks/queries/useTodos';
import { useCreateTodo, useUpdateTodo, useDeleteTodo } from '@/hooks/mutations/useTodoMutations';
import { useAuthStore, selectCanUseTodo } from '@/store/authStore';
import { TODO_PRIORITIES } from '@mgspe/shared-types';
import type { TodoLinkType, TodoPriority } from '@mgspe/shared-types';
import { TODO_PRIORITY_LABELS, localDate } from './todoHelpers';

type DuePreset = 'none' | 'today' | 'tomorrow' | 'week';

const DUE_DATE: Record<DuePreset, () => string | null> = {
  none:     () => null,
  today:    () => localDate(0),
  tomorrow: () => localDate(1),
  week:     () => localDate(7),
};

interface Props {
  linkType: TodoLinkType;
  linkId: string;
  /** Short label for the record, e.g. "TECH-2026-0042". Used for the link chip and the default title. */
  label: string;
  size?: 'small' | 'medium';
  fullWidth?: boolean;
}

export function AddToTodoButton({ linkType, linkId, label, size = 'small', fullWidth = false }: Props) {
  const navigate = useNavigate();
  const canUseTodo = useAuthStore(selectCanUseTodo);
  const open = useTodos('open');
  const snoozed = useTodos('snoozed');
  const createTodo = useCreateTodo();
  const updateTodo = useUpdateTodo();
  const deleteTodo = useDeleteTodo();

  const [popAnchor, setPopAnchor] = useState<HTMLElement | null>(null);
  const [menuAnchor, setMenuAnchor] = useState<HTMLElement | null>(null);
  const [note, setNote] = useState('');
  const [due, setDue] = useState<DuePreset>('none');
  const [priority, setPriority] = useState<TodoPriority>('MEDIUM');
  const [error, setError] = useState<string | null>(null);
  // Failures of Mark done / Remove (the optimistic change is rolled back; say so)
  const [actionError, setActionError] = useState<string | null>(null);

  if (!canUseTodo) return null;

  // The title and the label snapshot are capped at 200 characters server-side; some records
  // (a field trip destination, a group/activity name) can be longer than that.
  const shortLabel = label.length > 150 ? `${label.slice(0, 149)}…` : label;

  const existing = [...(open.data ?? []), ...(snoozed.data ?? [])]
    .find((item) => item.linkType === linkType && item.linkId === linkId);

  const handleAdd = async () => {
    setError(null);
    try {
      await createTodo.mutateAsync({
        title:     `Follow up: ${shortLabel}`,
        notes:     note.trim() ? note.trim() : undefined,
        priority,
        dueDate:   DUE_DATE[due](),
        linkType,
        linkId,
        linkLabel: shortLabel,
      });
      setPopAnchor(null);
      setNote('');
      setDue('none');
      setPriority('MEDIUM');
    } catch (err: unknown) {
      const message = (err as { response?: { data?: { message?: string } } })?.response?.data?.message;
      setError(message ?? 'Could not add to your To-Do list.');
    }
  };

  if (existing) {
    return (
      <>
        <Button
          variant="outlined"
          color="success"
          size={size}
          fullWidth={fullWidth}
          startIcon={<CheckCircleOutlineIcon />}
          onClick={(e) => setMenuAnchor(e.currentTarget)}
          aria-haspopup="menu"
        >
          On your To-Do list
        </Button>
        <Menu anchorEl={menuAnchor} open={!!menuAnchor} onClose={() => setMenuAnchor(null)}>
          <MenuItem
            onClick={() => {
              setMenuAnchor(null);
              updateTodo.mutate(
                { id: existing.id, patch: { completed: true } },
                { onError: () => setActionError('Could not mark the to-do done. Please try again.') },
              );
            }}
          >
            Mark done
          </MenuItem>
          <MenuItem onClick={() => { setMenuAnchor(null); navigate('/dashboard'); }}>View on dashboard</MenuItem>
          <MenuItem
            onClick={() => {
              setMenuAnchor(null);
              deleteTodo.mutate(existing.id, {
                onError: () => setActionError('Could not remove the to-do. Please try again.'),
              });
            }}
          >
            Remove from list
          </MenuItem>
        </Menu>
        <Snackbar open={!!actionError} autoHideDuration={6000} onClose={() => setActionError(null)}>
          <Alert severity="error" onClose={() => setActionError(null)} sx={{ width: '100%' }}>{actionError}</Alert>
        </Snackbar>
      </>
    );
  }

  return (
    <>
      <Button
        variant="outlined"
        size={size}
        fullWidth={fullWidth}
        startIcon={<PlaylistAddIcon />}
        onClick={(e) => { setError(null); setPopAnchor(e.currentTarget); }}
        aria-haspopup="dialog"
      >
        Add to To-Do
      </Button>
      <Popover
        open={!!popAnchor}
        anchorEl={popAnchor}
        onClose={() => setPopAnchor(null)}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }}
        slotProps={{ paper: { sx: { p: 2, width: 320, maxWidth: 'calc(100vw - 32px)' } } }}
      >
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
          <Typography variant="subtitle2">Add {label} to your To-Do list</Typography>

          <TextField
            label="Why? (optional)"
            placeholder="e.g. need a part, waiting on input"
            multiline
            minRows={2}
            size="small"
            fullWidth
            value={note}
            onChange={(e) => setNote(e.target.value)}
            slotProps={{ htmlInput: { maxLength: 2000 } }}
          />

          <Box>
            <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 0.5 }}>Due</Typography>
            <ToggleButtonGroup
              exclusive
              size="small"
              fullWidth
              value={due}
              onChange={(_, v: DuePreset | null) => { if (v) setDue(v); }}
              aria-label="Due"
            >
              <ToggleButton value="none">None</ToggleButton>
              <ToggleButton value="today">Today</ToggleButton>
              <ToggleButton value="tomorrow">Tomorrow</ToggleButton>
              <ToggleButton value="week">Next week</ToggleButton>
            </ToggleButtonGroup>
          </Box>

          <Box>
            <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 0.5 }}>Priority</Typography>
            <ToggleButtonGroup
              exclusive
              size="small"
              fullWidth
              value={priority}
              onChange={(_, v: TodoPriority | null) => { if (v) setPriority(v); }}
              aria-label="Priority"
            >
              {TODO_PRIORITIES.map((p) => (
                <ToggleButton key={p} value={p}>{TODO_PRIORITY_LABELS[p]}</ToggleButton>
              ))}
            </ToggleButtonGroup>
          </Box>

          {error && <Alert severity="error">{error}</Alert>}

          <Box sx={{ display: 'flex', justifyContent: 'flex-end', gap: 1 }}>
            <Button size="small" onClick={() => setPopAnchor(null)} disabled={createTodo.isPending}>Cancel</Button>
            <Button size="small" variant="contained" onClick={() => void handleAdd()} disabled={createTodo.isPending}>
              Add
            </Button>
          </Box>
        </Box>
      </Popover>
    </>
  );
}

export default AddToTodoButton;
