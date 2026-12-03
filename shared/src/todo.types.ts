/**
 * Shared types for the personal To-Do list. The API returns these shapes.
 */

import type { TODO_PRIORITIES, TODO_COLORS, TODO_LINK_TYPES, TODO_VIEWS } from './schemas/todo.schema';

export type TodoPriority = (typeof TODO_PRIORITIES)[number];
export type TodoColor    = (typeof TODO_COLORS)[number];
export type TodoLinkType = (typeof TODO_LINK_TYPES)[number];
export type TodoView     = (typeof TODO_VIEWS)[number];

/**
 * State of the record a to-do points at. Only the record's STATUS is read, never its content:
 * 'open' = still in progress, 'closed' = reached a terminal state (the user decides whether to
 * mark the to-do done; nothing auto-completes), 'missing' = the record was deleted.
 */
export type TodoLinkState = 'open' | 'closed' | 'missing';

export interface TodoItemDto {
  id: string;
  title: string;
  notes: string | null;
  priority: TodoPriority;
  color: TodoColor | null;
  isPinned: boolean;
  /** Calendar date, YYYY-MM-DD */
  dueDate: string | null;
  /** ISO instant */
  snoozedUntil: string | null;
  completedAt: string | null;
  linkType: TodoLinkType | null;
  linkId: string | null;
  linkLabel: string | null;
  /** null when the item is not linked to a record */
  linkState: TodoLinkState | null;
  createdAt: string;
  updatedAt: string;
}

export interface TodoSummaryDto {
  /** Open and not snoozed */
  open: number;
  /** Open, not snoozed, due before today */
  overdue: number;
  /** Open, not snoozed, due today */
  dueToday: number;
  /** Not completed, snoozed into the future */
  snoozed: number;
}
