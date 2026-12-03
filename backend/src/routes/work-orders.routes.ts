/**
 * Work Order Routes
 *
 * All routes require authentication via `authenticate`.
 * CSRF protection applied to all state-changing routes via router.use(validateCsrfToken).
 * Permission levels use the WORK_ORDERS module:
 *   Level 1 — View own work orders
 *   Level 2 — Create work orders + view own work orders
 *   Level 3 — View/update work orders at their location(s); add internal comments
 *   Level 4 — Assign work orders; close any work order at supervised locations
 *   Level 5 — Full admin: delete work orders
 *
 * NOTE: ADMIN role bypasses all requireModule checks (handled inside requireModule).
 */

import { Router } from 'express';
import { authenticate } from '../middleware/auth';
import { validateRequest } from '../middleware/validation';
import { validateCsrfToken } from '../middleware/csrf';
import { requireModule } from '../utils/groupAuth';
import {
  WorkOrderIdParamSchema,
  WorkOrderNumberParamSchema,
  TicketGroupIdParamSchema,
  GroupTicketParamSchema,
  TicketGroupQuerySchema,
  CreateTicketGroupSchema,
  RenameTicketGroupSchema,
  AddGroupTicketsSchema,
  GroupStatusSchema,
  WorkOrderQuerySchema,
  CreateWorkOrderSchema,
  UpdateWorkOrderSchema,
  UpdateStatusSchema,
  AssignWorkOrderSchema,
  AddCommentSchema,
  WorkOrderCommentParamSchema,
  UpdateCommentSchema,
  WorkOrderHistoryEntryParamSchema,
  UpdateHistoryNotesSchema,
  UpdateDescriptionSchema,
  UpdateWorkOrderDetailsSchema,
  UpdatePrioritySchema,
  RequestInputSchema,
  InputRequestIdParamSchema,
  DeclineInputRequestSchema,
  QuickFixSchema,
} from '../validators/work-orders.validators';
import * as workOrdersController from '../controllers/work-orders.controller';

const router = Router();

// All routes require authentication
router.use(authenticate);

// CSRF protection for all state-changing routes
router.use(validateCsrfToken);

// ---------------------------------------------------------------------------
// Stats (before /:id to avoid conflict)
// ---------------------------------------------------------------------------

/**
 * GET /api/work-orders/stats/summary
 * Returns work order count grouped by status. Requires level 4+.
 */
router.get(
  '/stats/summary',
  requireModule('WORK_ORDERS', 4),
  workOrdersController.getWorkOrderStats,
);

/**
 * GET /api/work-orders/input-requests/mine
 * Active input requests for the current user, most recent first.
 * Registered before /:id to avoid Express matching "input-requests" as an id.
 */
router.get(
  '/input-requests/mine',
  requireModule('WORK_ORDERS', 1),
  workOrdersController.getMyInputRequests,
);

/**
 * GET /api/work-orders/by-number/:number
 * Resolve a work order number (TECH-2026-0001) to its id. Same access rules as
 * GET /:id (enforced in the service); returns only { id }.
 * Registered before /:id so the two never compete.
 */
router.get(
  '/by-number/:number',
  validateRequest(WorkOrderNumberParamSchema, 'params'),
  requireModule('WORK_ORDERS', 1),
  workOrdersController.resolveWorkOrderNumber,
);

// ---------------------------------------------------------------------------
// Collection routes
// ---------------------------------------------------------------------------

/**
 * GET /api/work-orders
 * List work orders (scope enforced by service layer based on permLevel).
 */
router.get(
  '/',
  validateRequest(WorkOrderQuerySchema, 'query'),
  requireModule('WORK_ORDERS', 1),
  workOrdersController.getWorkOrders,
);

/**
 * POST /api/work-orders
 * Create a new work order.
 */
router.post(
  '/',
  validateRequest(CreateWorkOrderSchema, 'body'),
  requireModule('WORK_ORDERS', 2),
  workOrdersController.createWorkOrder,
);

