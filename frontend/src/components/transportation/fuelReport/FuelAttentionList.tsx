/**
 * "Needs attention": low tanks, units with low miles per gallon, odometer readings that went
 * down, fill-ups with no cost, and units not fueled for 30 days. Each row says what is wrong
 * and links to where it is fixed. The full lists are on the Units & drivers tab.
 */

import { Link as RouterLink } from 'react-router-dom';
import { Box, Button, Typography } from '@mui/material';
import CheckCircleOutlineIcon from '@mui/icons-material/CheckCircleOutline';
import type { FuelReportDto } from '@/types/fuelReport.types';
import { daysLeftText, formatMpg, formatYmdDate, fuelHistoryLink, tankFuelLabel } from './fuelFormat';

const MAX_ROWS = 8;
const MAX_DROP_ROWS = 3;

interface AttentionItem {
  key: string;
  title: string;
  detail: string;
  to: string;
  action: string;
  urgent?: boolean;
}

function buildItems(data: FuelReportDto): AttentionItem[] {
  const items: AttentionItem[] = [];
  const { tanks, units, dataIssues, meta } = data;

  for (const tank of tanks.filter((t) => t.belowAlert)) {
    items.push({
      key: `tank-${tank.tankId}`,
      title: `${tank.stationName} ${tankFuelLabel(tank.fuelType).toLowerCase()} tank at ${Math.round(tank.percentFull)}%`,
      detail: `Below its ${tank.alertThresholdPercent}% alert level · ${daysLeftText(tank.daysLeft, tank.runOutYmd).toLowerCase()}`,
      to: '/transportation/fuel-stations',
      action: 'View tank',
      urgent: true,
    });
  }

  for (const unit of units.filter((u) => u.lowMpg)) {
    const under = unit.mpg !== null && unit.peerMedianMpg ? Math.round((1 - unit.mpg / unit.peerMedianMpg) * 100) : null;
    items.push({
      key: `mpg-${unit.unitId}`,
      title: `Unit ${unit.unitNumber} is averaging ${formatMpg(unit.mpg)} mpg`,
      detail: `${under === null ? 'Well below' : `${under}% under`} similar units (median ${formatMpg(unit.peerMedianMpg)}) · check for a leak or a wrong entry`,
      to: fuelHistoryLink(unit.unitId, meta.period.endYmd),
      action: 'Review',
    });
  }

  for (const drop of dataIssues.odometerDrops.slice(0, MAX_DROP_ROWS)) {
    items.push({
      key: `drop-${drop.entryId}`,
      title: `Unit ${drop.unitNumber}: odometer went down on ${formatYmdDate(drop.entryYmd)}`,
      detail: `${drop.mileage.toLocaleString('en-US')} after ${drop.previousMileage.toLocaleString('en-US')} · entered by ${drop.driverName}`,
      to: fuelHistoryLink(drop.unitId, drop.entryYmd),
      action: 'Fix',
    });
  }
  const moreDrops = dataIssues.odometerDrops.length - MAX_DROP_ROWS;
  if (moreDrops > 0) {
    items.push({
      key: 'drops-more',
      title: `${moreDrops} more odometer readings went down`,
      detail: 'Listed under Data checks on the Units & drivers tab',
      to: '',
      action: '',
    });
  }

  if (dataIssues.missingCostCount > 0) {
    const first = dataIssues.missingCost[0];
    items.push({
      key: 'missing-cost',
      title: `${dataIssues.missingCostCount} fill-up${dataIssues.missingCostCount === 1 ? '' : 's'} with no cost`,
      detail: 'Spend is understated until the cost is added',
      to: first ? fuelHistoryLink(first.unitId, first.entryYmd) : '',
      action: first ? 'Fix' : '',
    });
  }

  if (dataIssues.idleUnits.length > 0) {
    const names = dataIssues.idleUnits.slice(0, 3).map((u) => u.unitNumber).join(', ');
    items.push({
      key: 'idle',
      title: `${dataIssues.idleUnits.length} active unit${dataIssues.idleUnits.length === 1 ? ' has' : 's have'} not been fueled in 30 days`,
      detail: `${names}${dataIssues.idleUnits.length > 3 ? ', …' : ''} · right now, whatever period is selected`,
      to: '/transportation/units',
      action: 'View units',
    });
  }

  return items;
}

export function FuelAttentionList({ data }: { data: FuelReportDto }) {
  const items = buildItems(data);
  const shown = items.slice(0, MAX_ROWS);

  if (items.length === 0) {
    return (
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, color: 'success.main' }}>
        <CheckCircleOutlineIcon fontSize="small" />
        <Typography variant="body2">Nothing needs attention.</Typography>
      </Box>
    );
  }

  return (
    <Box component="ul" sx={{ m: 0, p: 0, listStyle: 'none' }}>
      {shown.map((item) => (
        <Box
          component="li"
          key={item.key}
          sx={{
            display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 1,
            py: 1, borderBottom: 1, borderColor: 'divider', '&:last-child': { borderBottom: 0 },
          }}
        >
          <Box sx={{ minWidth: 0 }}>
            <Typography variant="body2" fontWeight={600}>{item.title}</Typography>
            <Typography variant="caption" color="text.secondary">{item.detail}</Typography>
          </Box>
          {item.to && (
            <Button
              component={RouterLink}
              to={item.to}
              size="small"
              variant="outlined"
              color={item.urgent ? 'error' : 'warning'}
              sx={{ flexShrink: 0, minHeight: { xs: 40, sm: 30 } }}
            >
              {item.action}
            </Button>
          )}
        </Box>
      ))}
      {items.length > shown.length && (
        <Typography variant="caption" color="text.secondary" component="li" sx={{ display: 'block', pt: 1 }}>
          and {items.length - shown.length} more
        </Typography>
      )}
    </Box>
  );
}
