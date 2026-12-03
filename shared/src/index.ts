/**
 * @mgspe/shared-types
 * 
 * Shared TypeScript types for MGSPE frontend and backend
 * Ensures type consistency across the entire application
 */

// Core domain types
export * from './types';

// API request/response types
export * from './api-types';

// Shared Zod validation schemas
export * from './schemas/purchaseOrder.schema';
export * from './schemas/todo.schema';
export * from './schemas/dashboard.schema';
export * from './schemas/reports.schema';
export * from './schemas/fuelReport.schema';

// Personal To-Do list types
export * from './todo.types';

// Dashboard (layout + summary numbers) types
export * from './dashboard.types';

// Reports page types
export * from './reports.types';

// Fuel Reports page types
export * from './fuelReport.types';

// Intune device action types
export * from './intune.types';
