import { DmTabHub } from '../../../components/DeviceManagement/DmTabHub';
import type { DmHubTab } from '../../../components/DeviceManagement/DmTabHub';
import { useDmHubAccess } from '../../../hooks/useDmHubAccess';
import IncidentsPage from '../../incidents/IncidentsPage';
import RepairTicketsPage from '../RepairTicketsPage';
import InvoicesPage from '../InvoicesPage';
import ComponentPricesPage from '../ComponentPricesPage';

// /device-management/repairs — the damage lifecycle in the order it happens, plus the price list
// invoices are computed from.
export default function RepairsHubPage() {
  const access = useDmHubAccess();

  const tabs: DmHubTab[] = [
    { slug: 'incidents', label: 'Incidents',        element: <IncidentsPage />,       visible: access.dm },
    { slug: 'tickets',   label: 'Repair Tickets',   element: <RepairTicketsPage />,   visible: access.dm },
    { slug: 'invoices',  label: 'Invoices',         element: <InvoicesPage />,        visible: access.dm },
    { slug: 'prices',    label: 'Component Prices', element: <ComponentPricesPage />, visible: access.elevated },
  ];

  return <DmTabHub title="Repairs & Billing" tabs={tabs} />;
}
