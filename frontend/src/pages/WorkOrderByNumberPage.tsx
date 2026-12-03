/**
 * WorkOrderByNumberPage
 *
 * Route: /work-orders/number/:number
 * Target of the links LinkifiedText makes out of work order numbers written in
 * text. Resolves the number to a work order id, then replaces itself with the
 * detail page. Shows a clear message when the number does not exist or the
 * viewer has no access (the API answers 404 / 403).
 */

import { Link as RouterLink, Navigate, useParams } from 'react-router-dom';
import { Alert, Box, Button, CircularProgress } from '@mui/material';
import { useWorkOrderIdByNumber } from '@/hooks/queries/useWorkOrders';

export default function WorkOrderByNumberPage() {
  const { number } = useParams<{ number: string }>();
  const { data, isError } = useWorkOrderIdByNumber(number);

  if (data) {
    return <Navigate to={`/work-orders/${data.id}`} replace />;
  }

  // No number in the URL → nothing to look up, so there is nothing to wait for.
  if (isError || !number) {
    return (
      <Box sx={{ p: { xs: 1, sm: 3 } }}>
        <Alert
          severity="error"
          action={
            <Button color="inherit" component={RouterLink} to="/work-orders">
              Back to Work Orders
            </Button>
          }
        >
          Work order {number ?? ''} was not found, or you don&apos;t have access to it.
        </Alert>
      </Box>
    );
  }

  return (
    <Box sx={{ display: 'flex', justifyContent: 'center', p: 6 }}>
      <CircularProgress />
    </Box>
  );
}
