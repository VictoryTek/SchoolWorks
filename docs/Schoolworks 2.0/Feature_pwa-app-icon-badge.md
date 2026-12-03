# Feature: app icon badge for the installed PWA

**Status:** Implemented and verified in this repo (Phase 3 review PASS, full
preflight passed — backend build, frontend build, and 9 test files / 67
backend tests green; this change is frontend-only so the test suite result
is incidental, not a signal about this feature specifically).
**Where:** Frontend only — `AppLayout.tsx`, a new `utils/appBadge.ts`, and an
ambient type addition in `vite-env.d.ts`. No backend, Prisma, or dependency
changes.

## Motivation

The Requests nav section already shows a green unread-count bubble (see
[`requests-nav-notification-badges.md`](./requests-nav-notification-badges.md)),
but that signal only exists while the app is open and visible. Users who have
installed SchoolWorks as a PWA get no equivalent indicator on the app icon
itself (Windows taskbar / macOS dock / Android home screen).

Goal: mirror the exact same unread total onto the installed app's icon, using
whatever OS-level badge mechanism the browser exposes.

## Design

### Reused the existing badge data — no new endpoint

`useRequestBadges()` (`frontend/src/hooks/queries/useRequestBadges.ts`)
already polls `GET /request-badges` (`staleTime: 30_000`,
`refetchInterval: 60_000`, `refetchOnWindowFocus: true`) and returns
`RequestBadgeCounts = Record<RequestSection, number>`. The app icon badge is
driven by `Object.values(badgeCounts).reduce(...)` on that same object — the
identical total already summed for the nav section header pill. No new
backend query, no new poll.

### Browser API: the Badging API

`navigator.setAppBadge(count)` / `navigator.clearAppBadge()` — verified
against current official docs (MDN `Web/API/Badging_API`, Chrome for
Developers `docs/capabilities/web-apis/badging-api`, the W3C `w3c/badging`
explainer, and Microsoft Edge's PWA badging guide) before implementing:

- No permission prompt required — it's non-interruptive by spec.
- Works identically called from the page or a service worker.
- **Platform support is uneven and this was accepted, not worked around:**
  - Windows + macOS, Chrome/Edge 81+ (installed) → real taskbar/dock badge.
  - ChromeOS → in development at the browser level; call is a harmless no-op
    until then.
  - Android (Chrome) → the Badging API itself is **not implemented**.
    Android instead auto-badges an installed PWA's icon whenever it has an
    unread OS notification — already satisfied for free by the *existing*
    Web Push feature
    ([`windows-pwa-push-notifications.md`](./windows-pwa-push-notifications.md)).
    Nothing to add here.
  - iOS/iPadOS Safari, Firefox (any OS) → not implemented; the call is a
    harmless no-op behind feature detection.

### Scope decision: page-level only, not service-worker-level

Considered updating the badge from `sw.ts`'s existing `push` handler so it
stays current while the app is fully closed. Rejected as disproportionate:
it would require the backend to embed a fresh total count in every push
payload and duplicate the summation logic inside the service worker. The
existing `useRequestBadges()` polling/focus-refetch behavior already gives
the app icon the same freshness the in-app bubble has today, which matches
what was actually asked for. Left as a documented possible future
enhancement, not built.

### Implementation

`frontend/src/utils/appBadge.ts` (new):

```ts
/** Sets or clears the installed PWA's app-icon badge. No-op where the Badging API isn't supported. */
export function updateAppBadge(count: number): void {
  const call = count > 0 ? navigator.setAppBadge?.(count) : navigator.clearAppBadge?.();
  call?.catch(() => {});
}
```

Wired into `AppLayout.tsx`: a `useEffect` right after the existing
`badgeCounts` query calls `updateAppBadge(total)` whenever `badgeCounts`
changes, and `handleLogout` calls `updateAppBadge(0)` so a shared/kiosk-style
device doesn't keep showing the previous user's count on the app icon after
logout.

### TypeScript gotcha hit during Phase 3 build validation

TS 5.9's bundled `lib.dom.d.ts` does not yet include the Badging API (it's
still WICG-stage), so `frontend/src/vite-env.d.ts` needed an ambient
`Navigator` interface augmentation:

```ts
interface Navigator {
  setAppBadge?(contents?: number): Promise<void>;
  clearAppBadge?(): Promise<void>;
}
```

First attempt guarded the call with `if (!('setAppBadge' in navigator)) return;`
before invoking `navigator.setAppBadge(count)` directly — this **failed** the
Docker `tsc` build with `TS2722: Cannot invoke an object which is possibly
'undefined'`, because the `in` narrowing didn't propagate through the ternary
for these optional interface methods. Fixed by switching to optional
chaining (`navigator.setAppBadge?.(count)`), which is what ships above.
Anyone recreating this should go straight to optional chaining and skip the
`in`-guard attempt.

