/**
 * Shared Zod schemas and constants for the personal To-Do list (dashboard card).
 *
 * Used by the backend validators and the frontend dialog so both sides share one
 * set of rules. Bodies are strict: unknown keys are rejected.
 */

import { z } from 'zod';

export const TODO_PRIORITIES = ['LOW', 'MEDIUM', 'HIGH', 'URGENT'] as const;

/** Palette KEYS. The UI maps a key to a hex per theme; a hex is never stored. */
export const TODO_COLORS = ['red', 'orange', 'amber', 'green', 'teal', 'blue', 'purple', 'pink', 'gray'] as const;

export const TODO_LINK_TYPES = ['WORK_ORDER', 'PURCHASE_ORDER', 'FIELD_TRIP', 'TRANSPORTATION_REQUEST', 'INCIDENT'] as const;

export const TODO_VIEWS = ['open', 'snoozed', 'done'] as const;

/** Most open (not completed) items one person may have. */
export const TODO_MAX_OPEN_ITEMS = 200;

const TitleSchema = z.string().trim().min(1, 'Title is required').max(200, 'Title must be 200 characters or less');
const NotesSchema = z.string().max(2000, 'Notes must be 2000 characters or less');

// Created once and never .extend()ed: Zod 4 throws when extending a schema that has refinements.
export const CreateTodoSchema = z
  .strictObject({
    title:        TitleSchema,
    notes:        NotesSchema.nullable().optional(),
    priority:     z.enum(TODO_PRIORITIES).optional(),
    color:        z.enum(TODO_COLORS).nullable().optional(),
    isPinned:     z.boolean().optional(),
    // Calendar date, YYYY-MM-DD
    dueDate:      z.iso.date().nullable().optional(),
    // UTC instant (the client sends toISOString(); offsets are not accepted)
    snoozedUntil: z.iso.datetime().nullable().optional(),
    linkType:     z.enum(TODO_LINK_TYPES).optional(),
    linkId:       z.uuid().optional(),
    // Snapshot of the record's label (e.g. "TECH-2026-0042"); the server never looks it up.
    linkLabel:    z.string().trim().max(200).optional(),
  })
  .refine((v) => (v.linkType === undefined) === (v.linkId === undefined), {
    message: 'linkType and linkId must be provided together',
    path: ['linkId'],
  });

// Link fields are not editable after creation (strict: they are rejected as unknown keys).
export const UpdateTodoSchema = z
  .strictObject({
    title:        TitleSchema,
    notes:        NotesSchema.nullable(),
    priority:     z.enum(TODO_PRIORITIES),
    color:        z.enum(TODO_COLORS).nullable(),
    isPinned:     z.boolean(),
    dueDate:      z.iso.date().nullable(),
    snoozedUntil: z.iso.datetime().nullable(),
    completed:    z.boolean(),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, { message: 'Provide at least one field to update' });

export const ListTodosQuerySchema = z.object({
  view: z.enum(TODO_VIEWS).default('open'),
});

export const TodoIdParamSchema = z.object({
  id: z.uuid('Invalid to-do ID'),
});

export type CreateTodoInput = z.infer<typeof CreateTodoSchema>;
export type UpdateTodoInput = z.infer<typeof UpdateTodoSchema>;
export type ListTodosQuery  = z.infer<typeof ListTodosQuerySchema>;
