import { useEffect } from 'react';
import type { ReactNode } from 'react';
import { Navigate, useSearchParams } from 'react-router-dom';
import { Box, MenuItem, Tab, Tabs, Typography } from '@mui/material';
import PlainSelect from '../common/PlainSelect';
import { useIsMobile } from '../../hooks/useResponsive';

export interface DmHubTab {
  /** `?tab=` value — this is the deep-link contract (bookmarks, redirects), do not rename casually. */
  slug: string;
  label: string;
  /** Rendered only while this tab is active, so nothing mounts or fetches until selected. */
  element: ReactNode;
  /** False hides the tab entirely for users without the permission (display only — the backend is the real gate). */
  visible: boolean;
}

interface DmTabHubProps {
  title: string;
  tabs: DmHubTab[];
}

/**
 * Shared shell for the Device Management hub pages: a tab bar (scrollable tabs on desktop, a
 * select on mobile) over the one active tab's page, with the active tab kept in `?tab=<slug>`.
 */
export function DmTabHub({ title, tabs }: DmTabHubProps) {
  const [searchParams, setSearchParams] = useSearchParams();
  const isMobile = useIsMobile();

  // Filter to the tabs this user can see BEFORE choosing one, so a crafted or stale ?tab= can
  // never land on a tab they have no access to.
  const visibleTabs = tabs.filter((t) => t.visible);
  const tabParam = searchParams.get('tab');
  const active = visibleTabs.find((t) => t.slug === tabParam) ?? visibleTabs[0];
  const activeSlug = active?.slug;

  // Keep the URL equal to what is on screen (absent or unauthorised ?tab=). Other params are
  // kept so a redirected old link retains its filters.
  useEffect(() => {
    if (!activeSlug || tabParam === activeSlug) return;
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.set('tab', activeSlug);
        return next;
      },
      { replace: true },
    );
  }, [activeSlug, tabParam, setSearchParams]);

  // A hub is reachable by any signed-in user; permission decides which tabs it holds. With none,
  // the user has no business here — send them home rather than show an empty shell.
  if (!active) return <Navigate to="/dashboard" replace />;

  // Switching tabs starts the new tab clean: the pages share param names (search, page, rows…),
  // so keeping the old ones would leak one tab's filters into the next. `replace` keeps Back
  // leaving the hub instead of stepping through tabs.
  const selectTab = (slug: string) => setSearchParams({ tab: slug }, { replace: true });

  return (
    <Box>
      <Box sx={{ px: { xs: 1, sm: 3 }, pt: { xs: 1, sm: 3 } }}>
        <Typography variant="h5" fontWeight={600} sx={{ mb: 1.5 }}>
          {title}
        </Typography>

        {isMobile ? (
          <PlainSelect
            value={active.slug}
            onChange={(e) => selectTab(String(e.target.value))}
            inputProps={{ 'aria-label': `${title} section` }}
          >
            {visibleTabs.map((t) => (
              <MenuItem key={t.slug} value={t.slug}>{t.label}</MenuItem>
            ))}
          </PlainSelect>
        ) : (
          <Box sx={{ borderBottom: 1, borderColor: 'divider' }}>
            <Tabs
              value={active.slug}
              onChange={(_, slug: string) => selectTab(slug)}
              aria-label={`${title} sections`}
              variant="scrollable"
              scrollButtons="auto"
              allowScrollButtonsMobile
            >
              {visibleTabs.map((t) => (
                <Tab
                  key={t.slug}
                  value={t.slug}
                  label={t.label}
                  id={`dm-hub-tab-${t.slug}`}
                  aria-controls={`dm-hub-panel-${t.slug}`}
                />
              ))}
            </Tabs>
          </Box>
        )}
      </Box>

      {/* The embedded pages bring their own padding. key resets the tab's state when it changes. */}
      <Box
        key={active.slug}
        role="tabpanel"
        id={`dm-hub-panel-${active.slug}`}
        aria-labelledby={isMobile ? undefined : `dm-hub-tab-${active.slug}`}
      >
        {active.element}
      </Box>
    </Box>
  );
}
