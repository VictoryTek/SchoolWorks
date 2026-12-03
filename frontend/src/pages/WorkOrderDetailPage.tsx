/**
 * WorkOrderDetailPage
 *
 * Full detail view of a single work order.
 *   Left column  — description + comments / activity feed, with an inline
 *                  composer below it for adding a comment or taking an
 *                  action (Update Status, Change Priority, Assign To,
 *                  Request Input) — one shared textarea, no dialogs
 *   Right column — work order metadata sidebar
 *
 * Route: /work-orders/:id
 */

import { useEffect, useRef, useState } from 'react';
import { useParams, Link as RouterLink } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useGoBack } from '@/hooks/useGoBack';
import { PageBackButton } from '@/components/layout/PageBackButton';
import {
  Alert,
  Avatar,
  Box,
  Breadcrumbs,
  Button,
  Card,
  CardContent,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  FormControl,
  FormControlLabel,
  FormHelperText,
  IconButton,
  InputLabel,
  Link,
  ListSubheader,
  MenuItem,
  Paper,
  Select,
  Skeleton,
  Switch,
  TextField,
  Tooltip,
  Typography,
  alpha,
  useTheme,
} from '@mui/material';
import type { ChipProps } from '@mui/material';
import AssignmentIndIcon from '@mui/icons-material/AssignmentInd';
import ChatBubbleOutlineIcon from '@mui/icons-material/ChatBubbleOutline';
import CheckIcon from '@mui/icons-material/Check';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import ErrorOutlineIcon from '@mui/icons-material/ErrorOutline';
import InfoOutlinedIcon from '@mui/icons-material/InfoOutlined';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import EditIcon from '@mui/icons-material/Edit';
import ReplayIcon from '@mui/icons-material/Replay';
import SwapHorizIcon from '@mui/icons-material/SwapHoriz';
import PriorityHighIcon from '@mui/icons-material/PriorityHigh';
import HelpOutlineIcon from '@mui/icons-material/HelpOutline';
import { useWorkOrder } from '@/hooks/queries/useWorkOrders';
import { useLocations } from '@/hooks/queries/useLocations';
import { useRoomsByLocation } from '@/hooks/queries/useRooms';
import workOrderCategoryService from '@/services/workOrderCategoryService';
import { useAuthStore } from '@/store/authStore';
import {
  useUpdateWorkOrderStatus,
  useUpdateWorkOrderPriority,
  useAssignWorkOrder,
  useAddWorkOrderComment,
  useUpdateWorkOrderComment,
  useDeleteWorkOrderComment,
  useUpdateStatusHistoryNotes,
  useUpdatePriorityHistoryNotes,
  useUpdateWorkOrderDescription,
  useUpdateWorkOrderDetails,
  useDismissInputRequest,
  useAcknowledgeInputRequest,
  useDeclineInputRequest,
  useCancelInputRequest,
  useRequestInput,
} from '@/hooks/mutations/useWorkOrderMutations';
import { WorkOrderStatusChip } from '@/components/work-orders/WorkOrderStatusChip';
import { WorkOrderPriorityChip, PRIORITY_COLOR } from '@/components/work-orders/WorkOrderPriorityChip';
import { UserSearchAutocomplete } from '@/components/UserSearchAutocomplete';
import { LinkifiedText } from '@/components/work-orders/LinkifiedText';
import { AddToTodoButton } from '@/components/todo/AddToTodoButton';
import type {
  WorkOrderDetail,
  WorkOrderStatus,
  WorkOrderPriority,
  WorkOrderComment,
  WorkOrderStatusHistoryEntry,
  WorkOrderPriorityHistoryEntry,
  UpdateWorkOrderDetailsDto,
} from '@/types/work-order.types';
import {
  WORK_ORDER_STATUS_LABELS,
  WORK_ORDER_PRIORITY_LABELS,
  TECH_CATEGORIES,
  MAINT_CATEGORIES,
} from '@/types/work-order.types';
import { queryKeys } from '@/lib/queryKeys';

// ─── Helpers ─────────────────────────────────────────────────────────────────

const escapeHtml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

const formatDate = (iso: string | null | undefined) =>
  iso
    ? new Date(iso).toLocaleDateString('en-US', {
        month: 'long',
        day: 'numeric',
        year: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      })
    : '—';

const STATUSES: { value: WorkOrderStatus; label: string }[] = [
  { value: 'OPEN',        label: 'Open' },
  { value: 'IN_PROGRESS', label: 'In Progress' },
  { value: 'ON_HOLD',     label: 'On Hold' },
  { value: 'LONG_TERM',   label: 'Long Term' },
  { value: 'CLOSED',      label: 'Closed' },
];

const ALLOWED_NEXT_STATUSES: Record<string, string[]> = {
  OPEN:        ['IN_PROGRESS', 'ON_HOLD', 'LONG_TERM', 'CLOSED'],
  IN_PROGRESS: ['ON_HOLD', 'LONG_TERM', 'CLOSED'],
  ON_HOLD:     ['IN_PROGRESS', 'LONG_TERM', 'CLOSED'],
  LONG_TERM:   ['OPEN', 'IN_PROGRESS', 'ON_HOLD', 'CLOSED'],
  CLOSED:      ['OPEN', 'ON_HOLD', 'LONG_TERM'],
};

// Unselected-state color for the status composer's chip picker. Statuses not
// listed here fall back to 'default' (neutral gray outline). Selecting a
// chip always overrides this with 'primary' (blue), regardless of status —
// note LONG_TERM's unselected color is also 'primary', so it and the
// selected state share a hue; filled vs. outlined variant is what tells
// them apart.
const STATUS_CHIP_COLOR: Partial<Record<WorkOrderStatus, ChipProps['color']>> = {
  ON_HOLD:     'warning',
  CLOSED:      'error',
  IN_PROGRESS: 'success',
  LONG_TERM:   'primary',
};

const STATUS_KEY_LEGEND: { label: string; description: string }[] = [
  { label: 'In Progress', description: 'Actively Working On' },
  { label: 'On Hold',     description: 'Temporarily Paused' },
  { label: 'Long Term',   description: 'Long Term Project' },
];

const PRIORITIES: { value: WorkOrderPriority; label: string }[] = [
  { value: 'LOW',    label: 'Low' },
  { value: 'MEDIUM', label: 'Medium' },
  { value: 'HIGH',   label: 'High' },
  { value: 'URGENT', label: 'Urgent' },
];

// ─── Sub-components ───────────────────────────────────────────────────────────

/** "edited <date>" caption, rendered only once the item has actually been edited. */
function EditedMarker({ at }: { at: string | null }) {
  if (!at) return null;
  return (
    <Typography variant="caption" color="text.secondary" sx={{ fontStyle: 'italic' }}>
      edited {formatDate(at)}
    </Typography>
  );
}

/**
 * Shared inline editor for a comment body, a history note, or the description.
 * Owns its own draft/saving/error state so each item can be edited independently
 * without threading state through the page. `onSave` rejecting keeps the editor
 * open and surfaces the API message; resolving leaves the parent to unmount it.
 */
function InlineEditForm({
  initialValue, label, minLength = 1, allowEmpty = false, onSave, onCancel,
}: {
  initialValue: string;
  label: string;
  minLength?: number;
  allowEmpty?: boolean;
  onSave: (value: string) => Promise<void>;
  onCancel: () => void;
}) {
  const [draft, setDraft]   = useState(initialValue);
  const [saving, setSaving] = useState(false);
  const [error, setError]   = useState<string | null>(null);

  const trimmed  = draft.trim();
  const tooShort = trimmed.length > 0 && trimmed.length < minLength;
  const isEmpty  = trimmed.length === 0;
  const invalid  = tooShort || (isEmpty && !allowEmpty);

  const handleSave = async () => {
    if (invalid) return;
    setSaving(true);
    setError(null);
    try {
      await onSave(trimmed);
    } catch (err: unknown) {
      const apiMessage = (err as { response?: { data?: { message?: string } } })?.response?.data?.message;
      setError(apiMessage ?? 'Unable to save your changes. Please try again.');
      setSaving(false);
    }
  };

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
      <TextField
        label={label}
        multiline
        minRows={2}
        fullWidth
        size="small"
        autoFocus
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        disabled={saving}
      />
      {error && <Alert severity="error">{error}</Alert>}
      <Box sx={{ display: 'flex', justifyContent: 'flex-end', gap: 1 }}>
        <Button size="small" onClick={onCancel} disabled={saving}>Cancel</Button>
        <Button
          size="small"
          variant="contained"
          onClick={handleSave}
          disabled={saving || invalid}
          startIcon={saving ? <CircularProgress size={14} /> : undefined}
        >
          Save
        </Button>
      </Box>
    </Box>
  );
}

/**
 * The left accent + tint for an activity entry that was the action that answered a round of an
 * input request. alpha() of the theme colour, never a string like 'warning.50': palette colours
 * only expose main/light/dark/contrastText, so such a string silently resolves to nothing.
 */
