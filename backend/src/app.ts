import express, { Express, Request, Response, NextFunction } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import cookieParser from 'cookie-parser';
import dotenv from 'dotenv';
import authRoutes from './routes/auth.routes';
import userRoutes from './routes/user.routes';
import adminRoutes from './routes/admin.routes';
import locationRoutes from './routes/location.routes';
import roomRoutes from './routes/room.routes';
import roomCheckoutRoutes from './routes/roomCheckout.routes';
import inventoryRoutes from './routes/inventory.routes';
import assignmentRoutes from './routes/assignment.routes';
import fundingSourceRoutes from './routes/fundingSource.routes';
import referenceDataRoutes from './routes/referenceData.routes';
import purchaseOrderRoutes from './routes/purchaseOrder.routes';
import settingsRoutes from './routes/settings.routes';
import workOrderRoutes from './routes/work-orders.routes';
import userRoomAssignmentRoutes from './routes/userRoomAssignment.routes';
import fieldTripRoutes from './routes/fieldTrip.routes';
import transportationRequestRoutes from './routes/transportationRequest.routes';
import transportationUnitRoutes from './routes/transportationUnit.routes';
import transportationFuelStationRoutes from './routes/transportationFuelStation.routes';
import transportationReportRoutes from './routes/transportationReport.routes';
import transportationSettingsRoutes from './routes/transportationSettings.routes';
import transportationDashboardRoutes from './routes/transportationDashboard.routes';
import fuelConsumptionRoutes from './routes/fuelConsumption.routes';
import { stationTankRouter, tankRouter } from './routes/fuelTank.routes';
import dotPhysicalRoutes from './routes/dotPhysical.routes';
import dotPhysicianRoutes from './routes/dotPhysician.routes';
import driverLicenseRoutes from './routes/driverLicense.routes';
import mvrRecordRoutes from './routes/mvrRecord.routes';
import workOrderCategoryRoutes from './routes/workOrderCategory.routes';
import deviceAssignmentRoutes from './routes/deviceAssignment.routes';
import deviceCartRoutes from './routes/deviceCart.routes';
import damageIncidentRoutes from './routes/damageIncident.routes';
import repairTicketRoutes from './routes/repairTicket.routes';
import invoiceRoutes from './routes/invoice.routes';
import checkoutReportRoutes from './routes/checkoutReport.routes';
import reportsRoutes from './routes/reports.routes';
import damageComponentPriceRouter from './routes/damageComponentPrice.routes';
import barcodePdfRoutes from './routes/barcodePdf.routes';
import dmRolloverRoutes from './routes/dmRollover.routes';
import inventoryAuditRoutes from './routes/inventoryAudit.routes';
import intuneDeviceRoutes from './routes/intuneDevice.routes';
import provisioningRoutes from './routes/provisioning.routes';
import pushRoutes from './routes/push.routes';
import notificationPreferencesRoutes from './routes/notificationPreferences.routes';
import requestBadgesRoutes from './routes/requestBadges.routes';
import todoRoutes from './routes/todo.routes';
import dashboardRoutes from './routes/dashboard.routes';
import { provideCsrfToken, getCsrfToken } from './middleware/csrf';
import { authenticate, requireAdmin } from './middleware/auth';
import { maintenanceMode } from './middleware/maintenanceMode';
import { enableMaintenance, isMaintenanceEnabled } from './services/backup.service';
import { logger, loggers } from './lib/logger';
import { requestId, httpLogger } from './middleware/requestLogger';
import path from 'path';
import { validateEnv } from './config/validateEnv';

// Load environment variables then validate immediately — fail fast before any
// service or middleware tries to use a missing secret.
dotenv.config();
validateEnv();

// Honour MAINTENANCE_MODE=true env var — activate on cold start without UI interaction.
// No authenticated admin exists at this point, so there's no one to attribute this to or
// remind later — the reminder timer only applies to sessions started via the admin UI.
if (process.env.MAINTENANCE_MODE === 'true' && !isMaintenanceEnabled()) {
  enableMaintenance({ id: 'system', email: 'system@internal', name: 'System (MAINTENANCE_MODE env var)' });
}

const app: Express = express();

// Trust the nginx reverse proxy (required for express-rate-limit to use X-Forwarded-For correctly)
app.set('trust proxy', 1);

