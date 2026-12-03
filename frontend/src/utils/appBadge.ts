/**
 * Sets or clears the installed PWA's app-icon badge (Badging API).
 *
 * Feature-detected at runtime — the API is absent in some browsers (e.g.
 * Firefox) and in insecure contexts — and deliberately not gated on install
 * state, per Chrome's guidance. A count of 0 clears the badge.
 */
export function updateAppBadge(count: number): void {
  if (typeof navigator.setAppBadge !== 'function') return;
  const pending = count > 0 ? navigator.setAppBadge(count) : navigator.clearAppBadge();
  pending.catch(() => {
    // Badge update refused (e.g. document not fully active) — purely cosmetic, ignore.
  });
}
