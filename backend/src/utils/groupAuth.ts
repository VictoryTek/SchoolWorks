/**
 * Group-based Authorization Utility
 *
 * Derives permission levels directly from the user's Entra group memberships
 * (carried in req.user.groups from the JWT), replacing the legacy DB-level
 * checkPermission middleware that queried the user_permissions table.
 *
 * The GROUP_MODULE_MAP mirrors UserSyncService constructor logic but as a pure
 * function — no DB access, no async, no side effects.
 */

import { Response, NextFunction } from 'express';
import { AuthRequest } from '../middleware/auth';

export type PermissionModuleType = 'TECHNOLOGY' | 'MAINTENANCE' | 'REQUISITIONS' | 'WORK_ORDERS' | 'FIELD_TRIPS' | 'TRANSPORTATION_REQUESTS' | 'CHECKOUT' | 'INVOICING' | 'TRANSPORTATION' | 'REPORTS';

const DEVICE_MANAGEMENT_ALLOWLIST_ENV_VARS = [
  'ENTRA_ADMIN_GROUP_ID',
  'ENTRA_TECH_ASSISTANTS_GROUP_ID',
  'ENTRA_OCBOE_LIBRARIANS_GROUP_ID',
] as const;

/**
 * Maps each env var name to the permission level it grants per module.
 * A dash (represented as 0) means the group has no grant for that module.
 *
 * Mirrors the Appendix table from the legacy_permission_removal_plan.md spec.
 */