/**
 * POST /api/work-orders/quick-fix
 * Create a low-priority Technology work order for an already-identified device
 * and immediately close it. Level 3+ required — matches the minimum level the
 * close step (PUT /:id/status, OPEN -> CLOSED) itself requires.
 * Registered before /:id so Express does not match "quick-fix" as an id.
 */
router.post(
  '/quick-fix',
  validateRequest(QuickFixSchema, 'body'),
  requireModule('WORK_ORDERS', 3),
  workOrdersController.quickFix,
);

// ---------------------------------------------------------------------------
// Groups — named bundles of related work orders (registered before /:id so
// "groups" is never matched as an id). Level 3 is the level that already
// changes a ticket's status; renaming and disbanding are further limited to the
// group's creator or a level 4+ lead inside the service. Every member operation
// still runs the per-ticket access check.
// ---------------------------------------------------------------------------

/** GET /api/work-orders/groups — active groups (includeClosed=true for all) */
router.get(
  '/groups',
  validateRequest(TicketGroupQuerySchema, 'query'),
  requireModule('WORK_ORDERS', 3),
  workOrdersController.getTicketGroups,
);

/** POST /api/work-orders/groups — create a group from the selected work orders */
router.post(
  '/groups',
  validateRequest(CreateTicketGroupSchema, 'body'),
  requireModule('WORK_ORDERS', 3),
  workOrdersController.createTicketGroup,
);

/** GET /api/work-orders/groups/:groupId */
router.get(
  '/groups/:groupId',
  validateRequest(TicketGroupIdParamSchema, 'params'),
  requireModule('WORK_ORDERS', 3),
  workOrdersController.getTicketGroup,
);

/** PUT /api/work-orders/groups/:groupId — rename (creator or level 4+) */
router.put(
  '/groups/:groupId',
  validateRequest(TicketGroupIdParamSchema, 'params'),
  validateRequest(RenameTicketGroupSchema, 'body'),
  requireModule('WORK_ORDERS', 3),
  workOrdersController.renameTicketGroup,
);

/** POST /api/work-orders/groups/:groupId/tickets — add (or move in) work orders */
router.post(
  '/groups/:groupId/tickets',
  validateRequest(TicketGroupIdParamSchema, 'params'),
  validateRequest(AddGroupTicketsSchema, 'body'),
  requireModule('WORK_ORDERS', 3),
  workOrdersController.addGroupTickets,
);

/** DELETE /api/work-orders/groups/:groupId/tickets/:ticketId — remove one member */
router.delete(
  '/groups/:groupId/tickets/:ticketId',
  validateRequest(GroupTicketParamSchema, 'params'),
  requireModule('WORK_ORDERS', 3),
  workOrdersController.removeGroupTicket,
);

/** PUT /api/work-orders/groups/:groupId/status — bulk status change, all-or-nothing */
router.put(
  '/groups/:groupId/status',
  validateRequest(TicketGroupIdParamSchema, 'params'),
  validateRequest(GroupStatusSchema, 'body'),
  requireModule('WORK_ORDERS', 3),
  workOrdersController.setGroupStatus,
);

/** DELETE /api/work-orders/groups/:groupId — disband (creator or level 4+) */
router.delete(
  '/groups/:groupId',
  validateRequest(TicketGroupIdParamSchema, 'params'),
  requireModule('WORK_ORDERS', 3),
  workOrdersController.disbandTicketGroup,
);

// ---------------------------------------------------------------------------
// Single-resource routes
// ---------------------------------------------------------------------------

/**
 * GET /api/work-orders/:id
 * Get full work order detail.
 */
router.get(
  '/:id',
  validateRequest(WorkOrderIdParamSchema, 'params'),
  requireModule('WORK_ORDERS', 1),
  workOrdersController.getWorkOrderById,
);

