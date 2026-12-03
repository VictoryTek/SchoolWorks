/**
 * What each number means, as visible text (not a hover tooltip: tooltips need a long-press on
 * touch screens). Kept next to the code that computes the numbers (backend services/fuelReport.service.ts).
 */

import { Accordion, AccordionDetails, AccordionSummary, Box, Typography } from '@mui/material';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';

const DEFINITIONS: { term: string; meaning: string }[] = [
  { term: 'Fill-ups and gallons', meaning: 'District fill-ups are the entries made at our fuel stations. Liters are converted to gallons. Electric charging (kWh) is shown separately and is never added to gallons.' },
  { term: 'Trip fill-ups', meaning: 'Fill-ups made at outside stations on trips. They are not part of the district totals or the tank levels, but their miles and gallons are used for miles per gallon.' },
  { term: 'Cost and price per gallon', meaning: 'Only costs that were entered. Price per gallon uses only the fill-ups that have a cost, so a missing cost never pulls the price down. The spend card says how many fill-ups have a cost.' },
  { term: 'Comparison', meaning: 'Each number is compared with the previous period. For This month that is the same days of last month; for Last month, the month before; for Last 30 days and Custom, the equal-length period just before; for This school year, the same dates last year. Periods still in progress are marked "to date".' },
  { term: 'Gas limit pace', meaning: 'Always the current month, whatever period is selected. Gasoline used so far is divided by the days gone by and multiplied by the days in the month. It uses the gas limit in Transportation Settings and counts district fill-ups for gasoline units, the same as the monthly email.' },
  { term: 'Tank levels and days left', meaning: 'A tank\'s level is calculated: the starting fill plus deliveries minus the fuel logged. It is not a measured reading. Days left divides the level by the average gallons dispensed per day over the last 30 days, so a school break or a cold snap will change it.' },
  { term: 'Estimated miles per gallon', meaning: 'Miles between two readings of the same odometer, divided by the gallons put in at the later fill-up. It assumes the tank is filled each time, so treat it as a guide. A unit needs at least 2 usable fill-ups to show a figure, and fleet figures are total miles over total gallons.' },
  { term: 'Low miles per gallon', meaning: 'A unit with at least 3 usable fill-ups that is more than 25% below the median of similar units (same type and fuel). With fewer than 3 similar units nothing is flagged.' },
  { term: 'Data checks', meaning: 'Odometer readings lower than the one before them, fill-ups with no cost, and active units with no fill-up in the last 30 days (judged on today, not on the selected period).' },
];

export function FuelDefinitions() {
  return (
    <Accordion disableGutters variant="outlined" sx={{ mt: 3 }}>
      <AccordionSummary expandIcon={<ExpandMoreIcon />} aria-controls="fuel-definitions-content" id="fuel-definitions-header">
        <Typography fontWeight={600}>How these numbers are defined</Typography>
      </AccordionSummary>
      <AccordionDetails id="fuel-definitions-content">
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
