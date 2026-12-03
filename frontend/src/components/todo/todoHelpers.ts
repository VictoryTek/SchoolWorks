/**
 * Shared helpers for the To-Do card, dialog and "Add to To-Do" button.
 */

import type { ChipProps } from '@mui/material';
import type { TodoColor, TodoLinkType, TodoPriority } from '@mgspe/shared-types';

// ── Colors ──────────────────────────────────────────────────────────────────

/**
 * The user's own label color. The server stores the KEY only; the hex lives here so the
 * theme stays in the UI. One mid-tone per key reads on both the light and dark surface.
 * Color is never the only signal (the title, priority text and due chip carry meaning).
 */
export const TODO_COLOR_HEX: Record<TodoColor, string> = {
  red:    '#e53935',
  orange: '#fb8c00',
  amber:  '#fbc02d',
  green:  '#43a047',
  teal:   '#00897b',
  blue:   '#1e88e5',
  purple: '#8e24aa',
  pink:   '#d81b60',
  gray:   '#757575',
};

// ── Priority ────────────────────────────────────────────────────────────────

export const TODO_PRIORITY_LABELS: Record<TodoPriority, string> = {
  LOW: 'Low', MEDIUM: 'Medium', HIGH: 'High', URGENT: 'Urgent',
};

/** Reuses the app's existing priority theme tokens (same colors as work order priority). */
export const TODO_PRIORITY_CHIP_COLOR: Record<TodoPriority, ChipProps['color']> = {
  LOW:    'priorityLow',
  MEDIUM: 'priorityMedium',
  HIGH:   'priorityHigh',
  URGENT: 'priorityUrgent',
};

// ── Linked records ──────────────────────────────────────────────────────────

export const TODO_LINK_LABELS: Record<TodoLinkType, string> = {
  WORK_ORDER:             'work order',
  PURCHASE_ORDER:         'purchase order',
  FIELD_TRIP:             'field trip',
  TRANSPORTATION_REQUEST: 'transportation request',
  INCIDENT:               'incident',
};

export function todoLinkPath(type: TodoLinkType, id: string): string {
  switch (type) {
    case 'WORK_ORDER':             return `/work-orders/${id}`;
    case 'PURCHASE_ORDER':         return `/purchase-orders/${id}`;
    case 'FIELD_TRIP':             return `/field-trips/${id}`;
    case 'TRANSPORTATION_REQUEST': return `/transportation-requests/${id}`;
    case 'INCIDENT':               return `/incidents/${id}`;
  }
}

// ── Dates (calendar dates in the browser's local time) ───────────────────────

const pad = (n: number) => String(n).padStart(2, '0');

/** Local calendar date as YYYY-MM-DD, `days` from today. */
export function localDate(days = 0): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** "Today", "Tomorrow", "Mon, Jun 15" or "Jun 15, 2027" for a YYYY-MM-DD due date. */
export function formatDueDate(due: string): string {
  if (due === localDate(0)) return 'Today';
  if (due === localDate(1)) return 'Tomorrow';
  const [y, m, d] = due.split('-').map(Number);
  const date = new Date(y, m - 1, d);
  const sameYear = y === new Date().getFullYear();
  return date.toLocaleDateString('en-US', sameYear
    ? { weekday: 'short', month: 'short', day: 'numeric' }
    : { month: 'short', day: 'numeric', year: 'numeric' });
}

export function dueState(due: string | null): 'overdue' | 'today' | 'later' | 'none' {
  if (!due) return 'none';
  const today = localDate(0);
  if (due < today) return 'overdue';
  return due === today ? 'today' : 'later';
}

// ── Snooze presets (all return an ISO instant) ──────────────────────────────

export const snoozeInHours = (hours: number): string =>
  new Date(Date.now() + hours * 3600_000).toISOString();

/** 8:00 AM local on the next calendar day. */
export function snoozeTomorrowMorning(): string {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  d.setHours(8, 0, 0, 0);
  return d.toISOString();
}

/** 8:00 AM local on the next Monday (a week from now if today is Monday). */
export function snoozeNextMonday(): string {
  const d = new Date();
  const daysAhead = ((8 - d.getDay()) % 7) || 7;
  d.setDate(d.getDate() + daysAhead);
  d.setHours(8, 0, 0, 0);
  return d.toISOString();
}

/** "Mon, Jun 15, 8:00 AM" for an ISO instant. */
export function formatSnoozeTime(iso: string): string {
  return new Date(iso).toLocaleString('en-US', {
    weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
  });
}

/** Value for <input type="datetime-local"> (local time, minute precision), `hoursAhead` from now. */
export function toDateTimeLocalValue(hoursAhead = 1): string {
  const d = new Date(Date.now() + hoursAhead * 3600_000);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
