/**
 * Work Order Controller
 *
 * HTTP handlers for the unified work order system.
 * Follows the PurchaseOrderController pattern exactly:
 *   - Singleton service instance
 *   - try/catch with handleControllerError
 *   - Reads req.user.id for the authenticated user
 */

import { Response } from 'express';
import { AuthRequest } from '../middleware/auth';
import { WorkOrderService, WorkOrderListResponse } from '../services/work-orders.service';
import { handleControllerError } from '../utils/errorHandler';
import { prisma } from '../lib/prisma';
import { getMaintenanceRole } from '../utils/groupAuth';
import {
  WorkOrderQuerySchema,
  CreateWorkOrderSchema,
  UpdateWorkOrderSchema,
  UpdateStatusSchema,
  AssignWorkOrderSchema,
  AddCommentSchema,
  UpdateCommentSchema,
  UpdateHistoryNotesSchema,
  UpdateDescriptionSchema,
  UpdateWorkOrderDetailsSchema,
  TicketGroupQuerySchema,
  CreateTicketGroupSchema,
  RenameTicketGroupSchema,
  AddGroupTicketsSchema,
  GroupStatusSchema,
  UpdatePrioritySchema,
  RequestInputSchema,
  DeclineInputRequestSchema,
  QuickFixSchema,
} from '../validators/work-orders.validators';

// ---------------------------------------------------------------------------
// Singleton service instance
// ---------------------------------------------------------------------------

const service = new WorkOrderService(prisma);

// ---------------------------------------------------------------------------
// Response mapper — renames DB field `ticketNumber` → `workOrderNumber`
// ---------------------------------------------------------------------------

function mapTicket<T extends { ticketNumber: string }>(ticket: T): Omit<T, 'ticketNumber'> & { workOrderNumber: string };
function mapTicket<T extends { ticketNumber: string }>(ticket: T | null): (Omit<T, 'ticketNumber'> & { workOrderNumber: string }) | null;
function mapTicket<T extends { ticketNumber: string }>(ticket: T | null): (Omit<T, 'ticketNumber'> & { workOrderNumber: string }) | null {
  if (!ticket) return null;
  const { ticketNumber, ...rest } = ticket;
  return { ...rest, workOrderNumber: ticketNumber };
}

// ---------------------------------------------------------------------------
// Response mapper — renames DB field `ticketId` → `workOrderId`
// ---------------------------------------------------------------------------

function mapInputRequest<T extends { ticketId: string }>(request: T): Omit<T, 'ticketId'> & { workOrderId: string } {
  const { ticketId, ...rest } = request;
  return { ...rest, workOrderId: ticketId };
}

// Same rename for the work orders nested in a group: ticketNumber → workOrderNumber
function mapGroup<G extends { tickets: Array<{ ticketNumber: string }> }>(group: G) {
  return { ...group, tickets: group.tickets.map((t) => mapTicket(t)) };
}

// ---------------------------------------------------------------------------
// Handlers
// ---------------------------------------------------------------------------

/**
 * GET /api/work-orders
 */
export const getWorkOrders = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const query    = WorkOrderQuerySchema.parse(req.query);
    const userId   = req.user!.id;
    const permLevel = req.user!.permLevel ?? 1;
    const maintenanceRole = getMaintenanceRole(req.user!.groups ?? []);

    const result = await service.getWorkOrders(query, userId, permLevel, maintenanceRole);
    res.json({ ...result, items: result.items.map(mapTicket) });
  } catch (error) {
    handleControllerError(error, res);
  }
};

/**
 * GET /api/work-orders/stats/summary
 */
export const getWorkOrderStats = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const { officeLocationId, department, fiscalYear } = req.query as Record<string, string | undefined>;
    const stats = await service.getWorkOrderStats(officeLocationId, department, fiscalYear);
    res.json(stats);
  } catch (error) {
    handleControllerError(error, res);
  }
};

/**
 * GET /api/work-orders/:id
 */
