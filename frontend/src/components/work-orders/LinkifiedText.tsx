import { Link as RouterLink } from 'react-router-dom';
import { Link } from '@mui/material';

// Work order numbers as generateWorkOrderNumber writes them: TECH|MAINT-<year>-<4+ digits>.
// One capture group, so String.split puts each match at an odd index.
const WORK_ORDER_NUMBER = /\b((?:TECH|MAINT)-\d{4}-\d{4,})\b/g;

/**
 * Renders plain text with any work order number turned into a link to that work
 * order. Display-time only: the stored text is unchanged, and nothing is injected
 * as HTML (matches become React elements, the rest stays text). The link goes
 * through /work-orders/number/:number, which resolves the number to an id (and
 * shows a clear message if it does not exist or the viewer has no access).
 */
export function LinkifiedText({ text }: { text: string }) {
  const parts = text.split(WORK_ORDER_NUMBER);
  return (
    <>
      {parts.map((part, i) =>
        i % 2 === 1 ? (
          <Link key={i} component={RouterLink} to={`/work-orders/number/${part}`} underline="hover">
            {part}
          </Link>
        ) : (
          part
        ),
      )}
    </>
  );
}