/**
 * PUT /api/work-orders/:id
 * Update work order fields (description, priority, category, location, etc.)
 */
router.put(
  '/:id',
  validateRequest(WorkOrderIdParamSchema, 'params'),
  validateRequest(UpdateWorkOrderSchema, 'body'),
  requireModule('WORK_ORDERS', 3),
  workOrdersController.updateWorkOrder,
);

/**
 * PUT /api/work-orders/:id/status
 * Transition work order to a new status.
 */
router.put(
  '/:id/status',
  validateRequest(WorkOrderIdParamSchema, 'params'),
  validateRequest(UpdateStatusSchema, 'body'),
  requireModule('WORK_ORDERS', 3),
  workOrdersController.updateStatus,
);

/**
 * PUT /api/work-orders/:id/priority
 * Change ticket priority. Restricted to Admin, Tech Assistants, County-Wide
 * Maintenance, School Maintenance, Maintenance Director, Technology Director
 * (enforced in the service via canChangeTicketPriority — not level-based,
 * since Principals/VPs share level 3 with School/County Maintenance but must
 * NOT get this permission).
 */
router.put(
  '/:id/priority',
  validateRequest(WorkOrderIdParamSchema, 'params'),
  validateRequest(UpdatePrioritySchema, 'body'),
  requireModule('WORK_ORDERS', 1),
  workOrdersController.updatePriority,
);

/**
 * PUT /api/work-orders/:id/assign
 * Assign work order to a staff member. Requires level 4+.
 */
router.put(
  '/:id/assign',
  validateRequest(WorkOrderIdParamSchema, 'params'),
  validateRequest(AssignWorkOrderSchema, 'body'),
  requireModule('WORK_ORDERS', 4),
  workOrdersController.assignWorkOrder,
);

/**
 * POST /api/work-orders/:id/comments
 * Add a comment (public or internal) to a work order.
 */
router.post(
  '/:id/comments',
  validateRequest(WorkOrderIdParamSchema, 'params'),
  validateRequest(AddCommentSchema, 'body'),
  requireModule('WORK_ORDERS', 2),
  workOrdersController.addComment,
);

/**
 * PUT /api/work-orders/:id/comments/:commentId
 * Edit a comment. Author-only, enforced in the service — this level just
 * matches the level required to have posted a comment in the first place.
 */
router.put(
  '/:id/comments/:commentId',
  validateRequest(WorkOrderCommentParamSchema, 'params'),
  validateRequest(UpdateCommentSchema, 'body'),
  requireModule('WORK_ORDERS', 2),
  workOrdersController.updateComment,
);

/**
 * DELETE /api/work-orders/:id/comments/:commentId
 * Delete a comment. Author-only, enforced in the service.
 */
router.delete(
  '/:id/comments/:commentId',
  validateRequest(WorkOrderCommentParamSchema, 'params'),
  requireModule('WORK_ORDERS', 2),
  workOrdersController.deleteComment,
);

/**
 * PUT /api/work-orders/:id/status-history/:entryId/notes
 * Edit the "Actions Taken" note on a status history entry. The transition
 * itself, its timestamp, and its author are immutable — only the note text
 * changes, and there is deliberately no delete for this entry type.
 */
router.put(
  '/:id/status-history/:entryId/notes',
  validateRequest(WorkOrderHistoryEntryParamSchema, 'params'),
  validateRequest(UpdateHistoryNotesSchema, 'body'),
  requireModule('WORK_ORDERS', 1),
  workOrdersController.updateStatusHistoryNotes,
);

/**
 * PUT /api/work-orders/:id/priority-history/:entryId/notes
 * Edit the note on a priority history entry. Same shape as the status
 * history endpoint above.
 */
router.put(
  '/:id/priority-history/:entryId/notes',
  validateRequest(WorkOrderHistoryEntryParamSchema, 'params'),
  validateRequest(UpdateHistoryNotesSchema, 'body'),
  requireModule('WORK_ORDERS', 1),
  workOrdersController.updatePriorityHistoryNotes,
);

