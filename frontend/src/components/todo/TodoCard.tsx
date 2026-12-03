/**
 * TodoCard — the personal To-Do list on the dashboard.
 *
 * Open / Snoozed / Done tabs, top 6 open items with "Show all", and a "+ Add" button
 * (the only way to add from the card). Rows show a color bar, checkbox, title, a chip that
 * opens the linked record, priority, due date, pin and an overflow menu (edit, snooze,
 * wake, restore, delete).
 *
 * Only rendered for users who may use the To-Do list (the Dashboard checks `canUseTodo`;
 * the API enforces it). Unlike the launcher cards it does not lift on hover: it is an
 * interactive list.
 *
 * Size: the dashboard grid decides how many columns/rows the card gets and the card fills
 * them; the list scrolls inside a viewport. It reports how many whole grid rows its content
 * would need (`onNeededRows`) so the grid can grow it row by row and shrink it back.
 */

import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  IconButton,
  Menu,
  MenuItem,
  Paper,
  Snackbar,
  Tab,
  Tabs,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import ChecklistIcon from '@mui/icons-material/Checklist';
import LinkIcon from '@mui/icons-material/Link';
import MoreVertIcon from '@mui/icons-material/MoreVert';
import PushPinIcon from '@mui/icons-material/PushPin';
import PushPinOutlinedIcon from '@mui/icons-material/PushPinOutlined';
import { useTodos, useTodoSummary } from '@/hooks/queries/useTodos';
import {
  useCreateTodo,
  useUpdateTodo,
  useDeleteTodo,
  useClearCompletedTodos,
} from '@/hooks/mutations/useTodoMutations';
import type { TodoItemDto, TodoView, UpdateTodoInput } from '@mgspe/shared-types';
import { rowsForHeight } from '@/components/dashboard/dashboardLayout';
import { TodoDialog, type TodoFormValues } from './TodoDialog';
import {
  TODO_COLOR_HEX,
  TODO_LINK_LABELS,
  TODO_PRIORITY_CHIP_COLOR,
  TODO_PRIORITY_LABELS,
  dueState,
  formatDueDate,
  formatSnoozeTime,
  snoozeInHours,
  snoozeNextMonday,
  snoozeTomorrowMorning,
  todoLinkPath,
  toDateTimeLocalValue,
} from './todoHelpers';

const OPEN_PREVIEW_COUNT = 6;

/** 44 px touch targets on phones, compact on larger screens. */
const touchTarget = { width: { xs: 44, sm: 32 }, height: { xs: 44, sm: 32 } } as const;

interface RowProps {
  item: TodoItemDto;
  view: TodoView;
  onToggleDone: (item: TodoItemDto) => void;
  onTogglePin: (item: TodoItemDto) => void;
  onOpenMenu: (anchor: HTMLElement, item: TodoItemDto) => void;
  onOpenLink: (item: TodoItemDto) => void;
}