const GROUP_MODULE_MAP: Record<PermissionModuleType, Array<[string, number]>> = {
  TECHNOLOGY: [
    ['ENTRA_ADMIN_GROUP_ID', 3],
    ['ENTRA_TECHNOLOGY_DIRECTOR_GROUP_ID', 3],
    ['ENTRA_TECH_ASSISTANTS_GROUP_ID', 3],
    ['ENTRA_DIRECTOR_OF_SCHOOLS_GROUP_ID', 2],
    ['ENTRA_ASST_DIRECTOR_OF_SCHOOLS_GROUP_ID', 2],
    ['ENTRA_FINANCE_DIRECTOR_GROUP_ID', 2],
    ['ENTRA_MAINTENANCE_DIRECTOR_GROUP_ID', 2],
    ['ENTRA_OCBOE_LIBRARIANS_GROUP_ID', 1],
  ],
  MAINTENANCE: [
    ['ENTRA_ADMIN_GROUP_ID', 3],
    ['ENTRA_DIRECTOR_OF_SCHOOLS_GROUP_ID', 3],
    ['ENTRA_ASST_DIRECTOR_OF_SCHOOLS_GROUP_ID', 3],
    ['ENTRA_MAINTENANCE_DIRECTOR_GROUP_ID', 3],
    ['ENTRA_TECH_ASSISTANTS_GROUP_ID', 2],
    ['ENTRA_FINANCE_DIRECTOR_GROUP_ID', 2],
    ['ENTRA_PRINCIPALS_GROUP_ID', 2],
    ['ENTRA_VICE_PRINCIPALS_GROUP_ID', 2],
    ['ENTRA_TRANSPORTATION_DIRECTOR_GROUP_ID', 2],
    ['ENTRA_ALL_STAFF_GROUP_ID', 1],
  ],
  REQUISITIONS: [
    ['ENTRA_ADMIN_GROUP_ID', 6],
    ['ENTRA_DIRECTOR_OF_SCHOOLS_GROUP_ID', 6],
    ['ENTRA_FINANCE_DIRECTOR_GROUP_ID', 5],
    ['ENTRA_ASST_DIRECTOR_OF_SCHOOLS_GROUP_ID', 4],
    ['ENTRA_FINANCE_PO_ENTRY_GROUP_ID', 4],
    ['ENTRA_TECHNOLOGY_DIRECTOR_GROUP_ID', 3],
    ['ENTRA_TECH_ASSISTANTS_GROUP_ID', 2],
    ['ENTRA_PRINCIPALS_GROUP_ID', 3],
    ['ENTRA_VICE_PRINCIPALS_GROUP_ID', 3],
    ['ENTRA_MAINTENANCE_DIRECTOR_GROUP_ID', 3],
    ['ENTRA_TRANSPORTATION_DIRECTOR_GROUP_ID', 3],
    ['ENTRA_SPED_DIRECTOR_GROUP_ID', 3],
    ['ENTRA_AFTERSCHOOL_DIRECTOR_GROUP_ID', 3],
    ['ENTRA_NURSE_DIRECTOR_GROUP_ID', 3],
    ['ENTRA_PRE_K_DIRECTOR_GROUP_ID', 3],
    ['ENTRA_CTE_DIRECTOR_GROUP_ID', 3],
    ['ENTRA_FOOD_SERVICES_SUPERVISOR_GROUP_ID', 3],
    ['ENTRA_FOOD_SERVICES_PO_ENTRY_GROUP_ID', 4],
    ['ENTRA_ALL_STAFF_GROUP_ID', 2],
  ],
  WORK_ORDERS: [
    ['ENTRA_ADMIN_GROUP_ID', 5],
    ['ENTRA_TECHNOLOGY_DIRECTOR_GROUP_ID', 4],
    ['ENTRA_MAINTENANCE_DIRECTOR_GROUP_ID', 4],
    ['ENTRA_DIRECTOR_OF_SCHOOLS_GROUP_ID', 4],
    ['ENTRA_TECH_ASSISTANTS_GROUP_ID', 5],
    ['ENTRA_PRINCIPALS_GROUP_ID', 3],
    ['ENTRA_VICE_PRINCIPALS_GROUP_ID', 3],
    ['ENTRA_SCHOOL_MAINTENANCE_GROUP_ID', 3],
    ['ENTRA_COUNTY_WIDE_MAINTENANCE_GROUP_ID', 3],
    ['ENTRA_FINANCE_DIRECTOR_GROUP_ID', 2],
    ['ENTRA_FOOD_SERVICES_PO_ENTRY_GROUP_ID', 2],
    ['ENTRA_ALL_STAFF_GROUP_ID', 2],
    ['ENTRA_ALL_STUDENTS_GROUP_ID', 2],  // Students: submit + view own work orders only
  ],
  FIELD_TRIPS: [
    ['ENTRA_ADMIN_GROUP_ID', 6],
    ['ENTRA_BOOKKEEPER_GROUP_ID', 7],
    ['ENTRA_FINANCE_DIRECTOR_GROUP_ID', 6],
    ['ENTRA_DIRECTOR_OF_SCHOOLS_GROUP_ID', 5],
    ['ENTRA_ASST_DIRECTOR_OF_SCHOOLS_GROUP_ID', 4],
    ['ENTRA_PRINCIPALS_GROUP_ID', 3],
    ['ENTRA_VICE_PRINCIPALS_GROUP_ID', 3],
    ['ENTRA_TECHNOLOGY_DIRECTOR_GROUP_ID', 3],
    ['ENTRA_SPED_DIRECTOR_GROUP_ID', 3],
    ['ENTRA_AFTERSCHOOL_DIRECTOR_GROUP_ID', 3],
    ['ENTRA_NURSE_DIRECTOR_GROUP_ID', 3],
    ['ENTRA_TRANSPORTATION_DIRECTOR_GROUP_ID', 3],
    ['ENTRA_TRANSPORTATION_SECRETARY_GROUP_ID', 3],  // Secretary: can approve Part C transportation
    ['ENTRA_MAINTENANCE_DIRECTOR_GROUP_ID', 3],
    ['ENTRA_ALL_STAFF_GROUP_ID', 2],
  ],
  TRANSPORTATION_REQUESTS: [
    ['ENTRA_ADMIN_GROUP_ID',                      2],
    ['ENTRA_TRANSPORTATION_SECRETARY_GROUP_ID',    2],  // Secretary: can approve/deny all
    ['ENTRA_TRANSPORTATION_DIRECTOR_GROUP_ID',     2],  // Director also gets secretary access
    ['ENTRA_DIRECTOR_OF_SCHOOLS_GROUP_ID',         2],
    ['ENTRA_ALL_STAFF_GROUP_ID',                   1],  // All staff: submit + view own
  ],
  CHECKOUT: [
    ['ENTRA_ADMIN_GROUP_ID',                    3],
    ['ENTRA_TECHNOLOGY_DIRECTOR_GROUP_ID',      3],
    ['ENTRA_TECH_ASSISTANTS_GROUP_ID',          3],
    ['ENTRA_DIRECTOR_OF_SCHOOLS_GROUP_ID',      2],
    ['ENTRA_ASST_DIRECTOR_OF_SCHOOLS_GROUP_ID', 2],
    ['ENTRA_PRINCIPALS_GROUP_ID',               2],
    ['ENTRA_VICE_PRINCIPALS_GROUP_ID',          2],
    ['ENTRA_OCBOE_LIBRARIANS_GROUP_ID',         2],
    ['ENTRA_ALL_STAFF_GROUP_ID',                1],
  ],
  INVOICING: [
    ['ENTRA_ADMIN_GROUP_ID',                    3],
    ['ENTRA_TECHNOLOGY_DIRECTOR_GROUP_ID',      3],
    ['ENTRA_TECH_ASSISTANTS_GROUP_ID',          3],
    ['ENTRA_FINANCE_DIRECTOR_GROUP_ID',         3],
    ['ENTRA_DIRECTOR_OF_SCHOOLS_GROUP_ID',      2],
    ['ENTRA_ASST_DIRECTOR_OF_SCHOOLS_GROUP_ID', 2],
    ['ENTRA_PRINCIPALS_GROUP_ID',               1],
    ['ENTRA_ALL_STAFF_GROUP_ID',                1],
  ],
  TRANSPORTATION: [
    ['ENTRA_ADMIN_GROUP_ID',                         3],
    ['ENTRA_TRANSPORTATION_DIRECTOR_GROUP_ID',        3],
    ['ENTRA_TRANSPORTATION_SECRETARY_GROUP_ID',       2],
    ['ENTRA_BUS_DRIVERS_GROUP_ID',                   1],
    ['ENTRA_ALL_STAFF_GROUP_ID',                     1],
  ],
  // Binary can-view gate for the district-wide Reports dashboard — DOS + Admin only.
  REPORTS: [
    ['ENTRA_ADMIN_GROUP_ID',                    1],
    ['ENTRA_DIRECTOR_OF_SCHOOLS_GROUP_ID',      1],
    ['ENTRA_ASST_DIRECTOR_OF_SCHOOLS_GROUP_ID', 1],
  ],
};

