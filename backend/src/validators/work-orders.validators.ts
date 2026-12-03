/**
 * Zod validation schemas for the unified work order system endpoints.
 *
 * Follows the exact pattern of purchaseOrder.validators.ts.
 * All schemas exported individually; TypeScript types inferred via z.infer<>.
 */

import { z } from 'zod';

// ---------------------------------------------------------------------------
// Enum schemas
// ---------------------------------------------------------------------------

export const TicketDepartmentEnum = z.enum(['TECHNOLOGY', 'MAINTENANCE']);
export const TicketStatusEnum     = z.enum(['OPEN', 'IN_PROGRESS', 'ON_HOLD', 'LONG_TERM', 'CLOSED']);
export const TicketPriorityEnum   = z.enum(['LOW', 'MEDIUM', 'HIGH', 'URGENT']);
export const WorkOrderSortFieldEnum = z.enum(['createdAt', 'location', 'category', 'status']);
export const TicketGroupTypeEnum  = z.enum(['CATEGORY', 'SUBMITTER', 'MANUAL']);

// Query-string booleans arrive as "true"/"false". z.coerce.boolean() would turn the
// string "false" into true, so parse the two literals explicitly.
const QueryBoolean = z.enum(['true', 'false']).transform((v) => v === 'true');

// ---------------------------------------------------------------------------
// ID param schema
// ---------------------------------------------------------------------------

export const WorkOrderIdParamSchema = z.object({
  id: z.string().uuid('Invalid work order ID format'),
});

// ---------------------------------------------------------------------------
// GET /work-orders query schema
// ---------------------------------------------------------------------------

export const WorkOrderQuerySchema = z.object({
  page: z
    .preprocess(
      (val) => val ?? '1',
      z
        .string()
        .regex(/^\d+$/, 'Page must be a number')
        .transform(Number)
        .refine((v) => v > 0, 'Page must be greater than 0'),
    )
    .optional(),
  limit: z
    .preprocess(
      (val) => val ?? '25',
      z
        .string()
        .regex(/^\d+$/, 'Limit must be a number')
        .transform(Number)
        .refine((v) => v > 0 && v <= 200, 'Limit must be between 1 and 200'),
    )
    .optional(),
  department:       TicketDepartmentEnum.optional(),
  status:           TicketStatusEnum.optional(),
  statuses:         z
    .preprocess(
      (val) => (typeof val === 'string' ? [val] : val),
      z.array(TicketStatusEnum).max(5).optional(),
    )
    .optional(),
  priority:         TicketPriorityEnum.optional(),
  officeLocationId: z.string().uuid('Invalid location ID').optional(),
  roomId:           z.string().uuid('Invalid room ID').optional(),
  departmentLocationId: z.string().uuid('Invalid department/program ID').optional(),
  assignedToId:     z.string().uuid('Invalid user ID').optional(),
  reportedById:     z.string().uuid('Invalid user ID').optional(),
  fiscalYear:       z.string().max(20).optional(),
  groupId:          z.string().uuid('Invalid group ID').optional(),
  ungroupedOnly:    QueryBoolean.optional(),
  search:           z.string().max(200, 'Search query too long').optional(),
  sortBy:           WorkOrderSortFieldEnum.default('createdAt'),
  sortOrder:        z.enum(['asc', 'desc']).default('desc'),
});

// ---------------------------------------------------------------------------
// POST /work-orders — create
// ---------------------------------------------------------------------------