/**
 * PUT /api/work-orders/:id/description
 * Edit the work order description. Reporter-only, enforced in the service.
 * Deliberately a separate endpoint from PUT /:id (level 3+) rather than a
 * lowered level on that route, since PUT /:id also exposes location,
 * category, and equipment fields a level-1/2 reporter must not gain access to.
 */
router.put(
  '/:id/description',
  validateRequest(WorkOrderIdParamSchema, 'params'),
  validateRequest(UpdateDescriptionSchema, 'body'),
  requireModule('WORK_ORDERS', 1),
  workOrdersController.updateDescription,
);

/**
 * PUT /api/work-orders/:id/details
 * Edit location, room, department/program, and category. Reporter-only (and
 * not once closed), enforced in the service. Deliberately a separate endpoint
 * from PUT /:id (level 3+) rather than a lowered level on that route, since
 * PUT /:id also exposes equipment fields a level-1/2 reporter must not gain
 * access to — same reasoning as the /:id/description split above.
 */
router.put(
  '/:id/details',
  validateRequest(WorkOrderIdParamSchema, 'params'),
  validateRequest(UpdateWorkOrderDetailsSchema, 'body'),
  requireModule('WORK_ORDERS', 1),
  workOrdersController.updateWorkOrderDetails,
);

/**
 * POST /api/work-orders/:id/input-requests
 * Ask another user for input on a work order (grants them read access).
 * Level 1 is sufficient — requestInput asserts the caller's own access itself.
 */
router.post(
  '/:id/input-requests',
  validateRequest(WorkOrderIdParamSchema, 'params'),
  validateRequest(RequestInputSchema, 'body'),
  requireModule('WORK_ORDERS', 1),
  workOrdersController.requestInput,
);

/**
 * POST /api/work-orders/:id/input-requests/:requestId/dismiss
 * Dismiss an input request. Restricted (in the service) to the requester or recipient.
 */
router.post(
  '/:id/input-requests/:requestId/dismiss',
  validateRequest(InputRequestIdParamSchema, 'params'),
  requireModule('WORK_ORDERS', 1),
  workOrdersController.dismissInputRequest,
);

/**
 * POST /api/work-orders/:id/input-requests/:requestId/acknowledge
 * "Respond": lifts the read-only lock for the current round (recipient only, in the service).
 * It submits nothing; whichever normal action the recipient takes next is the response.
 */
router.post(
  '/:id/input-requests/:requestId/acknowledge',
  validateRequest(InputRequestIdParamSchema, 'params'),
  requireModule('WORK_ORDERS', 1),
  workOrdersController.acknowledgeInputRequest,
);

/**
 * POST /api/work-orders/:id/input-requests/:requestId/decline
 * The recipient declines with a required reason, before the first answer (checked in the service).
 */
router.post(
  '/:id/input-requests/:requestId/decline',
  validateRequest(InputRequestIdParamSchema, 'params'),
  validateRequest(DeclineInputRequestSchema, 'body'),
  requireModule('WORK_ORDERS', 1),
  workOrdersController.declineInputRequest,
);

/**
 * POST /api/work-orders/:id/input-requests/:requestId/cancel
 * The requester withdraws it, before the first answer (checked in the service).
 */
router.post(
  '/:id/input-requests/:requestId/cancel',
  validateRequest(InputRequestIdParamSchema, 'params'),
  requireModule('WORK_ORDERS', 1),
  workOrdersController.cancelInputRequest,
);

/**
 * DELETE /api/work-orders/:id
 * Hard delete a work order. Admin only (level 5).
 */
router.delete(
  '/:id',
  validateRequest(WorkOrderIdParamSchema, 'params'),
  requireModule('WORK_ORDERS', 5),
  workOrdersController.deleteWorkOrder,
);

export default router;
