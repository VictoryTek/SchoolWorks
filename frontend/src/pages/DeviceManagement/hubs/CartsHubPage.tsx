import { DmTabHub } from '../../../components/DeviceManagement/DmTabHub';
import type { DmHubTab } from '../../../components/DeviceManagement/DmTabHub';
import { useDmHubAccess } from '../../../hooks/useDmHubAccess';
import CheckedOutCartsPage from '../CheckedOutCartsPage';
import CartAssignmentWizardPage from '../CartAssignmentWizardPage';

// /device-management/carts
export default function CartsHubPage() {
  const access = useDmHubAccess();

  const tabs: DmHubTab[] = [
    { slug: 'checked-out', label: 'Checked-Out Carts', element: <CheckedOutCartsPage />,       visible: access.dm },
    { slug: 'assign',      label: 'Assign Cart',       element: <CartAssignmentWizardPage />,  visible: access.dm },
  ];

  return <DmTabHub title="Carts" tabs={tabs} />;
}
