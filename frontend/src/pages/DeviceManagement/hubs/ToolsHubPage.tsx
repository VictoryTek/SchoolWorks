import { DmTabHub } from '../../../components/DeviceManagement/DmTabHub';
import type { DmHubTab } from '../../../components/DeviceManagement/DmTabHub';
import { useDmHubAccess } from '../../../hooks/useDmHubAccess';
import ReportsPage from '../ReportsPage';
import BarcodePdfPage from '../BarcodePdfPage';
import IntuneDeviceActionsPage from '../IntuneDeviceActionsPage';
import DmRolloverPage from '../DmRolloverPage';

// /device-management/tools — periodic and administrative utilities, not day-to-day work.
export default function ToolsHubPage() {
  const access = useDmHubAccess();

  const tabs: DmHubTab[] = [
    { slug: 'reports',  label: 'Reports',           element: <ReportsPage />,              visible: access.elevated },
    { slug: 'barcodes', label: 'Barcode Generator', element: <BarcodePdfPage />,           visible: access.dm },
    { slug: 'intune',   label: 'Intune Actions',    element: <IntuneDeviceActionsPage />,  visible: access.elevated },
    { slug: 'rollover', label: 'Year Rollover',     element: <DmRolloverPage />,           visible: access.admin },
  ];

  return <DmTabHub title="Tools & Reports" tabs={tabs} />;
}
