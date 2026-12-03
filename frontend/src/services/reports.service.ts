import { api } from './api';
import type {
  DeviceIncidentsReportDto,
  ReportsOverviewDto,
  ReportsParams,
  WorkOrdersReportDto,
} from '../types/reports.types';

/** Only send what applies: dates for a custom range, and filters that are set. */
function toQuery(params: ReportsParams): Record<string, string> {
  const query: Record<string, string> = { range: params.range };
  if (params.range === 'custom') {
    if (params.startDate) query.startDate = params.startDate;
    if (params.endDate) query.endDate = params.endDate;
  }
  if (params.locationId) query.locationId = params.locationId;
  if (params.department) query.department = params.department;
  return query;
}

export const reportsService = {
  async getOverview(params: ReportsParams): Promise<ReportsOverviewDto> {
    const response = await api.get<ReportsOverviewDto>('/reports/overview', { params: toQuery(params) });
    return response.data;
  },

  async getWorkOrders(params: ReportsParams): Promise<WorkOrdersReportDto> {
    const response = await api.get<WorkOrdersReportDto>('/reports/work-orders', { params: toQuery(params) });
    return response.data;
  },

  async getDeviceIncidents(params: ReportsParams): Promise<DeviceIncidentsReportDto> {
    const response = await api.get<DeviceIncidentsReportDto>('/reports/device-incidents', { params: toQuery(params) });
    return response.data;
  },
};
