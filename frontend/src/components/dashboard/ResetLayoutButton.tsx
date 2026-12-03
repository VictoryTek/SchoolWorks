/**
 * "Reset layout" link on the dashboard header line. Shown only once the layout has been
 * customised. It sits on the same line as the page description so showing or hiding it
 * never moves the cards.
 */

import { Button } from '@mui/material';
import { useDashboardLayout } from '@/hooks/queries/useDashboard';
import { useResetDashboardLayout } from '@/hooks/mutations/useDashboardMutations';

export function ResetLayoutButton() {
  const layout = useDashboardLayout();
  const reset = useResetDashboardLayout();

  if (!layout.data || layout.data.cards.length === 0) return null;

  return (
    <>
      {reset.isError && (
        <span role="alert" className="dashboard-reset-error">Couldn&apos;t reset the layout.</span>
      )}
      <Button
        className="dashboard-reset"
        variant="text"
        size="small"
        disabled={reset.isPending}
        onClick={() => reset.mutate()}
      >
        Reset layout
      </Button>
    </>
  );
}