export const getWorkOrderById = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const userId    = req.user!.id;
    const permLevel = req.user!.permLevel ?? 1;
    const includeInternal = permLevel >= 3;
    const maintenanceRole = getMaintenanceRole(req.user!.groups ?? []);

    const ticket = await service.getWorkOrderById(req.params.id as string, userId, permLevel, includeInternal, maintenanceRole);
    res.json(mapTicket(ticket));
  } catch (error) {
    handleControllerError(error, res);
  }
};

/**
 * GET /api/work-orders/by-number/:number
 */
export const resolveWorkOrderNumber = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const userId    = req.user!.id;
    const permLevel = req.user!.permLevel ?? 1;
    const maintenanceRole = getMaintenanceRole(req.user!.groups ?? []);

    const result = await service.resolveWorkOrderNumber(req.params.number as string, userId, permLevel, maintenanceRole);
    res.json(result);
  } catch (error) {
    handleControllerError(error, res);
  }
};

/**
 * POST /api/work-orders
 */
export const createWorkOrder = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const data   = CreateWorkOrderSchema.parse(req.body);

    // Students (ALL_STUDENTS group) may only submit TECHNOLOGY work orders.
    // Check by seeing if the user is exclusively in the students group and
    // NOT in any group that grants MAINTENANCE access.
    if (data.department === 'MAINTENANCE') {
      const studentGroupId    = process.env.ENTRA_ALL_STUDENTS_GROUP_ID;
      const userGroups        = req.user!.groups ?? [];
      const isStudentOnly =
        studentGroupId &&
        userGroups.includes(studentGroupId) &&
        (req.user!.permLevel ?? 1) <= 2;

      // Staff also have permLevel 2 for WORK_ORDERS — further differentiate
      // by checking they are NOT in ANY maintenance-granting group.
      const maintenanceGroupEnvVars = [
        'ENTRA_ADMIN_GROUP_ID',
        'ENTRA_DIRECTOR_OF_SCHOOLS_GROUP_ID',
        'ENTRA_MAINTENANCE_DIRECTOR_GROUP_ID',
        'ENTRA_TECH_ASSISTANTS_GROUP_ID',
        'ENTRA_FINANCE_DIRECTOR_GROUP_ID',
        'ENTRA_PRINCIPALS_GROUP_ID',
        'ENTRA_VICE_PRINCIPALS_GROUP_ID',
        'ENTRA_TRANSPORTATION_DIRECTOR_GROUP_ID',
        'ENTRA_ALL_STAFF_GROUP_ID',
      ];
      const hasMaintenanceAccess = maintenanceGroupEnvVars.some((envVar) => {
        const gid = process.env[envVar];
        return gid && userGroups.includes(gid);
      });

      if (isStudentOnly && !hasMaintenanceAccess) {
        res.status(403).json({
          error: 'Forbidden',
          message: 'Students may only submit Technology work orders.',
        });
        return;
      }
    }

    const ticket = await service.createWorkOrder(data, req.user!.id);
    res.status(201).json(mapTicket(ticket));
  } catch (error) {
    handleControllerError(error, res);
  }
};

/**
 * POST /api/work-orders/quick-fix
 */
export const quickFix = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const data            = QuickFixSchema.parse(req.body);
    const userId          = req.user!.id;
    const permLevel       = req.user!.permLevel ?? 1;
    const maintenanceRole = getMaintenanceRole(req.user!.groups ?? []);

    const ticket = await service.quickFix(data, userId, permLevel, maintenanceRole);
    res.status(201).json(mapTicket(ticket));
  } catch (error) {
    handleControllerError(error, res);
  }
};

/**
 * PUT /api/work-orders/:id
 */
export const updateWorkOrder = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const data      = UpdateWorkOrderSchema.parse(req.body);
    const userId    = req.user!.id;
    const permLevel = req.user!.permLevel ?? 1;
    const maintenanceRole = getMaintenanceRole(req.user!.groups ?? []);

    const ticket = await service.updateWorkOrder(req.params.id as string, data, userId, permLevel, maintenanceRole);
    res.json(mapTicket(ticket));
  } catch (error) {
    handleControllerError(error, res);
  }
};

/**
 * PUT /api/work-orders/:id/status
 */
