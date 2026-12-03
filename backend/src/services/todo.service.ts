/**
 * Personal To-Do list service.
 *
 * Every function takes the owner's userId, which the controller reads ONLY from the
 * authenticated token. Every query is scoped by it, and another user's item is
 * reported as "not found" (never "forbidden"), so ids reveal nothing.
 *
 * Linked items store a record type + id + a label snapshot. The service never returns
 * record content: it only batch-reads each linked record's STATUS (one query per
 * record type) to flag it open / closed / missing.
 */

import type { TodoItem } from '@prisma/client';
import { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { loggers } from '../lib/logger';
import { AppError, NotFoundError } from '../utils/errors';
import { hasTodoAccess } from '../utils/groupAuth';
import { sendTodoDigestEmail } from './email.service';
import {
  TODO_MAX_OPEN_ITEMS,
  type CreateTodoInput,
  type UpdateTodoInput,
  type TodoItemDto,
  type TodoLinkState,
  type TodoLinkType,
  type TodoPriority,
  type TodoSummaryDto,
  type TodoView,
} from '@mgspe/shared-types';

const log = loggers.todo;

const TIMEZONE = process.env.TZ || 'America/Chicago';
const DONE_VIEW_LIMIT = 100;
/** Completed items are purged by the reminder job after this long. */
const COMPLETED_RETENTION_DAYS = 30;
/** An item is not put into another digest within this window. */
const REMINDER_COOLDOWN_HOURS = 20;

// ---------------------------------------------------------------------------
// Dates
// ---------------------------------------------------------------------------

/** Today's calendar date (YYYY-MM-DD) in the app timezone. */
export function todayInAppTz(now: Date = new Date()): string {
  // en-CA formats as YYYY-MM-DD
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: TIMEZONE, year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(now);
}

/** A DATE column value is a JS Date at UTC midnight; read it back with UTC getters. */
const dateToString = (d: Date | null): string | null => (d ? d.toISOString().slice(0, 10) : null);
const stringToDate = (s: string): Date => new Date(`${s}T00:00:00.000Z`);

// ---------------------------------------------------------------------------
// Linked-record state
// ---------------------------------------------------------------------------

/**
 * Whether a linked record has reached a terminal state. Matches what each module
 * already treats as finished.
 */
export function isLinkedRecordTerminal(
  type: TodoLinkType,
  record: { status: string; workflowStep?: string | null },
): boolean {
  switch (type) {
    case 'WORK_ORDER':             return record.status === 'CLOSED';
    case 'PURCHASE_ORDER':         return record.status === 'po_issued' || record.status === 'denied';
    case 'FIELD_TRIP':             return record.status === 'APPROVED' || record.status === 'DENIED';
    case 'TRANSPORTATION_REQUEST': return record.status === 'APPROVED' || record.status === 'DENIED';
    case 'INCIDENT':
      return record.workflowStep === 'CLOSED' || record.status === 'resolved' || record.status === 'waived';
  }
}

/** One status query per linked record TYPE (not per item). Key: `${type}:${id}`. */
async function loadLinkStates(
  items: Array<{ linkType: TodoLinkType | null; linkId: string | null }>,
): Promise<Map<string, TodoLinkState>> {
  const idsByType = new Map<TodoLinkType, Set<string>>();
  for (const item of items) {
    if (!item.linkType || !item.linkId) continue;
    if (!idsByType.has(item.linkType)) idsByType.set(item.linkType, new Set());
    idsByType.get(item.linkType)!.add(item.linkId);
  }

  const states = new Map<string, TodoLinkState>();
  const record = (type: TodoLinkType, ids: string[], rows: Array<{ id: string; status: string; workflowStep?: string | null }>) => {
    const found = new Map(rows.map((r) => [r.id, r]));
    for (const id of ids) {
      const row = found.get(id);
      states.set(`${type}:${id}`, !row ? 'missing' : isLinkedRecordTerminal(type, row) ? 'closed' : 'open');
    }
  };

  await Promise.all([...idsByType.entries()].map(async ([type, idSet]) => {
    const ids = [...idSet];
    const where = { id: { in: ids } };
    switch (type) {
      case 'WORK_ORDER':
        return record(type, ids, await prisma.ticket.findMany({ where, select: { id: true, status: true } }));
      case 'PURCHASE_ORDER':
        return record(type, ids, await prisma.purchase_orders.findMany({ where, select: { id: true, status: true } }));
      case 'FIELD_TRIP':
        return record(type, ids, await prisma.fieldTripRequest.findMany({ where, select: { id: true, status: true } }));
      case 'TRANSPORTATION_REQUEST':
        return record(type, ids, await prisma.transportationRequest.findMany({ where, select: { id: true, status: true } }));
      case 'INCIDENT':
        return record(type, ids, await prisma.damageIncident.findMany({ where, select: { id: true, status: true, workflowStep: true } }));
    }
  }));

  return states;
}

// ---------------------------------------------------------------------------
// Mapping and sorting
// ---------------------------------------------------------------------------

function toDto(item: TodoItem, linkStates: Map<string, TodoLinkState>): TodoItemDto {
  return {
    id:           item.id,
    title:        item.title,
    notes:        item.notes,
    priority:     item.priority,
    color:        item.color as TodoItemDto['color'],
    isPinned:     item.isPinned,
    dueDate:      dateToString(item.dueDate),
    snoozedUntil: item.snoozedUntil ? item.snoozedUntil.toISOString() : null,
    completedAt:  item.completedAt ? item.completedAt.toISOString() : null,
    linkType:     item.linkType,
    linkId:       item.linkId,
    linkLabel:    item.linkLabel,
    linkState:    item.linkType && item.linkId ? (linkStates.get(`${item.linkType}:${item.linkId}`) ?? 'missing') : null,
    createdAt:    item.createdAt.toISOString(),
    updatedAt:    item.updatedAt.toISOString(),
  };
}

async function toDtos(items: TodoItem[]): Promise<TodoItemDto[]> {
  const linkStates = await loadLinkStates(items);
  return items.map((item) => toDto(item, linkStates));
}

const PRIORITY_RANK: Record<TodoPriority, number> = { URGENT: 0, HIGH: 1, MEDIUM: 2, LOW: 3 };

interface SortRow {
  isPinned: boolean;
  priority: TodoPriority;
  /** YYYY-MM-DD */
  dueDate: string | null;
  createdAt: Date;
}

/**
 * Open-list order: pinned first, then overdue, then priority (Urgent first), then the
 * earliest due date (undated last), then newest created.
 */
export function compareOpen(a: SortRow, b: SortRow, today: string): number {
  if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1;

  const aOverdue = a.dueDate !== null && a.dueDate < today;
  const bOverdue = b.dueDate !== null && b.dueDate < today;
  if (aOverdue !== bOverdue) return aOverdue ? -1 : 1;

  const byPriority = PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
  if (byPriority !== 0) return byPriority;

  if (a.dueDate !== b.dueDate) {
    if (a.dueDate === null) return 1;
    if (b.dueDate === null) return -1;
    return a.dueDate < b.dueDate ? -1 : 1;
  }

  return b.createdAt.getTime() - a.createdAt.getTime();
}

// ---------------------------------------------------------------------------
// Queries
// ---------------------------------------------------------------------------

export async function listTodos(userId: string, view: TodoView): Promise<TodoItemDto[]> {
  const now = new Date();

  if (view === 'done') {
    const items = await prisma.todoItem.findMany({
      where:   { userId, completedAt: { not: null } },
      orderBy: { completedAt: 'desc' },
      take:    DONE_VIEW_LIMIT,
    });
    return toDtos(items);
  }

  if (view === 'snoozed') {
    const items = await prisma.todoItem.findMany({
      where:   { userId, completedAt: null, snoozedUntil: { gt: now } },
      orderBy: { snoozedUntil: 'asc' },
    });
    return toDtos(items);
  }

  // Open = not completed and not snoozed into the future. A snooze that has passed simply
  // stops matching the filter, so the item reappears on its own (no job involved).
  const items = await prisma.todoItem.findMany({
    where: {
      userId,
      completedAt: null,
      OR: [{ snoozedUntil: null }, { snoozedUntil: { lte: now } }],
    },
  });
  const today = todayInAppTz(now);
  items.sort((a, b) =>
    compareOpen(
      { isPinned: a.isPinned, priority: a.priority, dueDate: dateToString(a.dueDate), createdAt: a.createdAt },
      { isPinned: b.isPinned, priority: b.priority, dueDate: dateToString(b.dueDate), createdAt: b.createdAt },
      today,
    ),
  );
  return toDtos(items);
}

export async function getTodoSummary(userId: string): Promise<TodoSummaryDto> {
  const now = new Date();
  const today = stringToDate(todayInAppTz(now));
  const openWhere: Prisma.TodoItemWhereInput = {
    userId,
    completedAt: null,
    OR: [{ snoozedUntil: null }, { snoozedUntil: { lte: now } }],
  };

  const [open, overdue, dueToday, snoozed] = await Promise.all([
    prisma.todoItem.count({ where: openWhere }),
    prisma.todoItem.count({ where: { ...openWhere, dueDate: { lt: today } } }),
    prisma.todoItem.count({ where: { ...openWhere, dueDate: today } }),
    prisma.todoItem.count({ where: { userId, completedAt: null, snoozedUntil: { gt: now } } }),
  ]);
  return { open, overdue, dueToday, snoozed };
}

// ---------------------------------------------------------------------------
// Writes
// ---------------------------------------------------------------------------

const limitReached = () =>
  new AppError(
    `You already have ${TODO_MAX_OPEN_ITEMS} open to-dos. Complete or delete some first.`,
    409,
    'TODO_LIMIT_REACHED',
  );

async function assertUnderOpenLimit(userId: string): Promise<void> {
  const open = await prisma.todoItem.count({ where: { userId, completedAt: null } });
  if (open >= TODO_MAX_OPEN_ITEMS) throw limitReached();
}

/**
 * Creating from a record that already has an OPEN (not completed, snoozed or not) item
 * for this user returns that item (created: false) instead of a duplicate. Once it is
 * completed a new one can be created. (Check-then-create: a double-click race can make a
 * harmless duplicate; a partial unique index is not expressible in Prisma.)
 */
export async function createTodo(
  userId: string,
  input: CreateTodoInput,
): Promise<{ item: TodoItemDto; created: boolean }> {
  if (input.linkType && input.linkId) {
    const existing = await prisma.todoItem.findFirst({
      where: { userId, linkType: input.linkType, linkId: input.linkId, completedAt: null },
    });
    if (existing) return { item: (await toDtos([existing]))[0], created: false };
  }

  await assertUnderOpenLimit(userId);

  const created = await prisma.todoItem.create({
    data: {
      userId,
      title:        input.title,
      notes:        input.notes ?? null,
      priority:     input.priority ?? 'MEDIUM',
      color:        input.color ?? null,
      isPinned:     input.isPinned ?? false,
      dueDate:      input.dueDate ? stringToDate(input.dueDate) : null,
      snoozedUntil: input.snoozedUntil ? new Date(input.snoozedUntil) : null,
      linkType:     input.linkType ?? null,
      linkId:       input.linkId ?? null,
      linkLabel:    input.linkLabel ?? null,
    },
  });
  log.info('To-do created', { userId, todoId: created.id, linked: !!created.linkType });
  return { item: (await toDtos([created]))[0], created: true };
}

export async function updateTodo(userId: string, id: string, input: UpdateTodoInput): Promise<TodoItemDto> {
  const existing = await prisma.todoItem.findFirst({ where: { id, userId } });
  if (!existing) throw new NotFoundError('To-do', id);

  const data: Prisma.TodoItemUpdateInput = {};
  if (input.title !== undefined)    data.title = input.title;
  if (input.notes !== undefined)    data.notes = input.notes;
  if (input.priority !== undefined) data.priority = input.priority;
  if (input.color !== undefined)    data.color = input.color;
  if (input.isPinned !== undefined) data.isPinned = input.isPinned;

  // The reminder is re-armed ONLY when a date really changes. The edit dialog resends
  // dueDate on every save, so an unrelated edit must not make a reminded item eligible again.
  let rearm = false;

  if (input.dueDate !== undefined) {
    const next = input.dueDate;
    if (next !== dateToString(existing.dueDate)) rearm = true;
    data.dueDate = next ? stringToDate(next) : null;
  }
  if (input.snoozedUntil !== undefined) {
    const next = input.snoozedUntil ? new Date(input.snoozedUntil) : null;
    if ((next?.getTime() ?? null) !== (existing.snoozedUntil?.getTime() ?? null)) rearm = true;
    data.snoozedUntil = next;
  }
  if (rearm) data.remindedAt = null;

  if (input.completed === true && !existing.completedAt) {
    data.completedAt = new Date();
  } else if (input.completed === false && existing.completedAt) {
    await assertUnderOpenLimit(userId); // un-completing re-opens an item, so the cap applies here too
    data.completedAt = null;
  }

  const updated = await prisma.todoItem.update({ where: { id }, data });
  return (await toDtos([updated]))[0];
}

export async function deleteTodo(userId: string, id: string): Promise<void> {
  const { count } = await prisma.todoItem.deleteMany({ where: { id, userId } });
  if (count === 0) throw new NotFoundError('To-do', id);
}

export async function clearCompleted(userId: string): Promise<{ deleted: number }> {
  const { count } = await prisma.todoItem.deleteMany({ where: { userId, completedAt: { not: null } } });
  return { deleted: count };
}

// ---------------------------------------------------------------------------
// Reminders (scheduler job 'todo-reminders')
// ---------------------------------------------------------------------------

export interface ReminderTarget {
  userId: string;
  email: string;
  displayName: string;
  items: TodoItem[];
}

/**
 * Who gets a digest and which items go in it. Separate from sending so it is testable.
 *
 * An item is included when it is open, owned by an active user who may still use the
 * To-Do list, NOT currently snoozed, and either
 *   - due today or overdue and not already included within the last ~20 hours, or
 *   - its snooze has ended and it has not been reminded since (no time window, so a snooze
 *     that ends over a weekend is still picked up on Monday).
 */
export async function collectReminderTargets(now: Date = new Date()): Promise<ReminderTarget[]> {
  const today = stringToDate(todayInAppTz(now));
  const cooldownCutoff = new Date(now.getTime() - REMINDER_COOLDOWN_HOURS * 60 * 60 * 1000);

  const items = await prisma.todoItem.findMany({
    where: {
      completedAt: null,
      user: { isActive: true },
      AND: [
        { OR: [{ snoozedUntil: null }, { snoozedUntil: { lte: now } }] },
        {
          OR: [
            { dueDate: { lte: today }, OR: [{ remindedAt: null }, { remindedAt: { lt: cooldownCutoff } }] },
            { snoozedUntil: { lte: now }, remindedAt: null },
          ],
        },
      ],
    },
    include: { user: { select: { id: true, email: true, displayName: true, firstName: true, role: true, cachedGroups: true } } },
    orderBy: [{ dueDate: 'asc' }, { createdAt: 'asc' }],
  });

  const byUser = new Map<string, ReminderTarget>();
  for (const { user, ...item } of items) {
    // Someone who is no longer an admin / Tech Assistant keeps their items but gets no digest.
    if (!hasTodoAccess(user.role === 'ADMIN' ? ['ADMIN'] : [], user.cachedGroups ?? [])) continue;
    if (!user.email) continue;
    if (!byUser.has(user.id)) {
      byUser.set(user.id, {
        userId: user.id,
        email: user.email,
        displayName: user.displayName ?? user.firstName ?? user.email,
        items: [],
      });
    }
    byUser.get(user.id)!.items.push(item as TodoItem);
  }
  return [...byUser.values()];
}

/** Scheduler entry point. One digest per user; also purges old completed items. */
export async function runTodoReminderJob(now: Date = new Date()): Promise<Record<string, unknown>> {
  const targets = await collectReminderTargets(now);
  const today = todayInAppTz(now);
  let itemsReminded = 0;

  for (const target of targets) {
    await sendTodoDigestEmail(target.email, target.displayName, target.items.map((item) => {
      const dueDate = dateToString(item.dueDate);
      return {
        title:     item.title,
        dueDate,
        overdue:   dueDate !== null && dueDate < today,
        priority:  item.priority,
        linkLabel: item.linkLabel,
      };
    }));

    // Mark everything included so it is not sent again, and clear an elapsed snooze so it
    // can never match the "snooze ended" rule a second time.
    await prisma.todoItem.updateMany({
      where: { id: { in: target.items.map((i) => i.id) } },
      data:  { remindedAt: now, snoozedUntil: null },
    });
    itemsReminded += target.items.length;
  }

  const retentionCutoff = new Date(now.getTime() - COMPLETED_RETENTION_DAYS * 24 * 60 * 60 * 1000);
  const { count: purged } = await prisma.todoItem.deleteMany({
    where: { completedAt: { lt: retentionCutoff } },
  });

  log.info('To-do reminder job finished', { users: targets.length, items: itemsReminded, purged });
  return { users: targets.length, items: itemsReminded, purged };
}
