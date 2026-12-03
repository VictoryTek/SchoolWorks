/**
 * Reports controller — thin handlers. The query is parsed here (Express 5 makes req.query
 * read-only, so the validation middleware can't replace it); a bad query is a ZodError,
 * which handleControllerError turns into a 400.
 */

import { Response } from 'express';
import { AuthRequest } from '../middleware/auth';
import { handleControllerError } from '../utils/errorHandler';
import { ReportsQuerySchema } from '../validators/reports.validators';
import * as service from '../services/reports.service';

/** GET /api/reports/overview */
export const getOverview = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    res.json(await service.getOverviewReport(ReportsQuerySchema.parse(req.query)));
  } catch (error) {
    handleControllerError(error, res);
  }
};

/** GET /api/reports/work-orders */
export const getWorkOrders = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    res.json(await service.getWorkOrdersReport(ReportsQuerySchema.parse(req.query)));
  } catch (error) {
    handleControllerError(error, res);
  }
};

/** GET /api/reports/device-incidents */
export const getDeviceIncidents = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    res.json(await service.getDeviceIncidentsReport(ReportsQuerySchema.parse(req.query)));
  } catch (error) {
    handleControllerError(error, res);
  }
};