export const updateStatus = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const data      = UpdateStatusSchema.parse(req.body);
    const userId    = req.user!.id;
    const permLevel = req.user!.permLevel ?? 1;
    const maintenanceRole = getMaintenanceRole(req.user!.groups ?? []);

    const ticket = await service.updateStatus(req.params.id as string, data, userId, permLevel, maintenanceRole);
    res.json(mapTicket(ticket));
  } catch (error) {
    handleControllerError(error, res);
  }
};

/**
 * PUT /api/work-orders/:id/priority
 */
export const updatePriority = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const data      = UpdatePrioritySchema.parse(req.body);
    const userId    = req.user!.id;
    const permLevel = req.user!.permLevel ?? 1;
    const groups    = req.user!.groups ?? [];
    const maintenanceRole = getMaintenanceRole(groups);

    const ticket = await service.updatePriority(req.params.id as string, data, userId, permLevel, groups, maintenanceRole);
    res.json(mapTicket(ticket));
  } catch (error) {
    handleControllerError(error, res);
  }
};

/**
 * PUT /api/work-orders/:id/assign
 */
export const assignWorkOrder = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const data      = AssignWorkOrderSchema.parse(req.body);
    const userId    = req.user!.id;
    const permLevel = req.user!.permLevel ?? 1;

    const ticket = await service.assignWorkOrder(req.params.id as string, data, userId, permLevel);
    res.json(mapTicket(ticket));
  } catch (error) {
    handleControllerError(error, res);
  }
};

/**
 * POST /api/work-orders/:id/comments
 */
export const addComment = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const data      = AddCommentSchema.parse(req.body);
    const userId    = req.user!.id;
    const permLevel = req.user!.permLevel ?? 1;
    const maintenanceRole = getMaintenanceRole(req.user!.groups ?? []);

    const comment = await service.addComment(req.params.id as string, data, userId, permLevel, maintenanceRole);
    res.status(201).json(comment);
  } catch (error) {
    handleControllerError(error, res);
  }
};

/**
 * PUT /api/work-orders/:id/comments/:commentId
 */
export const updateComment = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const data      = UpdateCommentSchema.parse(req.body);
    const userId    = req.user!.id;
    const permLevel = req.user!.permLevel ?? 1;
    const maintenanceRole = getMaintenanceRole(req.user!.groups ?? []);

    const comment = await service.updateComment(
      req.params.id as string, req.params.commentId as string, data, userId, permLevel, maintenanceRole,
    );
    res.json(comment);
  } catch (error) {
    handleControllerError(error, res);
  }
};

/**
 * DELETE /api/work-orders/:id/comments/:commentId
 */
export const deleteComment = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const userId    = req.user!.id;
    const permLevel = req.user!.permLevel ?? 1;
    const maintenanceRole = getMaintenanceRole(req.user!.groups ?? []);

    await service.deleteComment(req.params.id as string, req.params.commentId as string, userId, permLevel, maintenanceRole);
    res.status(204).send();
  } catch (error) {
    handleControllerError(error, res);
  }
};

/**
 * PUT /api/work-orders/:id/status-history/:entryId/notes
 */
export const updateStatusHistoryNotes = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const data      = UpdateHistoryNotesSchema.parse(req.body);
    const userId    = req.user!.id;
    const permLevel = req.user!.permLevel ?? 1;
    const maintenanceRole = getMaintenanceRole(req.user!.groups ?? []);

    const entry = await service.updateStatusHistoryNotes(
      req.params.id as string, req.params.entryId as string, data, userId, permLevel, maintenanceRole,
    );
    res.json(entry);
  } catch (error) {
    handleControllerError(error, res);
  }
};

/**
 * PUT /api/work-orders/:id/priority-history/:entryId/notes
 */
export const updatePriorityHistoryNotes = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const data      = UpdateHistoryNotesSchema.parse(req.body);
    const userId    = req.user!.id;
    const permLevel = req.user!.permLevel ?? 1;
    const maintenanceRole = getMaintenanceRole(req.user!.groups ?? []);

    const entry = await service.updatePriorityHistoryNotes(
      req.params.id as string, req.params.entryId as string, data, userId, permLevel, maintenanceRole,
    );
    res.json(entry);
  } catch (error) {
    handleControllerError(error, res);
  }
};