function useResponseAccentSx(isInputResponse: boolean) {
  const theme = useTheme();
  if (!isInputResponse) return {};
  return {
    borderLeft: '3px solid',
    borderColor: 'inputRequest.main',
    pl: 1.5,
    bgcolor: alpha(theme.palette.inputRequest.main, 0.08),
    borderRadius: 1,
  } as const;
}

function CommentCard({
  comment, workOrderId, currentUserId, editLocked = false,
}: { comment: WorkOrderComment; workOrderId: string; currentUserId: string | undefined; editLocked?: boolean }) {
  const theme = useTheme();
  const responseSx = useResponseAccentSx(comment.isInputRequestResponse);
  const initials = (comment.author.displayName ?? comment.author.email)
    .split(' ')
    .map((p) => p[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

  // Own, non-system comments only, and not while the work order is read-only for the viewer
  // (they were asked for input and have not clicked Respond). Re-checked server-side.
  const canManage = currentUserId === comment.author.id && !comment.isSystem && !editLocked;

  const [isEditing, setIsEditing]           = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);

  const updateComment = useUpdateWorkOrderComment();
  const deleteComment = useDeleteWorkOrderComment();

  const handleDelete = async () => {
    await deleteComment.mutateAsync({ id: workOrderId, commentId: comment.id });
    setConfirmDeleteOpen(false);
  };

  return (
    <Box
      sx={{
        display: 'flex',
        gap: 1.5,
        py: 1.5,
        borderRadius: 1,
        // Internal comments get an amber tint (alpha of the theme colour: 'warning.50' does not
        // exist and rendered as no background at all); a response to an input request is green.
        ...(comment.isInternal && {
          borderLeft: '3px solid',
          borderColor: 'warning.main',
          pl: 1.5,
          bgcolor: alpha(theme.palette.warning.main, 0.08),
        }),
        ...responseSx,
      }}
    >
      <Avatar sx={{ width: 32, height: 32, fontSize: 13 }}>{initials}</Avatar>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 0.5 }}>
          <Typography variant="body2" fontWeight={600}>
            {comment.author.displayName ?? comment.author.email}
          </Typography>
          {comment.isInternal && (
            <Chip label="Internal" size="small" color="warning" variant="outlined" />
          )}
          {comment.isInputRequestResponse && (
            <Chip label="Requested Input" size="small" color="inputRequest" variant="outlined" />
          )}
          <Typography variant="caption" color="text.secondary">
            {formatDate(comment.createdAt)}
          </Typography>
          <EditedMarker at={comment.editedAt} />
          {canManage && !isEditing && (
            <Box sx={{ ml: 'auto', display: 'flex', gap: 0.5 }}>
              <IconButton size="small" aria-label="Edit comment" onClick={() => setIsEditing(true)}>
                <EditIcon fontSize="inherit" />
              </IconButton>
              <IconButton size="small" aria-label="Delete comment" onClick={() => setConfirmDeleteOpen(true)}>
                <DeleteOutlineIcon fontSize="inherit" />
              </IconButton>
            </Box>
          )}
        </Box>
        {isEditing ? (
          <InlineEditForm
            initialValue={comment.body}
            label="Comment"
            minLength={1}
            onSave={async (value) => {
              await updateComment.mutateAsync({ id: workOrderId, commentId: comment.id, body: value });
              setIsEditing(false);
            }}
            onCancel={() => setIsEditing(false)}
          />
        ) : (
          <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
            <LinkifiedText text={comment.body} />
          </Typography>
        )}
      </Box>

      <Dialog open={confirmDeleteOpen} onClose={() => setConfirmDeleteOpen(false)} maxWidth="xs" fullWidth>
        <DialogTitle>Delete comment?</DialogTitle>
        <DialogContent>
          <Typography variant="body2">
            This comment will be permanently removed from the work order. This cannot be undone.
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirmDeleteOpen(false)} disabled={deleteComment.isPending}>Cancel</Button>
          <Button
            color="error"
            variant="contained"
            onClick={handleDelete}
            disabled={deleteComment.isPending}
            startIcon={deleteComment.isPending ? <CircularProgress size={14} /> : undefined}
          >
            Delete
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}

function StatusHistoryCard({
  entry, workOrderId, currentUserId, editLocked = false,
}: { entry: WorkOrderStatusHistoryEntry; workOrderId: string; currentUserId: string | undefined; editLocked?: boolean }) {
  const responseSx = useResponseAccentSx(entry.isInputRequestResponse);
  const initials = (entry.changedBy.displayName ?? entry.changedBy.email)
    .split(' ')
    .map((p) => p[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

  const fromLabel = entry.fromStatus ? WORK_ORDER_STATUS_LABELS[entry.fromStatus] : null;
  const toLabel   = WORK_ORDER_STATUS_LABELS[entry.toStatus];

  // The seed "Work order created" entry (fromStatus === null) is never editable.
  const canManage = currentUserId === entry.changedBy.id && entry.fromStatus !== null && !editLocked;

  const [isEditing, setIsEditing] = useState(false);
  const updateNotes = useUpdateStatusHistoryNotes();

  return (
    <Box sx={{ display: 'flex', gap: 1.5, py: 1.5, ...responseSx }}>
      <Avatar sx={{ width: 32, height: 32, fontSize: 13, bgcolor: 'grey.400' }}>{initials}</Avatar>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 0.5, flexWrap: 'wrap' }}>
          <Typography variant="body2" fontWeight={600}>
            {entry.changedBy.displayName ?? entry.changedBy.email}
          </Typography>
          <Typography variant="body2" color="text.secondary">
            {fromLabel ? `changed status from ${fromLabel} → ${toLabel}` : `set status to ${toLabel}`}
          </Typography>
          {entry.isInputRequestResponse && (
            <Chip label="Requested Input" size="small" color="inputRequest" variant="outlined" />
          )}
          <Typography variant="caption" color="text.secondary">
            {formatDate(entry.changedAt)}
          </Typography>
          <EditedMarker at={entry.notesEditedAt} />
          {canManage && !isEditing && (
            <IconButton size="small" aria-label="Edit note" sx={{ ml: 'auto' }} onClick={() => setIsEditing(true)}>
              <EditIcon fontSize="inherit" />
            </IconButton>
          )}
        </Box>
        {isEditing ? (
          <InlineEditForm
            initialValue={entry.notes ?? ''}
            label="Actions Taken"
            allowEmpty
            onSave={async (value) => {
              await updateNotes.mutateAsync({ id: workOrderId, entryId: entry.id, notes: value || null });
              setIsEditing(false);
            }}
            onCancel={() => setIsEditing(false)}
          />
        ) : (
          entry.notes && (
            <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word', color: 'text.secondary', fontStyle: 'italic' }}>
              <LinkifiedText text={entry.notes} />
            </Typography>
          )
        )}
      </Box>
    </Box>
  );
}

function PriorityHistoryCard({
  entry, workOrderId, currentUserId, editLocked = false,
}: { entry: WorkOrderPriorityHistoryEntry; workOrderId: string; currentUserId: string | undefined; editLocked?: boolean }) {
  const responseSx = useResponseAccentSx(entry.isInputRequestResponse);
  const initials = (entry.changedBy.displayName ?? entry.changedBy.email)
    .split(' ')
    .map((p) => p[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

  const fromLabel = entry.fromPriority ? WORK_ORDER_PRIORITY_LABELS[entry.fromPriority] : null;
  const toLabel   = WORK_ORDER_PRIORITY_LABELS[entry.toPriority];

  // Priority entries: authorship alone (no immutable seed row to exclude here).
  const canManage = currentUserId === entry.changedBy.id && !editLocked;

  const [isEditing, setIsEditing] = useState(false);
  const updateNotes = useUpdatePriorityHistoryNotes();

  return (
    <Box sx={{ display: 'flex', gap: 1.5, py: 1.5, ...responseSx }}>
      <Avatar sx={{ width: 32, height: 32, fontSize: 13, bgcolor: 'info.main' }}>{initials}</Avatar>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 0.5, flexWrap: 'wrap' }}>
          <Typography variant="body2" fontWeight={600}>
            {entry.changedBy.displayName ?? entry.changedBy.email}
          </Typography>
          <Typography variant="body2" color="text.secondary">
            {fromLabel ? `changed priority from ${fromLabel} → ${toLabel}` : `set priority to ${toLabel}`}
          </Typography>
          {entry.isInputRequestResponse && (
            <Chip label="Requested Input" size="small" color="inputRequest" variant="outlined" />
          )}
          <Typography variant="caption" color="text.secondary">
            {formatDate(entry.changedAt)}
          </Typography>
          <EditedMarker at={entry.notesEditedAt} />
          {canManage && !isEditing && (
            <IconButton size="small" aria-label="Edit note" sx={{ ml: 'auto' }} onClick={() => setIsEditing(true)}>
              <EditIcon fontSize="inherit" />
            </IconButton>
          )}
        </Box>
        {isEditing ? (
          <InlineEditForm
            initialValue={entry.notes ?? ''}
            label="Note"
            allowEmpty
            onSave={async (value) => {
              await updateNotes.mutateAsync({ id: workOrderId, entryId: entry.id, notes: value || null });
              setIsEditing(false);
            }}
            onCancel={() => setIsEditing(false)}
          />
        ) : (
          entry.notes && (
            <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word', color: 'text.secondary', fontStyle: 'italic' }}>
              <LinkifiedText text={entry.notes} />
            </Typography>
          )
        )}
      </Box>
    </Box>
  );
}

