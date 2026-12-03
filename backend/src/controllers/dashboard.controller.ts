/**
 * Dashboard controller — thin handlers.
 *
 * The user id, roles and groups come ONLY from the authenticated token (req.user), never
 * from the request. The PUT body is validated by the route (SaveDashboardLayoutSchema).
 */

import { Response } from 'express';
import { AuthRequest } from '../middleware/auth';
import { handleControllerError } from '../utils/errorHandler';
import type { SaveDashboardLayoutInput } from '../validators/dashboard.validators';
import * as dashboardService from '../services/dashboard.service';

/** GET /api/dashboard/summary */
export const summary = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const user = req.user!;
    res.json(await dashboardService.getSummary({ id: user.id, roles: user.roles ?? [], groups: user.groups ?? [] }));
  } catch (error) {
    handleControllerError(error, res);
  }
};

/** GET /api/dashboard/layout */
export const getLayout = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    res.json(await dashboardService.getLayout(req.user!.id));
  } catch (error) {
    handleControllerError(error, res);
  }
};

/** PUT /api/dashboard/layout — replaces the whole layout */
export const saveLayout = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    res.json(await dashboardService.saveLayout(req.user!.id, req.body as SaveDashboardLayoutInput));
  } catch (error) {
    handleControllerError(error, res);
  }
};

/** DELETE /api/dashboard/layout — back to the default layout */
export const resetLayout = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    res.json(await dashboardService.resetLayout(req.user!.id));
  } catch (error) {
    handleControllerError(error, res);
  }
};