/**
 * PUT /api/work-orders/:id/description
 */
export const updateDescription = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const data      = UpdateDescriptionSchema.parse(req.body);
    const userId    = req.user!.id;
    const permLevel = req.user!.permLevel ?? 1;
    const maintenanceRole = getMaintenanceRole(req.user!.groups ?? []);

    const ticket = await service.updateDescription(req.params.id as string, data, userId, permLevel, maintenanceRole);
    res.json(mapTicket(ticket));
  } catch (error) {
    handleControllerError(error, res);
  }
};

/**
 * PUT /api/work-orders/:id/details
 */
export const updateWorkOrderDetails = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const data      = UpdateWorkOrderDetailsSchema.parse(req.body);
    const userId    = req.user!.id;
    const permLevel = req.user!.permLevel ?? 1;
    const maintenanceRole = getMaintenanceRole(req.user!.groups ?? []);

    const ticket = await service.updateWorkOrderDetails(req.params.id as string, data, userId, permLevel, maintenanceRole);
    res.json(mapTicket(ticket));
  } catch (error) {
    handleControllerError(error, res);
  }
};

// ---------------------------------------------------------------------------
// Work order groups
// ---------------------------------------------------------------------------

/**
 * GET /api/work-orders/groups
 */
export const getTicketGroups = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const query     = TicketGroupQuerySchema.parse(req.query);
    const userId    = req.user!.id;
    const permLevel = req.user!.permLevel ?? 1;
    const maintenanceRole = getMaintenanceRole(req.user!.groups ?? []);

    const groups = await service.listTicketGroups(query.includeClosed ?? false, userId, permLevel, maintenanceRole);
    res.json(groups.map(mapGroup));
  } catch (error) {
    handleControllerError(error, res);
  }
};

/**
 * POST /api/work-orders/groups
 */
export const createTicketGroup = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const data      = CreateTicketGroupSchema.parse(req.body);
    const userId    = req.user!.id;
    const permLevel = req.user!.permLevel ?? 1;
    const maintenanceRole = getMaintenanceRole(req.user!.groups ?? []);

    const result = await service.createTicketGroup(data, userId, permLevel, maintenanceRole);
    res.status(201).json({ group: mapGroup(result.group), moved: result.moved });
  } catch (error) {
    handleControllerError(error, res);
  }
};

/**
 * GET /api/work-orders/groups/:groupId
 */
export const getTicketGroup = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const userId    = req.user!.id;
    const permLevel = req.user!.permLevel ?? 1;
    const maintenanceRole = getMaintenanceRole(req.user!.groups ?? []);

    const group = await service.getTicketGroup(req.params.groupId as string, userId, permLevel, maintenanceRole);
    res.json(mapGroup(group));
  } catch (error) {
    handleControllerError(error, res);
  }
};

/**
 * PUT /api/work-orders/groups/:groupId   (rename)
 */
export const renameTicketGroup = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const data      = RenameTicketGroupSchema.parse(req.body);
    const userId    = req.user!.id;
    const permLevel = req.user!.permLevel ?? 1;
    const maintenanceRole = getMaintenanceRole(req.user!.groups ?? []);

    const group = await service.renameTicketGroup(req.params.groupId as string, data.name, userId, permLevel, maintenanceRole);
    res.json(mapGroup(group));
  } catch (error) {
    handleControllerError(error, res);
  }
};

/**
 * POST /api/work-orders/groups/:groupId/tickets
 */
export const addGroupTickets = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const data      = AddGroupTicketsSchema.parse(req.body);
    const userId    = req.user!.id;
    const permLevel = req.user!.permLevel ?? 1;
    const maintenanceRole = getMaintenanceRole(req.user!.groups ?? []);

    const result = await service.addTicketsToGroup(req.params.groupId as string, data, userId, permLevel, maintenanceRole);
    res.json({ group: mapGroup(result.group), moved: result.moved });
  } catch (error) {
    handleControllerError(error, res);
  }
};

/**
 * DELETE /api/work-orders/groups/:groupId/tickets/:ticketId
 */