function TodoRow({ item, view, onToggleDone, onTogglePin, onOpenMenu, onOpenLink }: RowProps) {
  const done = view === 'done';
  const due = dueState(item.dueDate);

  return (
    <Box
      sx={{
        display: 'flex',
        alignItems: 'flex-start',
        gap: 0.5,
        px: 2,
        py: 1,
        borderTop: '1px solid',
        borderTopColor: 'divider',
        borderLeft: '4px solid',
        borderLeftColor: item.color ? TODO_COLOR_HEX[item.color] : 'transparent',
      }}
    >
      <Checkbox
        checked={done}
        onChange={() => onToggleDone(item)}
        slotProps={{ input: { 'aria-label': done ? `Restore ${item.title}` : `Mark ${item.title} done` } }}
        sx={{ p: { xs: 1.25, sm: 0.5 }, mt: { xs: -0.25, sm: 0 } }}
      />

      <Box sx={{ flex: 1, minWidth: 0, py: 0.5 }}>
        <Typography
          variant="body2"
          fontWeight={600}
          sx={{ wordBreak: 'break-word', textDecoration: done ? 'line-through' : 'none', color: done ? 'text.secondary' : 'text.primary' }}
        >
          {item.title}
        </Typography>

        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, flexWrap: 'wrap', mt: 0.5 }}>
          {item.linkType && item.linkId && (
            <Chip
              size="small"
              icon={<LinkIcon />}
              label={item.linkState === 'missing' ? `${item.linkLabel ?? TODO_LINK_LABELS[item.linkType]} (deleted)` : (item.linkLabel ?? `Open ${TODO_LINK_LABELS[item.linkType]}`)}
              clickable={item.linkState !== 'missing'}
              disabled={item.linkState === 'missing'}
              onClick={() => onOpenLink(item)}
              variant="outlined"
              // The main way to open the record, so a full 44 px touch target on phones
              sx={{ maxWidth: '100%', height: { xs: 44, sm: 24 } }}
            />
          )}
          {item.priority !== 'MEDIUM' && (
            <Chip size="small" label={TODO_PRIORITY_LABELS[item.priority]} color={TODO_PRIORITY_CHIP_COLOR[item.priority]} />
          )}
          {item.dueDate && due !== 'none' && (
            <Chip
              size="small"
              variant={due === 'later' ? 'outlined' : 'filled'}
              color={due === 'overdue' ? 'error' : due === 'today' ? 'warning' : 'default'}
              label={due === 'overdue' ? `Overdue · ${formatDueDate(item.dueDate)}` : due === 'today' ? 'Due today' : `Due ${formatDueDate(item.dueDate)}`}
            />
          )}
          {view === 'snoozed' && item.snoozedUntil && (
            <Chip size="small" variant="outlined" label={`Until ${formatSnoozeTime(item.snoozedUntil)}`} />
          )}
        </Box>

        {item.notes && (
          <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.5, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
            {item.notes}
          </Typography>
        )}

        {!done && item.linkType && item.linkState === 'closed' && (
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap', mt: 0.5 }}>
            <Typography variant="caption" color="success.main">
              This {TODO_LINK_LABELS[item.linkType]} is finished.
            </Typography>
            <Button size="small" onClick={() => onToggleDone(item)}>Mark done</Button>
          </Box>
        )}
      </Box>

      {!done && (
        <Tooltip title={item.isPinned ? 'Unpin' : 'Pin to the top'}>
          <IconButton
            aria-label={item.isPinned ? `Unpin ${item.title}` : `Pin ${item.title}`}
            aria-pressed={item.isPinned}
            onClick={() => onTogglePin(item)}
            sx={touchTarget}
          >
            {item.isPinned ? <PushPinIcon fontSize="small" color="primary" /> : <PushPinOutlinedIcon fontSize="small" />}
          </IconButton>
        </Tooltip>
      )}
      <IconButton
        aria-label={`More actions for ${item.title}`}
        onClick={(e) => onOpenMenu(e.currentTarget, item)}
        sx={touchTarget}
      >
        <MoreVertIcon fontSize="small" />
      </IconButton>
    </Box>
  );
}

interface TodoCardProps {
  /** Whole grid rows the card's content would need if nothing scrolled (1-3). */
  onNeededRows?: (rows: number) => void;
}

