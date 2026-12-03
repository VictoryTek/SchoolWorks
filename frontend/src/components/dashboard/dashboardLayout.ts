/**
 * Pure layout helpers for the dashboard grid (no React, no DOM).
 *
 * A layout is a list of cards in display order, each with a chosen width (w, columns) and
 * height (h, rows). The grid has FIXED-height rows so one card can never stretch the cards
 * beside or below it; content that doesn't fit scrolls inside its card.
 */

import {
  DASHBOARD_CARD_IDS,
  DASHBOARD_MAX_SPAN,
  DASHBOARD_MIN_SPAN,
  type DashboardCardId,
  type DashboardCardLayout,
} from '@mgspe/shared-types';

/** Height of one grid row in px (about the old launcher-card height). Never grows with content. */
export const ROW_HEIGHT = 270;
/** Gap between cards in px (matches the old 24px grid gap). */
export const GRID_GAP = 24;
/** Narrowest a column may get before the grid drops a column. */
export const MIN_COLUMN_WIDTH = 300;

export interface CardSize {
  w: number;
  h: number;
}

const ONE_BY_ONE: CardSize = { w: 1, h: 1 };

/** Size a card starts at for a user with no saved layout. */
export const DEFAULT_CARD_SIZES: Record<DashboardCardId, CardSize> = {
  todo: ONE_BY_ONE,
  inventory: ONE_BY_ONE,
  purchaseOrders: ONE_BY_ONE,
  workOrders: ONE_BY_ONE,
  users: ONE_BY_ONE,
  supervisors: ONE_BY_ONE,
  rooms: ONE_BY_ONE,
  referenceData: ONE_BY_ONE,
  fieldTrips: { w: 1, h: 2 },
};

/** Smallest a card may be made. The Field Trip calendar needs two rows to fit. */
export const MIN_CARD_SIZES: Record<DashboardCardId, CardSize> = {
  todo: ONE_BY_ONE,
  inventory: ONE_BY_ONE,
  purchaseOrders: ONE_BY_ONE,
  workOrders: ONE_BY_ONE,
  users: ONE_BY_ONE,
  supervisors: ONE_BY_ONE,
  rooms: ONE_BY_ONE,
  referenceData: ONE_BY_ONE,
  fieldTrips: { w: 1, h: 2 },
};

/** Keeps a span within [min, DASHBOARD_MAX_SPAN] as a whole number. */
export function clampSpan(n: number, min: number = DASHBOARD_MIN_SPAN): number {
  return Math.min(DASHBOARD_MAX_SPAN, Math.max(min, Math.round(n)));
}

/**
 * Whole rows a card of `px` pixels needs (k rows are k*ROW_HEIGHT + (k-1)*GRID_GAP tall).
 * The -1 absorbs sub-pixel rounding so a card that just fits doesn't claim an extra row.
 */
export function rowsForHeight(px: number): number {
  return clampSpan(Math.ceil((px - 1 + GRID_GAP) / (ROW_HEIGHT + GRID_GAP)));
}

/** How many columns fit a grid `px` pixels wide. At least one. */
export function columnsForWidth(px: number): number {
  return Math.max(1, Math.floor((px + GRID_GAP) / (MIN_COLUMN_WIDTH + GRID_GAP)));
}

/**
 * The layout to show: the saved order and sizes, minus cards this user can't see, with
 * visible cards that were never saved (e.g. newly available) appended in the default order.
 * Sizes are clamped and raised to each card's minimum.
 */
export function resolveLayout(
  saved: readonly DashboardCardLayout[],
  visibleIds: readonly DashboardCardId[],
): DashboardCardLayout[] {
  const visible = new Set(visibleIds);
  const seen = new Set<DashboardCardId>();
  const result: DashboardCardLayout[] = [];

  for (const card of saved) {
    if (!visible.has(card.id) || seen.has(card.id)) continue;
    seen.add(card.id);
    const min = MIN_CARD_SIZES[card.id];
    result.push({ id: card.id, w: clampSpan(card.w, min.w), h: clampSpan(card.h, min.h) });
  }
  for (const id of DASHBOARD_CARD_IDS) {
    if (visible.has(id) && !seen.has(id)) result.push({ id, ...DEFAULT_CARD_SIZES[id] });
  }
  return result;
}

/** Picks `activeId` up and drops it at `overId`'s position; everything between shifts over. */
export function moveCard(
  layout: readonly DashboardCardLayout[],
  activeId: DashboardCardId,
  overId: DashboardCardId,
): DashboardCardLayout[] {
  const from = layout.findIndex((c) => c.id === activeId);
  const to = layout.findIndex((c) => c.id === overId);
  if (from < 0 || to < 0 || from === to) return layout.slice();
  const next = layout.slice();
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved);
  return next;
}

/** Changes one card's size, never below that card's minimum or above the maximum span. */
export function resizeCard(
  layout: readonly DashboardCardLayout[],
  id: DashboardCardId,
  w: number,
  h: number,
): DashboardCardLayout[] {
  const min = MIN_CARD_SIZES[id];
  return layout.map((c) => (c.id === id ? { id, w: clampSpan(w, min.w), h: clampSpan(h, min.h) } : c));
}

/** True when both layouts have the same cards in the same order (sizes ignored). */
export function sameOrder(a: readonly DashboardCardLayout[], b: readonly DashboardCardLayout[]): boolean {
  return a.length === b.length && a.every((c, i) => c.id === b[i].id);
}
