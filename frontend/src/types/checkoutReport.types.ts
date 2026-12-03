export interface DashboardData {
  activeCheckoutsCount:    number;
  devicesInRepairCount:    number;
  devicesInRepairAvgDays:  number;
  damageIncidentsThisYear: { month: string; count: number }[];
  outstandingInvoiceTotal: string;
  topDamagedModels:        { modelName: string; brandName: string | null; incidentCount: number; deviceCount: number }[];
  openIncidentsCount:       number;
  incidentsAwaitingInvoice: number;
  outstandingInvoiceCount:  number;
  overdueInvoiceCount:      number;
  recentReturnsCount:       number;
  avgRepairTurnaroundDays:  number | null;
  damageByType:             { type: string; count: number }[];
  damageBySeverity:         { severity: string; count: number }[];
  /** Trailing 8 weeks, oldest first; weekStart is the local Monday as YYYY-MM-DD. */
  checkoutActivity:         { weekStart: string; checkedOut: number; returned: number }[];
  invoiceRecovery:          { billed: string; collected: string; outstanding: string; waived: string };
  scopeStatus:             'all' | 'scoped' | 'unresolved';
  scopedLocationNames:     string[];
}

export interface ActiveCheckoutsByCampus {
  campus:     string;
  locationId: string | null;
  count:      number;
  items:  Array<{
    id:           string;
    checkoutAt:   string;
    returnedAt:   string | null;
    assigneeType: string;
    status:       'Checked Out' | 'Checked In';
    locationId:   string | null;
    locationName: string | null;
    user?:        { id: string; firstName: string; lastName: string; email: string; officeLocation: string | null };
    equipment?:   { id: string; assetTag: string; name: string };
  }>;
}

export interface DamageSummaryItem {
  damageType: string;
  severity:   string;
  count:      number;
}

export interface RepairCostByVendor {
  vendorName:  string;
  totalCost:   number;
  ticketCount: number;
}

export interface InvoiceAgingBucket {
  count: number;
  total: string;
  items: Array<{
    id:             string;
    invoiceNumber:  string;
    amount:         string;
    dueDate:        string;
    status:         string;
    recipientEmail: string;
  }>;
}

export interface InvoiceAging {
  current: InvoiceAgingBucket;
  days30:  InvoiceAgingBucket;
  days60:  InvoiceAgingBucket;
  days90:  InvoiceAgingBucket;
  over90:  InvoiceAgingBucket;
}

export interface UserDeviceHistory {
  user: { id: string; firstName: string; lastName: string; email: string; jobTitle: string | null; officeLocation: string | null };
  assignments: Array<{
    id:                string;
    checkoutAt:        string;
    returnedAt:        string | null;
    checkoutCondition: string;
    returnCondition:   string | null;
    equipment?:        { id: string; assetTag: string; name: string; brands: { name: string } | null; models: { name: string } | null };
    damageIncidents?:  Array<{ id: string; damageType: string; severity: string; status: string; reportedAt: string }>;
  }>;
}

export interface DamageByGradeItem {
  gradeLevel:    string | null;
  incidentCount: number;
}

export interface GradeLevelSummaryItem {
  gradeLevel:              string | null;
  incidentCount:           number;
  totalRepairCost:         string;
  outstandingInvoiceTotal: string;
  avgCostPerIncident:      string;
}