export function TodoCard({ onNeededRows }: TodoCardProps = {}) {
  const navigate = useNavigate();
  const cardRef = useRef<HTMLElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const [tab, setTab] = useState<TodoView>('open');
  const [showAll, setShowAll] = useState(false);
  // null = closed; {} = add; { item } = edit
  const [dialog, setDialog] = useState<{ item?: TodoItemDto } | null>(null);
  const [menu, setMenu] = useState<{ anchor: HTMLElement; item: TodoItemDto } | null>(null);
  const [pickSnooze, setPickSnooze] = useState<TodoItemDto | null>(null);
  const [pickValue, setPickValue] = useState('');
  const [error, setError] = useState<string | null>(null);

  const summary = useTodoSummary();
  const list = useTodos(tab);
  const createTodo = useCreateTodo();
  const updateTodo = useUpdateTodo();
  const deleteTodo = useDeleteTodo();
  const clearCompleted = useClearCompletedTodos();

  const items = list.data ?? [];
  const visible = tab === 'open' && !showAll ? items.slice(0, OPEN_PREVIEW_COUNT) : items;
  const hiddenCount = items.length - visible.length;

  // Show the server's own message when it sent one (e.g. the 200-open-items limit), else a generic one.
  const fail = (fallback: string) => (err: unknown) =>
    setError((err as { response?: { data?: { message?: string } } })?.response?.data?.message ?? fallback);

  const patch = (item: TodoItemDto, changes: UpdateTodoInput) =>
    updateTodo.mutate({ id: item.id, patch: changes }, { onError: fail('Could not update the to-do. Please try again.') });

  const handleSave = async (values: TodoFormValues) => {
    if (dialog?.item) {
      await updateTodo.mutateAsync({ id: dialog.item.id, patch: values });
    } else {
      await createTodo.mutateAsync(values);
    }
    setDialog(null);
  };

  const handleDelete = (item: TodoItemDto) =>
    deleteTodo.mutate(item.id, { onError: fail('Could not delete the to-do. Please try again.') });

  const closeMenu = () => setMenu(null);
  const fromMenu = (action: (item: TodoItemDto) => void) => () => {
    const item = menu?.item;
    closeMenu();
    if (item) action(item);
  };

  const openPicker = (item: TodoItemDto) => {
    setPickValue(toDateTimeLocalValue(3));
    setPickSnooze(item);
  };

  const confirmPicker = () => {
    if (!pickSnooze || !pickValue) return;
    const when = new Date(pickValue);
    if (Number.isNaN(when.getTime()) || when.getTime() <= Date.now()) {
      setError('Pick a date and time in the future.');
      return;
    }
    patch(pickSnooze, { snoozedUntil: when.toISOString() });
    setPickSnooze(null);
  };

  const counts = summary.data;

  // Height the card would need if the list didn't scroll = (card chrome: header + tabs)
  // + the list's own height. The chrome doesn't change when the card is resized, so this
  // can't feed back on itself. Measured next frame so resizing never triggers the
  // ResizeObserver "loop" warning.
  useEffect(() => {
    const card = cardRef.current;
    const viewport = viewportRef.current;
    const content = contentRef.current;
    if (!onNeededRows || !card || !viewport || !content || typeof ResizeObserver === 'undefined') return;

    let frame = 0;
    const measure = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        onNeededRows(rowsForHeight(card.offsetHeight - viewport.clientHeight + content.offsetHeight));
      });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(card);
    observer.observe(viewport);
    observer.observe(content);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [onNeededRows]);

  return (
    <Paper
      ref={cardRef}
      component="section"
      variant="outlined"
      className="todo-card"
      aria-label="To-Do"
      sx={{ height: '100%', display: 'flex', flexDirection: 'column', borderRadius: 2, overflow: 'hidden' }}
    >
      <Box
        className="todo-card-header dashboard-header-reserve"
        sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1, flexWrap: 'wrap', p: 2, pb: 1, flexShrink: 0 }}
      >
        <Box sx={{ minWidth: 0 }}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            <ChecklistIcon color="primary" />
            <Typography variant="h6" component="h3" fontWeight={600}>To-Do</Typography>
          </Box>
          {counts && (
            <Typography variant="caption" color="text.secondary">
              {counts.open} open · {counts.overdue} overdue · {counts.dueToday} due today
            </Typography>
          )}
        </Box>
        <Button variant="contained" size="small" startIcon={<AddIcon />} onClick={() => setDialog({})} sx={{ minHeight: { xs: 44, sm: 32 } }}>
          Add
        </Button>
      </Box>

      <Tabs
        value={tab}
        onChange={(_, v: TodoView) => { setTab(v); setShowAll(false); }}
        variant="fullWidth"
        aria-label="To-Do views"
        sx={{ px: 1, flexShrink: 0 }}
      >
        <Tab value="open" label="Open" />
        <Tab value="snoozed" label={counts && counts.snoozed > 0 ? `Snoozed (${counts.snoozed})` : 'Snoozed'} />
        <Tab value="done" label="Done" />
      </Tabs>
      <Divider />

      {/* The list fills the rest of the card and scrolls when it doesn't fit */}
      <Box ref={viewportRef} sx={{ flex: 1, minHeight: 0, overflowY: 'auto' }}>
      <div ref={contentRef}>
      {list.isError && (
        <Alert severity="error" sx={{ m: 2 }}>Could not load your to-dos.</Alert>
      )}

      {!list.isError && !list.isLoading && items.length === 0 && (
        <Typography variant="body2" color="text.secondary" sx={{ p: 2 }}>
          {tab === 'open' && 'Nothing on your list. Use Add, or the Add to To-Do button on a work order, purchase order, field trip, transportation request or incident.'}
          {tab === 'snoozed' && 'Nothing is snoozed.'}
          {tab === 'done' && 'Nothing completed yet.'}
        </Typography>
      )}

      {visible.map((item) => (
        <TodoRow
          key={item.id}
          item={item}
          view={tab}
          onToggleDone={(i) => patch(i, { completed: tab !== 'done' })}
          onTogglePin={(i) => patch(i, { isPinned: !i.isPinned })}
          onOpenMenu={(anchor, i) => setMenu({ anchor, item: i })}
          onOpenLink={(i) => { if (i.linkType && i.linkId) navigate(todoLinkPath(i.linkType, i.linkId)); }}
        />
      ))}

      {tab === 'open' && (hiddenCount > 0 || showAll) && items.length > OPEN_PREVIEW_COUNT && (
        <Box sx={{ borderTop: '1px solid', borderTopColor: 'divider', px: 2, py: 0.5 }}>
          <Button size="small" onClick={() => setShowAll((v) => !v)}>
            {showAll ? 'Show fewer' : `Show all (${items.length})`}
          </Button>
        </Box>
      )}

      {tab === 'done' && items.length > 0 && (
        <Box sx={{ borderTop: '1px solid', borderTopColor: 'divider', px: 2, py: 0.5 }}>
          <Button
            size="small"
            color="inherit"
            disabled={clearCompleted.isPending}
            onClick={() => clearCompleted.mutate(undefined, { onError: fail('Could not clear completed to-dos.') })}
          >
            Clear completed
          </Button>
        </Box>
      )}
      </div>
      </Box>

      {/* Row overflow menu */}
      <Menu anchorEl={menu?.anchor} open={!!menu} onClose={closeMenu}>
        {menu && tab === 'open' && [
          <MenuItem key="edit" onClick={fromMenu((i) => setDialog({ item: i }))}>Edit</MenuItem>,
          <MenuItem key="s3" onClick={fromMenu((i) => patch(i, { snoozedUntil: snoozeInHours(3) }))}>Snooze: in 3 hours</MenuItem>,
          <MenuItem key="sm" onClick={fromMenu((i) => patch(i, { snoozedUntil: snoozeTomorrowMorning() }))}>Snooze: tomorrow morning</MenuItem>,
          <MenuItem key="sn" onClick={fromMenu((i) => patch(i, { snoozedUntil: snoozeNextMonday() }))}>Snooze: next Monday</MenuItem>,
          <MenuItem key="sp" onClick={fromMenu(openPicker)}>Snooze: pick date &amp; time…</MenuItem>,
          <MenuItem key="del" onClick={fromMenu(handleDelete)}>Delete</MenuItem>,
        ]}
        {menu && tab === 'snoozed' && [
          <MenuItem key="wake" onClick={fromMenu((i) => patch(i, { snoozedUntil: null }))}>Wake up now</MenuItem>,
          <MenuItem key="edit" onClick={fromMenu((i) => setDialog({ item: i }))}>Edit</MenuItem>,
          <MenuItem key="del" onClick={fromMenu(handleDelete)}>Delete</MenuItem>,
        ]}
        {menu && tab === 'done' && [
          <MenuItem key="restore" onClick={fromMenu((i) => patch(i, { completed: false }))}>Restore</MenuItem>,
          <MenuItem key="del" onClick={fromMenu(handleDelete)}>Delete</MenuItem>,
        ]}
      </Menu>

      {dialog && <TodoDialog item={dialog.item} onClose={() => setDialog(null)} onSave={handleSave} />}

      {/* Snooze: pick date & time */}
      <Dialog open={!!pickSnooze} onClose={() => setPickSnooze(null)} maxWidth="xs" fullWidth>
        <DialogTitle>Snooze until…</DialogTitle>
        <DialogContent>
          <TextField
            type="datetime-local"
            label="Date and time"
            fullWidth
            size="small"
            value={pickValue}
            onChange={(e) => setPickValue(e.target.value)}
            sx={{ mt: 1 }}
            slotProps={{ inputLabel: { shrink: true }, htmlInput: { 'aria-label': 'Snooze until' } }}
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setPickSnooze(null)}>Cancel</Button>
          <Button variant="contained" onClick={confirmPicker} disabled={!pickValue}>Snooze</Button>
        </DialogActions>
      </Dialog>

      <Snackbar open={!!error} autoHideDuration={6000} onClose={() => setError(null)}>
        <Alert severity="error" onClose={() => setError(null)} sx={{ width: '100%' }}>{error}</Alert>
      </Snackbar>
    </Paper>
  );
}

export default TodoCard;
