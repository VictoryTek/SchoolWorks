/**
 * What each number means, as visible text (not a hover tooltip: tooltips need a long-press on
 * touch screens). Kept next to the code that computes the numbers (services/reports.service.ts).
 */

import { Accordion, AccordionDetails, AccordionSummary, Box, Typography } from '@mui/material';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';

const DEFINITIONS: { term: string; meaning: string }[] = [
  { term: 'Active backlog', meaning: 'Work orders that are open, in progress or on hold, right now. It does not depend on the selected period. Long-term work orders are counted separately.' },
  { term: 'Opened', meaning: 'Work orders created during the selected period.' },
  { term: 'Closed', meaning: 'Work orders closed during the selected period, including ones created earlier. A work order that was reopened is not counted until it closes again.' },
  { term: 'Resolution time', meaning: 'Time from creation to closing, for work orders closed in the period. The median is the typical turnaround; the average is shown beside it because a few very long work orders pull it up.' },
  { term: 'Older than 14 days', meaning: 'Active work orders created more than 14 days ago, right now. These are age thresholds, not service-level breaches.' },
  { term: 'Needs attention', meaning: 'The current queue: urgent work orders open more than 7 days, active work orders with nobody assigned, and active work orders older than 14 days. One work order can appear in more than one.' },
  { term: 'Comparison', meaning: 'Each number is compared with the equal-length period just before it (for This school year, with the same dates last year). Partial periods are marked "to date". Backlog numbers are not compared because past backlog is not recorded reliably.' },
  { term: 'Device incidents', meaning: 'Incidents reported during the period. An incident belongs to the school where the device was checked out, or the device\'s own school when that is unknown. The department filter does not apply to them.' },
  { term: 'Estimated cost', meaning: 'Averaged over the incidents that have an estimate; incidents without one are not treated as zero.' },
];

export function ReportDefinitions() {
  return (
    <Accordion disableGutters variant="outlined" sx={{ mt: 3 }}>
      <AccordionSummary expandIcon={<ExpandMoreIcon />} aria-controls="report-definitions-content" id="report-definitions-header">
        <Typography fontWeight={600}>How these numbers are defined</Typography>
      </AccordionSummary>
      <AccordionDetails id="report-definitions-content">
        <Box component="dl" sx={{ m: 0, display: 'grid', gap: 1.5 }}>
          {DEFINITIONS.map((d) => (
            <Box key={d.term}>
              <Typography component="dt" variant="body2" fontWeight={600}>{d.term}</Typography>
              <Typography component="dd" variant="body2" color="text.secondary" sx={{ m: 0 }}>{d.meaning}</Typography>
            </Box>
          ))}
        </Box>
      </AccordionDetails>
    </Accordion>
  );
}
