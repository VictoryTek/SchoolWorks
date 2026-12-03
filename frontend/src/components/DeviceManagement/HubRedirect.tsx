import { Navigate, useLocation } from 'react-router-dom';

interface HubRedirectProps {
  /** Hub root path, e.g. /device-management/repairs */
  to: string;
  /** Tab slug on that hub */
  tab: string;
}

/**
 * Redirect for a retired Device Management page path to its hub tab. Keeps whatever query string
 * the old link carried (filters, prefill params) and sets `tab`, so bookmarks, emailed links and
 * in-app navigation to the old path keep working unchanged.
 */
export function HubRedirect({ to, tab }: HubRedirectProps) {
  const { search } = useLocation();
  const params = new URLSearchParams(search);
  params.set('tab', tab);
  return <Navigate to={`${to}?${params.toString()}`} replace />;
}