/**
 * Edit form for the four fields the reporter may correct after submitting:
 * Location, Room, Program and Category. Same pickers and data sources as the
 * creation form (NewWorkOrderPage). Owns its draft/saving/error state; `onSave`
 * rejecting keeps the form open and shows the API message. Only changed fields
 * are sent, so an untouched field can never be cleared by accident.
 */
function DetailsEditForm({
  workOrder, onSave, onCancel,
}: {
  workOrder: WorkOrderDetail;
  onSave: (data: UpdateWorkOrderDetailsDto) => Promise<void>;
  onCancel: () => void;
}) {
  // Captured once at mount, like the drafts below. Re-reading them on every render
  // would make a background refetch (another user editing the same work order)
  // look like an unsaved change and let Save silently revert that edit.
  const [{
    origLocationId, origRoomId, origProgramId, origCategoryId, origCategoryText,
    origLocation, origRoom, origProgram, origDbCategory,
  }] = useState(() => ({
    origLocationId:   workOrder.officeLocation?.id ?? '',
    origRoomId:       workOrder.room?.id ?? '',
    origProgramId:    workOrder.departmentLocation?.id ?? '',
    origCategoryId:   workOrder.categoryId ?? '',
    origCategoryText: workOrder.category ?? '',
    // Names for the "current value" extra options, so they match the captured ids.
    origLocation:     workOrder.officeLocation,
    origRoom:         workOrder.room,
    origProgram:      workOrder.departmentLocation,
    origDbCategory:   workOrder.workOrderCategory,
  }));

  const [officeLocationId, setOfficeLocationId]         = useState(origLocationId);
  const [roomId, setRoomId]                             = useState(origRoomId);
  const [departmentLocationId, setDepartmentLocationId] = useState(origProgramId);
  const [categoryId, setCategoryId]                     = useState(origCategoryId);
  const [categoryText, setCategoryText]                 = useState(origCategoryText);
  const [saving, setSaving] = useState(false);
  const [error, setError]   = useState<string | null>(null);

  const { data: locations = [] }          = useLocations(['SCHOOL', 'DEPARTMENT', 'DISTRICT_OFFICE']);
  const { data: programLocations = [] }   = useLocations(['PROGRAM']);
  const { rooms, isLoading: roomsLoading } = useRoomsByLocation(officeLocationId);

  // Same query key as the creation form, so the cache is shared.
  const { data: categoriesData, isLoading: categoriesLoading } = useQuery({
    queryKey: ['work-order-categories', workOrder.department],
    queryFn:  () =>
      workOrderCategoryService.getAll({ module: workOrder.department, isActive: true, limit: 500 }),
    staleTime: 5 * 60 * 1000,
  });
  const dbCategories       = categoriesData?.items ?? [];
  const useDbCategories    = dbCategories.length > 0;
  const fallbackCategories = workOrder.department === 'TECHNOLOGY' ? TECH_CATEGORIES : MAINT_CATEGORIES;

  const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);
  const schoolLocations         = locations.filter((l) => l.type === 'SCHOOL').sort(byName);
  const departmentTypeLocations = locations.filter((l) => l.type === 'DEPARTMENT').sort(byName);
  const districtOfficeLocations = locations.filter((l) => l.type === 'DISTRICT_OFFICE').sort(byName);
  const sortedRooms = [...rooms].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));

  // A saved value that is not (or not yet) among the loaded options still has to
  // render its name, otherwise the select looks empty. Shown as an extra option.
  const extraLocation = origLocationId && officeLocationId === origLocationId
    && !locations.some((l) => l.id === origLocationId) ? origLocation : null;
  const extraRoom = origRoomId && roomId === origRoomId
    && !rooms.some((r) => r.id === origRoomId) ? origRoom : null;
  const extraProgram = origProgramId && departmentLocationId === origProgramId
    && !programLocations.some((l) => l.id === origProgramId) ? origProgram : null;
  const extraDbCategory = origCategoryId && categoryId === origCategoryId
    && !dbCategories.some((c) => c.id === origCategoryId) ? origDbCategory : null;
  const extraTextCategory = origCategoryText && categoryText === origCategoryText
    && !fallbackCategories.some((c) => c.value === origCategoryText) ? origCategoryText : null;

  const dto: UpdateWorkOrderDetailsDto = {};
  if (officeLocationId !== origLocationId)         dto.officeLocationId = officeLocationId || null;
  if (roomId !== origRoomId)                       dto.roomId = roomId || null;
  if (departmentLocationId !== origProgramId)      dto.departmentLocationId = departmentLocationId || null;
  if (useDbCategories) {
    if (categoryId !== origCategoryId)             dto.categoryId = categoryId || null;
  } else if (categoryText !== origCategoryText) {
    dto.category = categoryText || null;
    // The detail view prefers the DB category name, so a work order that has one
    // must drop it for the new free-text choice to show (creation sends only one).
    if (origCategoryId) dto.categoryId = null;
  }
  const changed = Object.keys(dto).length > 0;

  const handleSave = async () => {
    if (!changed || categoriesLoading) return;
    setSaving(true);
    setError(null);
    try {
      await onSave(dto);
    } catch (err: unknown) {
      const apiMessage = (err as { response?: { data?: { message?: string } } })?.response?.data?.message;
      setError(apiMessage ?? 'Unable to save your changes. Please try again.');
      setSaving(false);
    }
  };

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
      <FormControl size="small" fullWidth>
        <InputLabel>Location</InputLabel>
        <Select
          label="Location"
          value={officeLocationId}
          onChange={(e) => {
            setOfficeLocationId(e.target.value);
            setRoomId('');
          }}
          disabled={saving}
        >
          {extraLocation && <MenuItem value={extraLocation.id}>{extraLocation.name}</MenuItem>}
          {schoolLocations.length > 0 && <ListSubheader>Schools</ListSubheader>}
          {schoolLocations.map((loc) => (
            <MenuItem key={loc.id} value={loc.id}>{loc.name}</MenuItem>
          ))}
          {departmentTypeLocations.length > 0 && <Divider />}
          {departmentTypeLocations.length > 0 && <ListSubheader>Departments</ListSubheader>}
          {departmentTypeLocations.map((loc) => (
            <MenuItem key={loc.id} value={loc.id}>{loc.name}</MenuItem>
          ))}
          {districtOfficeLocations.length > 0 && <Divider />}
          {districtOfficeLocations.length > 0 && <ListSubheader>District Office</ListSubheader>}
          {districtOfficeLocations.map((loc) => (
            <MenuItem key={loc.id} value={loc.id}>{loc.name}</MenuItem>
          ))}
        </Select>
      </FormControl>

      {officeLocationId && (
        <FormControl size="small" fullWidth>
          <InputLabel>Room</InputLabel>
          <Select
            label="Room"
            value={roomId}
            onChange={(e) => setRoomId(e.target.value)}
            disabled={saving || roomsLoading || (rooms.length === 0 && !extraRoom)}
          >
            <MenuItem value="">— None —</MenuItem>
            {extraRoom && <MenuItem value={extraRoom.id}>{extraRoom.name}</MenuItem>}
            {sortedRooms.map((r) => (
              <MenuItem key={r.id} value={r.id}>{r.name}</MenuItem>
            ))}
          </Select>
          {!roomsLoading && rooms.length === 0 && (
            <FormHelperText>No rooms for this location</FormHelperText>
          )}
        </FormControl>
      )}

      <FormControl size="small" fullWidth>
        <InputLabel>Program</InputLabel>
        <Select
          label="Program"
          value={departmentLocationId}
          onChange={(e) => setDepartmentLocationId(e.target.value)}
          disabled={saving}
        >
          <MenuItem value="">— None —</MenuItem>
          {extraProgram && <MenuItem value={extraProgram.id}>{extraProgram.name}</MenuItem>}
          {programLocations.map((loc) => (
            <MenuItem key={loc.id} value={loc.id}>{loc.name}</MenuItem>
          ))}
        </Select>
      </FormControl>

      <FormControl size="small" fullWidth>
        <InputLabel>Category</InputLabel>
        <Select
          label="Category"
          value={useDbCategories ? categoryId : categoryText}
          onChange={(e) => (useDbCategories ? setCategoryId(e.target.value) : setCategoryText(e.target.value))}
          disabled={saving || categoriesLoading}
        >
          {useDbCategories
            ? [
                ...(extraDbCategory ? [<MenuItem key={extraDbCategory.id} value={extraDbCategory.id}>{extraDbCategory.name}</MenuItem>] : []),
                ...dbCategories.map((c) => <MenuItem key={c.id} value={c.id}>{c.name}</MenuItem>),
              ]
            : [
                ...(extraTextCategory ? [<MenuItem key={extraTextCategory} value={extraTextCategory}>{extraTextCategory}</MenuItem>] : []),
                ...fallbackCategories.map((c) => <MenuItem key={c.value} value={c.value}>{c.label}</MenuItem>),
              ]}
        </Select>
        {/* An older free-text category has no matching option once DB categories
            load, so the select would look empty; say what is currently saved. */}
        {!(useDbCategories ? categoryId : categoryText) && (workOrder.workOrderCategory?.name ?? workOrder.category) && (
          <FormHelperText>
            Currently: {workOrder.workOrderCategory?.name ?? workOrder.category}
          </FormHelperText>
        )}
      </FormControl>

      {error && <Alert severity="error">{error}</Alert>}
      <Box sx={{ display: 'flex', justifyContent: 'flex-end', gap: 1 }}>
        <Button size="small" onClick={onCancel} disabled={saving}>Cancel</Button>
        <Button
          size="small"
          variant="contained"
          onClick={handleSave}
          // Not while categories are still loading: the category field's value
          // depends on which source (DB or fallback) ends up being used.
          disabled={saving || categoriesLoading || !changed}
          startIcon={saving ? <CircularProgress size={14} /> : undefined}
        >
          Save
        </Button>
      </Box>
    </Box>
  );
}