## Files changed

```
frontend/src/vite-env.d.ts
frontend/src/utils/appBadge.ts        (new)
frontend/src/components/layout/AppLayout.tsx
```

## Build validation

`docker compose -f docker-compose.dev.yml build frontend` — passed after the
optional-chaining fix (first attempt failed with TS2722, see above).
Full `scripts/preflight.ps1` — passed (backend build, frontend build, 9 test
files / 67 backend integration tests, including the pre-existing
`request-badges.test.ts` suite this feature reads from — unaffected).

## Operational note

Nothing to configure. No env vars, no Prisma migration, no VAPID keys — this
sits entirely on top of infrastructure (`GET /request-badges`, the installed
PWA, the service worker) that already existed before this change.

---

## Prompt to recreate this on upstream

Paste the block below to a Claude instance working directly in the upstream
Tech-V2 repo (this feature was built in a local dev-bypass test copy and
needs to be reproduced there):

> Add an app-icon badge to the installed PWA that mirrors the existing green
> unread-count bubble on the "Requests" nav section (Work Orders, Purchase
> Orders, Field Trips, Field Trip Approvals, Transportation Requests). Follow
> this repo's own workflow in the root `CLAUDE.md` (spec → implement → review
> → preflight/build → commit message) and confirm the preflight/build gate
> passes before considering it done. This is a frontend-only change — no
> backend, Prisma, or dependency changes are needed or wanted.
>
> Design constraints (do not deviate):
> - Use the native Badging API (`navigator.setAppBadge(count)` /
>   `navigator.clearAppBadge()`) — no new library, no new endpoint. Before
>   implementing, verify current behavior against official docs (MDN
>   `Web/API/Badging_API`, Chrome for Developers's badging-api page, the W3C
>   `w3c/badging` explainer) since this is a version-sensitive/still-WICG
>   browser API per this repo's Dependency & Documentation Policy.
> - Drive it from the exact same badge-count data already powering the nav
>   bubble: find the `useRequestBadges()` hook
>   (`frontend/src/hooks/queries/useRequestBadges.ts`, polls
>   `GET /request-badges`, returns `Record<RequestSection, number>`) and its
>   consumption in `frontend/src/components/layout/AppLayout.tsx`. Sum
>   `Object.values(badgeCounts)` for the app-icon total — do not recompute
>   from the per-section-header sum that's scoped inside the sidebar render
>   function, and do not add a new query or poll.
> - Do not gate the call on install/standalone-mode detection — just
>   feature-detect and call it; Chrome's own guidance is explicit that this
>   is the correct pattern (other browsers may badge elsewhere).
> - Do not add service-worker-level badge updates (e.g. from the `push`
>   handler in `src/sw.ts`) — that would require threading a fresh count
>   through every push payload and is out of scope; the existing
>   `refetchOnWindowFocus`/60s-poll behavior on `useRequestBadges()` is
>   sufficient freshness, matching what the in-app bubble already has.
> - Clear the badge (`updateAppBadge(0)`) in the logout handler
>   (`handleLogout` in `AppLayout.tsx`) so a shared device doesn't keep
>   showing the previous user's count after logout.
> - TypeScript will not have ambient types for `navigator.setAppBadge`/
>   `clearAppBadge` yet (WICG-stage, not in `lib.dom.d.ts`) — add a
>   `Navigator` interface augmentation in `frontend/src/vite-env.d.ts`
>   declaring both as optional methods returning `Promise<void>`. **Call them
>   with optional chaining** (`navigator.setAppBadge?.(count)`), not an
>   `if ('setAppBadge' in navigator)` guard followed by a direct call — the
>   `in` narrowing does not propagate through a ternary for optional
>   interface methods and will fail the build with
>   `TS2722: Cannot invoke an object which is possibly 'undefined'`.
> - Put the actual set/clear logic in a small new
>   `frontend/src/utils/appBadge.ts` exporting one function,
>   `updateAppBadge(count: number): void`, matching this repo's existing
>   small-utility style (see `frontend/src/utils/releaseNotesPreference.ts`
>   for the convention — plain exported function, defensive
>   try/catch-equivalent, no over-abstraction). Swallow any promise
>   rejection from the API call.
>
> Before finishing: run this repo's preflight/build gate (`scripts/preflight.ps1`,
> or the two `docker compose -f docker-compose.dev.yml build backend`/`frontend`
> steps it wraps) and confirm it passes. In your summary, note the platform
> support caveat: Windows/macOS Chrome & Edge get a real badge; Android
> already gets an equivalent OS badge from this repo's existing Web Push
> feature (the Badging API itself isn't implemented on Android); iOS Safari
> and Firefox have no support yet and will just no-op.