// Security middleware
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc:      ["'self'"],
      scriptSrc:       ["'self'"],
      styleSrc:        ["'self'", "'unsafe-inline'"],
      imgSrc:          ["'self'", 'data:', 'blob:'],
      connectSrc:      ["'self'", 'https://login.microsoftonline.com'],
      frameAncestors:  ["'none'"],
    },
  },
}));

// CORS configuration
// CORS_ORIGIN supports comma-separated origins, e.g.: http://localhost:5173,https://your-tunnel.devtunnels.ms
const allowedOrigins = (process.env.CORS_ORIGIN || 'http://localhost:5173')
  .split(',')
  .map(o => o.trim())
  .filter(Boolean);
app.use(cors({
  origin: (origin, callback) => {
    // Allow requests with no origin (e.g., curl, server-to-server)
    if (!origin) return callback(null, true);
    if (allowedOrigins.includes(origin)) return callback(null, true);
    callback(new Error(`CORS: origin '${origin}' not allowed`));
  },
  credentials: true,
  // Expose the CSRF token header so the browser lets JS read it cross-origin.
  // Without this, axios sees the header as empty and the in-memory token cache
  // stays null, causing every POST/PUT/DELETE to be rejected with 403.
  exposedHeaders: ['X-CSRF-Token'],
}));

// Rate limiting
// General API limit: 500 requests per 15 minutes per IP
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 500,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests from this IP, please try again later.' },
});
app.use('/api/', limiter);

// Strict auth limit: 20 requests per 15 minutes per IP on login initiation only
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many authentication attempts, please try again later.' },
  skip: () => process.env.NODE_ENV === 'development',
});

// Dedicated refresh limiter: 30 refreshes per hour per IP
const refreshLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many token refresh attempts, please try again later.' },
  skip: () => process.env.NODE_ENV === 'development',
});

// Body parsing middleware
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true, limit: '1mb' }));

// Cookie parsing middleware (required for CSRF protection)
app.use(cookieParser());

// Request ID and logging middleware
app.use(requestId);
app.use(httpLogger);

// Block direct static access to driver's license images — they must go through the authenticated endpoint
app.use('/uploads/driver-licenses', (_req: Request, res: Response) => {
  res.status(403).json({ error: 'Forbidden' });
});

// Block direct static access to damage-incident photos — served via the
// authenticated GET /api/damage-incidents/:id/photos/:photoId endpoint (AUDIT.md SP-1)
app.use('/uploads/damage-incidents', (_req: Request, res: Response) => {
  res.status(403).json({ error: 'Forbidden' });
});

// Serve any remaining uploaded files statically
app.use('/uploads', express.static(path.join(__dirname, '..', 'public', 'uploads')));

// CSRF token provider - applies to all routes
// Provides CSRF token in response header and cookie
app.use(provideCsrfToken);

// Maintenance mode — blocks non-admin access when flag file exists.
// Runs after CSRF / cookie setup so req.user is populated by authenticate
// when reached via protected routes. Registered globally so it applies to
// every API route without needing to be added per-router.
app.use('/api', maintenanceMode);

// CSRF token endpoint - allows frontend to explicitly request a token
app.get('/api/csrf-token', getCsrfToken);

// Public health check — minimal response only
app.get('/health', (_req: Request, res: Response) => {
  res.json({ status: 'ok' });
});

// Admin-only diagnostics — uptime, timestamp, etc.
app.get('/health/details', authenticate, requireAdmin, (_req: Request, res: Response) => {
  res.json({
    status: 'ok',
    timestamp: new Date().toISOString(),
    uptime: process.uptime(),
  });
});

