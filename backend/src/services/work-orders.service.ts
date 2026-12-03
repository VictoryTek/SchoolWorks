/**
 * Work Order Service
 *
 * Business logic for the unified work order system.
 * Handles Technology and Maintenance work orders through a single model differentiated
 * by the `department` field.
 *
 * Follows the PurchaseOrderService class pattern exactly.
 */

import { Prisma, PrismaClient, TicketStatus } from '@prisma/client';
import type { TicketInputRequest } from '@prisma/client';
import { NotFoundError, ValidationError, AuthorizationError } from '../utils/errors';
import { loggers } from '../lib/logger';
import { SettingsService } from './settings.service';
import { sendWorkOrderAssigned, sendWorkOrderClosed, sendWorkOrderLongTerm, sendWorkOrderInputRequested, sendWorkOrderInputRequestResponded, sendWorkOrderCommentAdded } from './email.service';
import { canChangeTicketPriority } from '../utils/groupAuth';
import type { MaintenanceRole } from '../utils/groupAuth';
import type { WorkOrdersSummary } from '@mgspe/shared-types';
import type {
  CreateWorkOrderDto,
  UpdateWorkOrderDto,
  UpdateStatusDto,
  AssignWorkOrderDto,
  AddCommentDto,
  WorkOrderQueryDto,
  UpdatePriorityDto,
  RequestInputDto,
  WorkOrderSortField,
  QuickFixDto,
  UpdateCommentDto,
  UpdateHistoryNotesDto,
  UpdateDescriptionDto,
  UpdateWorkOrderDetailsDto,
  CreateTicketGroupDto,
  AddGroupTicketsDto,
  GroupStatusDto,
  DeclineInputRequestDto,
} from '../validators/work-orders.validators';

/** The record a resolving action produced, so the right table gets flagged. */
type ResolvingArtifact =
  | { kind: 'comment'; id: string }
  | { kind: 'statusHistory'; id: string }
  | { kind: 'priorityHistory'; id: string };

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Valid status transitions (state machine)
// ---------------------------------------------------------------------------

/**
 * Maps each status to the set of statuses it is allowed to transition to,
 * along with the minimum permission level required.
 */
const VALID_TRANSITIONS: Record<string, { to: TicketStatus; minLevel: number }[]> = {
  OPEN: [
    { to: 'IN_PROGRESS', minLevel: 3 },
    { to: 'ON_HOLD',     minLevel: 3 },
    { to: 'LONG_TERM',   minLevel: 3 },
    { to: 'CLOSED',      minLevel: 3 },
  ],
  IN_PROGRESS: [
    { to: 'ON_HOLD',   minLevel: 3 },
    { to: 'LONG_TERM', minLevel: 3 },
    { to: 'CLOSED',    minLevel: 3 },
  ],
  ON_HOLD: [
    { to: 'IN_PROGRESS', minLevel: 3 },
    { to: 'LONG_TERM',   minLevel: 3 },
    { to: 'CLOSED',      minLevel: 3 },
  ],
  LONG_TERM: [
    { to: 'OPEN',        minLevel: 3 },
    { to: 'IN_PROGRESS', minLevel: 3 },
    { to: 'ON_HOLD',     minLevel: 3 },
    { to: 'CLOSED',      minLevel: 3 },
  ],
  CLOSED: [
    { to: 'OPEN',      minLevel: 3 },
    { to: 'ON_HOLD',   minLevel: 3 },
    { to: 'LONG_TERM', minLevel: 3 },
  ],
};

// ---------------------------------------------------------------------------
// Prisma include shapes
// ---------------------------------------------------------------------------

const WORK_ORDER_SUMMARY_INCLUDE = {
  reportedBy:       { select: { id: true, displayName: true, email: true } },
  assignedTo:       { select: { id: true, displayName: true, email: true } },
  officeLocation:   { select: { id: true, name: true } },
  room:             { select: { id: true, name: true } },
  departmentLocation: { select: { id: true, name: true } },
  workOrderCategory: { select: { id: true, name: true, module: true } },
  group:            { select: { id: true, name: true, groupType: true } },
  _count:           { select: { comments: true } },
} as const;

const WORK_ORDER_DETAIL_INCLUDE = {
  reportedBy:       { select: { id: true, displayName: true, email: true } },
  assignedTo:       { select: { id: true, displayName: true, email: true } },
  officeLocation:   { select: { id: true, name: true } },
  room:             { select: { id: true, name: true } },
  departmentLocation: { select: { id: true, name: true } },
  workOrderCategory: { select: { id: true, name: true, module: true } },
  group:            { select: { id: true, name: true, groupType: true } },
  equipment:        { select: { id: true, assetTag: true, name: true } },
  comments: {
    where:   { isInternal: false },
    orderBy: { createdAt: 'asc' as const },
    include: { author: { select: { id: true, displayName: true, email: true } } },
  },
  statusHistory: {
    orderBy: { changedAt: 'asc' as const },
    include: { changedBy: { select: { id: true, displayName: true, email: true } } },
  },
  priorityHistory: {
    orderBy: { changedAt: 'asc' as const },
    include: { changedBy: { select: { id: true, displayName: true, email: true } } },
  },
  inputRequests: {
    where:   { dismissedAt: null },
    orderBy: { createdAt: 'desc' as const },
    select: {
      id: true, message: true, createdAt: true, respondedAt: true,
      // Lock state for the recipient's Respond button, and the decline reason for the requester.
      // (A cancelled request is dismissed at the same time, so it never appears here.)
      acknowledgedAt: true, declinedAt: true, declineReason: true,
      requestedBy: { select: { id: true, displayName: true, email: true } },
      requestedOf: { select: { id: true, displayName: true, email: true } },
    },
  },
  _count: { select: { comments: true } },
} as const;

// ---------------------------------------------------------------------------
// Response type
// ---------------------------------------------------------------------------

type WorkOrderSummaryRow = Awaited<ReturnType<WorkOrderService['getWorkOrderSummaryList']>>[number];