export const removeGroupTicket = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const userId    = req.user!.id;
    const permLevel = req.user!.permLevel ?? 1;
    const maintenanceRole = getMaintenanceRole(req.user!.groups ?? []);

    const result = await service.removeTicketFromGroup(
      req.params.groupId as string, req.params.ticketId as string, userId, permLevel, maintenanceRole,
    );
    res.json(result);
  } catch (error) {
    handleControllerError(error, res);
  }
};

/**
 * PUT /api/work-orders/groups/:groupId/status
 */
export const setGroupStatus = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const data      = GroupStatusSchema.parse(req.body);
    const userId    = req.user!.id;
    const permLevel = req.user!.permLevel ?? 1;
    const maintenanceRole = getMaintenanceRole(req.user!.groups ?? []);

    const result = await service.setTicketGroupStatus(req.params.groupId as string, data, userId, permLevel, maintenanceRole);
    res.json({ group: mapGroup(result.group), changed: result.changed, skipped: result.skipped });
  } catch (error) {
    handleControllerError(error, res);
  }
};

/**
 * DELETE /api/work-orders/groups/:groupId   (disband)
 */
export const disbandTicketGroup = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const userId    = req.user!.id;
    const permLevel = req.user!.permLevel ?? 1;
    const maintenanceRole = getMaintenanceRole(req.user!.groups ?? []);

    await service.disbandTicketGroup(req.params.groupId as string, userId, permLevel, maintenanceRole);
    res.status(204).send();
  } catch (error) {
    handleControllerError(error, res);
  }
};

/**
 * GET /api/work-orders/input-requests/mine
 */
export const getMyInputRequests = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const userId    = req.user!.id;
    const permLevel = req.user!.permLevel ?? 1;

    const requests = await service.getMyInputRequests(userId, permLevel);
    res.json(requests.map(mapInputRequest));
  } catch (error) {
    handleControllerError(error, res);
  }
};

/**
 * POST /api/work-orders/:id/input-requests
 */
export const requestInput = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const data      = RequestInputSchema.parse(req.body);
    const userId    = req.user!.id;
    const permLevel = req.user!.permLevel ?? 1;
    const maintenanceRole = getMaintenanceRole(req.user!.groups ?? []);

    const request = await service.requestInput(req.params.id as string, data, userId, permLevel, maintenanceRole);
    res.status(201).json(mapInputRequest(request));
  } catch (error) {
    handleControllerError(error, res);
  }
};

/**
 * POST /api/work-orders/:id/input-requests/:requestId/dismiss
 */
export const dismissInputRequest = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const userId = req.user!.id;

    const request = await service.dismissInputRequest(req.params.requestId as string, userId);
    res.json(mapInputRequest(request));
  } catch (error) {
    handleControllerError(error, res);
  }
};

/**
 * POST /api/work-orders/:id/input-requests/:requestId/acknowledge   ("Respond": unlocks, submits nothing)
 */
export const acknowledgeInputRequest = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const userId = req.user!.id;

    const request = await service.acknowledgeInputRequest(req.params.id as string, req.params.requestId as string, userId);
    res.json(mapInputRequest(request));
  } catch (error) {
    handleControllerError(error, res);
  }
};

/**
 * POST /api/work-orders/:id/input-requests/:requestId/decline   (body: { reason })
 */
export const declineInputRequest = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const data   = DeclineInputRequestSchema.parse(req.body);
    const userId = req.user!.id;

    const request = await service.declineInputRequest(req.params.id as string, req.params.requestId as string, data, userId);
    res.json(mapInputRequest(request));
  } catch (error) {
    handleControllerError(error, res);
  }
};

/**
 * POST /api/work-orders/:id/input-requests/:requestId/cancel
 */
export const cancelInputRequest = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const userId = req.user!.id;

    const request = await service.cancelInputRequest(req.params.id as string, req.params.requestId as string, userId);
    res.json(mapInputRequest(request));
  } catch (error) {
    handleControllerError(error, res);
  }
};

/**
 * DELETE /api/work-orders/:id
 */
export const deleteWorkOrder = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const permLevel = req.user!.permLevel ?? 1;
    await service.deleteWorkOrder(req.params.id as string, permLevel);
    res.status(204).send();
  } catch (error) {
    handleControllerError(error, res);
  }
};
