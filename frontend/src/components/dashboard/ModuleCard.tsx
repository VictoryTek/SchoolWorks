/**
 * ModuleCard — one launcher card with live numbers (Inventory, Purchase Orders, ...).
 *
 * What it shows follows its size:
 *   1x1     the 2-3 key numbers in a single row
 *   wider   every number in one row
 *   taller  a bigger number grid, plus the breakdown lists (side by side when also wide)
 * The card's height is fixed by the grid, so content that doesn't fit scrolls inside it.
 */

import { useNavigate } from 'react-router-dom';
import { Skeleton } from '@mui/material';
import type { DashboardSummaryDto } from '@mgspe/shared-types';
import { formatDetailValue, formatTileValue, type ModuleCardConfig } from './dashboardCards';

interface ModuleCardProps {
  config: ModuleCardConfig;
  /** undefined until the first response (or if it failed) */
  summary: DashboardSummaryDto | undefined;
  loading: boolean;
  /** Columns and rows the card is actually shown at */
  cols: number;
  rows: number;
}

export function ModuleCard({ config, summary, loading, cols, rows }: ModuleCardProps) {
  const navigate = useNavigate();
  const wide = cols > 1;
  const tall = rows > 1;
  const headingId = `dashboard-card-${config.id}-title`;

  const stats = summary ? config.getStats(summary) : undefined;
  const tiles = stats ? (wide || tall ? [...stats.primary, ...stats.extra] : stats.primary) : [];
  const unavailable = stats === null || (!summary && !loading);

  return (
    <section
      className={`card dashboard-module-card${wide ? ' is-wide' : ''}${tall ? ' is-tall' : ''}`}
      aria-labelledby={headingId}
    >
      <div className="dashboard-card-header dashboard-header-reserve">
        <div className={`feature-icon ${config.iconClass}`}>{config.icon}</div>
        <div className="dashboard-card-heading">
          <h3 id={headingId}>{config.title}</h3>
          <p>{config.description}</p>
        </div>
      </div>

      <div className="dashboard-card-body">
        {loading && !summary && (
          <div className="dashboard-stats" aria-hidden="true">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} variant="rounded" height={56} />
            ))}
          </div>
        )}

        {unavailable && <p className="dashboard-card-note">Numbers are unavailable right now.</p>}

        {tiles.length > 0 && (
          <div className="dashboard-stats">
            {tiles.map((tile, i) => (
              <div key={`${tile.label}-${i}`} className="dashboard-stat">
                <span className="dashboard-stat-value">{formatTileValue(tile.value, tile.unit)}</span>
                <span className="dashboard-stat-label">{tile.label}</span>
              </div>
            ))}
          </div>
        )}

        {tall && stats && stats.details.length > 0 && (
          <div className="dashboard-details">
            {stats.details.map((group, gi) => (
              <div key={`${group.title}-${gi}`} className="dashboard-detail-group">
                <h4>{group.title}</h4>
                <ul>
                  {group.rows.map((row, i) => (
                    <li key={`${row.label}-${i}`}>
                      <span>{row.label}</span>
                      <span>{formatDetailValue(row)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}
      </div>

      <button type="button" className="btn btn-primary" onClick={() => navigate(config.route)}>
        {config.buttonLabel}
      </button>
    </section>
  );
}
