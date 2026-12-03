/**
 * Dashboard service — API client for the dashboard card numbers and the saved layout.
 *
 * Base path: /api/dashboard. Authentication: HttpOnly JWT cookie; CSRF is added
 * automatically by api.ts for writes. The backend decides which sections a user gets.
 */

import { api } from './api';
import type { DashboardCardLayout, DashboardLayoutDto, DashboardSummaryDto } from '@mgspe/shared-types';

const BASE = '/dashboard';

const dashboardService = {
  getSummary: async (): Promise<DashboardSummaryDto> => {
    const res = await api.get<DashboardSummaryDto>(`${BASE}/summary`);
    return res.data;
  },

  getLayout: async (): Promise<DashboardLayoutDto> => {
    const res = await api.get<DashboardLayoutDto>(`${BASE}/layout`);
    return res.data;
  },

  /** Replaces the whole saved layout (order + sizes). */
  saveLayout: async (cards: DashboardCardLayout[]): Promise<DashboardLayoutDto> => {
    const res = await api.put<DashboardLayoutDto>(`${BASE}/layout`, { cards });
    return res.data;
  },

  /** Back to the default layout. */
  resetLayout: async (): Promise<DashboardLayoutDto> => {
    const res = await api.delete<DashboardLayoutDto>(`${BASE}/layout`);
    return res.data;
  },
};

export default dashboardService;