export interface WorkOrderListResponse {
  items: (WorkOrderSummaryRow & { hasUnreadComments: boolean; hasOutgoingInputRequest: boolean })[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

// ---------------------------------------------------------------------------
// Service class
// ---------------------------------------------------------------------------

export class WorkOrderService {
  private settingsService: SettingsService;

  constructor(private prisma: PrismaClient) {
    this.settingsService = new SettingsService(prisma);
  }

  // -------------------------------------------------------------------------
  // Helpers
  // -------------------------------------------------------------------------

  /**
   * Returns paginated summary list — used internally to capture the return type.
   */
  private getWorkOrderSummaryList() {
    return this.prisma.ticket.findMany({ include: WORK_ORDER_SUMMARY_INCLUDE });
  }

  /**
   * Generate the next work order number for the given department + fiscal year.
   * Format: TECH-2026-0001 or MAINT-2026-0001
   * Accepts an optional Prisma transaction client so it can run inside $transaction.
   */
  private async generateWorkOrderNumber(
    department: string,
    fiscalYear: string,
    client?: Prisma.TransactionClient,
  ): Promise<string> {
    const db       = client ?? this.prisma;
    const prefix   = department === 'TECHNOLOGY' ? 'TECH' : 'MAINT';
    const yearPart = fiscalYear.split('-')[0] ?? String(new Date().getFullYear());

    // Find count of existing work orders matching this dept + fiscal year to derive sequence
    const count = await db.ticket.count({
      where: {
        department: department as any,
        fiscalYear,
        // Exclude temp rows that haven't been finalized yet
        NOT: { ticketNumber: { startsWith: 'TEMP-' } },
      },
    });

    const seq = String(count + 1).padStart(4, '0');
    return `${prefix}-${yearPart}-${seq}`;
  }

  /**
   * Resolve the supervisor-scoped location IDs for a user (level 4).
   */
  private async getSupervisedLocationIds(userId: string): Promise<string[]> {
    const rows = await this.prisma.locationSupervisor.findMany({
      where: { userId },
      select: { locationId: true },
    });
    return rows.map((r) => r.locationId);
  }

  /**
   * Fire-and-forget helper to send a work order assignment email.
   * Resolves assignee email, reporter name, and location name from the DB.
   */
  private async sendAssignmentEmail(
    workOrderId: string,
    workOrderNumber: string,
    department: string,
    priority: string,
    officeLocationId: string | null,
    assigneeId: string,
    reportedById: string,
    notInInventory?: boolean,
  ): Promise<void> {
    const [assignee, reporter, location] = await Promise.all([
      this.prisma.user.findUnique({ where: { id: assigneeId }, select: { email: true } }),
      this.prisma.user.findUnique({ where: { id: reportedById }, select: { displayName: true, firstName: true, lastName: true } }),
      officeLocationId ? this.prisma.officeLocation.findUnique({ where: { id: officeLocationId }, select: { name: true } }) : null,
    ]);

    if (!assignee?.email) return;

    const reporterName = (reporter?.displayName
      ?? `${reporter?.firstName ?? ''} ${reporter?.lastName ?? ''}`.trim())
      || 'Unknown';

    await sendWorkOrderAssigned(
      { workOrderNumber, department, priority, locationName: location?.name, workOrderId, notInInventory },
      assignee.email,
      reporterName,
    );
  }

  /**
   * Fire-and-forget helper to notify the submitter and every active (undismissed)
   * input-request recipient about a new comment. Opt-in via the comment composer's
   * notify switch. The commenter is never notified about their own comment.
   */
  private async sendCommentAddedEmail(
    workOrderId: string,
    workOrderNumber: string,
    department: string,
    priority: string,
    officeLocationId: string | null,
    reportedById: string | null,
    authorId: string,
    commentBody: string,
  ): Promise<void> {
    // Live requests only: someone who declined (or was cancelled) no longer has access to the
    // work order, so must not be emailed what is said on it.
    const inputRequests = await this.prisma.ticketInputRequest.findMany({
      where:  { ticketId: workOrderId, dismissedAt: null, declinedAt: null, cancelledAt: null },
      select: { requestedOfId: true },
    });

    const recipientIds = new Set<string>();
    if (reportedById) recipientIds.add(reportedById);
    for (const r of inputRequests) recipientIds.add(r.requestedOfId);
    recipientIds.delete(authorId);
    if (recipientIds.size === 0) return;

    const [recipients, location, author] = await Promise.all([
      this.prisma.user.findMany({ where: { id: { in: [...recipientIds] } }, select: { email: true } }),
      officeLocationId ? this.prisma.officeLocation.findUnique({ where: { id: officeLocationId }, select: { name: true } }) : null,
      this.prisma.user.findUnique({ where: { id: authorId }, select: { displayName: true, firstName: true, lastName: true } }),
    ]);

    const emails = recipients.map((r) => r.email).filter((e): e is string => !!e);
    if (emails.length === 0) return;

    const authorName = (author?.displayName
      ?? `${author?.firstName ?? ''} ${author?.lastName ?? ''}`.trim())
      || 'Unknown';

    await sendWorkOrderCommentAdded(
      { workOrderNumber, department, priority, locationName: location?.name, workOrderId },
      emails,
      authorName,
      commentBody,
    );
  }

  /**
   * Fire-and-forget helper to send a work order closed/completed email to the submitter.
   * Resolves reporter email and location name from the DB.
   */
  private async sendClosedEmail(
    workOrderId: string,
    workOrderNumber: string,
    department: string,
    priority: string,
    officeLocationId: string | null,
    reportedById: string,
    notes?: string | null,
  ): Promise<void> {
    const [reporter, location] = await Promise.all([
      this.prisma.user.findUnique({ where: { id: reportedById }, select: { email: true } }),
      officeLocationId ? this.prisma.officeLocation.findUnique({ where: { id: officeLocationId }, select: { name: true } }) : null,
    ]);

    if (!reporter?.email) return;

    await sendWorkOrderClosed(
      { workOrderNumber, department, priority, locationName: location?.name, workOrderId },
      reporter.email,
      notes,
    );
  }

  /**
   * Fire-and-forget helper to send a work order long-term notification to the submitter.
   * Resolves reporter email and location name from the DB.
   */
  private async sendLongTermEmail(
    workOrderId: string,
    workOrderNumber: string,
    department: string,
    priority: string,
    officeLocationId: string | null,
    reportedById: string,
    notes?: string | null,
  ): Promise<void> {
    const [reporter, location] = await Promise.all([
      this.prisma.user.findUnique({ where: { id: reportedById }, select: { email: true } }),
      officeLocationId ? this.prisma.officeLocation.findUnique({ where: { id: officeLocationId }, select: { name: true } }) : null,
    ]);

    if (!reporter?.email) return;

    await sendWorkOrderLongTerm(
      { workOrderNumber, department, priority, locationName: location?.name, workOrderId },
      reporter.email,
      notes,
    );
  }

  /**
   * True when the user has a live input request on this work order (not dismissed,
   * declined or cancelled) — a third READ-access path alongside reporter/assignee.
   * It does not grant write access: see assertTicketWriteAccess.
   */
  private async hasActiveInputRequest(ticketId: string, userId: string): Promise<boolean> {
    const request = await this.prisma.ticketInputRequest.findFirst({
      where:  { ticketId, requestedOfId: userId, dismissedAt: null, declinedAt: null, cancelledAt: null },
      select: { id: true },
    });
    return request !== null;
  }

  /**
   * True while someone has asked this user for input on the work order and the user has
   * not clicked Respond for the current round (never declined, cancelled or dismissed).
   * Deliberately NOT filtered on respondedAt: a request that was answered once becomes
   * pending again as soon as acknowledgedAt resets, which is what makes the cycle repeat.
   */
  private async hasPendingIncomingRequest(ticketId: string, userId: string): Promise<boolean> {
    const request = await this.prisma.ticketInputRequest.findFirst({
      where: {
        ticketId, requestedOfId: userId,
        dismissedAt: null, acknowledgedAt: null, declinedAt: null, cancelledAt: null,
      },
      select: { id: true },
    });
    return request !== null;
  }

  /**
   * The read-only lock. Call at the top of EVERY method that writes to a work order or its
   * comments/history, before its normal access check. Applies to everyone asked for input,
   * whatever their permission level (an admin or the assignee included).
   */
  private async assertNoPendingInputRequest(ticketId: string, userId: string): Promise<void> {
    if (await this.hasPendingIncomingRequest(ticketId, userId)) {
      throw new AuthorizationError(
        'Someone asked for your input on this work order. It is read-only until you click Respond.',
      );
    }
  }

  /**
   * READ access: a standing claim (reporter / assignee / location scope / admin) OR a live
   * input request. Use for reading and for actions an input-request recipient may take
   * without a standing claim (commenting, delegating with another request).
   */
  private async assertTicketAccess(
    ticket: { id: string; reportedById: string | null; assignedToId: string | null; officeLocationId: string | null; department: string },
    userId: string,
    permLevel: number,
    maintenanceRole?: MaintenanceRole,
  ): Promise<void> {
    if (permLevel >= 5) return;

    if (await this.hasActiveInputRequest(ticket.id, userId)) return;

    await this.assertScopedTicketAccess(ticket, userId, permLevel, maintenanceRole);
  }

  /**
   * WRITE access: a standing claim only. Being asked for input never grants more than the
   * caller's own role and location already allow on any other work order.
   */
  private async assertTicketWriteAccess(
    ticket: { id: string; reportedById: string | null; assignedToId: string | null; officeLocationId: string | null; department: string },
    userId: string,
    permLevel: number,
    maintenanceRole?: MaintenanceRole,
  ): Promise<void> {
    await this.assertScopedTicketAccess(ticket, userId, permLevel, maintenanceRole);
  }

  /**
   * What every write to a work order starts with: the read-only lock first (so a person asked
   * for input is stopped even if their role would otherwise allow the change), then the write
   * access check.
   */
  private async assertCanWriteTicket(
    ticket: { id: string; reportedById: string | null; assignedToId: string | null; officeLocationId: string | null; department: string },
    userId: string,
    permLevel: number,
    maintenanceRole?: MaintenanceRole,
  ): Promise<void> {
    await this.assertNoPendingInputRequest(ticket.id, userId);
    await this.assertTicketWriteAccess(ticket, userId, permLevel, maintenanceRole);
  }

  /**
   * Enforce location-scoped access for level-3 and level-4 users (SP-2).
   * Mirrors the scopeWhere logic in getWorkOrders so list and direct-object
   * access apply identical rules. Knows nothing about input requests.
   */
  private async assertScopedTicketAccess(
    ticket: { id: string; reportedById: string | null; assignedToId: string | null; officeLocationId: string | null; department: string },
    userId: string,
    permLevel: number,
    maintenanceRole?: MaintenanceRole,
  ): Promise<void> {
    if (permLevel >= 5) return;

    if (permLevel <= 2) {
      if (ticket.reportedById !== userId) {
        throw new AuthorizationError('You do not have access to this work order');
      }
      return;
    }

    if (permLevel === 3) {
      if (maintenanceRole === 'county_wide') {
        if (ticket.department !== 'MAINTENANCE') {
          throw new AuthorizationError('You do not have access to this work order');
        }
        return;
      }

      const locationIds = await this.getSupervisedLocationIds(userId);

      if (maintenanceRole === 'school_only') {
        if (ticket.officeLocationId && locationIds.includes(ticket.officeLocationId)) return;
        throw new AuthorizationError('You do not have access to this work order');
      }

      // Default level-3 (principals, VP, etc.)
      const inScope =
        ticket.reportedById === userId ||
        ticket.assignedToId  === userId ||
        (ticket.officeLocationId !== null && locationIds.includes(ticket.officeLocationId));
      if (!inScope) throw new AuthorizationError('You do not have access to this work order');
      return;
    }

    // permLevel === 4
    // Director of Schools sees every work order district-wide, regardless of supervised locations.
    if (maintenanceRole === 'district_wide') return;
    if (maintenanceRole === 'director') {
      // Maintenance Director sees every MAINTENANCE-department ticket district-wide,
      // regardless of supervised locations — mirrors the county_wide check above.
      if (ticket.department === 'MAINTENANCE') return;
      throw new AuthorizationError('You do not have access to this work order');
    }
    const locationIds = await this.getSupervisedLocationIds(userId);
    if (locationIds.length === 0) return; // no location assignments → unrestricted (mirrors getWorkOrders)
    if (ticket.officeLocationId && locationIds.includes(ticket.officeLocationId)) return;
    throw new AuthorizationError('You do not have access to this work order');
  }

  /**
   * Validate that a status transition is legal and the user has the required level.
   */
  private assertValidTransition(
    fromStatus: string,
    toStatus: string,
    permLevel: number,
  ): void {
    const allowed = VALID_TRANSITIONS[fromStatus] ?? [];
    const rule    = allowed.find((t) => t.to === toStatus);

    if (!rule) {
      throw new ValidationError(
        `Cannot transition work order from ${fromStatus} to ${toStatus}`,
        'status',
      );
    }

    if (permLevel < rule.minLevel) {
      throw new AuthorizationError(
        'You do not have the required permissions to perform this action.',
      );
    }
  }

  // -------------------------------------------------------------------------
  // getWorkOrders
  // -------------------------------------------------------------------------

  private buildOrderBy(
    sortBy: WorkOrderSortField,
    sortOrder: 'asc' | 'desc',
  ): Prisma.TicketOrderByWithRelationInput[] {
    switch (sortBy) {
      case 'location':
        return [
          { officeLocation: { name: sortOrder } },
          { room: { name: sortOrder } },
          { createdAt: 'desc' },
          { id: 'asc' },
        ];
      case 'category':
        return [
          { workOrderCategory: { name: sortOrder } },
          { createdAt: 'desc' },
          { id: 'asc' },
        ];
      case 'status':
        return [{ status: sortOrder }, { createdAt: 'desc' }, { id: 'asc' }];
      case 'createdAt':
      default:
        return [{ createdAt: sortOrder }, { id: 'asc' }];
    }
  }

  async getWorkOrders(
    query: WorkOrderQueryDto,
    userId: string,
    permLevel: number,
    maintenanceRole?: MaintenanceRole,
  ): Promise<WorkOrderListResponse> {
    const page  = query.page  ?? 1;
    const limit = query.limit ?? 25;
    const skip  = (page - 1) * limit;

    // Build base where clause from explicit query params
    const baseWhere: Prisma.TicketWhereInput = {};
    // County-wide maintenance workers and Maintenance Directors are restricted to
    // MAINTENANCE tickets regardless of query param
    if (maintenanceRole === 'county_wide' || maintenanceRole === 'director') {
      baseWhere.department = 'MAINTENANCE' as any;
    } else if (query.department) {
      baseWhere.department = query.department;
    }
    if (query.status)           baseWhere.status           = query.status;
    if (query.statuses && query.statuses.length > 0) baseWhere.status = { in: query.statuses };
    if (query.priority)         baseWhere.priority         = query.priority;
    if (query.officeLocationId) baseWhere.officeLocationId = query.officeLocationId;
    if (query.roomId)           baseWhere.roomId           = query.roomId;
    if (query.departmentLocationId) baseWhere.departmentLocationId = query.departmentLocationId;
    if (query.assignedToId)     baseWhere.assignedToId     = query.assignedToId;
    if (query.reportedById)     baseWhere.reportedById     = query.reportedById;
    if (query.fiscalYear)       baseWhere.fiscalYear       = query.fiscalYear;
    if (query.groupId)          baseWhere.groupId          = query.groupId;
    // groupId wins if both are sent (a specific group cannot also be "ungrouped")
    if (query.ungroupedOnly && !query.groupId) baseWhere.groupId = null;
    if (query.search) {
      baseWhere.OR = [
        { ticketNumber: { contains: query.search, mode: 'insensitive' } },
        { description:  { contains: query.search, mode: 'insensitive' } },
      ];
    }

    const scopeWhere = await this.buildScopeWhere(userId, permLevel, maintenanceRole);

    const where: Prisma.TicketWhereInput = {
      AND: [baseWhere, scopeWhere].filter(w => Object.keys(w).length > 0),
    };

    const [items, total] = await Promise.all([
      this.prisma.ticket.findMany({
        where,
        include:  WORK_ORDER_SUMMARY_INCLUDE,
        orderBy:  this.buildOrderBy(query.sortBy, query.sortOrder),
        skip,
        take:     limit,
      }),
      this.prisma.ticket.count({ where }),
    ]);

    const ownIds = items
      .filter((item) => item.reportedById === userId || item.assignedToId === userId)
      .map((item) => item.id);
    const unreadIds = await this.getUnreadTicketIds(ownIds, userId, permLevel);

    // Rows where the viewer is still waiting on someone's FIRST answer to an input request they
    // sent (one batched query for the whole page, no N+1). The list highlights these.
    const outgoing = await this.prisma.ticketInputRequest.findMany({
      where: {
        requestedById: userId,
        ticketId:      { in: items.map((item) => item.id) },
        dismissedAt: null, declinedAt: null, cancelledAt: null, respondedAt: null,
      },
      select: { ticketId: true },
    });
    const waitingIds = new Set(outgoing.map((r) => r.ticketId));

    return {
      items: items.map((item) => ({
        ...item,
        hasUnreadComments:       unreadIds.has(item.id),
        hasOutgoingInputRequest: waitingIds.has(item.id),
      })),
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    };
  }

  /**
   * The per-role visibility filter for work order queries: which tickets this user
   * may see. `{}` means unrestricted. Shared by the list and by work order groups
   * (a group is visible when one of its members is inside this scope).
   */
  private async buildScopeWhere(
    userId: string,
    permLevel: number,
    maintenanceRole?: MaintenanceRole,
  ): Promise<Prisma.TicketWhereInput> {
    // Permission-scoped visibility
    let scopeWhere: Prisma.TicketWhereInput = {};
    if (permLevel <= 2) {
      // Own work orders only
      scopeWhere = { reportedById: userId };
    } else if (permLevel === 3) {
      if (maintenanceRole === 'county_wide') {
        // No location restriction — department already forced to MAINTENANCE in baseWhere
      } else {
        const locRows = await this.prisma.locationSupervisor.findMany({
          where: { userId },
          select: { locationId: true },
        });
        const locationIds = locRows.map((r: { locationId: string }) => r.locationId);

        if (maintenanceRole === 'school_only') {
          // Strict location-only — no own/assigned fallback
          scopeWhere = { officeLocationId: { in: locationIds } };
        } else if (locationIds.length > 0) {
          // Default level-3: own + supervised location + assigned
          scopeWhere = {
            OR: [
              { reportedById: userId },
              { officeLocationId: { in: locationIds } },
              { assignedToId: userId },
            ],
          };
        } else {
          scopeWhere = { OR: [{ reportedById: userId }, { assignedToId: userId }] };
        }
      }
    } else if (permLevel === 4) {
      if (maintenanceRole === 'district_wide') {
        // Director of Schools — no location or department restriction
      } else if (maintenanceRole === 'director') {
        // No location restriction — department already forced to MAINTENANCE in baseWhere
      } else {
        // Supervisor scope — all supervised locations
        const locationIds = await this.getSupervisedLocationIds(userId);
        if (locationIds.length > 0) {
          scopeWhere = { officeLocationId: { in: locationIds } };
        }
        // If no locations, admin can still fall through to no extra scope
      }
    }
    // permLevel >= 5: no additional scope restriction

    // Grant read access to work orders where the user has an active input
    // request, alongside whatever scope already applies. Only unioned when
    // scopeWhere is non-empty — for unrestricted roles (permLevel >= 5, and
    // county_wide/director/district_wide at 3/4) scopeWhere is `{}`, which already means
    // "no restriction"; unioning into it would be a no-op.
    if (Object.keys(scopeWhere).length > 0) {
      scopeWhere = {
        OR: [scopeWhere, { inputRequests: { some: { requestedOfId: userId, dismissedAt: null, declinedAt: null, cancelledAt: null } } }],
      };
    }

    return scopeWhere;
  }

  /**
   * Computes which of the given (already own-scoped) ticket IDs have an unread
   * comment for this user: authored by someone else, not a system comment,
   * visible under the caller's internal-comment permission, and newer than the
   * viewer's last recorded TicketView for that ticket (no view = always unread).
   */
  private async getUnreadTicketIds(
    ticketIds: string[],
    userId: string,
    permLevel: number,
  ): Promise<Set<string>> {
    if (ticketIds.length === 0) return new Set();

    const [views, latestComments] = await Promise.all([
      this.prisma.ticketView.findMany({
        where:  { ticketId: { in: ticketIds }, userId },
        select: { ticketId: true, lastViewedAt: true },
      }),
      this.prisma.ticketComment.groupBy({
        by:   ['ticketId'],
        where: {
          ticketId: { in: ticketIds },
          authorId: { not: userId },
          isSystem: false,
          ...(permLevel >= 3 ? {} : { isInternal: false }),
        },
        _max: { createdAt: true },
      }),
    ]);

    const viewedAtByTicketId = new Map(views.map((v) => [v.ticketId, v.lastViewedAt]));
    const unreadIds = new Set<string>();

    for (const row of latestComments) {
      const latestCommentAt = row._max.createdAt;
      if (!latestCommentAt) continue;
      const lastViewedAt = viewedAtByTicketId.get(row.ticketId);
      if (!lastViewedAt || latestCommentAt > lastViewedAt) {
        unreadIds.add(row.ticketId);
      }
    }

    return unreadIds;
  }

  // -------------------------------------------------------------------------
  // getWorkOrderById
  // -------------------------------------------------------------------------

  async getWorkOrderById(
    id: string,
    userId: string,
    permLevel: number,
    includeInternal = false,
    maintenanceRole?: MaintenanceRole,
  ) {
    const ticket = await this.prisma.ticket.findUnique({
      where: { id },
      include: {
        ...WORK_ORDER_DETAIL_INCLUDE,
        comments: {
          where:   includeInternal ? undefined : { isInternal: false },
          orderBy: { createdAt: 'asc' },
          include: { author: { select: { id: true, displayName: true, email: true } } },
        },
      },
    });

    if (!ticket) {
      throw new NotFoundError('Work order', id);
    }

    await this.assertTicketAccess(ticket, userId, permLevel, maintenanceRole);

    await this.prisma.ticketView.upsert({
      where:  { ticketId_userId: { ticketId: id, userId } },
      update: { lastViewedAt: new Date() },
      create: { ticketId: id, userId },
    });

    return ticket;
  }

  // -------------------------------------------------------------------------
  // resolveWorkOrderNumber
  // -------------------------------------------------------------------------

  /**
   * Resolve a human-readable work order number (TECH-2026-0001) to its id so a
   * number written in text can link to the detail page. Uses the same access
   * rule as getWorkOrderById, so it never reveals more than that does. Returns
   * only the id and, unlike getWorkOrderById, records no ticket view.
   */
  async resolveWorkOrderNumber(
    ticketNumber: string,
    userId: string,
    permLevel: number,
    maintenanceRole?: MaintenanceRole,
  ): Promise<{ id: string }> {
    const ticket = await this.prisma.ticket.findUnique({
      where:  { ticketNumber },
      select: { id: true, reportedById: true, assignedToId: true, officeLocationId: true, department: true },
    });
    if (!ticket) throw new NotFoundError('Work order', ticketNumber);

    await this.assertTicketAccess(ticket, userId, permLevel, maintenanceRole);

    return { id: ticket.id };
  }

  // -------------------------------------------------------------------------
  // createWorkOrder
  // -------------------------------------------------------------------------

  /**
   * Auto-assign a work order to the primary TECHNOLOGY_ASSISTANT or MAINTENANCE_WORKER
   * at the work order's office location, based on department.
   */
  private async resolveAutoAssignee(
    department: string,
    officeLocationId: string | null | undefined,
  ): Promise<string | null> {
    if (!officeLocationId) return null;

    const supervisorType =
      department === 'TECHNOLOGY' ? 'TECHNOLOGY_ASSISTANT' : 'MAINTENANCE_WORKER';

    // Prefer the primary worker; fall back to any worker at the location
    const assignment = await this.prisma.locationSupervisor.findFirst({
      where: {
        locationId: officeLocationId,
        supervisorType,
        user: { isActive: true },
      },
      orderBy: { isPrimary: 'desc' },
      select: { userId: true },
    });

    return assignment?.userId ?? null;
  }

  /**
   * Whether staff have ever manually (re)assigned this ticket since creation,
   * detected via the exact comment shapes assignWorkOrder writes. Auto-assignment
   * at creation writes no comment, so an untouched ticket has no match. Used to
   * decide whether a location edit may re-run auto-assignment without clobbering a
   * deliberate manual assignment. Keep the prefixes in step with assignWorkOrder's
   * comment wording; the system comments written by updateWorkOrderDetails use
   * different wording on purpose so they never count as "manual".
   */
  private async hasBeenManuallyAssigned(ticketId: string): Promise<boolean> {
    const comment = await this.prisma.ticketComment.findFirst({
      where: {
        ticketId,
        isSystem: true,
        OR: [
          { body: { startsWith: 'Work order assigned to' } },
          { body: { startsWith: 'Work order unassigned by' } },
        ],
      },
      select: { id: true },
    });
    return !!comment;
  }

  async createWorkOrder(
    data: CreateWorkOrderDto,
    reportedById: string,
    // Opt-out for callers that immediately close the ticket they just created
    // (Quick Fix). Defaults to notifying, preserving every existing call site.
    options?: { notifyAssignee?: boolean },
  ) {
    const settings = await this.settingsService.getSettings();
    const fiscalYear = settings.currentFiscalYear ?? String(new Date().getFullYear());

    // Resolve equipment ID from assetTag if provided (and no explicit equipmentId)
    let resolvedEquipmentId = data.equipmentId ?? null;
    if (!resolvedEquipmentId && data.assetTag && data.department === 'TECHNOLOGY' && !data.notInInventory) {
      const equipment = await this.prisma.equipment.findFirst({
        where: { assetTag: data.assetTag },
        select: { id: true },
      });
      resolvedEquipmentId = equipment?.id ?? null;
    }

    // Enforce the selected category's asset-tag requirement (Technology only).
    // Fails closed: an asset tag is required unless a resolvable Technology
    // category explicitly waives it via requiresAssetTag = false, or the
    // reporter flagged the equipment as not in inventory.
    if (data.department === 'TECHNOLOGY' && !resolvedEquipmentId && !data.notInInventory) {
      let requiresAssetTag = true;
      if (data.categoryId) {
        const category = await this.prisma.workOrderCategory.findUnique({
          where: { id: data.categoryId },
          select: { module: true, requiresAssetTag: true },
        });
        if (category?.module === 'TECHNOLOGY') {
          requiresAssetTag = category.requiresAssetTag;
        }
      }
      if (requiresAssetTag) {
        throw new ValidationError('An asset tag is required for this category', 'equipmentId');
      }
    }

    // Resolve auto-assignee before the transaction
    const autoAssigneeId = await this.resolveAutoAssignee(
      data.department,
      data.officeLocationId,
    );

    const ticket = await this.prisma.$transaction(async (tx) => {
      // Generate a human-friendly sequential work order number within the transaction
      const workOrderNumber = await this.generateWorkOrderNumber(data.department, fiscalYear, tx);

      const created = await tx.ticket.create({
        data: {
          ticketNumber:    workOrderNumber,
          department:      data.department as any,
          status:          'OPEN',
          priority:        (data.priority ?? 'MEDIUM') as any,
          fiscalYear,
          reportedById,
          assignedToId:    autoAssigneeId,
          officeLocationId: data.officeLocationId ?? null,
          roomId:          data.roomId ?? null,
          departmentLocationId: data.departmentLocationId ?? null,
          title:           data.title ?? null,
          description:     data.description,
          category:        data.category ?? null,
          categoryId:      data.categoryId ?? null,
          equipmentId:     data.department === 'TECHNOLOGY' ? resolvedEquipmentId : null,
          notInInventory:  data.department === 'TECHNOLOGY' ? (data.notInInventory ?? false) : false,
          notInInventoryTag: data.department === 'TECHNOLOGY' && data.notInInventory
            ? (data.notInInventoryTag?.trim() || null)
            : null,
          equipmentMfg:    data.department === 'MAINTENANCE' ? (data.equipmentMfg ?? null) : null,
          equipmentModel:  data.department === 'MAINTENANCE' ? (data.equipmentModel ?? null) : null,
          equipmentSerial: data.department === 'MAINTENANCE' ? (data.equipmentSerial ?? null) : null,
        },
      });

      // Record initial status history entry
      await tx.ticketStatusHistory.create({
        data: {
          ticketId:    created.id,
          fromStatus:  null,
          toStatus:    'OPEN',
          changedById: reportedById,
          notes:       'Work order created',
        },
      });

      return created;
    });

    loggers.workOrders.info('Work order created', { ticketId: ticket.id, ticketNumber: ticket.ticketNumber, department: data.department, reportedById, autoAssignedTo: autoAssigneeId ?? 'none' });

    // Send email notification to auto-assigned worker (fire-and-forget)
    if (autoAssigneeId && (options?.notifyAssignee ?? true)) {
      this.sendAssignmentEmail(ticket.id, ticket.ticketNumber, data.department, data.priority ?? 'MEDIUM', data.officeLocationId ?? null, autoAssigneeId, reportedById, ticket.notInInventory).catch(() => {});
    }

    return this.prisma.ticket.findUnique({
      where:   { id: ticket.id },
      include: WORK_ORDER_DETAIL_INCLUDE,
    });
  }

  // -------------------------------------------------------------------------
  // quickFix
  // -------------------------------------------------------------------------

  /**
   * Create a low-priority Technology work order for a device already identified
   * on the Active Checkouts page and immediately close it, so on-the-spot fixes
   * get logged without a full incident. Requires permLevel >= 3 up front — the
   * minimum level the close step itself requires (see VALID_TRANSITIONS) — so a
   * user who could never close it doesn't end up with an orphaned open ticket.
   */
  async quickFix(
    data: QuickFixDto,
    userId: string,
    permLevel: number,
    maintenanceRole?: MaintenanceRole,
  ) {
    if (permLevel < 3) {
      throw new AuthorizationError('Quick Fix requires permission to close work orders');
    }

    const reporter = await this.prisma.user.findUnique({
      where:  { id: data.reportedByUserId },
      select: { id: true },
    });
    if (!reporter) throw new ValidationError('Person not found', 'reportedByUserId');

    // The dropdown only offers this person's own active checkouts, but a direct
    // API call must not be trusted — re-verify both sides server-side.
    let equipment: { id: string; officeLocationId: string | null } | null = null;
    let chargerTag: string | null = null;

    if (data.equipmentId) {
      equipment = await this.prisma.equipment.findFirst({
        where:  { id: data.equipmentId, isDisposed: false },
        select: { id: true, officeLocationId: true },
      });
      if (!equipment) {
        throw new ValidationError('Device not found or has been disposed', 'equipmentId');
      }

      const activeAssignment = await this.prisma.deviceAssignment.findFirst({
        where:  { equipmentId: equipment.id, userId: data.reportedByUserId, returnedAt: null },
        select: { id: true },
      });
      if (!activeAssignment) {
        throw new ValidationError('This device is not currently checked out to that person', 'equipmentId');
      }
    } else if (data.chargerId) {
      const charger = await this.prisma.charger.findFirst({
        where:  { id: data.chargerId, isDisposed: false },
        select: { id: true, serialNumber: true },
      });
      if (!charger) {
        throw new ValidationError('Charger not found or has been disposed', 'chargerId');
      }

      const activeChargerAssignment = await this.prisma.chargerAssignment.findFirst({
        where:  { chargerId: charger.id, userId: data.reportedByUserId, returnedAt: null },
        select: { id: true },
      });
      if (!activeChargerAssignment) {
        throw new ValidationError('This charger is not currently checked out to that person', 'chargerId');
      }

      // Ticket.equipmentId is an FK to `equipment`, and chargers deliberately are
      // not equipment rows — so a charger rides on the existing not-in-inventory
      // tag mechanism instead of needing a new column.
      chargerTag = charger.serialNumber;
    }

    // quickFix is opt-in per category — enforced here so the curated list is a
    // server-side rule, not just a filter the dropdown happens to apply.
    const category = await this.prisma.workOrderCategory.findUnique({
      where:  { id: data.categoryId },
      select: { id: true, module: true, isActive: true, quickFix: true },
    });
    if (!category || category.module !== 'TECHNOLOGY' || !category.isActive || !category.quickFix) {
      throw new ValidationError('Invalid category selected', 'categoryId');
    }

    const created = await this.createWorkOrder(
      {
        department:     'TECHNOLOGY',
        priority:       'LOW',
        description:    data.issue,
        categoryId:     category.id,
        equipmentId:    equipment?.id ?? null,
        // Explicit despite the schema's .default(false): the Zod-inferred
        // output type makes this required at the call site.
        notInInventory: !equipment,
        ...(chargerTag && { notInInventoryTag: `Charger ${chargerTag}` }),
        ...(equipment?.officeLocationId && { officeLocationId: equipment.officeLocationId }),
      },
      // The checked-out person, not the caller — the caller still performs the
      // close step below as themselves.
      data.reportedByUserId,
      // Quick Fix closes this ticket in the next breath; an "assigned to you"
      // email/push for an already-finished ticket is pure noise.
      { notifyAssignee: false },
    );
    if (!created) throw new NotFoundError('Work order');

    try {
      return await this.updateStatus(
        created.id,
        { status: 'CLOSED', notes: data.notes },
        userId,
        permLevel,
        maintenanceRole,
        { suppressReporterNotification: true },
      );
    } catch (err) {
      // Scope rules in assertTicketAccess can block closing this specific
      // ticket even for a caller who generally holds close permission. Return
      // the still-open ticket rather than losing track of it.
      loggers.workOrders.warn('Quick Fix could not auto-close the work order', {
        ticketId: created.id,
        userId,
        error: err instanceof Error ? err.message : String(err),
      });
      return created;
    }
  }

  // -------------------------------------------------------------------------
  // updateWorkOrder
  // -------------------------------------------------------------------------

  async updateWorkOrder(id: string, data: UpdateWorkOrderDto, userId: string, permLevel: number, maintenanceRole?: MaintenanceRole) {
    const ticket = await this.prisma.ticket.findUnique({ where: { id } });
    if (!ticket) throw new NotFoundError('Work order', id);

    await this.assertCanWriteTicket(ticket, userId, permLevel, maintenanceRole);

    const updated = await this.prisma.ticket.update({
      where: { id },
      data: {
        description:     data.description,
        // Keep the "edited" marker accurate regardless of which path changed it
        descriptionEditedAt: data.description !== undefined && data.description !== ticket.description
          ? new Date()
          : undefined,
        category:        data.category,
        categoryId:      data.categoryId,
        equipmentId:     data.equipmentId,
        // Equipment has now been found/added — clear the flag
        notInInventory:    data.equipmentId ? false : undefined,
        notInInventoryTag: data.equipmentId ? null  : undefined,
        equipmentMfg:    data.equipmentMfg,
        equipmentModel:  data.equipmentModel,
        equipmentSerial: data.equipmentSerial,
        roomId:          data.roomId,
        officeLocationId: data.officeLocationId,
        departmentLocationId: data.departmentLocationId,
      },
      include: WORK_ORDER_DETAIL_INCLUDE,
    });

    loggers.workOrders.info('Work order updated', { ticketId: id, userId });
    return updated;
  }

  // -------------------------------------------------------------------------
  // applyStatusTransition — the per-ticket part of a status change
  // -------------------------------------------------------------------------

  /**
   * Writes one status change inside the caller's transaction: the ticket row
   * (plus closedAt/resolvedAt), its TicketStatusHistory entry, and dismissal of
   * open input requests on close. The caller has already validated the
   * transition and the caller's access. Shared by single-ticket updateStatus and
   * the bulk group status change, so both behave identically.
   */
  private async applyStatusTransition(
    tx: Prisma.TransactionClient,
    ticket: { id: string; status: TicketStatus },
    toStatus: string,
    userId: string,
    notes: string | null | undefined,
    now: Date,
  ) {
    const timestamps: { resolvedAt?: Date | null; closedAt?: Date | null } = {};

    if (toStatus === 'CLOSED') {
      timestamps.closedAt = now;
    } else if (ticket.status === 'CLOSED') {
      // Reopen (to OPEN, ON_HOLD, or LONG_TERM) clears closedAt and any historical resolvedAt
      timestamps.closedAt = null;
      timestamps.resolvedAt = null;
    }

    const result = await tx.ticket.update({
      where: { id: ticket.id },
      data: {
        status: toStatus as any,
        ...timestamps,
      },
      include: WORK_ORDER_DETAIL_INCLUDE,
    });

    const historyEntry = await tx.ticketStatusHistory.create({
      data: {
        ticketId:    ticket.id,
        fromStatus:  ticket.status,
        toStatus:    toStatus as any,
        changedById: userId,
        notes:       notes ?? null,
      },
      select: { id: true },
    });

    if (toStatus === 'CLOSED') {
      await tx.ticketInputRequest.updateMany({
        where: { ticketId: ticket.id, dismissedAt: null },
        data:  { dismissedAt: now },
      });
    }

    // historyId lets a caller flag this entry (it may be the response to an input request)
    return { result, historyId: historyEntry.id };
  }

  // -------------------------------------------------------------------------
  // updateStatus
  // -------------------------------------------------------------------------

  async updateStatus(
    id: string,
    data: UpdateStatusDto,
    userId: string,
    permLevel: number,
    maintenanceRole?: MaintenanceRole,
    // Opt-out for callers that create-and-close a ticket in one request (Quick
    // Fix): the reporter is a bystander (the checked-out person), never took an
    // action, and must not be emailed/pushed. Defaults to notifying, so every
    // existing call site is unchanged.
    options?: { suppressReporterNotification?: boolean },
  ) {
    const ticket = await this.prisma.ticket.findUnique({ where: { id } });
    if (!ticket) throw new NotFoundError('Work order', id);

    this.assertValidTransition(ticket.status, data.status, permLevel);
    await this.assertCanWriteTicket(ticket, userId, permLevel, maintenanceRole);

    // Read before the change: closing dismisses every open request on the work order, which
    // would otherwise hide the caller's own request from the resolve step below.
    const incoming = await this.findOpenIncomingRequest(id, userId);

    const now = new Date();

    let historyId = '';
    const updated = await this.prisma.$transaction(async (tx) => {
      const applied = await this.applyStatusTransition(tx, ticket, data.status, userId, data.notes, now);
      historyId = applied.historyId;
      // A member of a group changed status: the group may now be fully closed (or revived).
      if (ticket.groupId) await this.settleGroup(tx, ticket.groupId);
      return applied.result;
    });

    await this.resolvePendingIncomingRequestSafely(incoming, id, userId, { kind: 'statusHistory', id: historyId });

    loggers.workOrders.info('Work order status updated', {
      ticketId: id,
      from: ticket.status,
      to: data.status,
      userId,
    });

    if (data.status === 'CLOSED' && userId !== ticket.reportedById && !options?.suppressReporterNotification) {
      this.sendClosedEmail(id, ticket.ticketNumber, ticket.department, ticket.priority, ticket.officeLocationId, ticket.reportedById, data.notes).catch(() => {});
    }

    if (data.status === 'LONG_TERM' && data.notifySubmitter && userId !== ticket.reportedById) {
      this.sendLongTermEmail(id, ticket.ticketNumber, ticket.department, ticket.priority, ticket.officeLocationId, ticket.reportedById, data.notes).catch(() => {});
    }

    return updated;
  }

  // -------------------------------------------------------------------------
  // updatePriority
  // -------------------------------------------------------------------------

  async updatePriority(
    id: string,
    data: UpdatePriorityDto,
    userId: string,
    permLevel: number,
    groups: string[],
    maintenanceRole?: MaintenanceRole,
  ) {
    const ticket = await this.prisma.ticket.findUnique({ where: { id } });
    if (!ticket) throw new NotFoundError('Work order', id);

    // Must already have (scoped) access to this ticket at all.
    await this.assertCanWriteTicket(ticket, userId, permLevel, maintenanceRole);

    // Then the specific 6-group priority-change permission.
    if (!canChangeTicketPriority(groups)) {
      throw new AuthorizationError('You do not have permission to change ticket priority');
    }

    const incoming = await this.findOpenIncomingRequest(id, userId);

    if (data.priority === ticket.priority) {
      // No-op: return current state, no history noise. Resubmitting the same priority is
      // still an action, so it resolves the round (there is nothing to flag).
      await this.resolvePendingIncomingRequestSafely(incoming, id, userId);
      return this.prisma.ticket.findUnique({ where: { id }, include: WORK_ORDER_DETAIL_INCLUDE });
    }

    let historyId = '';
    const updated = await this.prisma.$transaction(async (tx) => {
      const result = await tx.ticket.update({
        where: { id },
        data:  { priority: data.priority as any },
        include: WORK_ORDER_DETAIL_INCLUDE,
      });

      const entry = await tx.ticketPriorityHistory.create({
        data: {
          ticketId:     id,
          fromPriority: ticket.priority,
          toPriority:   data.priority as any,
          changedById:  userId,
          notes:        data.notes ?? null,
        },
        select: { id: true },
      });
      historyId = entry.id;

      return result;
    });

    loggers.workOrders.info('Work order priority updated', {
      ticketId: id, from: ticket.priority, to: data.priority, userId,
    });

    await this.resolvePendingIncomingRequestSafely(incoming, id, userId, { kind: 'priorityHistory', id: historyId });

    return updated;
  }

  // -------------------------------------------------------------------------
  // assignWorkOrder
  // -------------------------------------------------------------------------

  async assignWorkOrder(id: string, data: AssignWorkOrderDto, userId: string, permLevel: number) {
    if (permLevel < 4) {
      throw new AuthorizationError('Permission level 4+ required to assign work orders');
    }

    const ticket = await this.prisma.ticket.findUnique({ where: { id } });
    if (!ticket) throw new NotFoundError('Work order', id);

    await this.assertNoPendingInputRequest(id, userId);
    const incoming = await this.findOpenIncomingRequest(id, userId);

    const assigneeName = data.assignedToId
      ? await this.prisma.user
          .findUnique({ where: { id: data.assignedToId }, select: { displayName: true, firstName: true, lastName: true } })
          .then((u) => u?.displayName ?? `${u?.firstName ?? ''} ${u?.lastName ?? ''}`.trim() ?? 'Unknown')
      : null;

    const assignerUser = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { displayName: true, firstName: true, lastName: true },
    });
    const assignerName = assignerUser?.displayName ?? `${assignerUser?.firstName ?? ''} ${assignerUser?.lastName ?? ''}`.trim();

    let assignCommentId = '';
    const updated = await this.prisma.$transaction(async (tx) => {
      const result = await tx.ticket.update({
        where: { id },
        data:  { assignedToId: data.assignedToId },
        include: WORK_ORDER_DETAIL_INCLUDE,
      });

      const commentBody = data.assignedToId
        ? `Work order assigned to ${assigneeName} by ${assignerName}`
        : `Work order unassigned by ${assignerName}`;

      const assignComment = await tx.ticketComment.create({
        data: {
          ticketId:   id,
          authorId:   userId,
          body:       commentBody,
          isInternal: true,
          isSystem:   true,
        },
        select: { id: true },
      });
      assignCommentId = assignComment.id;

      return result;
    });

    loggers.workOrders.info('Work order assigned', { ticketId: id, assignedToId: data.assignedToId, userId });

    await this.resolvePendingIncomingRequestSafely(incoming, id, userId, { kind: 'comment', id: assignCommentId });

    // Send email notification to newly assigned user (fire-and-forget)
    if (data.assignedToId) {
      this.sendAssignmentEmail(id, ticket.ticketNumber, ticket.department, ticket.priority, ticket.officeLocationId, data.assignedToId, userId, ticket.notInInventory).catch(() => {});
    }

    return updated;
  }

