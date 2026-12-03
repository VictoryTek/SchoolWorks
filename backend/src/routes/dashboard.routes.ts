/**
 * Dashboard Routes — the numbers on the dashboard cards and each user's card layout.
 *
 * authenticate only: there is no module gate because every user has a dashboard. What each
 * caller may SEE is decided per section in the service (work orders / purchase orders are
 * scoped like the real lists; inventory needs Technology level 2; the rest is admin only).
 * The layout is private to the caller (the controller takes the user id from the token).
 * CSRF is checked on every write.
 *
 * Mounted before inventoryAuditRoutes/roomCheckoutRoutes in app.ts: those routers apply a
 * module gate at the bare /api prefix, which would otherwise catch any later /api/* mount.
 */

import { Router } from 'express';
import { authenticate } from '../middleware/auth';
import { validateCsrfToken } from '../middleware/csrf';
import { validateRequest } from '../middleware/validation';
import { SaveDashboardLayoutSchema } from '../validators/dashboard.validators';
import * as dashboardController from '../controllers/dashboard.controller';

const router = Router();

router.use(authenticate);

router.get('/summary', dashboardController.summary);
router.get('/layout', dashboardController.getLayout);
router.put('/layout', validateCsrfToken, validateRequest(SaveDashboardLayoutSchema, 'body'), dashboardController.saveLayout);
router.delete('/layout', validateCsrfToken, dashboardController.resetLayout);

export default router;