/**
 * Derive the effective permission level for a module from Entra group IDs.
 *
 * Iterates all configured group→level pairs for the module, finds those whose
 * env var resolves to a group ID present in the user's groups array, and
 * returns the maximum matching level (0 if none match).
 *
 * @param groupIds  - Array of Entra group IDs from req.user.groups (JWT claim)
 * @param module    - The permission module to check
 * @returns         Maximum permission level for the module, or 0 if no match
 */
export function derivePermLevelFromGroups(
  groupIds: string[],
  module: PermissionModuleType
): number {
  let highest = 0;
  for (const [envVar, level] of GROUP_MODULE_MAP[module]) {
    const gid = process.env[envVar];
    if (gid && groupIds.includes(gid) && level > highest) {
      highest = level;
    }
  }
  return highest;
}

export function getDeviceManagementAllowedGroupIds(): string[] {
  return DEVICE_MANAGEMENT_ALLOWLIST_ENV_VARS
    .map((envVar) => process.env[envVar])
    .filter((groupId): groupId is string => Boolean(groupId));
}

export function hasDeviceManagementAccess(groupIds: string[]): boolean {
  const allowedGroupIds = getDeviceManagementAllowedGroupIds();
  const normalizedUserGroups = groupIds.map((g) => g.toLowerCase());
  return allowedGroupIds.some((groupId) => normalizedUserGroups.includes(groupId.toLowerCase()));
}

export function canSeeAllLocations(groupIds: string[]): boolean {
  const allowlist = [
    process.env.ENTRA_ADMIN_GROUP_ID,
    process.env.ENTRA_OCBOE_LIBRARIANS_GROUP_ID,
  ].filter(Boolean) as string[];
  const normalized = groupIds.map((g) => g.toLowerCase());
  return allowlist.some((id) => normalized.includes(id.toLowerCase()));
}