  // -------------------------------------------------------------------------
  // addComment
  // -------------------------------------------------------------------------

  async addComment(
    ticketId: string,
    data: AddCommentDto,
    userId: string,
    permLevel: number,
    maintenanceRole?: MaintenanceRole,
  ) {
    const ticket = await this.prisma.ticket.findUnique({ where: { id: ticketId } });
    if (!ticket) throw new NotFoundError('Work order', ticketId);

    // Read access is enough to comment (it is how an input request is answered), but it IS
    // required: this method used to check nothing, so anyone who knew a work order's id
    // could comment on it. The read-only lock comes right after.
    await this.assertTicketAccess(ticket, userId, permLevel, maintenanceRole);
    await this.assertNoPendingInputRequest(ticketId, userId);
    const incoming = await this.findOpenIncomingRequest(ticketId, userId);

    // Only staff (level 3+) can mark comments as internal
    const isInternal = permLevel >= 3 ? data.isInternal : false;

    const comment = await this.prisma.ticketComment.create({
      data: {
        ticketId,
        authorId:   userId,
        body:       data.body,
        isInternal,
      },
      include: {
        author: { select: { id: true, displayName: true, email: true } },
      },
    });

    loggers.workOrders.info('Comment added to work order', { ticketId, commentId: comment.id, isInternal });

    await this.resolvePendingIncomingRequestSafely(incoming, ticketId, userId, { kind: 'comment', id: comment.id });

    // Opt-in. Never for an internal comment: the submitter cannot see those, and
    // would otherwise be emailed the text of a staff-only note.
    if (data.notify && !isInternal) {
      this.sendCommentAddedEmail(
        ticketId, ticket.ticketNumber, ticket.department, ticket.priority,
        ticket.officeLocationId, ticket.reportedById, userId, data.body,
      ).catch(() => {});
    }

    return comment;
  }

