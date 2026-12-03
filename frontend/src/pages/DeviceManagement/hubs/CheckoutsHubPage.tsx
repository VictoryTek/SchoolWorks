import { DmTabHub } from '../../../components/DeviceManagement/DmTabHub';
import type { DmHubTab } from '../../../components/DeviceManagement/DmTabHub';
import { useDmHubAccess } from '../../../hooks/useDmHubAccess';
import CheckoutPage from '../CheckoutPage';
import QuickCheckPage from '../QuickCheckPage';
import BulkCheckoutPage from '../BulkCheckoutPage';
import BulkCheckinPage from '../BulkCheckinPage';
import RoomCheckoutPage from '../RoomCheckoutPage';

// /device-management/checkouts — every "move a device to or from a person" flow.
export default function CheckoutsHubPage() {
  const access = useDmHubAccess();

  const tabs: DmHubTab[] = [
    { slug: 'individual',  label: 'Individual',     element: <CheckoutPage />,     visible: access.dm },
    { slug: 'quick-check', label: 'Quick Check',    element: <QuickCheckPage />,   visible: access.dm },
    { slug: 'bulk-out',    label: 'Bulk Checkout',  element: <BulkCheckoutPage />, visible: access.dm },
    { slug: 'bulk-in',     label: 'Bulk Check-In',  element: <BulkCheckinPage />,  visible: access.dm },
    // Technology permission, not Device Management — the two are disjoint groups.
    { slug: 'room',        label: 'Room Check Out', element: <RoomCheckoutPage />, visible: access.tech },
  ];

  return <DmTabHub title="Checkouts" tabs={tabs} />;
}