export function isPrincipalOrVP(groupIds: string[]): boolean {
  const allowlist = [
    process.env.ENTRA_PRINCIPALS_GROUP_ID,
    process.env.ENTRA_VICE_PRINCIPALS_GROUP_ID,
  ].filter(Boolean) as string[];
  return allowlist.some((id) => groupIds.includes(id));
}

export function isTechAssistant(groupIds: string[]): boolean {
  const gid = process.env.ENTRA_TECH_ASSISTANTS_GROUP_ID;
  return Boolean(gid && groupIds.includes(gid));
}

/**
 * The personal To-Do list (dashboard card + "Add to To-Do" buttons). For now: the site
 * admin (ADMIN role) and Tech Assistants only. Widening it later is a change to this one
 * function — the /api/todos router, the auth responses (`canUseTodo`, which the UI reads)
 * and nothing else decide who qualifies.
 */
export function hasTodoAccess(roles: string[] | undefined, groupIds: string[]): boolean {
  return (roles ?? []).includes('ADMIN') || isTechAssistant(groupIds);
}

export function requireTodoAccess() {
  return (req: AuthRequest, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }

    if (!hasTodoAccess(req.user.roles, req.user.groups ?? [])) {
      res.status(403).json({
        error: 'Forbidden',
        message: 'The To-Do list is not available for this user',
      });
      return;
    }

    next();
  };
}

/**
 * requireModule — replacement middleware for checkPermission.
 *
 * Derives the user's permission level for the given module from their Entra
 * group memberships (req.user.groups) and enforces the minimum required level.
 * Sets req.user.permLevel so downstream controllers can read it.
 *
 * Behaviour:
 *   - Returns 401 if req.user is absent (unauthenticated request leaked through)
 *   - ADMIN role bypass: always allowed; permLevel set to max(derived, minLevel)
 *   - Non-ADMIN: derives level from groups; returns 403 if level < minLevel
 *   - On success: sets req.user.permLevel = derived level and calls next()
 *
 * @param module    - The permission module to check
 * @param minLevel  - Minimum required level (inclusive)
 */
export function requireModule(
  module: PermissionModuleType,
  minLevel: number
) {
  return (req: AuthRequest, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }

    const groups = req.user.groups ?? [];

    // ADMIN role bypass — still derive the real level so that workflow-stage
    // approval gates (Finance Director ≥5, Director of Schools ≥6) reflect
    // actual group membership rather than a blanket maximum.
    if (req.user.roles?.includes('ADMIN')) {
      req.user.permLevel = Math.max(derivePermLevelFromGroups(groups, module), minLevel);
      next();
      return;
    }

    const level = derivePermLevelFromGroups(groups, module);

    if (level < minLevel) {
      res.status(403).json({
        error: 'Forbidden',
        message: `Requires ${module} level ${minLevel}`,
      });
      return;
    }

    req.user.permLevel = level;
    next();
  };
}

export function isCountyWideMaintenance(groups: string[]): boolean {
  const gid = process.env.ENTRA_COUNTY_WIDE_MAINTENANCE_GROUP_ID;
  return Boolean(gid && groups.includes(gid));
}

export function isSchoolMaintenanceWorker(groups: string[]): boolean {
  const gid = process.env.ENTRA_SCHOOL_MAINTENANCE_GROUP_ID;
  return Boolean(gid && groups.includes(gid));
}

export function isMaintenanceDirector(groups: string[]): boolean {
  const gid = process.env.ENTRA_MAINTENANCE_DIRECTOR_GROUP_ID;
  return Boolean(gid && groups.includes(gid));
}

export function isDirectorOfSchools(groups: string[]): boolean {
  const gid = process.env.ENTRA_DIRECTOR_OF_SCHOOLS_GROUP_ID;
  return Boolean(gid && groups.includes(gid));
}

export type MaintenanceRole = 'district_wide' | 'county_wide' | 'school_only' | 'director' | undefined;

/** The work-order visibility role implied by a user's Entra groups (shared by the work order list and the dashboard). */
export function getMaintenanceRole(groups: string[]): MaintenanceRole {
  // Director of Schools sees every work order — checked first since it is a superset of the maintenance scopes
  if (isDirectorOfSchools(groups)) return 'district_wide';
  if (isCountyWideMaintenance(groups)) return 'county_wide';
  if (isSchoolMaintenanceWorker(groups)) return 'school_only';
  if (isMaintenanceDirector(groups)) return 'director';
  return undefined;
}

