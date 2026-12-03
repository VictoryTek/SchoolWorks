/**
 * DashboardGrid — the dashboard's cards in a fixed-row-height CSS grid.
 *
 * Each user's order and sizes come from the server (resolveLayout fills in defaults and
 * drops cards the user can't see). Dragging reorders live (a draft layout) and is saved on
 * drop; resizing saves at once. Width is clamped to the columns that fit the screen at
 * render time (the chosen size is kept and comes back on a wider screen). Rows are a fixed
 * height, so one card can never stretch the cards beside or below it.
 */

import { useCallback, useMemo, useRef, useState } from 'react';
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  MeasuringStrategy,
  PointerSensor,
  pointerWithin,
  rectIntersection,
  useSensor,
  useSensors,
  type Announcements,
  type CollisionDetection,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
  type UniqueIdentifier,
} from '@dnd-kit/core';
import { Alert, Skeleton, Snackbar } from '@mui/material';
import { DASHBOARD_CARD_IDS, type DashboardCardId, type DashboardCardLayout } from '@mgspe/shared-types';
import { DashboardFieldTripCalendar } from '@/components/DashboardFieldTripCalendar';
import { TodoCard } from '@/components/todo/TodoCard';
import { useAuthStore, selectCanUseTodo, selectIsAdmin } from '@/store/authStore';
import { useDashboardLayout, useDashboardSummary } from '@/hooks/queries/useDashboard';
import { useSaveDashboardLayout } from '@/hooks/mutations/useDashboardMutations';
import { DashboardCardFrame } from './DashboardCardFrame';
import { MODULE_CARDS, type ModuleCardId } from './dashboardCards';
import { moveCard, resizeCard, resolveLayout, sameOrder } from './dashboardLayout';
import { ModuleCard } from './ModuleCard';
import { useFlipAnimation } from './useFlipAnimation';
import { useGridColumns } from './useGridColumns';

const SKELETON_COUNT = 3;

function cardTitle(id: UniqueIdentifier): string {
  if (id === 'todo') return 'To-Do';
  if (id === 'fieldTrips') return 'Field Trip Availability';
  return MODULE_CARDS[id as ModuleCardId]?.title ?? String(id);
}

/** Keyboard drags have no pointer, so fall back to rectangle overlap when the pointer isn't over a card. */
const collisionDetection: CollisionDetection = (args) => {
  const underPointer = pointerWithin(args);
  return underPointer.length > 0 ? underPointer : rectIntersection(args);
};

const announcements: Announcements = {
  onDragStart: ({ active }) => `Picked up ${cardTitle(active.id)}.`,
  onDragOver: ({ active, over }) =>
    over ? `${cardTitle(active.id)} moved over ${cardTitle(over.id)}.` : `${cardTitle(active.id)} is not over a card.`,
  onDragEnd: ({ active, over }) =>
    over ? `${cardTitle(active.id)} was dropped on ${cardTitle(over.id)}.` : `${cardTitle(active.id)} was dropped.`,
  onDragCancel: ({ active }) => `Moving ${cardTitle(active.id)} was cancelled.`,
};