  // -------------------------------------------------------------------------
  // Post edit / delete — author-only, no admin override (deliberate; see
  // work-order-post-edit-delete spec). Every method here runs three gates in
  // order: (1) the row belongs to the ticket named in the URL, (2) the caller
  // still has scoped access to that ticket, (3) the caller is the author.
  // -------------------------------------------------------------------------

  /**
   * Loads a comment, asserting it belongs to `ticketId`, that the caller still
   * has access to the work order, that the caller wrote it, and that it is not
   * a system-generated comment (assignment / input request).
   */
  private async assertOwnComment(
    ticketId: string,
    commentId: string,
    userId: string,
    permLevel: number,
    maintenanceRole: MaintenanceRole,
    action: 'edit' | 'delete',
  ) {
    const comment = await this.prisma.ticketComment.findUnique({ where: { id: commentId } });
    if (!comment || comment.ticketId !== ticketId) throw new NotFoundError('Comment', commentId);

    const ticket = await this.prisma.ticket.findUnique({ where: { id: ticketId } });
    if (!ticket) throw new NotFoundError('Work order', ticketId);

    await this.assertNoPendingInputRequest(ticketId, userId);
    await this.assertTicketAccess(ticket, userId, permLevel, maintenanceRole);

    if (comment.isSystem) {
      throw new AuthorizationError(`System-generated comments cannot be ${action}d`);
    }
    if (comment.authorId !== userId) {
      throw new AuthorizationError(`You can only ${action} your own comments`);
    }

    return comment;
  }