const TICKET_PRIORITY_CHANGE_GROUP_ENV_VARS = [
  'ENTRA_ADMIN_GROUP_ID',
  'ENTRA_TECH_ASSISTANTS_GROUP_ID',
  'ENTRA_COUNTY_WIDE_MAINTENANCE_GROUP_ID',
  'ENTRA_SCHOOL_MAINTENANCE_GROUP_ID',
  'ENTRA_MAINTENANCE_DIRECTOR_GROUP_ID',
  'ENTRA_TECHNOLOGY_DIRECTOR_GROUP_ID',
] as const;

export function canChangeTicketPriority(groupIds: string[]): boolean {
  const allowlist = TICKET_PRIORITY_CHANGE_GROUP_ENV_VARS
    .map((envVar) => process.env[envVar])
    .filter((id): id is string => Boolean(id));
  return allowlist.some((id) => groupIds.includes(id));
}

const WORK_ORDER_DEFAULT_TECHNOLOGY_GROUP_ENV_VARS = [
  'ENTRA_ADMIN_GROUP_ID',
  'ENTRA_TECH_ASSISTANTS_GROUP_ID',
  'ENTRA_TECHNOLOGY_DIRECTOR_GROUP_ID',
] as const;

const WORK_ORDER_DEFAULT_MAINTENANCE_GROUP_ENV_VARS = [
  'ENTRA_COUNTY_WIDE_MAINTENANCE_GROUP_ID',
  'ENTRA_SCHOOL_MAINTENANCE_GROUP_ID',
  'ENTRA_MAINTENANCE_DIRECTOR_GROUP_ID',
] as const;

export function getDefaultWorkOrderDepartment(groupIds: string[]): 'TECHNOLOGY' | 'MAINTENANCE' | null {
  const inAllowlist = (envVars: readonly string[]) =>
    envVars.some((envVar) => {
      const gid = process.env[envVar];
      return gid && groupIds.includes(gid);
    });

  if (inAllowlist(WORK_ORDER_DEFAULT_TECHNOLOGY_GROUP_ENV_VARS)) return 'TECHNOLOGY';
  if (inAllowlist(WORK_ORDER_DEFAULT_MAINTENANCE_GROUP_ENV_VARS)) return 'MAINTENANCE';
  return null;
}

/**
 * Entra group IDs allowed to be assigned a MAINTENANCE-department work order
 * (Assign To / Request Input pickers). Same three groups that make up the
 * MAINTENANCE half of getDefaultWorkOrderDepartment().
 */
export function getMaintenanceAssignableGroupIds(): string[] {
  return WORK_ORDER_DEFAULT_MAINTENANCE_GROUP_ENV_VARS
    .map((envVar) => process.env[envVar])
    .filter((groupId): groupId is string => Boolean(groupId));
}

const EQUIPMENT_SEARCH_GROUP_ENV_VARS = [
  'ENTRA_PRINCIPALS_GROUP_ID',
  'ENTRA_VICE_PRINCIPALS_GROUP_ID',
  'ENTRA_SCHOOL_MAINTENANCE_GROUP_ID',
  'ENTRA_COUNTY_WIDE_MAINTENANCE_GROUP_ID',
  'ENTRA_TRANSPORTATION_DIRECTOR_GROUP_ID',
  'ENTRA_ALL_STAFF_GROUP_ID',
] as const;

/**
 * Additional roles allowed to use the equipment typeahead search (used to
 * attach an asset tag when submitting a work order) without granting the
 * full TECHNOLOGY module, which also exposes full inventory detail/pricing.
 */
export function canSearchEquipment(groupIds: string[]): boolean {
  const allowlist = EQUIPMENT_SEARCH_GROUP_ENV_VARS
    .map((envVar) => process.env[envVar])
    .filter((id): id is string => Boolean(id));
  return allowlist.some((id) => groupIds.includes(id));
}