export function DashboardGrid() {
  const isAdmin = useAuthStore(selectIsAdmin);
  const canUseTodo = useAuthStore(selectCanUseTodo);
  const permLevels = useAuthStore((s) => s.user?.permLevels);

  const layoutQuery = useDashboardLayout();
  const summaryQuery = useDashboardSummary();
  const saveLayout = useSaveDashboardLayout();
  const { ref: gridRef, element: gridElement, measured, cols } = useGridColumns();

  // Which cards this user can see (the same gates the old static dashboard used).
  const visibleIds = useMemo<DashboardCardId[]>(() => {
    const hasTechAccess = isAdmin || (permLevels?.TECHNOLOGY ?? 0) >= 2;
    const isStaff = isAdmin || (permLevels?.REQUISITIONS ?? 0) >= 2;
    return DASHBOARD_CARD_IDS.filter((id) => {
      switch (id) {
        case 'todo': return canUseTodo;
        case 'inventory': return hasTechAccess;
        case 'purchaseOrders':
        case 'fieldTrips': return isStaff;
        case 'workOrders': return true;
        default: return isAdmin; // users, supervisors, rooms, referenceData
      }
    });
  }, [isAdmin, canUseTodo, permLevels]);

  const savedCards = layoutQuery.data?.cards;
  const layout = useMemo(() => resolveLayout(savedCards ?? [], visibleIds), [savedCards, visibleIds]);

  // While a card is being dragged (and until its save settles) show the draft order.
  const [draft, setDraft] = useState<DashboardCardLayout[] | null>(null);
  const draftRef = useRef<DashboardCardLayout[] | null>(null);
  const draggingRef = useRef(false);
  const [activeId, setActiveId] = useState<DashboardCardId | null>(null);
  const [ghostSize, setGhostSize] = useState<{ width: number; height: number } | null>(null);
  const showDraft = useCallback((next: DashboardCardLayout[] | null) => {
    draftRef.current = next;
    setDraft(next);
  }, []);

  // The To-Do card reports how many whole rows its list needs; it grows only in whole rows.
  const [todoRows, setTodoRows] = useState(1);

  const shown = draft ?? layout;
  const cards = shown.map((card) => ({
    ...card,
    shownCols: Math.min(card.w, cols),
    shownRows: card.id === 'todo' ? Math.min(3, Math.max(card.h, todoRows)) : card.h,
  }));

  useFlipAnimation(measured ? gridElement : null, `${cols}|${cards.map((c) => `${c.id}:${c.shownCols}x${c.shownRows}`).join(',')}`);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor),
  );

  const handleDragStart = (event: DragStartEvent) => {
    draggingRef.current = true;
    setActiveId(event.active.id as DashboardCardId);
    const rect = event.active.rect.current.initial;
    if (rect) setGhostSize({ width: rect.width, height: rect.height });
    showDraft(layout);
  };

  const handleDragOver = ({ active, over }: DragOverEvent) => {
    if (!over || active.id === over.id) return;
    const base = draftRef.current ?? layout;
    const next = moveCard(base, active.id as DashboardCardId, over.id as DashboardCardId);
    if (!sameOrder(base, next)) showDraft(next);
  };

  const finishDrag = () => {
    draggingRef.current = false;
    setActiveId(null);
    setGhostSize(null);
  };

  const handleDragEnd = (_event: DragEndEvent) => {
    finishDrag();
    const final = draftRef.current ?? layout;
    if (sameOrder(final, layout)) {
      showDraft(null);
      return;
    }
    // Keep showing the dropped order until the save settles so the card doesn't flick back.
    saveLayout.mutate(final, {
      onSettled: () => { if (!draggingRef.current) showDraft(null); },
    });
  };

  const handleDragCancel = () => {
    finishDrag();
    showDraft(null);
  };

  const handleResize = (id: DashboardCardId, w: number, h: number) => {
    saveLayout.mutate(resizeCard(layout, id, w, h));
    showDraft(null);
  };

  const renderCard = (id: DashboardCardId, shownCols: number, shownRows: number) => {
    if (id === 'todo') return <TodoCard onNeededRows={setTodoRows} />;
    if (id === 'fieldTrips') return <DashboardFieldTripCalendar />;
    return (
      <ModuleCard
        config={MODULE_CARDS[id]}
        summary={summaryQuery.data}
        loading={summaryQuery.isLoading}
        cols={shownCols}
        rows={shownRows}
      />
    );
  };

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={collisionDetection}
      measuring={{ droppable: { strategy: MeasuringStrategy.Always } }}
      accessibility={{
        announcements,
        screenReaderInstructions: {
          draggable:
            'To pick up a card, press space or enter on its move button. Use the arrow keys to move it, space or enter to drop it, and escape to cancel.',
        },
      }}
      onDragStart={handleDragStart}
      onDragOver={handleDragOver}
      onDragEnd={handleDragEnd}
      onDragCancel={handleDragCancel}
    >
      {/* Always rendered, with skeletons inside while loading: the column count is measured from this element. */}
      <div ref={gridRef} className="dashboard-grid" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
        {layoutQuery.isLoading
          ? Array.from({ length: SKELETON_COUNT }, (_, i) => (
              <Skeleton key={i} variant="rounded" animation="wave" sx={{ height: '100%', borderRadius: 3 }} />
            ))
          : cards.map((card) => (
              <DashboardCardFrame
                key={card.id}
                id={card.id}
                title={cardTitle(card.id)}
                chosen={{ w: card.w, h: card.h }}
                shownCols={card.shownCols}
                shownRows={card.shownRows}
                onResize={handleResize}
              >
                {renderCard(card.id, card.shownCols, card.shownRows)}
              </DashboardCardFrame>
            ))}
      </div>

      <DragOverlay>
        {activeId && (
          <div className="dashboard-drag-ghost" style={ghostSize ?? undefined}>
            {cardTitle(activeId)}
          </div>
        )}
      </DragOverlay>

      {/* A failed save puts the card back (rollback); say so instead of failing silently */}
      <Snackbar
        open={saveLayout.isError}
        autoHideDuration={6000}
        onClose={(_event, reason) => {
          // A click elsewhere (e.g. the next resize click) must not reset a save that is in flight.
          if (reason !== 'clickaway' && !saveLayout.isPending) saveLayout.reset();
        }}
      >
        <Alert severity="error" onClose={() => { if (!saveLayout.isPending) saveLayout.reset(); }} sx={{ width: '100%' }}>
          Couldn&apos;t save your dashboard layout, so it was put back the way it was. Please try again.
        </Alert>
      </Snackbar>
    </DndContext>
  );
}