  async updateComment(
    ticketId: string,
    commentId: string,
    data: UpdateCommentDto,
    userId: string,
    permLevel: number,
    maintenanceRole?: MaintenanceRole,
  ) {
    await this.assertOwnComment(ticketId, commentId, userId, permLevel, maintenanceRole, 'edit');

    const updated = await this.prisma.ticketComment.update({
      where: { id: commentId },
      data:  { body: data.body, editedAt: new Date() },
      include: { author: { select: { id: true, displayName: true, email: true } } },
    });

    loggers.workOrders.info('Comment edited', { ticketId, commentId, userId });
    return updated;
  }

  async deleteComment(
    ticketId: string,
    commentId: string,
    userId: string,
    permLevel: number,
    maintenanceRole?: MaintenanceRole,
  ) {
    await this.assertOwnComment(ticketId, commentId, userId, permLevel, maintenanceRole, 'delete');

    await this.prisma.ticketComment.delete({ where: { id: commentId } });

    loggers.workOrders.info('Comment deleted', { ticketId, commentId, userId });
  }

  /**
   * Edit the notes ("Actions Taken") on a status history entry. The transition
   * itself is immutable — only the note text changes, and the entry can never
   * be deleted. The seed "Work order created" entry (fromStatus === null) is
   * not editable.
   */
  async updateStatusHistoryNotes(
    ticketId: string,
    entryId: string,
    data: UpdateHistoryNotesDto,
    userId: string,
    permLevel: number,
    maintenanceRole?: MaintenanceRole,
  ) {
    const entry = await this.prisma.ticketStatusHistory.findUnique({ where: { id: entryId } });
    if (!entry || entry.ticketId !== ticketId) throw new NotFoundError('Status history entry', entryId);

    const ticket = await this.prisma.ticket.findUnique({ where: { id: ticketId } });
    if (!ticket) throw new NotFoundError('Work order', ticketId);

    await this.assertCanWriteTicket(ticket, userId, permLevel, maintenanceRole);

    if (entry.fromStatus === null) {
      throw new AuthorizationError('The work order creation entry cannot be edited');
    }
    if (entry.changedById !== userId) {
      throw new AuthorizationError('You can only edit your own notes');
    }

    const updated = await this.prisma.ticketStatusHistory.update({
      where: { id: entryId },
      data:  { notes: data.notes, notesEditedAt: new Date() },
      include: { changedBy: { select: { id: true, displayName: true, email: true } } },
    });

    loggers.workOrders.info('Status history notes edited', { ticketId, entryId, userId });
    return updated;
  }

  /**
   * Edit the notes on a priority history entry. Same shape as
   * updateStatusHistoryNotes, minus the fromStatus guard — priority history
   * has no equivalent immutable seed row.
   */
  async updatePriorityHistoryNotes(
    ticketId: string,
    entryId: string,
    data: UpdateHistoryNotesDto,
    userId: string,
    permLevel: number,
    maintenanceRole?: MaintenanceRole,
  ) {
    const entry = await this.prisma.ticketPriorityHistory.findUnique({ where: { id: entryId } });
    if (!entry || entry.ticketId !== ticketId) throw new NotFoundError('Priority history entry', entryId);

    const ticket = await this.prisma.ticket.findUnique({ where: { id: ticketId } });
    if (!ticket) throw new NotFoundError('Work order', ticketId);

    await this.assertCanWriteTicket(ticket, userId, permLevel, maintenanceRole);

    if (entry.changedById !== userId) {
      throw new AuthorizationError('You can only edit your own notes');
    }

    const updated = await this.prisma.ticketPriorityHistory.update({
      where: { id: entryId },
      data:  { notes: data.notes, notesEditedAt: new Date() },
      include: { changedBy: { select: { id: true, displayName: true, email: true } } },
    });

    loggers.workOrders.info('Priority history notes edited', { ticketId, entryId, userId });
    return updated;
  }

  /**
   * Edit the work order description. Restricted to the reporter — the person
   * who wrote it. Separate from updateWorkOrder (level 3+) because a reporter
   * is commonly level 1-2 and must not gain access to the other fields on that
   * endpoint.
   */
  async updateDescription(
    id: string,
    data: UpdateDescriptionDto,
    userId: string,
    permLevel: number,
    maintenanceRole?: MaintenanceRole,
  ) {
    const ticket = await this.prisma.ticket.findUnique({ where: { id } });
    if (!ticket) throw new NotFoundError('Work order', id);

    await this.assertCanWriteTicket(ticket, userId, permLevel, maintenanceRole);

    if (ticket.reportedById !== userId) {
      throw new AuthorizationError('You can only edit the description of a work order you submitted');
    }

    const updated = await this.prisma.ticket.update({
      where: { id },
      data:  { description: data.description, descriptionEditedAt: new Date() },
      include: WORK_ORDER_DETAIL_INCLUDE,
    });

    loggers.workOrders.info('Work order description edited', { ticketId: id, userId });
    return updated;
  }

  /**
   * Edit location, room, department/program, and category. Restricted to the
   * reporter, and only while the work order is not closed. Separate from
   * updateWorkOrder (level 3+) for the same reason as updateDescription: that
   * endpoint also exposes equipment fields a level-1/2 reporter must not touch.
   * Fields left undefined are untouched; null clears. Correcting the location also
   * re-resolves the assignee (see below).
   */
  async updateWorkOrderDetails(
    id: string,
    data: UpdateWorkOrderDetailsDto,
    userId: string,
    permLevel: number,
    maintenanceRole?: MaintenanceRole,
  ) {
    const ticket = await this.prisma.ticket.findUnique({ where: { id } });
    if (!ticket) throw new NotFoundError('Work order', id);

    await this.assertCanWriteTicket(ticket, userId, permLevel, maintenanceRole);

    if (ticket.reportedById !== userId) {
      throw new AuthorizationError('You can only edit the location, room, department, and category of a work order you submitted');
    }

    if (ticket.status === 'CLOSED') {
      throw new ValidationError('Cannot edit location, room, department, or category on a closed work order', 'status');
    }

    // The room that will be on the ticket afterwards (sent value wins, even null)
    // must belong to the location that will be on the ticket afterwards.
    const nextLocationId = data.officeLocationId !== undefined ? data.officeLocationId : ticket.officeLocationId;
    const nextRoomId     = data.roomId !== undefined ? data.roomId : ticket.roomId;
    if (nextRoomId) {
      const room = await this.prisma.room.findUnique({ where: { id: nextRoomId }, select: { locationId: true } });
      if (!room || room.locationId !== nextLocationId) {
        throw new ValidationError('The selected room does not belong to the selected location', 'roomId');
      }
    }

    if (data.categoryId) {
      const category = await this.prisma.workOrderCategory.findUnique({
        where: { id: data.categoryId },
        select: { module: true },
      });
      if (!category || category.module !== ticket.department) {
        throw new ValidationError('Invalid category selected', 'categoryId');
      }
    }

    // A corrected location re-runs auto-assignment, but only for a ticket still
    // sitting with its original auto-assignee: one staff reassigned by hand is left
    // alone. `undefined` = leave assignedToId as is.
    const locationChanging = data.officeLocationId !== undefined && data.officeLocationId !== ticket.officeLocationId;
    let newAssigneeId: string | null | undefined;
    let newAssigneeName: string | null = null;

    if (locationChanging && !(await this.hasBeenManuallyAssigned(id))) {
      const resolved = await this.resolveAutoAssignee(ticket.department, data.officeLocationId);
      // Same worker at the new location (e.g. a shared tech assistant): a real no-op.
      if (resolved !== ticket.assignedToId) {
        newAssigneeId = resolved;
        if (resolved) {
          const assignee = await this.prisma.user.findUnique({
            where: { id: resolved },
            select: { displayName: true, firstName: true, lastName: true },
          });
          newAssigneeName = (assignee?.displayName
            ?? `${assignee?.firstName ?? ''} ${assignee?.lastName ?? ''}`.trim())
            || 'Unknown';
        }
      }
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const result = await tx.ticket.update({
        where: { id },
        data: {
          officeLocationId:     data.officeLocationId,
          roomId:               data.roomId,
          departmentLocationId: data.departmentLocationId,
          category:             data.category,
          categoryId:           data.categoryId,
          assignedToId:         newAssigneeId,
        },
        include: WORK_ORDER_DETAIL_INCLUDE,
      });

      if (newAssigneeId !== undefined) {
        // Deliberately NOT assignWorkOrder's "assigned to … by …" / "unassigned by …"
        // wording: hasBeenManuallyAssigned matches those prefixes to detect a manual
        // change, and this ticket must stay eligible for another correction.
        let commentBody: string;
        if (newAssigneeId) {
          commentBody = `Work order auto-reassigned to ${newAssigneeName} after the location was corrected to ${result.officeLocation?.name ?? 'a new location'}`;
        } else if (result.officeLocation) {
          commentBody = `Work order automatically unassigned after the location was corrected to ${result.officeLocation.name} (no worker configured there)`;
        } else {
          commentBody = 'Work order automatically unassigned after its location was cleared';
        }

        await tx.ticketComment.create({
          data: { ticketId: id, authorId: userId, body: commentBody, isInternal: true, isSystem: true },
        });
      }

      return result;
    });

    loggers.workOrders.info('Work order details edited', { ticketId: id, userId });

    // Tell the newly assigned worker (fire-and-forget, as assignWorkOrder does).
    // Nobody is notified about losing the ticket, matching creation.
    if (newAssigneeId) {
      this.sendAssignmentEmail(id, updated.ticketNumber, updated.department, updated.priority, updated.officeLocationId, newAssigneeId, userId, updated.notInInventory).catch(() => {});
    }