/**
 * "Details" heading + edit affordance + field list (Reported By, Assigned To,
 * Location, Room, etc.), or the edit form while editing. No wrapping card — the
 * caller supplies that. Shared between the desktop Details sidebar and the
 * mobile combined Description + Details card so the heading and fields exist in
 * exactly one place.
 */
function WorkOrderDetailsFields({
  workOrder, canEdit, isEditing, onEditStart, onSave, onCancel, headingDivider = false,
}: {
  workOrder: WorkOrderDetail;
  canEdit: boolean;
  isEditing: boolean;
  onEditStart: () => void;
  onSave: (data: UpdateWorkOrderDetailsDto) => Promise<void>;
  onCancel: () => void;
  headingDivider?: boolean;
}) {
  const editing = canEdit && isEditing;
  return (
    <>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
        <Typography variant="subtitle1" fontWeight={600} sx={{ flex: 1 }}>
          Details
        </Typography>
        {canEdit && !editing && (
          <IconButton size="small" aria-label="Edit details" onClick={onEditStart}>
            <EditIcon fontSize="inherit" />
          </IconButton>
        )}
      </Box>
      {headingDivider && <Divider sx={{ mb: 2 }} />}
      {editing ? (
        <DetailsEditForm workOrder={workOrder} onSave={onSave} onCancel={onCancel} />
      ) : (
        <WorkOrderDetailsReadOnly workOrder={workOrder} />
      )}
    </>
  );
}

function WorkOrderDetailsReadOnly({ workOrder }: { workOrder: WorkOrderDetail }) {
  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
      <Box>
        <Typography variant="caption" color="text.secondary" display="block">
          Reported By
        </Typography>
        <Typography variant="body2" sx={{ wordBreak: 'break-word' }}>
          {workOrder.reportedBy.displayName ?? workOrder.reportedBy.email}
        </Typography>
      </Box>

      <Box>
        <Typography variant="caption" color="text.secondary" display="block">
          Assigned To
        </Typography>
        <Typography variant="body2" sx={{ wordBreak: 'break-word' }}>
          {workOrder.assignedTo?.displayName ?? workOrder.assignedTo?.email ?? '—'}
        </Typography>
      </Box>

      <Box>
        <Typography variant="caption" color="text.secondary" display="block">
          Location
        </Typography>
        <Typography variant="body2" sx={{ wordBreak: 'break-word' }}>
          {workOrder.officeLocation?.name ?? '—'}
        </Typography>
      </Box>

      <Box>
        <Typography variant="caption" color="text.secondary" display="block">
          Room
        </Typography>
        <Typography variant="body2" sx={{ wordBreak: 'break-word' }}>
          {workOrder.room?.name ?? '—'}
        </Typography>
      </Box>

      {workOrder.departmentLocation && (
        <Box>
          <Typography variant="caption" color="text.secondary" display="block">
            Department/Program
          </Typography>
          <Typography variant="body2" sx={{ wordBreak: 'break-word' }}>
            {workOrder.departmentLocation.name}
          </Typography>
        </Box>
      )}

      <Box>
        <Typography variant="caption" color="text.secondary" display="block">
          Category
        </Typography>
        <Typography variant="body2">
          {workOrder.workOrderCategory?.name ?? workOrder.category ?? '—'}
        </Typography>
      </Box>

      {workOrder.group && (
        <Box>
          <Typography variant="caption" color="text.secondary" display="block">
            Group
          </Typography>
          <Typography variant="body2" sx={{ wordBreak: 'break-word' }}>
            {workOrder.group.name}
          </Typography>
        </Box>
      )}

      {workOrder.equipment && (
        <Box>
          <Typography variant="caption" color="text.secondary" display="block">
            Asset Tag
          </Typography>
          <Typography variant="body2" sx={{ wordBreak: 'break-word' }}>
            <Link
              component={RouterLink}
              to={`/inventory?search=${encodeURIComponent(workOrder.equipment.assetTag)}`}
              underline="hover"
            >
              {workOrder.equipment.assetTag}
            </Link>
            {' — '}
            {workOrder.equipment.name}
          </Typography>
        </Box>
      )}

      {workOrder.notInInventory && workOrder.notInInventoryTag && (
        <Box>
          <Typography variant="caption" color="text.secondary" display="block">
            Reported Tag Number
          </Typography>
          <Typography variant="body2" sx={{ wordBreak: 'break-word' }}>
            {workOrder.notInInventoryTag}
          </Typography>
        </Box>
      )}

      <Divider />

      <Box>
        <Typography variant="caption" color="text.secondary" display="block">
          Created
        </Typography>
        <Typography variant="body2">{formatDate(workOrder.createdAt)}</Typography>
      </Box>

      <Box>
        <Typography variant="caption" color="text.secondary" display="block">
          Last Updated
        </Typography>
        <Typography variant="body2">{formatDate(workOrder.updatedAt)}</Typography>
      </Box>

      {workOrder.resolvedAt && (
        <Box>
          <Typography variant="caption" color="text.secondary" display="block">
            Resolved
          </Typography>
          <Typography variant="body2">{formatDate(workOrder.resolvedAt)}</Typography>
        </Box>
      )}
    </Box>
  );
}

/**
 * Description heading + edit affordance + body (or inline-edit form). Shared
 * between the desktop Description card and the mobile combined Description +
 * Details card so this markup and its editing behavior exist in exactly one
 * place, even though it's mounted at both breakpoints simultaneously (one
 * hidden via `display: none`, matching this codebase's existing responsive
 * show/hide pattern).
 */
function WorkOrderDescriptionSection({
  workOrder, canEdit, isEditing, onEditStart, onSave, onCancel,
}: {
  workOrder: WorkOrderDetail;
  canEdit: boolean;
  isEditing: boolean;
  onEditStart: () => void;
  onSave: (value: string) => Promise<void>;
  onCancel: () => void;
}) {
  return (
    <>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
        <Typography variant="subtitle1" fontWeight={600} sx={{ flex: 1 }}>
          Description
        </Typography>
        <EditedMarker at={workOrder.descriptionEditedAt} />
        {canEdit && !isEditing && (
          <IconButton size="small" aria-label="Edit description" onClick={onEditStart}>
            <EditIcon fontSize="inherit" />
          </IconButton>
        )}
      </Box>
      {isEditing ? (
        <InlineEditForm
          initialValue={workOrder.description}
          label="Description"
          minLength={10}
          onSave={onSave}
          onCancel={onCancel}
        />
      ) : (
        <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
          <LinkifiedText text={workOrder.description} />
        </Typography>
      )}
    </>
  );
}

// ─── Main Component ───────────────────────────────────────────────────────────

type ActiveAction = 'status' | 'priority' | 'assign' | 'requestInput' | null;