export const CreateWorkOrderSchema = z
  .object({
    department:      TicketDepartmentEnum,
    priority:        TicketPriorityEnum.default('MEDIUM'),
    officeLocationId: z.string().uuid('Invalid location ID').optional(),
    roomId:          z.string().uuid('Invalid room ID').optional(),
    departmentLocationId: z.string().uuid('Invalid department/program ID').optional().nullable(),
    title:           z.string().max(200, 'Title must be 200 characters or less').optional(),
    description:     z.string().min(10, 'Description must be at least 10 characters').max(5000, 'Description must be 5000 characters or less'),
    category:        z.string().max(100).optional(),
    categoryId:      z.string().uuid('Invalid category ID').optional().nullable(),
    // Technology-specific
    equipmentId:     z.string().uuid('Invalid equipment ID').optional().nullable(),
    assetTag:        z.string().max(100, 'Asset tag too long').optional().nullable(),
    notInInventory:  z.boolean().optional().default(false),
    notInInventoryTag: z.string().max(100, 'Tag number too long').optional().nullable(),
    // Maintenance-specific
    equipmentMfg:    z.string().max(200).optional().nullable(),
    equipmentModel:  z.string().max(200).optional().nullable(),
    equipmentSerial: z.string().max(200).optional().nullable(),
  })
  .superRefine((data, ctx) => {
    if (data.department === 'TECHNOLOGY' && (data.equipmentMfg || data.equipmentModel || data.equipmentSerial)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Maintenance equipment fields are not valid for Technology work orders',
        path: ['equipmentMfg'],
      });
    }
    if (data.department === 'MAINTENANCE' && data.equipmentId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Equipment ID is not valid for Maintenance work orders',
        path: ['equipmentId'],
      });
    }
    if (data.department === 'MAINTENANCE' && data.notInInventory) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'notInInventory is not valid for Maintenance work orders',
        path: ['notInInventory'],
      });
    }
    if (data.notInInventory && data.equipmentId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Cannot link existing equipment and flag it as not in inventory',
        path: ['equipmentId'],
      });
    }
    if (data.notInInventory && data.assetTag) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Cannot link existing equipment and flag it as not in inventory',
        path: ['assetTag'],
      });
    }
    if (data.notInInventoryTag && !data.notInInventory) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Tag number is only valid when equipment is flagged as not in inventory',
        path: ['notInInventoryTag'],
      });
    }
  });

// ---------------------------------------------------------------------------
// POST /work-orders/quick-fix — body schema
// ---------------------------------------------------------------------------

export const QuickFixSchema = z
  .object({
    // The person the work order is reported on behalf of — the checked-out person
    // resolved from the Active Checkouts row, not the caller running Quick Fix.
    reportedByUserId: z.string().uuid('Invalid user ID'),
    // Both omitted/null means "Device not listed" — the ticket is created with
    // notInInventory: true, reusing the mechanism the full form already has.
    equipmentId: z.string().uuid('Invalid equipment ID').optional().nullable(),
    chargerId:   z.string().uuid('Invalid charger ID').optional().nullable(),
    categoryId:  z.string().uuid('Invalid category ID'),
    // Required — becomes the ticket's description.
    issue: z.string().trim().min(10, 'Please describe the issue (at least 10 characters)').max(5000, 'Issue must be 5000 characters or less'),
    // Required — becomes the closing "Actions Taken" note, so the ticket's
    // history shows what was actually done rather than a generic message.
    notes: z.string().trim().min(1, 'Please describe what was completed').max(1000, 'Notes must be 1000 characters or less'),
  })
  .superRefine((data, ctx) => {
    if (data.equipmentId && data.chargerId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Select either a device or a charger, not both',
        path: ['equipmentId'],
      });
    }
  });

export type QuickFixDto = z.infer<typeof QuickFixSchema>;

// ---------------------------------------------------------------------------
// PUT /work-orders/:id — update
// ---------------------------------------------------------------------------

export const UpdateWorkOrderSchema = z.object({
  description:     z.string().min(10).max(5000).optional(),
  category:        z.string().max(100).optional().nullable(),
  categoryId:      z.string().uuid('Invalid category ID').optional().nullable(),
  equipmentId:     z.string().uuid().optional().nullable(),
  equipmentMfg:    z.string().max(200).optional().nullable(),
  equipmentModel:  z.string().max(200).optional().nullable(),
  equipmentSerial: z.string().max(200).optional().nullable(),
  roomId:          z.string().uuid().optional().nullable(),
  officeLocationId: z.string().uuid().optional().nullable(),
  departmentLocationId: z.string().uuid().optional().nullable(),
});

// ---------------------------------------------------------------------------
// PUT /work-orders/:id/status — status transition
// ---------------------------------------------------------------------------