    return updated;
  }

  // -------------------------------------------------------------------------
  // Work order groups — named bundles of related work orders
  //
  // Membership is a snapshot taken when members are added (Ticket.groupId, so a
  // ticket is in at most one group; adding it elsewhere MOVES it). A group stays
  // active until every member is CLOSED (closedAt is stamped) or a manager
  // disbands it. Every operation that touches a member runs the same per-ticket
  // access check as acting on that ticket directly.
  // -------------------------------------------------------------------------

  /** Level 3 is the level that already changes a ticket's status. */
  private assertGroupLevel(permLevel: number): void {
    if (permLevel < 3) {
      throw new AuthorizationError('Permission level 3+ required to use work order groups');
    }
  }

  /** The caller's work order scope, plus the MAINTENANCE-only fence county-wide
   *  maintenance and maintenance directors have in the list (enforced there via baseWhere). */
  private async buildGroupScopeWhere(
    userId: string,
    permLevel: number,
    maintenanceRole?: MaintenanceRole,
  ): Promise<Prisma.TicketWhereInput> {
    const scope = await this.buildScopeWhere(userId, permLevel, maintenanceRole);
    if (maintenanceRole === 'county_wide' || maintenanceRole === 'director') {
      return { AND: [scope, { department: 'MAINTENANCE' as any }] };
    }
    return scope;
  }

  /**
   * A group is visible to its creator and to anyone who can see at least one of its
   * members; otherwise it is reported as not found (its existence is not revealed).
   */
  private async loadVisibleGroup(
    groupId: string,
    userId: string,
    permLevel: number,
    maintenanceRole?: MaintenanceRole,
  ) {
    const scope = await this.buildGroupScopeWhere(userId, permLevel, maintenanceRole);
    const group = await this.prisma.ticketGroup.findFirst({
      where:  { id: groupId, OR: [{ createdById: userId }, { tickets: { some: scope } }] },
      select: { id: true, name: true, createdById: true, closedAt: true },
    });
    if (!group) throw new NotFoundError('Work order group', groupId);
    return group;
  }

  /** Rename / disband: the group's creator or a level 4+ lead. */
  private assertGroupManager(group: { createdById: string }, userId: string, permLevel: number): void {
    if (group.createdById !== userId && permLevel < 4) {
      throw new AuthorizationError('Only the creator of a group or a level 4+ lead can rename or disband it');
    }
  }

  /** Loads the requested work orders and runs the per-ticket access check on each. */
  private async loadAccessibleTickets(
    ticketIds: string[],
    userId: string,
    permLevel: number,
    maintenanceRole?: MaintenanceRole,
  ) {
    const tickets = await this.prisma.ticket.findMany({ where: { id: { in: ticketIds } } });
    if (tickets.length !== ticketIds.length) {
      throw new ValidationError('One or more of the selected work orders no longer exist', 'ticketIds');
    }
    for (const ticket of tickets) {
      await this.assertCanWriteTicket(ticket, userId, permLevel, maintenanceRole);
    }
    return tickets;
  }

  /**
   * Re-derives a group's lifecycle from its members: a group with no members is
   * deleted; one whose members are all CLOSED gets closedAt stamped; one with any
   * open member has closedAt cleared (a reopened member revives the group).
   */
  private async settleGroup(db: Prisma.TransactionClient, groupId: string): Promise<void> {
    // Touching the group row takes its row lock, so two transactions settling the same
    // group (say two technicians closing the last two open members at once) run one
    // after the other: the second then sees the first's committed changes and stamps
    // closedAt, instead of both counting the other's ticket as still open.
    const locked = await db.ticketGroup.updateMany({ where: { id: groupId }, data: { updatedAt: new Date() } });
    if (locked.count === 0) return; // group already gone

    const total = await db.ticket.count({ where: { groupId } });
    if (total === 0) {
      await db.ticketGroup.deleteMany({ where: { id: groupId } });
      return;
    }
    const open  = await db.ticket.count({ where: { groupId, status: { not: 'CLOSED' } } });
    const group = await db.ticketGroup.findUnique({ where: { id: groupId }, select: { closedAt: true } });
    if (!group) return;

    if (open === 0 && !group.closedAt) {
      await db.ticketGroup.update({ where: { id: groupId }, data: { closedAt: new Date() } });
    } else if (open > 0 && group.closedAt) {
      await db.ticketGroup.update({ where: { id: groupId }, data: { closedAt: null } });
    }
  }

  /**
   * Groups with their status breakdown and members. Counts cover the FULL stored
   * membership; the member list only includes work orders inside `scope`, so a
   * group can never show a viewer a work order they could not open.
   */
  private async hydrateGroups(groupIds: string[], scope: Prisma.TicketWhereInput) {
    if (groupIds.length === 0) return [];

    const [groups, counts, members] = await Promise.all([
      this.prisma.ticketGroup.findMany({
        where:   { id: { in: groupIds } },
        include: {
          createdBy:      { select: { id: true, displayName: true, email: true } },
          officeLocation: { select: { id: true, name: true } },
        },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.ticket.groupBy({
        by:     ['groupId', 'status'],
        where:  { groupId: { in: groupIds } },
        _count: { _all: true },
      }),
      this.prisma.ticket.findMany({
        where:   { AND: [{ groupId: { in: groupIds } }, scope] },
        select:  {
          id: true, groupId: true, ticketNumber: true, status: true, priority: true, department: true,
          description: true,
          officeLocation:    { select: { id: true, name: true } },
          reportedBy:        { select: { id: true, displayName: true, email: true } },
          workOrderCategory: { select: { id: true, name: true } },
        },
        orderBy: { ticketNumber: 'asc' },
      }),
    ]);

    return groups.map((group) => {
      const statusCounts: Record<string, number> = {};
      let memberCount = 0;
      for (const row of counts) {
        if (row.groupId !== group.id) continue;
        statusCounts[row.status] = row._count._all;
        memberCount += row._count._all;
      }
      return {
        ...group,
        memberCount,
        statusCounts,
        tickets: members.filter((m) => m.groupId === group.id),
      };
    });
  }

  async listTicketGroups(
    includeClosed: boolean,
    userId: string,
    permLevel: number,
    maintenanceRole?: MaintenanceRole,
  ) {
    this.assertGroupLevel(permLevel);
    const scope = await this.buildGroupScopeWhere(userId, permLevel, maintenanceRole);

    const visible = await this.prisma.ticketGroup.findMany({
      where: {
        ...(includeClosed ? {} : { closedAt: null }),
        OR: [{ createdById: userId }, { tickets: { some: scope } }],
      },
      select: { id: true },
    });
    return this.hydrateGroups(visible.map((g) => g.id), scope);
  }

  async getTicketGroup(
    groupId: string,
    userId: string,
    permLevel: number,
    maintenanceRole?: MaintenanceRole,
  ) {
    this.assertGroupLevel(permLevel);
    await this.loadVisibleGroup(groupId, userId, permLevel, maintenanceRole);
    return this.hydrateOneGroup(groupId, userId, permLevel, maintenanceRole);
  }

  /**
   * The response for a mutation that just succeeded. Deliberately does NOT re-run the
   * visibility check: the change is already committed (a bulk close can dismiss the
   * very input request that gave this user access), so failing the response with a
   * 404 would report an error for work that was done.
   */
  private async hydrateOneGroup(
    groupId: string,
    userId: string,
    permLevel: number,
    maintenanceRole?: MaintenanceRole,
  ) {
    const scope = await this.buildGroupScopeWhere(userId, permLevel, maintenanceRole);
    const [group] = await this.hydrateGroups([groupId], scope);
    return group;
  }

  async createTicketGroup(
    data: CreateTicketGroupDto,
    userId: string,
    permLevel: number,
    maintenanceRole?: MaintenanceRole,
  ) {
    this.assertGroupLevel(permLevel);
    const tickets = await this.loadAccessibleTickets(data.ticketIds, userId, permLevel, maintenanceRole);

    const settings   = await this.settingsService.getSettings();
    const fiscalYear = settings.currentFiscalYear ?? String(new Date().getFullYear());

    // The group carries a location label only when every seed ticket shares one.
    const locationIds = new Set(tickets.map((t) => t.officeLocationId));
    const sharedLocationId = locationIds.size === 1 ? [...locationIds][0] : null;

    // Tickets already in another group are moved; those groups are re-settled below.
    // Sorted so concurrent moves lock the old groups in one consistent order (no deadlocks).
    const previousGroupIds = [...new Set(tickets.map((t) => t.groupId).filter((g): g is string => !!g))].sort();
    const moved = tickets.filter((t) => t.groupId).length;

    const groupId = await this.prisma.$transaction(async (tx) => {
      const group = await tx.ticketGroup.create({
        data: {
          name:             data.name,
          groupType:        data.groupType,
          fiscalYear,
          createdById:      userId,
          officeLocationId: sharedLocationId,
        },
        select: { id: true },
      });
      await tx.ticket.updateMany({ where: { id: { in: data.ticketIds } }, data: { groupId: group.id } });
      for (const previous of previousGroupIds) await this.settleGroup(tx, previous);
      // Seeded entirely with closed tickets: the group is born finished.
      await this.settleGroup(tx, group.id);
      return group.id;
    });

    loggers.workOrders.info('Work order group created', { groupId, members: data.ticketIds.length, moved, userId });

    const group = await this.hydrateOneGroup(groupId, userId, permLevel, maintenanceRole);
    return { group, moved };
  }

  async renameTicketGroup(
    groupId: string,
    name: string,
    userId: string,
    permLevel: number,
    maintenanceRole?: MaintenanceRole,
  ) {
    this.assertGroupLevel(permLevel);
    const group = await this.loadVisibleGroup(groupId, userId, permLevel, maintenanceRole);
    this.assertGroupManager(group, userId, permLevel);

    await this.prisma.ticketGroup.update({ where: { id: groupId }, data: { name } });
    loggers.workOrders.info('Work order group renamed', { groupId, userId });

    return this.hydrateOneGroup(groupId, userId, permLevel, maintenanceRole);
  }

  async addTicketsToGroup(
    groupId: string,
    data: AddGroupTicketsDto,
    userId: string,
    permLevel: number,
    maintenanceRole?: MaintenanceRole,
  ) {
    this.assertGroupLevel(permLevel);
    await this.loadVisibleGroup(groupId, userId, permLevel, maintenanceRole);
    const tickets = await this.loadAccessibleTickets(data.ticketIds, userId, permLevel, maintenanceRole);

    const toAdd = tickets.filter((t) => t.groupId !== groupId);
    // Sorted so concurrent moves lock the old groups in one consistent order (no deadlocks).
    const previousGroupIds = [...new Set(toAdd.map((t) => t.groupId).filter((g): g is string => !!g))].sort();
    const moved = toAdd.filter((t) => t.groupId).length;

    if (toAdd.length > 0) {
      await this.prisma.$transaction(async (tx) => {
        await tx.ticket.updateMany({ where: { id: { in: toAdd.map((t) => t.id) } }, data: { groupId } });
        for (const previous of previousGroupIds) await this.settleGroup(tx, previous);
        await this.settleGroup(tx, groupId);
      });
    }

    loggers.workOrders.info('Work orders added to group', { groupId, added: toAdd.length, moved, userId });

    const group = await this.hydrateOneGroup(groupId, userId, permLevel, maintenanceRole);
    return { group, moved };
  }

  async removeTicketFromGroup(
    groupId: string,
    ticketId: string,
    userId: string,
    permLevel: number,
    maintenanceRole?: MaintenanceRole,
  ): Promise<{ groupDeleted: boolean }> {
    this.assertGroupLevel(permLevel);
    await this.loadVisibleGroup(groupId, userId, permLevel, maintenanceRole);

    const ticket = await this.prisma.ticket.findFirst({ where: { id: ticketId, groupId } });
    if (!ticket) throw new NotFoundError('Work order', ticketId);
    await this.assertCanWriteTicket(ticket, userId, permLevel, maintenanceRole);

    await this.prisma.$transaction(async (tx) => {
      await tx.ticket.update({ where: { id: ticketId }, data: { groupId: null } });
      await this.settleGroup(tx, groupId); // deletes the group if that was the last member
    });

    const remaining = await this.prisma.ticketGroup.count({ where: { id: groupId } });
    loggers.workOrders.info('Work order removed from group', { groupId, ticketId, userId });
    return { groupDeleted: remaining === 0 };
  }

  /**
   * Bulk status change for every member of the group. All-or-nothing: every member
   * is re-checked against the transition rules and the per-ticket access check
   * first; if any is blocked nothing changes and the blockers are named. Members
   * already at the target status are skipped. Each changed member gets its own
   * status-history row (same note) and the same submitter email a single change
   * would send.
   */
  async setTicketGroupStatus(
    groupId: string,
    data: GroupStatusDto,
    userId: string,
    permLevel: number,
    maintenanceRole?: MaintenanceRole,
  ) {
    this.assertGroupLevel(permLevel);
    await this.loadVisibleGroup(groupId, userId, permLevel, maintenanceRole);

    // The FULL stored membership, not just what this caller can see.
    const members = await this.prisma.ticket.findMany({ where: { groupId }, orderBy: { ticketNumber: 'asc' } });
    const targets = members.filter((m) => m.status !== data.status);
    const skipped = members.length - targets.length;

    const blockers: string[] = [];
    for (const member of targets) {
      try {
        this.assertValidTransition(member.status, data.status, permLevel);
        await this.assertCanWriteTicket(member, userId, permLevel, maintenanceRole);
      } catch (err) {
        // Only "not allowed" outcomes are blockers; a real failure (database, etc.)
        // must surface as an error rather than as a made-up list of work orders.
        if (err instanceof AuthorizationError || err instanceof ValidationError) {
          blockers.push(member.ticketNumber);
        } else {
          throw err;
        }
      }
    }
    if (blockers.length > 0) {
      throw new ValidationError(
        `Nothing was changed. You cannot move ${blockers.length === 1 ? 'this work order' : 'these work orders'} to ${data.status.replace('_', ' ').toLowerCase()}: ${blockers.join(', ')}`,
        'status',
      );
    }

    if (targets.length > 0) {
      const now = new Date();

      // A status change is an action like any other: for members where the caller has an
      // unlocked input request (a locked one would have blocked the change above), it answers
      // that request. Read BEFORE the change, because closing dismisses open requests.
      const incomingRows = await this.prisma.ticketInputRequest.findMany({
        where: {
          ticketId: { in: targets.map((m) => m.id) }, requestedOfId: userId,
          dismissedAt: null, declinedAt: null, cancelledAt: null,
        },
      });
      const historyIdByTicket = new Map<string, string>();

      // Generous timeout: up to a few hundred members, three writes each.
      await this.prisma.$transaction(async (tx) => {
        for (const member of targets) {
          const applied = await this.applyStatusTransition(tx, member, data.status, userId, data.notes, now);
          historyIdByTicket.set(member.id, applied.historyId);
        }
        await this.settleGroup(tx, groupId);
      }, { timeout: 30_000, maxWait: 10_000 });

      loggers.workOrders.info('Work order group status updated', {
        groupId, to: data.status, changed: targets.length, skipped, userId,
      });

      for (const incoming of incomingRows) {
        await this.resolvePendingIncomingRequestSafely(incoming, incoming.ticketId, userId, {
          kind: 'statusHistory', id: historyIdByTicket.get(incoming.ticketId)!,
        });
      }

      // Emails exactly as a single change would send them (fire-and-forget).
      for (const member of targets) {
        if (data.status === 'CLOSED' && userId !== member.reportedById) {
          this.sendClosedEmail(member.id, member.ticketNumber, member.department, member.priority, member.officeLocationId, member.reportedById, data.notes).catch(() => {});
        }
        if (data.status === 'LONG_TERM' && data.notifySubmitter && userId !== member.reportedById) {
          this.sendLongTermEmail(member.id, member.ticketNumber, member.department, member.priority, member.officeLocationId, member.reportedById, data.notes).catch(() => {});
        }
      }
    }

    const group = await this.hydrateOneGroup(groupId, userId, permLevel, maintenanceRole);
    return { group, changed: targets.length, skipped };
  }

  async disbandTicketGroup(
    groupId: string,
    userId: string,
    permLevel: number,
    maintenanceRole?: MaintenanceRole,
  ): Promise<void> {
    this.assertGroupLevel(permLevel);
    const group = await this.loadVisibleGroup(groupId, userId, permLevel, maintenanceRole);
    this.assertGroupManager(group, userId, permLevel);

    // Ungrouping a work order is acting on it, so the per-ticket access check applies to
    // every member, including ones the caller cannot see (all-or-nothing, blockers named).
    const members = await this.prisma.ticket.findMany({ where: { groupId }, orderBy: { ticketNumber: 'asc' } });
    const blockers: string[] = [];
    for (const member of members) {
      try {
        await this.assertCanWriteTicket(member, userId, permLevel, maintenanceRole);
      } catch (err) {
        if (err instanceof AuthorizationError) blockers.push(member.ticketNumber);
        else throw err;
      }
    }
    if (blockers.length > 0) {
      throw new ValidationError(
        `Nothing was changed. This group includes work orders you cannot access: ${blockers.join(', ')}`,
        'groupId',
      );
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.ticket.updateMany({ where: { groupId }, data: { groupId: null } });
      await tx.ticketGroup.delete({ where: { id: groupId } });
    });
    loggers.workOrders.info('Work order group disbanded', { groupId, userId });
  }

  // -------------------------------------------------------------------------
  // Input Requests
  // -------------------------------------------------------------------------

  /**
   * Fire-and-forget helper to send a "you've been asked for input" email.
   * Resolves recipient email and location name from the DB.
   */
  private async sendInputRequestedEmail(
    workOrderId: string,
    workOrderNumber: string,
    department: string,
    priority: string,
    officeLocationId: string | null,
    recipientId: string,
    requesterName: string,
    message?: string | null,
  ): Promise<void> {
    const [recipient, location] = await Promise.all([
      this.prisma.user.findUnique({ where: { id: recipientId }, select: { email: true } }),
      officeLocationId ? this.prisma.officeLocation.findUnique({ where: { id: officeLocationId }, select: { name: true } }) : null,
    ]);

    if (!recipient?.email) return;

    await sendWorkOrderInputRequested(
      { workOrderNumber, department, priority, locationName: location?.name, workOrderId },
      recipient.email,
      requesterName,
      message,
    );
  }

  /**
   * Fire-and-forget helper to notify the original requester that the
   * recipient has responded (commented) on the work order.
   */
  private async sendInputRequestRespondedEmail(
    workOrderId: string,
    workOrderNumber: string,
    department: string,
    priority: string,
    officeLocationId: string | null,
    requesterId: string,
    recipientName: string,
  ): Promise<void> {
    const [requester, location] = await Promise.all([
      this.prisma.user.findUnique({ where: { id: requesterId }, select: { email: true } }),
      officeLocationId ? this.prisma.officeLocation.findUnique({ where: { id: officeLocationId }, select: { name: true } }) : null,
    ]);

    if (!requester?.email) return;

    await sendWorkOrderInputRequestResponded(
      { workOrderNumber, department, priority, locationName: location?.name, workOrderId },
      requester.email,
      recipientName,
    );
  }

  /**
   * Ask another user for input on a work order. Grants them read access
   * (via hasActiveInputRequest) until the request is dismissed.
   */
  async requestInput(
    ticketId: string,
    data: RequestInputDto,
    userId: string,
    permLevel: number,
    maintenanceRole?: MaintenanceRole,
  ) {
    const ticket = await this.prisma.ticket.findUnique({ where: { id: ticketId } });
    if (!ticket) throw new NotFoundError('Work order', ticketId);

    // Caller must already have access to this ticket — otherwise this primitive would be an
    // arbitrary access-granting backdoor: a caller who can't see the ticket can't grant anyone
    // else access to it either. READ access is enough, so a person asked for input can hand the
    // question on to someone else (which counts as their response).
    await this.assertNoPendingInputRequest(ticketId, userId);
    await this.assertTicketAccess(ticket, userId, permLevel, maintenanceRole);
    const incoming = await this.findOpenIncomingRequest(ticketId, userId);

    if (data.requestedOfId === userId) {
      throw new ValidationError('You cannot request input from yourself', 'requestedOfId');
    }

    const targetUser = await this.prisma.user.findUnique({
      where:  { id: data.requestedOfId },
      select: { isActive: true, displayName: true, firstName: true, lastName: true },
    });
    if (!targetUser || !targetUser.isActive) {
      throw new ValidationError('The selected user is not available', 'requestedOfId');
    }

    // A declined or cancelled request does not block asking the same person again.
    const existing = await this.prisma.ticketInputRequest.findFirst({
      where:  { ticketId, requestedOfId: data.requestedOfId, dismissedAt: null, declinedAt: null, cancelledAt: null },
      select: { id: true },
    });
    if (existing) {
      throw new ValidationError('An active input request already exists for this user on this work order', 'requestedOfId');
    }

    const requesterUser = await this.prisma.user.findUnique({
      where:  { id: userId },
      select: { displayName: true, firstName: true, lastName: true },
    });

    const recipientName = (targetUser.displayName
      ?? `${targetUser.firstName ?? ''} ${targetUser.lastName ?? ''}`.trim())
      || 'Unknown';
    const requesterName = (requesterUser?.displayName
      ?? `${requesterUser?.firstName ?? ''} ${requesterUser?.lastName ?? ''}`.trim())
      || 'Unknown';

    let requestCommentId = '';
    const created = await this.prisma.$transaction(async (tx) => {
      const request = await tx.ticketInputRequest.create({
        data: {
          ticketId,
          requestedById: userId,
          requestedOfId: data.requestedOfId,
          message:       data.message ?? null,
        },
        include: {
          requestedBy: { select: { id: true, displayName: true, email: true } },
          requestedOf: { select: { id: true, displayName: true, email: true } },
        },
      });

      const commentBody = `Input requested from ${recipientName} by ${requesterName}${data.message ? `: ${data.message}` : ''}`;

      const requestComment = await tx.ticketComment.create({
        data: {
          ticketId,
          authorId:   userId,
          body:       commentBody,
          isInternal: false,
          isSystem:   true,
        },
        select: { id: true },
      });
      requestCommentId = requestComment.id;

      return request;
    });

    loggers.workOrders.info('Input requested on work order', {
      ticketId, requestId: created.id, requestedById: userId, requestedOfId: data.requestedOfId,
    });

    // If the caller was themselves asked for input, handing the question on is their response.
    await this.resolvePendingIncomingRequestSafely(incoming, ticketId, userId, { kind: 'comment', id: requestCommentId });

    // Send email notification to the requested user (fire-and-forget)
    this.sendInputRequestedEmail(
      ticketId, ticket.ticketNumber, ticket.department, ticket.priority, ticket.officeLocationId,
      data.requestedOfId, requesterName, data.message,
    ).catch(() => {});

    return created;
  }

  /**
   * Active input requests addressed to the caller, most recent first, with
   * scoped ticket summary fields and the reused unread-comment flag from the
   * unread-comments feature (getUnreadTicketIds) — see spec's "Deliberate
   * design simplification" note: no separate lastViewedAt mechanism here.
   */
  async getMyInputRequests(userId: string, permLevel: number) {
    const requests = await this.prisma.ticketInputRequest.findMany({
      where: {
        requestedOfId: userId,
        dismissedAt:   null,
        declinedAt:    null,
        cancelledAt:   null,
        ticket:        { status: { not: 'CLOSED' } },
      },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true, ticketId: true, message: true, createdAt: true, respondedAt: true, acknowledgedAt: true,
        requestedBy: { select: { id: true, displayName: true, email: true } },
        requestedOf: { select: { id: true, displayName: true, email: true } },
        ticket: {
          select: {
            id: true, ticketNumber: true, title: true, status: true, priority: true, department: true,
            officeLocation: { select: { id: true, name: true } },
            room:           { select: { id: true, name: true } },
          },
        },
      },
    });

    const ticketIds = requests.map((r) => r.ticketId);
    const unreadIds = await this.getUnreadTicketIds(ticketIds, userId, permLevel);

    return requests.map((r) => ({
      id:               r.id,
      ticketId:         r.ticketId,
      message:          r.message,
      createdAt:        r.createdAt,
      respondedAt:      r.respondedAt,
      acknowledgedAt:   r.acknowledgedAt,
      requestedBy:      r.requestedBy,
      requestedOf:      r.requestedOf,
      hasUnreadComment: unreadIds.has(r.ticketId),
      workOrder: {
        id:              r.ticket.id,
        workOrderNumber: r.ticket.ticketNumber,
        title:           r.ticket.title,
        status:          r.ticket.status,
        priority:        r.ticket.priority,
        department:      r.ticket.department,
        officeLocation:  r.ticket.officeLocation,
        room:            r.ticket.room,
      },
    }));
  }

  /**
   * Dismiss an input request. Idempotent — dismissing an already-dismissed
   * request succeeds as a no-op. Only the requester or the recipient may dismiss.
   */
  async dismissInputRequest(requestId: string, userId: string) {
    const request = await this.prisma.ticketInputRequest.findUnique({
      where: { id: requestId },
      include: {
        requestedBy: { select: { id: true, displayName: true, email: true } },
        requestedOf: { select: { id: true, displayName: true, email: true } },
      },
    });
    if (!request) throw new NotFoundError('Input request', requestId);

    if (request.dismissedAt) return request;

    if (request.requestedById !== userId && request.requestedOfId !== userId) {
      throw new AuthorizationError('You do not have access to this input request');
    }

    const updated = await this.prisma.ticketInputRequest.update({
      where: { id: requestId },
      data:  { dismissedAt: new Date() },
      include: {
        requestedBy: { select: { id: true, displayName: true, email: true } },
        requestedOf: { select: { id: true, displayName: true, email: true } },
      },
    });

    loggers.workOrders.info('Input request dismissed', { requestId, ticketId: request.ticketId, userId });

    return updated;
  }

  /**
   * Loads an input request for the acknowledge / decline / cancel actions: it must belong to
   * the work order in the URL, and must still be live (not dismissed, declined or cancelled).
   */
  private async loadLiveInputRequest(ticketId: string, requestId: string) {
    const request = await this.prisma.ticketInputRequest.findUnique({
      where: { id: requestId },
      include: {
        requestedBy: { select: { id: true, displayName: true, email: true } },
        requestedOf: { select: { id: true, displayName: true, email: true } },
      },
    });
    if (!request || request.ticketId !== ticketId) throw new NotFoundError('Input request', requestId);
    return request;
  }

  /**
   * "Respond": lifts the read-only lock for the CURRENT round. It submits nothing; the normal
   * composer appears and whichever action the person then takes resolves the round. Idempotent
   * within a round. Deliberately does not look at respondedAt, so it works again for round 2, 3...
   */
  async acknowledgeInputRequest(ticketId: string, requestId: string, userId: string) {
    const request = await this.loadLiveInputRequest(ticketId, requestId);
    if (request.requestedOfId !== userId) {
      throw new AuthorizationError('Only the person asked for input can respond to this request');
    }
    if (request.dismissedAt || request.declinedAt || request.cancelledAt) {
      throw new ValidationError('This input request has already been resolved');
    }
    if (request.acknowledgedAt) return request;

    const updated = await this.prisma.ticketInputRequest.update({
      where: { id: requestId },
      data:  { acknowledgedAt: new Date() },
      include: {
        requestedBy: { select: { id: true, displayName: true, email: true } },
        requestedOf: { select: { id: true, displayName: true, email: true } },
      },
    });
    loggers.workOrders.info('Input request acknowledged', { requestId, ticketId, userId });
    return updated;
  }

  /**
   * The recipient says no, with a required reason the requester can read. Only before the
   * first answer. A declined request no longer grants the recipient access (see
   * hasActiveInputRequest); the requester may dismiss it, or ask again.
   */
  async declineInputRequest(ticketId: string, requestId: string, data: DeclineInputRequestDto, userId: string) {
    const request = await this.loadLiveInputRequest(ticketId, requestId);
    if (request.requestedOfId !== userId) {
      throw new AuthorizationError('Only the person asked for input can decline this request');
    }
    if (request.dismissedAt || request.declinedAt || request.cancelledAt) {
      throw new ValidationError('This input request has already been resolved');
    }
    if (request.respondedAt) {
      throw new ValidationError('You have already responded to this request, so it can no longer be declined');
    }

    const updated = await this.prisma.ticketInputRequest.update({
      where: { id: requestId },
      data:  { declinedAt: new Date(), declineReason: data.reason },
      include: {
        requestedBy: { select: { id: true, displayName: true, email: true } },
        requestedOf: { select: { id: true, displayName: true, email: true } },
      },
    });
    loggers.workOrders.info('Input request declined', { requestId, ticketId, userId });
    return updated;
  }

  /**
   * The requester withdraws it. Only before the first answer. Also sets dismissedAt, so a
   * cancelled request is archived at once and is never returned to either side.
   */
  async cancelInputRequest(ticketId: string, requestId: string, userId: string) {
    const request = await this.loadLiveInputRequest(ticketId, requestId);
    if (request.requestedById !== userId) {
      throw new AuthorizationError('Only the person who asked for input can cancel this request');
    }
    if (request.dismissedAt || request.declinedAt || request.cancelledAt) {
      throw new ValidationError('This input request has already been resolved');
    }
    if (request.respondedAt) {
      throw new ValidationError('This request has already been answered, so it can no longer be cancelled');
    }

    const now = new Date();
    const updated = await this.prisma.ticketInputRequest.update({
      where: { id: requestId },
      data:  { cancelledAt: now, dismissedAt: now },
      include: {
        requestedBy: { select: { id: true, displayName: true, email: true } },
        requestedOf: { select: { id: true, displayName: true, email: true } },
      },
    });
    loggers.workOrders.info('Input request cancelled', { requestId, ticketId, userId });
    return updated;
  }

  /**
   * The caller's live incoming request on this work order, if any. Read BEFORE the action
   * runs: closing a work order dismisses every open request, which would otherwise hide the
   * caller's own request from the resolve step.
   */
  private async findOpenIncomingRequest(ticketId: string, userId: string): Promise<TicketInputRequest | null> {
    return this.prisma.ticketInputRequest.findFirst({
      where: { ticketId, requestedOfId: userId, dismissedAt: null, declinedAt: null, cancelledAt: null },
    });
  }

  /**
   * The caller just took a normal action (comment / status / priority / assign / another input
   * request) while they had a live request addressed to them: that action is their response.
   * Re-locks the work order for them (acknowledgedAt back to null, so Respond reappears next
   * round), stamps respondedAt the FIRST time only, flags the record the action produced so the
   * activity feed can style it, and emails the requester (every round).
   */
  private async resolvePendingIncomingRequest(
    incoming: TicketInputRequest | null,
    ticketId: string,
    userId: string,
    artifact?: ResolvingArtifact,
  ): Promise<void> {
    if (!incoming) return;

    // Callback form: the array form cannot type operations on four different models.
    await this.prisma.$transaction(async (tx) => {
      await tx.ticketInputRequest.update({
        where: { id: incoming.id },
        data: {
          acknowledgedAt: null, // the round is over: lock again
          respondedAt:    incoming.respondedAt ?? new Date(), // the first answer only
        },
      });
      if (artifact?.kind === 'comment') {
        await tx.ticketComment.update({ where: { id: artifact.id }, data: { isInputRequestResponse: true } });
      } else if (artifact?.kind === 'statusHistory') {
        await tx.ticketStatusHistory.update({ where: { id: artifact.id }, data: { isInputRequestResponse: true } });
      } else if (artifact?.kind === 'priorityHistory') {
        await tx.ticketPriorityHistory.update({ where: { id: artifact.id }, data: { isInputRequestResponse: true } });
      }
    });

    const [ticket, recipient] = await Promise.all([
      this.prisma.ticket.findUnique({ where: { id: ticketId } }),
      this.prisma.user.findUnique({
        where:  { id: userId },
        select: { displayName: true, firstName: true, lastName: true },
      }),
    ]);
    if (!ticket) return;

    const recipientName = (recipient?.displayName
      ?? `${recipient?.firstName ?? ''} ${recipient?.lastName ?? ''}`.trim())
      || 'Unknown';

    this.sendInputRequestRespondedEmail(
      ticketId, ticket.ticketNumber, ticket.department, ticket.priority, ticket.officeLocationId,
      incoming.requestedById, recipientName,
    ).catch(() => {});
  }

  /** Never lets a failure here fail the action the person took, which has already succeeded. */
  private async resolvePendingIncomingRequestSafely(
    incoming: TicketInputRequest | null,
    ticketId: string,
    userId: string,
    artifact?: ResolvingArtifact,
  ): Promise<void> {
    try {
      await this.resolvePendingIncomingRequest(incoming, ticketId, userId, artifact);
    } catch (err) {
      loggers.workOrders.warn('Failed to resolve pending input request after action', {
        ticketId, userId, error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  // -------------------------------------------------------------------------
  // deleteWorkOrder
  // -------------------------------------------------------------------------

  async deleteWorkOrder(id: string, permLevel: number) {
    if (permLevel < 5) {
      throw new AuthorizationError('Only administrators can delete work orders');
    }

    const ticket = await this.prisma.ticket.findUnique({ where: { id } });
    if (!ticket) throw new NotFoundError('Work order', id);

    await this.prisma.$transaction(async (tx) => {
      await tx.ticket.delete({ where: { id } });
      // A deleted member can leave its group fully closed (stamp it) or empty (remove it).
      if (ticket.groupId) await this.settleGroup(tx, ticket.groupId);
    });

    loggers.workOrders.info('Work order deleted', { ticketId: id, ticketNumber: ticket.ticketNumber });
  }

  // -------------------------------------------------------------------------
  // getDashboardCounts
  // -------------------------------------------------------------------------

  /**
   * The numbers on the dashboard's Work Orders card. Scoped exactly like the work order
   * list (same visibility code + the MAINTENANCE-only fence), so each number equals what
   * the caller sees in the list. Open = OPEN + IN_PROGRESS + ON_HOLD; Long-term is its own
   * count; Closed is only the last 30 days (an all-time total is not useful).
   */
  async getDashboardCounts(
    userId: string,
    permLevel: number,
    maintenanceRole?: MaintenanceRole,
  ): Promise<WorkOrdersSummary> {
    const scope = await this.buildGroupScopeWhere(userId, permLevel, maintenanceRole);
    const DAY_MS = 24 * 60 * 60 * 1000;
    const now = Date.now();
    const since7 = new Date(now - 7 * DAY_MS);
    const since30 = new Date(now - 30 * DAY_MS);
    const openStatuses: TicketStatus[] = ['OPEN', 'IN_PROGRESS', 'ON_HOLD'];

    const count = (extra: Prisma.TicketWhereInput) =>
      this.prisma.ticket.count({ where: { AND: [scope, extra] } });

    // The dashboard polls every minute, so keep the number of queries (and database
    // connections) per request small: one grouped query per breakdown instead of one count each.
    const [
      statusGroups, priorityGroups, closedLast30Days, assignedToMe, openedLast7Days, closedLast7Days, oldestOpen,
    ] = await Promise.all([
      this.prisma.ticket.groupBy({
        by: ['status'],
        where: { AND: [scope, { status: { in: [...openStatuses, 'LONG_TERM'] } }] },
        _count: { _all: true },
      }),
      this.prisma.ticket.groupBy({
        by: ['priority'],
        where: { AND: [scope, { status: { in: openStatuses } }] },
        _count: { _all: true },
      }),
      count({ status: 'CLOSED', closedAt: { gte: since30 } }),
      count({ assignedToId: userId, status: { not: 'CLOSED' } }),
      count({ createdAt: { gte: since7 } }),
      count({ status: 'CLOSED', closedAt: { gte: since7 } }),
      this.prisma.ticket.findFirst({
        where: { AND: [scope, { status: { in: openStatuses } }] },
        orderBy: { createdAt: 'asc' },
        select: { createdAt: true },
      }),
    ]);

    const byStatus = (status: TicketStatus) => statusGroups.find((g) => g.status === status)?._count._all ?? 0;
    const byPriority = (priority: string) => priorityGroups.find((g) => g.priority === priority)?._count._all ?? 0;
    const inProgress = byStatus('IN_PROGRESS');
    const onHold = byStatus('ON_HOLD');
    const open = byStatus('OPEN') + inProgress + onHold;
    const longTerm = byStatus('LONG_TERM');
    const [urgent, high, medium, low] = [byPriority('URGENT'), byPriority('HIGH'), byPriority('MEDIUM'), byPriority('LOW')];

    return {
      open,
      inProgress,
      onHold,
      longTerm,
      closedLast30Days,
      assignedToMe,
      details: [
        {
          title: 'Open by priority',
          rows: [
            { label: 'Urgent', value: urgent },
            { label: 'High', value: high },
            { label: 'Medium', value: medium },
            { label: 'Low', value: low },
          ],
        },
        {
          title: 'Activity',
          rows: [
            { label: 'Opened (7 days)', value: openedLast7Days },
            { label: 'Closed (7 days)', value: closedLast7Days },
            {
              label: 'Oldest open',
              value: oldestOpen ? Math.floor((now - oldestOpen.createdAt.getTime()) / DAY_MS) : 0,
              unit: 'days',
            },
          ],
        },
      ],
    };
  }

  // -------------------------------------------------------------------------
  // getWorkOrderSummaryStats
  // -------------------------------------------------------------------------

  async getWorkOrderStats(
    officeLocationId?: string,
    department?: string,
    fiscalYear?: string,
  ) {
    const where: any = {};
    if (officeLocationId) where.officeLocationId = officeLocationId;
    if (department)       where.department       = department;
    if (fiscalYear)       where.fiscalYear       = fiscalYear;

    const grouped = await this.prisma.ticket.groupBy({
      by:    ['status'],
      where,
      _count: { status: true },
    });

    const stats: Record<string, number> = {
      OPEN:        0,
      IN_PROGRESS: 0,
      ON_HOLD:     0,
      CLOSED:      0,
    };

    for (const row of grouped) {
      stats[row.status] = row._count.status;
    }

    return stats;
  }
}