export default function WorkOrderDetailPage() {
  const { id } = useParams<{ id: string }>();
  const goBack = useGoBack();

  const { data: workOrder, isLoading, error } = useWorkOrder(id);
  const { user } = useAuthStore();
  const canAssign = (user?.permLevels?.WORK_ORDERS ?? 0) >= 4;
  const canChangePriority = user?.permLevels?.canChangeWorkOrderPriority ?? false;

  // Input requests: someone asked the viewer for input. Until they click Respond the work order
  // is READ-ONLY for them, whatever their role (admin and assignee included), so every control
  // below is hidden while this is true. Not filtered on respondedAt: after answering, the lock
  // comes back for the next round and Respond reappears. (The server also enforces all of this.)
  // The server locks on ANY live request that has not been unlocked, so look at all of them
  // (two people can ask the same person at once), and Respond acts on a locked one.
  const myLiveRequests = (workOrder?.inputRequests ?? []).filter(
    (r) => r.requestedOf.id === user?.id && !r.declinedAt,
  );
  const lockedRequest = myLiveRequests.find((r) => !r.acknowledgedAt);
  const myPendingRequest = lockedRequest ?? myLiveRequests[0];
  const readOnlyForInput = !!lockedRequest;
  const myRequesterName = myPendingRequest
    ? (myPendingRequest.requestedBy.displayName ?? myPendingRequest.requestedBy.email)
    : '';

  // Description edit — the reporter only. Re-checked server-side.
  const canEditDescription = !!user && workOrder?.reportedBy?.id === user.id && !readOnlyForInput;
  const [isEditingDescription, setIsEditingDescription] = useState(false);
  // Location / room / program / category edit — the reporter only, and not once
  // closed (hides the pencil rather than letting them hit a dead-end server
  // error). Re-checked server-side.
  const canEditDetails = !!user && workOrder?.reportedBy?.id === user.id && workOrder?.status !== 'CLOSED' && !readOnlyForInput;
  const [isEditingDetails, setIsEditingDetails] = useState(false);

  // Header click-to-copy: a hyperlink that pastes as just the number.
  const [linkCopyState, setLinkCopyState] = useState<'idle' | 'copied' | 'error'>('idle');
  const linkCopyTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(linkCopyTimer.current), []);

  // text/html carries the real link (rich-text targets such as Outlook or Teams paste a
  // clickable number); text/plain is the bare number (plain-text targets get no URL).
  // Falls back to the number alone where ClipboardItem is unavailable.
  const handleCopyLink = async () => {
    if (!workOrder) return;
    const number = workOrder.workOrderNumber;
    const url = `${window.location.origin}/work-orders/${workOrder.id}`;
    try {
      if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
        const html = `<a href="${escapeHtml(url)}">${escapeHtml(number)}</a>`;
        await navigator.clipboard.write([
          new ClipboardItem({
            'text/html': new Blob([html], { type: 'text/html' }),
            'text/plain': new Blob([number], { type: 'text/plain' }),
          }),
        ]);
      } else {
        await navigator.clipboard.writeText(number);
      }
      setLinkCopyState('copied');
    } catch {
      // Insecure context, permission denied, or no clipboard at all.
      setLinkCopyState('error');
    }
    clearTimeout(linkCopyTimer.current);
    linkCopyTimer.current = setTimeout(() => setLinkCopyState('idle'), 2000);
  };

  // Opening the detail view clears the unread flag server-side (TicketView upsert
  // in getWorkOrderById) — invalidate the list cache so it doesn't linger stale
  // for the list's 30s staleTime after Back navigation.
  const queryClient = useQueryClient();
  useEffect(() => {
    if (workOrder) {
      queryClient.invalidateQueries({ queryKey: queryKeys.workOrders.lists() });
    }
  }, [workOrder?.id, queryClient]);

  // Mutations
  const updateStatus   = useUpdateWorkOrderStatus();
  const updatePriority = useUpdateWorkOrderPriority();
  const assignWorkOrder  = useAssignWorkOrder();
  const addComment    = useAddWorkOrderComment();
  const requestInput  = useRequestInput();
  const dismissInputRequest = useDismissInputRequest();
  const acknowledgeInputRequest = useAcknowledgeInputRequest();
  const declineInputRequest = useDeclineInputRequest();
  const cancelInputRequest = useCancelInputRequest();
  const updateDescription = useUpdateWorkOrderDescription();

  // Respond / Decline / Cancel feedback (the banner and the Respond alert share one error line)
  const [inputRequestError, setInputRequestError] = useState<string | null>(null);
  const [declineTargetId, setDeclineTargetId] = useState<string | null>(null);
  const [declineReason, setDeclineReason] = useState('');
  const [declineError, setDeclineError] = useState<string | null>(null);
  const requestErrorMessage = (err: unknown, fallback: string) =>
    (err as { response?: { data?: { message?: string } } })?.response?.data?.message ?? fallback;

  const handleAcknowledge = () => {
    if (!id || !lockedRequest) return;
    setInputRequestError(null);
    acknowledgeInputRequest.mutate(
      { workOrderId: id, requestId: lockedRequest.id },
      { onError: (err) => setInputRequestError(requestErrorMessage(err, 'Could not unlock the work order. Please try again.')) },
    );
  };

  const handleCancelRequest = (requestId: string) => {
    if (!id) return;
    setInputRequestError(null);
    cancelInputRequest.mutate(
      { workOrderId: id, requestId },
      { onError: (err) => setInputRequestError(requestErrorMessage(err, 'Could not cancel the request. Please try again.')) },
    );
  };

  const closeDeclineDialog = () => {
    setDeclineTargetId(null);
    setDeclineReason('');
    setDeclineError(null);
  };

  const handleConfirmDecline = async () => {
    if (!id || !declineTargetId || !declineReason.trim()) return;
    setDeclineError(null);
    try {
      await declineInputRequest.mutateAsync({ workOrderId: id, requestId: declineTargetId, reason: declineReason.trim() });
      closeDeclineDialog();
      // Declining ends their access to this work order, so leave it instead of showing an error screen.
      goBack();
    } catch (err) {
      setDeclineError(requestErrorMessage(err, 'Could not decline the request. Please try again.'));
    }
  };
  const updateDetails = useUpdateWorkOrderDetails();

  // Which action (if any) the inline composer below "Comments & Activity" is
  // currently set to. `null` = plain comment. Only one action is active at a
  // time — there's a single shared textarea, not one per action.
  const [activeAction, setActiveAction] = useState<ActiveAction>(null);

  // Shared comment / notes / message textarea — reused by every action.
  const [commentBody, setCommentBody] = useState('');

  // Status action fields
  const [newStatus, setNewStatus]             = useState<WorkOrderStatus>('OPEN');
  const [statusError, setStatusError]         = useState<string | null>(null);
  const [notifySubmitter, setNotifySubmitter] = useState(true);

  // Priority action fields
  const [newPriority, setNewPriority]     = useState<WorkOrderPriority>('MEDIUM');
  const [priorityError, setPriorityError] = useState<string | null>(null);

  // Assign action fields
  const [assignTo, setAssignTo]       = useState<string | null>(null);
  const [assignError, setAssignError] = useState<string | null>(null);

  // Request Input action fields
  const [requestInputTo, setRequestInputTo]       = useState<string | null>(null);
  const [requestInputError, setRequestInputError] = useState<string | null>(null);

  // Plain comment error
  const [commentError, setCommentError] = useState<string | null>(null);
  // Notify switch for a plain comment (activeAction === null). On by default; goes
  // back to on after each submitted comment so one "off" does not stick.
  const [notifyOnComment, setNotifyOnComment] = useState(true);

  // ── Switch which action the composer is set to, pre-populating its fields ──
  const handleActionChange = (_: unknown, next: ActiveAction) => {
    setStatusError(null);
    setPriorityError(null);
    setAssignError(null);
    setRequestInputError(null);
    if (next === 'status' && workOrder) {
      const allowed = ALLOWED_NEXT_STATUSES[workOrder.status] ?? [];
      setNewStatus((allowed[0] as WorkOrderStatus) ?? workOrder.status);
      setNotifySubmitter(true);
    } else if (next === 'priority' && workOrder) {
      setNewPriority(workOrder.priority);
    } else if (next === 'assign') {
      setAssignTo(workOrder?.assignedTo?.id ?? null);
    } else if (next === 'requestInput') {
      setRequestInputTo(null);
    }
    setActiveAction(next);
  };

  // Clicking the already-active action button returns to plain-comment mode
  // (mirrors ToggleButtonGroup's exclusive-with-deselect behavior).
  const toggleAction = (value: ActiveAction) => handleActionChange(undefined, activeAction === value ? null : value);

  // On mobile the status fields expand below the fold — nudge the composer's
  // submit button into view, not just the "New Status" options, so the whole
  // action is reachable without a second scroll to find the button.
  // block: 'nearest' scrolls the minimum distance, so the status chips stay on
  // screen whenever the composer fits, and it's a no-op on desktop where the
  // button is already visible.
  const composerSubmitRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (activeAction === 'status') {
      composerSubmitRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [activeAction]);

  const handleStatusSubmit = async () => {
    if (!id) return;
    setStatusError(null);
    if (!commentBody.trim()) {
      setStatusError('Actions Taken is required for every status change.');
      return;
    }
    try {
      await updateStatus.mutateAsync({
        id,
        status: newStatus,
        notes: commentBody.trim(),
        ...(newStatus === 'LONG_TERM' && { notifySubmitter }),
      });
      if (newStatus === 'CLOSED') {
        // Closing returns the user to wherever they came from — the same
        // history-back behavior as the header Back button — rather than
        // leaving them on the now-closed ticket or a hardcoded list.
        goBack();
        return;
      }
      setCommentBody('');
      setActiveAction(null);
    } catch (err: unknown) {
      const apiMessage = (err as { response?: { data?: { message?: string } } })?.response?.data?.message;
      setStatusError(apiMessage ?? 'Unable to update the work order status. Please try again or contact your supervisor.');
    }
  };

  // ── Reopen work order ──────────────────────────────────────────────────────
  const handleReopenClick = async () => {
    if (!id) return;
    setStatusError(null);
    try {
      await updateStatus.mutateAsync({ id, status: 'OPEN', notes: 'Work order reopened.' });
    } catch (err: unknown) {
      const apiMessage = (err as { response?: { data?: { message?: string } } })?.response?.data?.message;
      setStatusError(apiMessage ?? 'Unable to reopen the work order. Please try again or contact your supervisor.');
    }
  };

  const handlePrioritySubmit = async () => {
    if (!id) return;
    setPriorityError(null);
    try {
      await updatePriority.mutateAsync({ id, priority: newPriority, notes: commentBody.trim() || undefined });
      setCommentBody('');
      setActiveAction(null);
    } catch (err: unknown) {
      const apiMessage = (err as { response?: { data?: { message?: string } } })?.response?.data?.message;
      setPriorityError(apiMessage ?? 'Unable to update the work order priority. Please try again or contact your supervisor.');
    }
  };

  const handleAssignSubmit = async () => {
    if (!id) return;
    setAssignError(null);
    try {
      await assignWorkOrder.mutateAsync({ id, assignedToId: assignTo });
      setActiveAction(null);
    } catch {
      setAssignError('Failed to assign work order.');
    }
  };

  const handleRequestInputSubmit = async () => {
    if (!id || !requestInputTo) return;
    setRequestInputError(null);
    try {
      await requestInput.mutateAsync({ workOrderId: id, requestedOfId: requestInputTo, message: commentBody.trim() || undefined });
      setCommentBody('');
      setRequestInputTo(null);
      setActiveAction(null);
    } catch (err: unknown) {
      const apiMessage = (err as { response?: { data?: { message?: string } } })?.response?.data?.message;
      setRequestInputError(apiMessage ?? 'Unable to request input. Please try again.');
    }
  };

  // ── Add comment ───────────────────────────────────────────────────────────
  const handleAddComment = async () => {
    if (!id || !commentBody.trim()) return;
    setCommentError(null);
    try {
      await addComment.mutateAsync({ id, body: commentBody.trim(), notify: notifyOnComment });
      setCommentBody('');
      setNotifyOnComment(true);
    } catch {
      setCommentError('Failed to add comment.');
    }
  };

  // ── Composer submit dispatches to whichever action is active ──────────────
  const handleComposerSubmit = () => {
    if (activeAction === 'status') return handleStatusSubmit();
    if (activeAction === 'priority') return handlePrioritySubmit();
    if (activeAction === 'assign') return handleAssignSubmit();
    if (activeAction === 'requestInput') return handleRequestInputSubmit();
    return handleAddComment();
  };

  const composerPending =
    activeAction === 'status' ? updateStatus.isPending :
    activeAction === 'priority' ? updatePriority.isPending :
    activeAction === 'assign' ? assignWorkOrder.isPending :
    activeAction === 'requestInput' ? requestInput.isPending :
    addComment.isPending;

  const composerDisabled =
    composerPending ||
    (activeAction === 'status' && !commentBody.trim()) ||
    (activeAction === 'assign' && !assignTo) ||
    (activeAction === 'requestInput' && !requestInputTo) ||
    (activeAction === null && !commentBody.trim());

  const composerLabel =
    activeAction === 'status' ? (composerPending ? 'Saving…' : 'Update Status') :
    activeAction === 'priority' ? (composerPending ? 'Saving…' : 'Save Priority') :
    activeAction === 'assign' ? (composerPending ? 'Saving…' : 'Assign') :
    activeAction === 'requestInput' ? (composerPending ? 'Sending…' : 'Send Request') :
    (composerPending ? 'Adding…' : 'Add Comment');

  const composerError =
    activeAction === 'status' ? statusError :
    activeAction === 'priority' ? priorityError :
    activeAction === 'assign' ? assignError :
    activeAction === 'requestInput' ? requestInputError :
    commentError;

  const clearComposerError = () => {
    if (activeAction === 'status') setStatusError(null);
    else if (activeAction === 'priority') setPriorityError(null);
    else if (activeAction === 'assign') setAssignError(null);
    else if (activeAction === 'requestInput') setRequestInputError(null);
    else setCommentError(null);
  };

  // ── Loading skeleton ───────────────────────────────────────────────────────
  if (isLoading) {
    return (
      <Box sx={{ p: 3 }}>
        <Skeleton variant="text" width={200} height={32} sx={{ mb: 2 }} />
        <Skeleton variant="rectangular" height={120} sx={{ mb: 2 }} />
        <Skeleton variant="rectangular" height={300} />
      </Box>
    );
  }

  // ── Error ──────────────────────────────────────────────────────────────────
  if (error || !workOrder) {
    return (
      <Box sx={{ p: 3 }}>
        <Alert severity="error" action={
          <Button color="inherit" onClick={goBack}>
            Back
          </Button>
        }>
          Work order not found or failed to load.
        </Alert>
      </Box>
    );
  }

  return (
    <Box sx={{ p: { xs: 1, sm: 3 } }}>
      <PageBackButton />

      {/* Breadcrumb */}
      <Breadcrumbs sx={{ mb: 2 }}>
        <Link component={RouterLink} to="/work-orders" underline="hover" color="inherit">
          Work Orders
        </Link>
        <Typography color="text.primary">{workOrder.workOrderNumber}</Typography>
      </Breadcrumbs>

      {/* Header */}
      <Box sx={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', mb: 3, flexWrap: 'wrap', gap: 2 }}>
        <Box>
          <Box sx={{ display: 'flex', alignItems: { xs: 'flex-start', sm: 'center' }, flexDirection: { xs: 'column', sm: 'row' }, gap: 1, mb: 1, flexWrap: 'wrap' }}>
            <Tooltip
              arrow
              placement="top"
              title={
                linkCopyState === 'copied' ? 'Link copied!' :
                linkCopyState === 'error' ? "Couldn't copy link" :
                'Copy link to this work order'
              }
            >
              <Box
                role="button"
                tabIndex={0}
                aria-label={`Copy link to work order ${workOrder.workOrderNumber}`}
                onClick={handleCopyLink}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    void handleCopyLink();
                  }
                }}
                sx={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 0.75,
                  cursor: 'pointer',
                  borderRadius: 0.5,
                  '&:hover .wo-number': { textDecoration: 'underline' },
                  '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: 2 },
                }}
              >
                <Typography variant="h5" fontWeight={600} className="wo-number">
                  {workOrder.workOrderNumber}
                </Typography>
                {/* The tooltip never opens on a plain tap, so the icon itself confirms the copy. */}
                {linkCopyState === 'copied' ? (
                  <CheckIcon fontSize="small" color="success" />
                ) : linkCopyState === 'error' ? (
                  <ErrorOutlineIcon fontSize="small" color="error" />
                ) : (
                  <ContentCopyIcon fontSize="small" sx={{ color: 'text.secondary' }} />
                )}
              </Box>
            </Tooltip>
            {/* Screen readers: the button's own aria-label overrides the tooltip title,
                so announce the result separately. Visually hidden. */}
            <Box
              component="span"
              role="status"
              aria-live="polite"
              // Strings, not numbers: in sx a width/height of 1 means 100%, not 1px.
              sx={{ position: 'absolute', width: '1px', height: '1px', margin: '-1px', padding: 0, border: 0, overflow: 'hidden', clip: 'rect(0 0 0 0)', whiteSpace: 'nowrap' }}
            >
              {linkCopyState === 'copied' ? 'Link copied' : linkCopyState === 'error' ? "Couldn't copy link" : ''}
            </Box>
            <WorkOrderStatusChip status={workOrder.status} size="medium" />
            <WorkOrderPriorityChip priority={workOrder.priority} size="medium" />
            <Chip
              label={workOrder.department === 'TECHNOLOGY' ? 'Technology' : 'Maintenance'}
              size="medium"
              color={workOrder.department === 'TECHNOLOGY' ? 'primary' : 'secondary'}
              variant="outlined"
            />
            {workOrder.notInInventory && (
              <Chip label="Not in Inventory" size="medium" color="warning" />
            )}
          </Box>
        </Box>

        {/* Header actions: Add to To-Do (Tech Assistants / admin only; renders nothing for
            anyone else) and Reopen. The other actions live in the Comments & Activity
            composer below. */}
        <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
          <AddToTodoButton linkType="WORK_ORDER" linkId={workOrder.id} label={workOrder.workOrderNumber} />
          {workOrder.status === 'CLOSED' && !readOnlyForInput && (
            <Button
              variant="outlined"
              startIcon={<ReplayIcon />}
              onClick={handleReopenClick}
              size="small"
              disabled={updateStatus.isPending}
            >
              Reopen
            </Button>
          )}
        </Box>
      </Box>

      {workOrder.inputRequests.some((r) => r.requestedBy.id === user?.id || r.requestedOf.id === user?.id) && (
        <Box sx={{ mb: 2, display: 'flex', flexDirection: 'column', gap: 1 }}>
          {workOrder.inputRequests
            .filter((r) => r.requestedBy.id === user?.id || r.requestedOf.id === user?.id)
            .map((r) => {
              const iAmRecipient = r.requestedOf.id === user?.id;
              const declined = !!r.declinedAt;
              const answered = !!r.respondedAt;
              const neverAnswered = !declined && !answered;
              // Cancel / Decline only before the first answer; Dismiss archives a resolved one.
              // A recipient whose request was declined no longer has access, so has no button.
              let button: { label: string; onClick: () => void; pending: boolean } | null = null;
              if (neverAnswered) {
                button = iAmRecipient
                  ? { label: 'Decline', onClick: () => { setInputRequestError(null); setDeclineError(null); setDeclineTargetId(r.id); }, pending: false }
                  : { label: 'Cancel request', onClick: () => handleCancelRequest(r.id), pending: cancelInputRequest.isPending };
              } else if (!(iAmRecipient && declined)) {
                button = {
                  label: 'Dismiss',
                  onClick: () => id && dismissInputRequest.mutate({ workOrderId: id, requestId: r.id }),
                  pending: dismissInputRequest.isPending,
                };
              }
              return (
                <Alert
                  key={r.id}
                  severity={declined ? 'warning' : 'info'}
                  action={button && (
                    <Button
                      size="small"
                      color="inherit"
                      disabled={button.pending}
                      onClick={button.onClick}
                      sx={{ whiteSpace: 'nowrap', flexShrink: 0 }}
                    >
                      {button.label}
                    </Button>
                  )}
                >
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
                    <span>
                      Input requested from <strong>{r.requestedOf.displayName ?? r.requestedOf.email}</strong> by{' '}
                      <strong>{r.requestedBy.displayName ?? r.requestedBy.email}</strong>
                    </span>
                    <Chip
                      label={declined ? 'Declined' : answered ? 'Responded' : 'Awaiting response'}
                      size="small"
                      color={declined ? 'error' : answered ? 'success' : 'warning'}
                      variant="outlined"
                    />
                  </Box>
                  {declined && r.declineReason && (
                    <Typography variant="body2" sx={{ mt: 0.5, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
                      Declined: {r.declineReason}
                    </Typography>
                  )}
                </Alert>
              );
            })}
        </Box>
      )}

      {inputRequestError && (
        <Alert severity="error" onClose={() => setInputRequestError(null)} sx={{ mb: 2 }}>
          {inputRequestError}
        </Alert>
      )}

      {/* Decline: a reason is required and the requester can read it */}
      <Dialog
        open={!!declineTargetId}
        onClose={declineInputRequest.isPending ? undefined : closeDeclineDialog}
        fullWidth
        maxWidth="sm"
      >
        <DialogTitle>Decline this request?</DialogTitle>
        <DialogContent>
          <Typography variant="body2" sx={{ mb: 2 }}>
            The person who asked will see your reason, and you will no longer have access to this work order.
          </Typography>
          <TextField
            label="Reason"
            required
            autoFocus
            multiline
            minRows={2}
            fullWidth
            size="small"
            value={declineReason}
            onChange={(e) => setDeclineReason(e.target.value)}
            disabled={declineInputRequest.isPending}
            slotProps={{ htmlInput: { maxLength: 1000 } }}
          />
          {declineError && <Alert severity="error" sx={{ mt: 2 }}>{declineError}</Alert>}
        </DialogContent>
        <DialogActions>
          <Button
            onClick={closeDeclineDialog}
            disabled={declineInputRequest.isPending}
          >
            Cancel
          </Button>
          <Button
            variant="contained"
            color="error"
            onClick={() => void handleConfirmDecline()}
            disabled={!declineReason.trim() || declineInputRequest.isPending}
          >
            Decline
          </Button>
        </DialogActions>
      </Dialog>

      {/* Reopen errors surface here — Update Status errors surface inline in
          the composer below instead, via composerError. */}
      {statusError && activeAction !== 'status' && (
        <Alert severity="error" onClose={() => setStatusError(null)} sx={{ mb: 2 }}>
          {statusError}
        </Alert>
      )}

      {/* Two-column layout */}
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: '2fr 1fr' }, gap: { xs: 2, md: 3 }, alignItems: 'start' }}>
        {/* ── Left: description + comments ─────────────────────────────── */}
        <Box sx={{ minWidth: 0 }}>
          {/* Mobile-only: Description + Details combined into one card above
              Comments & Activity. Desktop keeps the separate Description
              card (below) plus the sidebar Details card in the right column. */}
          <Paper variant="outlined" sx={{ p: 2.5, mb: 3, display: { xs: 'block', md: 'none' } }}>
            <WorkOrderDescriptionSection
              workOrder={workOrder}
              canEdit={canEditDescription}
              isEditing={isEditingDescription}
              onEditStart={() => setIsEditingDescription(true)}
              onSave={async (value) => {
                if (!id) return;
                await updateDescription.mutateAsync({ id, description: value });
                setIsEditingDescription(false);
              }}
              onCancel={() => setIsEditingDescription(false)}
            />

            <Divider sx={{ my: 2 }} />

            <WorkOrderDetailsFields
              workOrder={workOrder}
              canEdit={canEditDetails}
              isEditing={isEditingDetails}
              onEditStart={() => setIsEditingDetails(true)}
              onSave={async (data) => {
                if (!id) return;
                await updateDetails.mutateAsync({ id, data });
                setIsEditingDetails(false);
              }}
              onCancel={() => setIsEditingDetails(false)}
            />
          </Paper>

          {/* Description (desktop only) */}
          <Paper variant="outlined" sx={{ p: 2.5, mb: 3, display: { xs: 'none', md: 'block' } }}>
            <WorkOrderDescriptionSection
              workOrder={workOrder}
              canEdit={canEditDescription}
              isEditing={isEditingDescription}
              onEditStart={() => setIsEditingDescription(true)}
              onSave={async (value) => {
                if (!id) return;
                await updateDescription.mutateAsync({ id, description: value });
                setIsEditingDescription(false);
              }}
              onCancel={() => setIsEditingDescription(false)}
            />
          </Paper>

          {/* Comments */}
          <Paper variant="outlined" sx={{ p: 2.5 }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 2 }}>
              <ChatBubbleOutlineIcon fontSize="small" color="action" />
              <Typography variant="subtitle1" fontWeight={600}>
                Comments & Activity
              </Typography>
              <Chip label={workOrder.comments.length + (workOrder.statusHistory?.length ?? 0) + (workOrder.priorityHistory?.length ?? 0)} size="small" />
            </Box>

            {(() => {
              type ActivityItem =
                | { kind: 'comment';  ts: string; item: WorkOrderComment }
                | { kind: 'status';   ts: string; item: WorkOrderStatusHistoryEntry }
                | { kind: 'priority'; ts: string; item: WorkOrderPriorityHistoryEntry };

              const items: ActivityItem[] = [
                ...workOrder.comments.map((c) => ({ kind: 'comment' as const, ts: c.createdAt, item: c })),
                ...(workOrder.statusHistory ?? []).map((s) => ({ kind: 'status' as const, ts: s.changedAt, item: s })),
                ...(workOrder.priorityHistory ?? []).map((p) => ({ kind: 'priority' as const, ts: p.changedAt, item: p })),
              ].sort((a, b) => new Date(a.ts).getTime() - new Date(b.ts).getTime());

              if (items.length === 0) {
                return (
                  <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
                    No comments yet.
                  </Typography>
                );
              }

              return items.map((entry, idx) => (
                <Box key={entry.kind === 'comment' ? entry.item.id : `${entry.kind}-${entry.item.id}`}>
                  {entry.kind === 'comment' && id
                    ? <CommentCard comment={entry.item} workOrderId={id} currentUserId={user?.id} editLocked={readOnlyForInput} />
                    : entry.kind === 'status' && id
                      ? <StatusHistoryCard entry={entry.item} workOrderId={id} currentUserId={user?.id} editLocked={readOnlyForInput} />
                      : entry.kind === 'priority' && id
                        ? <PriorityHistoryCard entry={entry.item} workOrderId={id} currentUserId={user?.id} editLocked={readOnlyForInput} />
                        : null}
                  {idx < items.length - 1 && <Divider sx={{ my: 1 }} />}
                </Box>
              ));
            })()}

            <Divider sx={{ my: 2 }} />

            {/* Add comment / take action — one shared textarea for everything.
                Selecting an action below swaps the textarea's purpose (notes,
                a message, or nothing at all for Assign) and reveals whatever
                extra field that action needs. */}
            {readOnlyForInput ? (
              // Someone asked the viewer for input and they have not clicked Respond: the whole
              // work order is read-only for them. Respond only UNLOCKS the normal composer below;
              // whichever action they then submit is what answers the request.
              <Alert
                severity="info"
                action={
                  <Button
                    size="small"
                    color="inherit"
                    onClick={handleAcknowledge}
                    disabled={acknowledgeInputRequest.isPending}
                    sx={{ whiteSpace: 'nowrap', flexShrink: 0, fontWeight: 600 }}
                  >
                    Respond
                  </Button>
                }
              >
                <strong>{myRequesterName}</strong> asked for your input. You have read-only access until you respond.
              </Alert>
            ) : (
            <>
            {myPendingRequest && (
              <Alert severity="info" sx={{ mb: 1.5 }}>
                <strong>{myRequesterName}</strong> asked for your input. Post a comment, or take any other action below, to respond.
              </Alert>
            )}
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
              {activeAction !== 'assign' && (
                <TextField
                  label={
                    activeAction === 'status'      ? 'Actions Taken' :
                    activeAction === 'priority'    ? 'Note (optional)' :
                    activeAction === 'requestInput' ? 'Message (optional)' :
                    'Add a comment…'
                  }
                  required={activeAction === 'status'}
                  multiline
                  minRows={3}
                  fullWidth
                  size="small"
                  value={commentBody}
                  onChange={(e) => setCommentBody(e.target.value)}
                  disabled={composerPending}
                  error={activeAction === 'status' && !commentBody.trim()}
                  helperText={
                    activeAction === 'status' && !commentBody.trim()
                      ? 'Actions Taken is required for every status change'
                      : undefined
                  }
                />
              )}

              {/* Plain comment only. With a status / priority / assign / request-input
                  action selected the switch is hidden: that action has its own
                  notification behaviour, which this must not second-guess. */}
              {activeAction === null && (
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                  <FormControlLabel
                    sx={{ mr: 0 }}
                    control={
                      <Switch
                        size="small"
                        checked={notifyOnComment}
                        onChange={(e) => setNotifyOnComment(e.target.checked)}
                        disabled={composerPending}
                      />
                    }
                    label={<Typography variant="body2">Notify</Typography>}
                  />
                  {/* A real button, so the explanation also opens by keyboard focus and by
                      tap (touch screens have no hover). The tooltip supplies the button's
                      accessible name, so it is read out in full by screen readers. */}
                  <Tooltip
                    title="When on, notifies the submitter and anyone currently asked for input about this comment."
                    enterTouchDelay={0}
                    leaveTouchDelay={4000}
                  >
                    <IconButton size="small" sx={{ color: 'text.secondary' }}>
                      <InfoOutlinedIcon fontSize="small" />
                    </IconButton>
                  </Tooltip>
                </Box>
              )}

              {/* Action button row — clicking the active one again returns to
                  plain-comment mode. Same clickable-chip style as the status
                  picker below: active = solid blue, inactive = outlined. */}
              <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>
                <Chip
                  icon={<SwapHorizIcon fontSize="small" />}
                  label="Update Status"
                  size="small"
                  clickable
                  disabled={composerPending}
                  variant={activeAction === 'status' ? 'filled' : 'outlined'}
                  color="primary"
                  aria-pressed={activeAction === 'status'}
                  onClick={() => toggleAction('status')}
                />
                {canChangePriority && (
                  <Chip
                    icon={<PriorityHighIcon fontSize="small" />}
                    label="Change Priority"
                    size="small"
                    clickable
                    disabled={composerPending}
                    variant={activeAction === 'priority' ? 'filled' : 'outlined'}
                    color="primary"
                    aria-pressed={activeAction === 'priority'}
                    onClick={() => toggleAction('priority')}
                  />
                )}
                {canAssign && (
                  <Chip
                    icon={<AssignmentIndIcon fontSize="small" />}
                    label="Assign To"
                    size="small"
                    clickable
                    disabled={composerPending}
                    variant={activeAction === 'assign' ? 'filled' : 'outlined'}
                    color="primary"
                    aria-pressed={activeAction === 'assign'}
                    onClick={() => toggleAction('assign')}
                  />
                )}
                <Chip
                  icon={<HelpOutlineIcon fontSize="small" />}
                  label="Request Input"
                  size="small"
                  clickable
                  disabled={composerPending}
                  variant={activeAction === 'requestInput' ? 'filled' : 'outlined'}
                  color="primary"
                  aria-pressed={activeAction === 'requestInput'}
                  onClick={() => toggleAction('requestInput')}
                />
              </Box>

              {/* Fields specific to the active action */}
              {activeAction === 'status' && (
                <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
                  <Box>
                    <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 0.5 }}>
                      New Status
                    </Typography>
                    <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>
                      {STATUSES.filter((s) =>
                        (ALLOWED_NEXT_STATUSES[workOrder.status] ?? []).includes(s.value)
                      ).map((s) => (
                        <Chip
                          key={s.value}
                          label={s.label}
                          color={newStatus === s.value ? 'primary' : (STATUS_CHIP_COLOR[s.value] ?? 'default')}
                          size="small"
                          clickable
                          variant={newStatus === s.value ? 'filled' : 'outlined'}
                          aria-pressed={newStatus === s.value}
                          onClick={() => setNewStatus(s.value)}
                        />
                      ))}
                    </Box>
                  </Box>
                  {newStatus === 'LONG_TERM' && (
                    <FormControlLabel
                      control={
                        <Switch
                          size="small"
                          checked={notifySubmitter}
                          onChange={(e) => setNotifySubmitter(e.target.checked)}
                        />
                      }
                      label={<Typography variant="body2">Notify the submitter of this status change</Typography>}
                    />
                  )}
                  <Box>
                    {STATUS_KEY_LEGEND.map((entry) => (
                      <Typography key={entry.label} variant="caption" color="text.secondary" display="block">
                        <strong>{entry.label}</strong> — {entry.description}
                      </Typography>
                    ))}
                  </Box>
                </Box>
              )}

              {activeAction === 'priority' && (
                <Box>
                  <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 0.5 }}>
                    New Priority
                  </Typography>
                  <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>
                    {PRIORITIES.map((p) => (
                      <Chip
                        key={p.value}
                        label={p.label}
                        color={newPriority === p.value ? 'primary' : PRIORITY_COLOR[p.value]}
                        size="small"
                        clickable
                        variant={newPriority === p.value ? 'filled' : 'outlined'}
                        aria-pressed={newPriority === p.value}
                        onClick={() => setNewPriority(p.value)}
                      />
                    ))}
                  </Box>
                </Box>
              )}

              {activeAction === 'assign' && (
                <UserSearchAutocomplete
                  value={assignTo}
                  onChange={setAssignTo}
                  label="Assign to staff member"
                  workOrderDepartment={workOrder.department}
                />
              )}

              {activeAction === 'requestInput' && (
                <UserSearchAutocomplete
                  value={requestInputTo}
                  onChange={setRequestInputTo}
                  label="Request input from"
                  staffOnly
                  workOrderDepartment={workOrder.department}
                />
              )}

              {composerError && (
                <Alert severity="error" onClose={clearComposerError}>
                  {composerError}
                </Alert>
              )}

              <Box ref={composerSubmitRef} sx={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 1 }}>
                {activeAction !== null && (
                  <Button size="small" onClick={() => handleActionChange(undefined, null)} disabled={composerPending}>
                    Cancel
                  </Button>
                )}
                <Button
                  variant="contained"
                  size="small"
                  onClick={handleComposerSubmit}
                  disabled={composerDisabled}
                  startIcon={composerPending ? <CircularProgress size={14} /> : undefined}
                >
                  {composerLabel}
                </Button>
              </Box>
            </Box>
            </>
            )}
          </Paper>
        </Box>

        {/* ── Right: work order details sidebar (desktop only — merged into
            the mobile combined card above Comments & Activity instead) ──── */}
        <Box sx={{ minWidth: 0, display: { xs: 'none', md: 'block' } }}>
          <Card variant="outlined">
            <CardContent>
              <WorkOrderDetailsFields
                workOrder={workOrder}
                headingDivider
                canEdit={canEditDetails}
                isEditing={isEditingDetails}
                onEditStart={() => setIsEditingDetails(true)}
                onSave={async (data) => {
                  if (!id) return;
                  await updateDetails.mutateAsync({ id, data });
                  setIsEditingDetails(false);
                }}
                onCancel={() => setIsEditingDetails(false)}
              />
            </CardContent>
          </Card>
        </Box>
      </Box>

    </Box>
  );
}