export const UpdateStatusSchema = z
  .object({
    status: TicketStatusEnum,
    notes:  z.string().max(1000).optional(),
    notifySubmitter: z.boolean().optional(),
  })
  .superRefine((data, ctx) => {
    if (data.status === 'CLOSED' && !data.notes?.trim()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Actions Taken is required to close a work order',
        path: ['notes'],
      });
    }
  });

// ---------------------------------------------------------------------------
// PUT /work-orders/:id/assign — assignment
// ---------------------------------------------------------------------------

export const AssignWorkOrderSchema = z.object({
  assignedToId: z.string().uuid('Invalid user ID').nullable(),
});

// ---------------------------------------------------------------------------
// PUT /work-orders/:id/priority — priority change
// ---------------------------------------------------------------------------

export const UpdatePrioritySchema = z.object({
  priority: TicketPriorityEnum,
  notes:    z.string().max(1000).optional(),
});

// ---------------------------------------------------------------------------
// POST /work-orders/:id/comments — add comment
// ---------------------------------------------------------------------------

export const AddCommentSchema = z.object({
  body:       z.string().min(1, 'Comment cannot be empty').max(5000, 'Comment must be 5000 characters or less'),
  isInternal: z.boolean().default(false),
  // Opt-in email/push to the submitter and active input-request recipients.
  notify:     z.boolean().default(false),
});

// ---------------------------------------------------------------------------
// PUT/DELETE /work-orders/:id/comments/:commentId — param schema
// ---------------------------------------------------------------------------

export const WorkOrderCommentParamSchema = z.object({
  id:        z.string().uuid('Invalid work order ID format'),
  commentId: z.string().uuid('Invalid comment ID format'),
});

export const UpdateCommentSchema = z.object({
  body: z.string().min(1, 'Comment cannot be empty').max(5000, 'Comment must be 5000 characters or less'),
});

// ---------------------------------------------------------------------------
// PUT /work-orders/:id/{status,priority}-history/:entryId/notes — param schema
// ---------------------------------------------------------------------------

export const WorkOrderHistoryEntryParamSchema = z.object({
  id:      z.string().uuid('Invalid work order ID format'),
  entryId: z.string().uuid('Invalid entry ID format'),
});

// Nullable: clearing the note back to empty is the "delete" affordance for a
// history note — the history row itself must survive.
export const UpdateHistoryNotesSchema = z.object({
  notes: z.string().max(1000).nullable(),
});

// ---------------------------------------------------------------------------
// PUT /work-orders/:id/description — edit description (reporter only)
// ---------------------------------------------------------------------------

export const UpdateDescriptionSchema = z.object({
  description: z.string().min(10, 'Description must be at least 10 characters').max(5000, 'Description must be 5000 characters or less'),
});

// ---------------------------------------------------------------------------
// GET /work-orders/by-number/:number — param schema
// ---------------------------------------------------------------------------

// Same shape generateWorkOrderNumber produces: TECH|MAINT-<year>-<4+ digit sequence>.
export const WorkOrderNumberParamSchema = z.object({
  number: z.string().regex(/^(TECH|MAINT)-\d{4}-\d{4,}$/, 'Invalid work order number format'),
});

// ---------------------------------------------------------------------------
// PUT /work-orders/:id/details — edit location, room, program, category (reporter only)
// ---------------------------------------------------------------------------

// Field types match UpdateWorkOrderSchema. Unknown keys are stripped, so this
// endpoint can never touch priority, equipment, etc.
export const UpdateWorkOrderDetailsSchema = z.object({
  officeLocationId:     z.string().uuid('Invalid location ID').optional().nullable(),
  roomId:               z.string().uuid('Invalid room ID').optional().nullable(),
  departmentLocationId: z.string().uuid('Invalid department/program ID').optional().nullable(),
  category:             z.string().max(100).optional().nullable(),
  categoryId:           z.string().uuid('Invalid category ID').optional().nullable(),
});

// ---------------------------------------------------------------------------
// POST /work-orders/:id/input-requests — request input
// ---------------------------------------------------------------------------

export const RequestInputSchema = z.object({
  requestedOfId: z.string().uuid('Invalid user ID'),
  message:       z.string().max(2000).optional(),
});