// API routes
app.use('/api/auth/login', authLimiter);
app.use('/api/auth/callback', authLimiter);
app.use('/api/auth/refresh-token', refreshLimiter);
app.use('/api/auth', authRoutes);
app.use('/api/users', userRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api', locationRoutes);
app.use('/api', roomRoutes);
app.use('/api', inventoryRoutes);
app.use('/api', assignmentRoutes);
app.use('/api/funding-sources', fundingSourceRoutes);
app.use('/api', referenceDataRoutes);
app.use('/api/purchase-orders', purchaseOrderRoutes);
app.use('/api/settings', settingsRoutes);
app.use('/api/work-orders', workOrderRoutes);
app.use('/api', userRoomAssignmentRoutes);
app.use('/api/field-trips', fieldTripRoutes);
app.use('/api/transportation-requests', transportationRequestRoutes);
app.use('/api/transportation-units', transportationUnitRoutes);
app.use('/api/transportation/fuel-stations', transportationFuelStationRoutes);
app.use('/api/transportation/stations/:stationId/tanks', stationTankRouter);
app.use('/api/transportation/tanks/:tankId', tankRouter);
app.use('/api/fuel-entries', fuelConsumptionRoutes);
app.use('/api/dot-physicals', dotPhysicalRoutes);
app.use('/api/dot-physicians', dotPhysicianRoutes);
app.use('/api/driver-licenses', driverLicenseRoutes);
app.use('/api/mvr-records', mvrRecordRoutes);
app.use('/api/transportation/reports', transportationReportRoutes);
app.use('/api/transportation/settings', transportationSettingsRoutes);
app.use('/api/transportation/dashboard', transportationDashboardRoutes);
app.use('/api/work-order-categories', workOrderCategoryRoutes);
app.use('/api/device-assignments', deviceAssignmentRoutes);
app.use('/api/device-carts', deviceCartRoutes);
app.use('/api/damage-incidents', damageIncidentRoutes);
app.use('/api/repair-tickets', repairTicketRoutes);
app.use('/api/invoices', invoiceRoutes);
app.use('/api/checkout-reports', checkoutReportRoutes);
app.use('/api/reports', reportsRoutes);
app.use('/api/damage-component-prices', damageComponentPriceRouter);
app.use('/api/device-barcodes', barcodePdfRoutes);
app.use('/api/device-management/rollover', dmRolloverRoutes);
// Mounted before inventoryAuditRoutes/roomCheckoutRoutes deliberately: those two
// routers apply an unconditional `router.use(requireModule('TECHNOLOGY', 2))` at
// the bare '/api' prefix, which — because it has no path — runs for every '/api/*'
// request that reaches it, not just its own routes. Any '/api/*' mount registered
// AFTER them inherits that gate for non-technology users. request-badges has no
// module requirement (every count is scoped to the caller's own items), so it must
// be registered first. (notification-preferences below is structurally exposed to
// the same bug and is NOT fixed here — flagged separately, out of scope for this change.)
app.use('/api/request-badges', requestBadgesRoutes);
// Same ordering rule as above: the To-Do list has its own gate (admin / Tech Assistants), not a
// module level, so it must be registered before the bare-'/api' routers below.
app.use('/api/todos', todoRoutes);
// Same ordering rule: the dashboard has no module gate (every user has one; each section is
// scoped in the service), so it must also be registered before the bare-'/api' routers below.
app.use('/api/dashboard', dashboardRoutes);
app.use('/api', inventoryAuditRoutes);
app.use('/api', roomCheckoutRoutes);
app.use('/api/intune', intuneDeviceRoutes);
app.use('/api/provisioning', provisioningRoutes);
app.use('/api/push', pushRoutes);
app.use('/api/notification-preferences', notificationPreferencesRoutes);

// API info endpoint
app.get('/api', (req: Request, res: Response) => {
  res.json({
    message: 'Tech Department Management API v2',
    version: '1.0.0',
    endpoints: {
      health: '/health',
      auth: '/api/auth/*',
      users: '/api/users/*',
      locations: '/api/locations/*',
      equipment: '/api/equipment/*',
      purchaseOrders: '/api/purchase-orders/*',
      maintenance: '/api/maintenance/*',
    },
  });
});

// 404 handler
app.use((req: Request, res: Response) => {
  res.status(404).json({
    error: 'Not Found',
    message: `Cannot ${req.method} ${req.path}`,
  });
});

// Global error handler
app.use((err: Error, req: Request, res: Response, next: NextFunction) => {
  loggers.error.error('Global error handler', {
    error: {
      message: err.message,
      stack: process.env.NODE_ENV === 'development' ? err.stack : undefined,
      name: err.name,
    },
    requestId: req.id,
    url: req.url,
    method: req.method,
  });

  res.status(500).json({
    error: 'Internal Server Error',
    message: process.env.NODE_ENV === 'development' ? err.message : 'Something went wrong',
  });
});

export default app;