/**
 * requireEquipmentSearchAccess — gate for GET /api/inventory/search only.
 *
 * Allows: ADMIN role, existing TECHNOLOGY level 1+ groups, or the additional
 * EQUIPMENT_SEARCH_GROUP_ENV_VARS allowlist (Principals, VPs, School/County-Wide
 * Maintenance, Transportation Director, All Staff). Does not grant any other
 * TECHNOLOGY-gated route.
 */
export function requireEquipmentSearchAccess() {
  return (req: AuthRequest, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }

    const groups = req.user.groups ?? [];
    const techLevel = derivePermLevelFromGroups(groups, 'TECHNOLOGY');

    if (req.user.roles?.includes('ADMIN') || techLevel >= 1 || canSearchEquipment(groups)) {
      req.user.permLevel = Math.max(techLevel, 1);
      next();
      return;
    }

    res.status(403).json({
      error: 'Forbidden',
      message: 'Requires equipment search access',
    });
  };
}

export function requireDeviceManagementAccess() {
  return (req: AuthRequest, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }

    if (!hasDeviceManagementAccess(req.user.groups ?? [])) {
      res.status(403).json({
        error: 'Forbidden',
        message: 'Device Management access is not permitted for this user',
      });
      return;
    }

    next();
  };
}

/**
 * Narrower than DEVICE_MANAGEMENT_ALLOWLIST_ENV_VARS — Admin + Tech Assistants
 * only. Used by Device Management sub-features that Librarians should not
 * reach (Intune Actions, Component Prices, DM Reports), while Librarians keep
 * the broader hasDeviceManagementAccess() grant for checkout/check-in,
 * incidents, repair tickets, invoices, and barcode generation.
 */
const DEVICE_MANAGEMENT_ELEVATED_ALLOWLIST_ENV_VARS = [
  'ENTRA_ADMIN_GROUP_ID',
  'ENTRA_TECH_ASSISTANTS_GROUP_ID',
] as const;

export function hasDeviceManagementElevatedAccess(groupIds: string[]): boolean {
  const allowedGroupIds = DEVICE_MANAGEMENT_ELEVATED_ALLOWLIST_ENV_VARS
    .map((envVar) => process.env[envVar])
    .filter((groupId): groupId is string => Boolean(groupId));
  const normalizedUserGroups = groupIds.map((g) => g.toLowerCase());
  return allowedGroupIds.some((groupId) => normalizedUserGroups.includes(groupId.toLowerCase()));
}

export function requireDeviceManagementElevatedAccess() {
  return (req: AuthRequest, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }

    if (!hasDeviceManagementElevatedAccess(req.user.groups ?? [])) {
      res.status(403).json({
        error: 'Forbidden',
        message: 'This Device Management feature is not permitted for this user',
      });
      return;
    }

    next();
  };
}

/**
 * Superset of DEVICE_MANAGEMENT_ALLOWLIST_ENV_VARS plus the two director groups — grants
 * district-wide, read-only visibility into the Device Management Dashboard specifically
 * (not the rest of Device Management, which stays gated by hasDeviceManagementAccess).
 */
const DASHBOARD_ACCESS_ALLOWLIST_ENV_VARS = [
  ...DEVICE_MANAGEMENT_ALLOWLIST_ENV_VARS,
  'ENTRA_DIRECTOR_OF_SCHOOLS_GROUP_ID',
  'ENTRA_ASST_DIRECTOR_OF_SCHOOLS_GROUP_ID',
] as const;

export function hasDashboardAccess(groupIds: string[]): boolean {
  const allowedGroupIds = DASHBOARD_ACCESS_ALLOWLIST_ENV_VARS
    .map((envVar) => process.env[envVar])
    .filter((groupId): groupId is string => Boolean(groupId));
  const normalizedUserGroups = groupIds.map((g) => g.toLowerCase());
  return allowedGroupIds.some((groupId) => normalizedUserGroups.includes(groupId.toLowerCase()));
}

export function requireDashboardAccess() {
  return (req: AuthRequest, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }

    if (!hasDashboardAccess(req.user.groups ?? [])) {
      res.status(403).json({
        error: 'Forbidden',
        message: 'Device Management Dashboard access is not permitted for this user',
      });
      return;
    }

    next();
  };
}

