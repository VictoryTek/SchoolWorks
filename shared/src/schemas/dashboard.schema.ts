/**
 * Shared Zod schemas and constants for the customizable dashboard (card order + size,
 * saved per user). Used by the backend validators and the frontend layout helpers so
 * both sides agree on the card ids and the allowed sizes.
 */

import { z } from 'zod';

/** Every dashboard card. This order is also the default order for a user with no saved layout. */
export const DASHBOARD_CARD_IDS = [
  'todo',
  'inventory',
  'purchaseOrders',
  'workOrders',
  'users',
  'supervisors',
  'rooms',
  'referenceData',
  'fieldTrips',
] as const;

/** Smallest and largest number of grid columns / rows a card may span. */
export const DASHBOARD_MIN_SPAN = 1;
export const DASHBOARD_MAX_SPAN = 3;

const SpanSchema = z.int().min(DASHBOARD_MIN_SPAN).max(DASHBOARD_MAX_SPAN);

/** One card in a saved layout: which card, how many columns wide (w) and rows tall (h). */
export const DashboardCardLayoutSchema = z.strictObject({
  id: z.enum(DASHBOARD_CARD_IDS),
  w:  SpanSchema,
  h:  SpanSchema,
});

/** The whole layout in display order; it replaces whatever was saved before. */
export const SaveDashboardLayoutSchema = z.strictObject({
  cards: z
    .array(DashboardCardLayoutSchema)
    .min(1, 'At least one card is required')
    .max(DASHBOARD_CARD_IDS.length)
    .refine((cards) => new Set(cards.map((c) => c.id)).size === cards.length, {
      message: 'Each card may appear only once',
    }),
});

export type DashboardCardId = (typeof DASHBOARD_CARD_IDS)[number];
export type DashboardCardLayout = z.infer<typeof DashboardCardLayoutSchema>;
export type SaveDashboardLayoutInput = z.infer<typeof SaveDashboardLayoutSchema>;