// ---------------------------------------------------------------------------
// POST /work-orders/:id/input-requests/:requestId/decline — the reason is required
// (acknowledge and cancel take no body)
// ---------------------------------------------------------------------------

export const DeclineInputRequestSchema = z.object({
  reason: z.string().trim().min(1, 'A reason is required to decline').max(1000, 'Reason must be 1000 characters or less'),
});

// ---------------------------------------------------------------------------
// POST /work-orders/:id/input-requests/:requestId/dismiss — param schema
// ---------------------------------------------------------------------------

export const InputRequestIdParamSchema = z.object({
  id:        z.string().uuid('Invalid work order ID format'),
  requestId: z.string().uuid('Invalid request ID format'),
});

// ---------------------------------------------------------------------------
// /work-orders/groups — bundles of related work orders
// ---------------------------------------------------------------------------

export const TicketGroupIdParamSchema = z.object({
  groupId: z.string().uuid('Invalid group ID format'),
});

export const GroupTicketParamSchema = z.object({
  groupId:  z.string().uuid('Invalid group ID format'),
  ticketId: z.string().uuid('Invalid work order ID format'),
});

// Active groups only unless includeClosed=true
export const TicketGroupQuerySchema = z.object({
  includeClosed: QueryBoolean.optional(),
});

const GroupTicketIdsSchema = z
  .array(z.string().uuid('Invalid work order ID'))
  .min(1, 'Select at least one work order')
  .max(200, 'A group can take at most 200 work orders at a time')
  .refine((ids) => new Set(ids).size === ids.length, 'Duplicate work orders in the list');

const GroupNameSchema = z.string().trim().min(1, 'Group name is required').max(100, 'Group name must be 100 characters or less');

export const CreateTicketGroupSchema = z.object({
  name:      GroupNameSchema,
  groupType: TicketGroupTypeEnum,
  ticketIds: GroupTicketIdsSchema,
});

export const RenameTicketGroupSchema = z.object({
  name: GroupNameSchema,
});

export const AddGroupTicketsSchema = z.object({
  ticketIds: GroupTicketIdsSchema,
});

// Bulk status change for every member. Actions Taken is required for every status
// (a bulk change should always say why), unlike the single-ticket flow where only
// CLOSED requires it.
export const GroupStatusSchema = z.object({
  status:          TicketStatusEnum,
  notes:           z.string().trim().min(1, 'Actions Taken is required').max(1000),
  notifySubmitter: z.boolean().optional(),
});

// ---------------------------------------------------------------------------
// Inferred DTO types
// ---------------------------------------------------------------------------

export type WorkOrderQueryDto   = z.infer<typeof WorkOrderQuerySchema>;
export type WorkOrderSortField  = z.infer<typeof WorkOrderSortFieldEnum>;
export type CreateWorkOrderDto  = z.infer<typeof CreateWorkOrderSchema>;
export type UpdateWorkOrderDto  = z.infer<typeof UpdateWorkOrderSchema>;
export type UpdateStatusDto     = z.infer<typeof UpdateStatusSchema>;
export type AssignWorkOrderDto  = z.infer<typeof AssignWorkOrderSchema>;
export type AddCommentDto       = z.infer<typeof AddCommentSchema>;
export type UpdateCommentDto      = z.infer<typeof UpdateCommentSchema>;
export type UpdateHistoryNotesDto = z.infer<typeof UpdateHistoryNotesSchema>;
export type UpdateDescriptionDto  = z.infer<typeof UpdateDescriptionSchema>;
export type UpdateWorkOrderDetailsDto = z.infer<typeof UpdateWorkOrderDetailsSchema>;
export type DeclineInputRequestDto = z.infer<typeof DeclineInputRequestSchema>;
export type CreateTicketGroupDto  = z.infer<typeof CreateTicketGroupSchema>;
export type RenameTicketGroupDto  = z.infer<typeof RenameTicketGroupSchema>;
export type AddGroupTicketsDto    = z.infer<typeof AddGroupTicketsSchema>;
export type GroupStatusDto        = z.infer<typeof GroupStatusSchema>;
export type UpdatePriorityDto   = z.infer<typeof UpdatePrioritySchema>;
export type RequestInputDto     = z.infer<typeof RequestInputSchema>;