/** Admin, Director of Schools, Assistant Director of Schools — see the dashboard district-wide, unscoped. */
export function isDistrictWideDashboardViewer(groupIds: string[]): boolean {
  const allowlist = [
    process.env.ENTRA_ADMIN_GROUP_ID,
    process.env.ENTRA_DIRECTOR_OF_SCHOOLS_GROUP_ID,
    process.env.ENTRA_ASST_DIRECTOR_OF_SCHOOLS_GROUP_ID,
  ].filter(Boolean) as string[];
  return allowlist.some((id) => groupIds.includes(id));
}

export function isLibrarian(groupIds: string[]): boolean {
  const gid = process.env.ENTRA_OCBOE_LIBRARIANS_GROUP_ID;
  return Boolean(gid && groupIds.includes(gid));
}

/**
 * Ordered highest-priority-first: the first matching group's label is the user's
 * displayed role. Director/leadership groups are listed before ENTRA_ALL_STAFF_GROUP_ID
 * so that a Director (who is typically also in All Staff) shows their specific title
 * rather than the generic "Staff" fallback.
 */
const ROLE_LABEL_PRIORITY: Array<[string, string]> = [
  ['ENTRA_ADMIN_GROUP_ID', 'Admin'],
  ['ENTRA_DIRECTOR_OF_SCHOOLS_GROUP_ID', 'Director of Schools'],
  ['ENTRA_ASST_DIRECTOR_OF_SCHOOLS_GROUP_ID', 'Assistant Director of Schools'],
  ['ENTRA_FINANCE_DIRECTOR_GROUP_ID', 'Finance Director'],
  ['ENTRA_BOOKKEEPER_GROUP_ID', 'Bookkeeper'],
  ['ENTRA_TECHNOLOGY_DIRECTOR_GROUP_ID', 'Technology Director'],
  ['ENTRA_MAINTENANCE_DIRECTOR_GROUP_ID', 'Maintenance Director'],
  ['ENTRA_TRANSPORTATION_DIRECTOR_GROUP_ID', 'Transportation Director'],
  ['ENTRA_SPED_DIRECTOR_GROUP_ID', 'SPED Director'],
  ['ENTRA_AFTERSCHOOL_DIRECTOR_GROUP_ID', 'Afterschool Director'],
  ['ENTRA_NURSE_DIRECTOR_GROUP_ID', 'Nurse Director'],
  ['ENTRA_PRE_K_DIRECTOR_GROUP_ID', 'Pre-K Director'],
  ['ENTRA_CTE_DIRECTOR_GROUP_ID', 'CTE Director'],
  ['ENTRA_FOOD_SERVICES_SUPERVISOR_GROUP_ID', 'Food Services Supervisor'],
  ['ENTRA_PRINCIPALS_GROUP_ID', 'Principal'],
  ['ENTRA_VICE_PRINCIPALS_GROUP_ID', 'Vice Principal'],
  ['ENTRA_FINANCE_PO_ENTRY_GROUP_ID', 'Finance PO Entry'],
  ['ENTRA_FOOD_SERVICES_PO_ENTRY_GROUP_ID', 'Food Services PO Entry'],
  ['ENTRA_TRANSPORTATION_SECRETARY_GROUP_ID', 'Transportation Secretary'],
  ['ENTRA_TECH_ASSISTANTS_GROUP_ID', 'Tech Assistant'],
  ['ENTRA_OCBOE_LIBRARIANS_GROUP_ID', 'Librarian'],
  ['ENTRA_COUNTY_WIDE_MAINTENANCE_GROUP_ID', 'County-Wide Maintenance'],
  ['ENTRA_SCHOOL_MAINTENANCE_GROUP_ID', 'School Maintenance'],
  ['ENTRA_ALL_STAFF_GROUP_ID', 'Staff'],
  ['ENTRA_ALL_STUDENTS_GROUP_ID', 'Student'],
];

/**
 * Derives the single display label for a user's role badge from their highest-priority
 * matching Entra group. Returns null if the user is in no recognised group.
 */
export function getPrimaryRoleLabel(groupIds: string[]): string | null {
  for (const [envVar, label] of ROLE_LABEL_PRIORITY) {
    const gid = process.env[envVar];
    if (gid && groupIds.includes(gid)) return label;
  }
  return null;
}
