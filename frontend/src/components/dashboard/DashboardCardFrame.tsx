/**
 * DashboardCardFrame — places one card in the grid and gives it its options:
 * a drag handle and a resize button in a small pill inside the card's top-right corner.
 * The pill shows only while hovering the card (or keyboard-focused, or while its resize
 * popover is open). On touch screens, which can't hover, a "..." button in the same corner
 * reveals it. The frame is both draggable and droppable so cards can be reordered live.
 */

import { useCallback, useState, type ReactNode } from 'react';
import { Box, IconButton, Popover, Typography } from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import DragIndicatorIcon from '@mui/icons-material/DragIndicator';
import MoreHorizIcon from '@mui/icons-material/MoreHoriz';
import OpenInFullIcon from '@mui/icons-material/OpenInFull';
import RemoveIcon from '@mui/icons-material/Remove';
import { useDraggable, useDroppable } from '@dnd-kit/core';
import { DASHBOARD_MAX_SPAN, type DashboardCardId } from '@mgspe/shared-types';
import { MIN_CARD_SIZES, type CardSize } from './dashboardLayout';

interface StepperProps {
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (next: number) => void;
}

function Stepper({ label, value, min, max, onChange }: StepperProps) {
  return (
    <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 2 }}>
      <Typography variant="body2" id={`size-${label}`}>{label}</Typography>
      <Box role="group" aria-labelledby={`size-${label}`} sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
        <IconButton size="small" aria-label={`Decrease ${label.toLowerCase()}`} disabled={value <= min} onClick={() => onChange(value - 1)}>
          <RemoveIcon fontSize="small" />
        </IconButton>
        <Typography variant="body2" sx={{ minWidth: 20, textAlign: 'center' }} aria-live="polite">{value}</Typography>
        <IconButton size="small" aria-label={`Increase ${label.toLowerCase()}`} disabled={value >= max} onClick={() => onChange(value + 1)}>
          <AddIcon fontSize="small" />
        </IconButton>
      </Box>
    </Box>
  );
}

interface DashboardCardFrameProps {
  id: DashboardCardId;
  title: string;
  /** The size the user chose (saved). */
  chosen: CardSize;
  /** What is actually shown right now (width clamped to the screen, height may be raised by the To-Do card). */
  shownCols: number;
  shownRows: number;
  onResize: (id: DashboardCardId, w: number, h: number) => void;
  children: ReactNode;
}

export function DashboardCardFrame({ id, title, chosen, shownCols, shownRows, onResize, children }: DashboardCardFrameProps) {
  const { attributes, listeners, setNodeRef: setDragRef, setActivatorNodeRef, isDragging } = useDraggable({ id });
  const { setNodeRef: setDropRef } = useDroppable({ id });
  const [sizeAnchor, setSizeAnchor] = useState<HTMLElement | null>(null);
  const [touchToolsShown, setTouchToolsShown] = useState(false);

  // One stable ref callback: a new function every render would detach and re-attach the
  // node (and re-observe its size) on every render, which happens constantly while dragging.
  const setNodeRef = useCallback(
    (node: HTMLElement | null) => {
      setDragRef(node);
      setDropRef(node);
    },
    [setDragRef, setDropRef],
  );
  const sizeHeadingId = `card-size-heading-${id}`;

  const min = MIN_CARD_SIZES[id];
  const atSmallest = chosen.w <= min.w && chosen.h <= min.h;

  const classes = [
    'dashboard-card-frame',
    isDragging ? 'is-dragging' : '',
    sizeAnchor ? 'tools-open' : '',
    touchToolsShown ? 'tools-shown' : '',
  ].filter(Boolean).join(' ');

  return (
    <div
      ref={setNodeRef}
      className={classes}
      data-flip-id={id}
      style={{ gridColumn: `span ${shownCols}`, gridRow: `span ${shownRows}` }}
    >
      {children}

      <div className="dashboard-card-tools">
        <IconButton
          ref={setActivatorNodeRef}
          size="small"
          aria-label={`Move ${title}`}
          sx={{ touchAction: 'none', cursor: 'grab' }}
          {...attributes}
          {...listeners}
        >
          <DragIndicatorIcon fontSize="small" />
        </IconButton>
        <IconButton
          size="small"
          aria-label={`Resize ${title}`}
          aria-haspopup="dialog"
          aria-expanded={!!sizeAnchor}
          onClick={(e) => setSizeAnchor(e.currentTarget)}
        >
          <OpenInFullIcon fontSize="small" />
        </IconButton>
      </div>

      {/* Touch screens can't hover: this button reveals the pill. Hidden by CSS where hover works. */}
      <IconButton
        className="dashboard-card-more"
        size="small"
        aria-label={`Card options for ${title}`}
        aria-expanded={touchToolsShown}
        onClick={() => setTouchToolsShown((v) => !v)}
      >
        <MoreHorizIcon fontSize="small" />
      </IconButton>

      <Popover
        open={!!sizeAnchor}
        anchorEl={sizeAnchor}
        onClose={() => setSizeAnchor(null)}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
        transformOrigin={{ vertical: 'top', horizontal: 'right' }}
        slotProps={{
          paper: {
            role: 'dialog',
            'aria-labelledby': sizeHeadingId,
            sx: { p: 2, width: 260, maxWidth: 'calc(100vw - 32px)', display: 'flex', flexDirection: 'column', gap: 1 },
          },
        }}
      >
        <Typography variant="subtitle2" component="h4" id={sizeHeadingId}>Card size</Typography>
        <Stepper label="Width" value={chosen.w} min={min.w} max={DASHBOARD_MAX_SPAN} onChange={(w) => onResize(id, w, chosen.h)} />
        <Stepper label="Height" value={chosen.h} min={min.h} max={DASHBOARD_MAX_SPAN} onChange={(h) => onResize(id, chosen.w, h)} />
        {atSmallest && (
          <Typography variant="caption" color="text.secondary">Smallest size for this card</Typography>
        )}
        {shownCols < chosen.w && (
          <Typography variant="caption" color="text.secondary">
            Shown {shownCols} wide on this screen; your chosen width comes back on a wider one.
          </Typography>
        )}
        {shownRows > chosen.h && (
          <Typography variant="caption" color="text.secondary">
            Shown taller than chosen so its whole list fits.
          </Typography>
        )}
      </Popover>
    </div>
  );
}
