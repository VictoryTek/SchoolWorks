# Feature: Encrypted "known password" field on the Device Management user card

**Status:** Implemented and verified in this repo (Phase 3 review PASS after one
refinement cycle; preflight passed — both Docker image builds + all 9 backend
test files / 63 tests green).
**Where:** Device Management → Checkouts → click a user → user checkout history
page (`/device-management/checkouts/users/:userId/history`) — the header info
card at the top of that page.

## Goal

Let a tech record a specific user's password once they learn it (e.g. helping a
student/staff member recover access), directly on that user's card. Defaults to
empty/unset; editable inline; not tied to any automated discovery of a live
credential (Entra/Azure AD never exposes actual passwords to anyone, including
admins — this only stores a value a human typed in after finding it out some
other way).

## Design decisions (confirmed with the requester before building — re-confirm
if requirements differ upstream)

- **Who can view/edit:** anyone with Device Management access — the same access
  level already gating the rest of this page, not restricted to admins.
- **Storage:** encrypted at rest (AES-256-GCM), not plain text — deliberately
  *not* following this repo's existing `provisioning_config.staffPassword`/
  `studentPassword` precedent, because those are shared default onboarding
  passwords, not a specific person's live credential.
- **Display:** masked (`••••••••`) by default; the plaintext is only decrypted
  and sent to the browser when the tech explicitly clicks a reveal icon — never
  on initial page load.
- **Sensitive-data boundary:** the existing `getUserSummary` endpoint /
  `UserSummary` type is documented as returning only non-sensitive display
  fields. The password was deliberately **not** added there — it lives behind
  its own endpoint and its own React Query key, mirroring how this page's
  Incidents tab already gets its data from a sibling `/incident-summary`
  endpoint rather than being folded into the summary.

## What changed

### Backend

1. **Prisma model + hand-authored migration** — `knownPassword` (ciphertext,
   `String?`) and `knownPasswordUpdatedAt` (`DateTime?`) added to `User`.
   `backend/prisma/migrations/20260812011120_add_user_known_password/migration.sql`
   uses `ALTER TABLE "users"` — **the model is named `User` but is
   `@@map("users")`**; confirmed the exact table name against a prior
   `ADD COLUMN` migration before writing this one.
2. **`backend/src/utils/encryption.ts`** (new) — `encryptSecret`/`decryptSecret`,
   AES-256-GCM via Node's built-in `crypto` (already a dependency elsewhere in
   this codebase — no new package). Random 12-byte IV per call, auth tag
   verified on decrypt, packed as `base64(iv).base64(authTag).base64(ciphertext)`.
   Key read from `CREDENTIAL_ENCRYPTION_KEY` (base64-encoded 32 bytes).
3. **`GET/PUT /api/users/:id/credential`** — new sibling endpoint to the
   existing `/:id/incident-summary`, same `requireDeviceManagementAccess()`
   gate, registered before the router's `requireAdmin` block so it isn't
   admin-only. `GET` only decrypts and returns the plaintext when
   `?reveal=true` is passed (otherwise just `{ hasPassword, updatedAt }`).
   `PUT` encrypts and stores a non-empty `password`, or clears both columns
   back to `null` when given an empty string. `validateCsrfToken` applied to
   the `PUT` only (this repo's convention for routes not behind the global
   admin gate: CSRF is added per mutating route, not globally).
4. **Validators** (`user.validators.ts`) — `GetCredentialQuerySchema`
   (`reveal: 'true'|'false'` optional), `SetCredentialSchema`
   (`password: z.string().max(256)`).
5. **Service** (`user.service.ts`) — `getCredential`/`setCredential`, both
   `select`-scoped to just the two new columns (no over-fetching). No manual
   not-found pre-check on the update — relies on this repo's existing
   Prisma `P2025` → 404 mapping in `handleControllerError`, matching how other
   update-by-id services in this codebase already behave.
6. **`CREDENTIAL_ENCRYPTION_KEY`** added to `validateEnv.ts`'s `REQUIRED` list
   (fail-fast at startup, same treatment as `JWT_ACCESS_SECRET`) and documented
   in `backend/.env.example`.
7. **Log redaction — no code change needed:** this repo's `redactSensitiveData()`
   already redacts any object key whose lowercased name *contains* `"password"`.
   `knownPassword` (column) and `password` (request body key) are both already
   covered by that existing substring filter.

### Frontend

8. **`shared/src/types.ts`** — `UserCredential { hasPassword, password, updatedAt }`,
   placed next to the other Device Management module types (`CheckoutCondition`
   etc.) so both frontend and backend share one definition.
9. **`userService.ts`** — `getCredential(id, reveal?)` / `setCredential(id, password)`
   client methods.
10. **`frontend/src/components/DeviceManagement/UserPasswordField.tsx`** (new) —
    self-contained field component (not editing: masked value + reveal-toggle
    icon + edit icon + a *separate* clear icon; editing: a `type="password"`
    `TextField` + save/cancel), wired into the existing `140px 1fr` label/value
    grid on the user card in `UserCheckoutHistoryPage.tsx`, right after the
    Email row.

## A UX bug caught and fixed during self-review (worth avoiding upstream)

The first draft treated an **empty-string save as "clear the password."** That
meant a tech who opened the editor, changed their mind, and hit Save without
noticing the field was still blank would silently wipe a previously recorded
password with no confirmation — a real accidental-data-loss risk given this is
a credential field with no undo. Fixed by:
- Disabling the Save button whenever the draft is blank (blank + Save = no-op).
- Moving "clear" to its own explicit trash icon, gated behind `window.confirm`
  (this repo's existing lightweight confirm pattern for destructive actions,
  used across `InventoryManagement.tsx`, `DisposedEquipment.tsx`,
  `RoomManagement.tsx`, etc. — no dedicated confirm-dialog component needed).

## The env-var gotcha that failed preflight (the actual refinement cycle here)

Adding `CREDENTIAL_ENCRYPTION_KEY` to `validateEnv.ts`'s `REQUIRED` list is not
enough by itself — **this repo's dev and test backends each define their own
fixed environment block in `docker-compose.dev.yml`**, so a new required var has
to be added in *every one* of these places or the container that's missing it
fails at startup / interpolation:

- `docker-compose.dev.yml` → `backend-test` service's `environment:` block
  (a fixed placeholder value, same pattern already used there for
  `JWT_ACCESS_SECRET` etc.)
- `docker-compose.dev.yml` → `backend` (dev) service's `environment:` block,
  using the `${CREDENTIAL_ENCRYPTION_KEY:?CREDENTIAL_ENCRYPTION_KEY is required}`
  pattern already used for the two JWT secrets
- `backend/.env.test` — documented as a local reference mirror of the
  `backend-test` block; kept in sync
- `backend/.env.example` — for real deployments

Missing any one of these either breaks `docker compose --profile test run
backend-test` (all 9 test files fail at import with "Missing required
environment variables") or, once the `backend` service also required it,
**breaks Docker Compose's variable interpolation for the entire compose file**
(compose resolves every service's `${...}` before running any single one, so
even `--profile test run backend-test` fails if the *unrelated* `backend`
service references a missing required var).

## Files changed

```
backend/prisma/schema.prisma
backend/prisma/migrations/20260812011120_add_user_known_password/migration.sql   (new)
backend/src/utils/encryption.ts                                                  (new)
backend/src/config/validateEnv.ts
backend/.env.example
backend/.env.test
backend/src/validators/user.validators.ts
backend/src/services/user.service.ts
backend/src/controllers/user.controller.ts
backend/src/routes/user.routes.ts
docker-compose.dev.yml
shared/src/types.ts
frontend/src/services/userService.ts
frontend/src/components/DeviceManagement/UserPasswordField.tsx                   (new)
frontend/src/pages/DeviceManagement/UserCheckoutHistoryPage.tsx
```

## Operational note

Before restarting/redeploying the real `backend` container, the root `.env`
needs `CREDENTIAL_ENCRYPTION_KEY` set — base64-encoded 32 bytes, e.g.
`openssl rand -base64 32`. Without it, `docker compose up backend` fails at
Compose's variable-interpolation step (by design — fail fast, not a silent
broken deploy).

## Verification performed

- `docker compose -f docker-compose.dev.yml build backend` — passed (`tsc`
  clean through shared → prisma generate → backend).
- `docker compose -f docker-compose.dev.yml build frontend` — passed
  (`tsc && vite build`, zero type errors).
- `docker compose -f docker-compose.dev.yml --profile test run --build --rm
  backend-test` — failed on the first attempt (the env-var gotcha above);
  passed after the fix — 9 test files, 63 tests, all green.
- Full preflight sequence (backend build → frontend build → backend
  integration tests → `db-test` cleanup) re-run end to end after the fix,
  clean.
- Not independently verified: a live browser click-through of the reveal/edit/
  clear interactions (no browser automation available in this environment).
  The component compiles clean under strict `tsc` and the interaction logic
  was traced by hand; a manual click-through is recommended before considering
  this fully verified visually.

## Local spec/review docs

- `.github/docs/subagent_docs/user_known_password_spec.md`
- `.github/docs/subagent_docs/user_known_password_review.md`
- `.github/docs/subagent_docs/user_known_password_review_final.md`

---

## Prompt for Claude — recreate this feature upstream

Paste the block below to a Claude instance working directly in the upstream
repo (this feature was built in a local test copy and needs to be reproduced
there):

> Add a "Password" field to this app's Device Management user card — the user
> header card at the top of the page shown when you click a checked-out
> device's assignee name from the Checkouts page (in the repo this was built
> in, that's `UserCheckoutHistoryPage.tsx` at
> `/device-management/checkouts/users/:userId/history`; confirm the actual
> route and file names in this repo rather than assuming they match). The
> field lets a tech record a specific user's password once they find it out
> some other way (e.g. helping a student/staff member recover access) —
> it defaults to empty and is editable. This is **not** automated credential
> discovery of any kind; Entra/Azure AD never exposes live passwords to
> anyone, including admins, so don't attempt to fetch or derive one.
>
> Required design decisions — confirm these with whoever requested this before
> building, don't silently assume them, but if not given other direction use
> these defaults (they were the explicit choices made in the original repo):
> anyone with the same access level as the rest of this user page can view and
> edit the field (not admin-only); the value is stored **encrypted at rest**
> (AES-256-GCM via Node's built-in `crypto`, no new dependency — do not follow
> any existing plain-text default-password precedent in this repo if one
> exists, since that pattern is for shared onboarding passwords, not a
> specific person's live credential); the value is **masked by default** on
> the card and only decrypted to the browser when the tech explicitly clicks a
> reveal control — never send the plaintext on initial page load.
>
> Architecture constraints:
> - If this repo has an existing "lightweight user summary" endpoint that's
>   explicitly documented/scoped as non-sensitive-only (in the original repo:
>   `GET /users/:id/summary` → `getUserSummary`, "no role or permission data"),
>   do **not** add the password to it. Add a separate sibling endpoint instead
>   — if the same page already fetches something else via its own separate
>   endpoint/query (in the original repo, an `/incident-summary` sibling
>   endpoint feeding a separate tab), mirror that exact pattern and reuse the
>   same access-control gate.
> - `GET` should return `{ hasPassword, password, updatedAt }` where
>   `password` is `null` unless an explicit `?reveal=true` (or equivalent) is
>   passed — decrypt only on that explicit request, not on every fetch.
>   `PUT`/similar should encrypt and store a non-empty value, and treat an
>   empty value as "clear."
> - Apply this repo's own CSRF-protection convention to the mutating route,
>   matching how other mutating routes at the same access level (not behind a
>   full admin gate) already apply it.
> - Before writing the Prisma migration by hand (do NOT run `prisma migrate
>   dev`/`reset`), check whether the User model's Prisma model name matches
>   its actual mapped table name (`@@map`) — don't assume they're the same;
>   confirm against an existing migration that already alters that table.
>
> Critical gotcha to get right the first time: after adding a new required
> startup env var (e.g. `CREDENTIAL_ENCRYPTION_KEY`, base64-encoded 32 bytes)
> to this repo's env validation, find **every place** that env var needs to
> exist for this repo's own dev/test containers to boot — not just
> `.env.example`. If this repo runs dev and/or test via Docker Compose with
> per-service fixed `environment:` blocks (rather than a shared `.env` for
> all services), the new var must be added to *each* service block that boots
> the app (including any test/CI container), or that service fails at startup
> with a missing-env error, and if it's declared as `${VAR:?required}` with no
> default, it can break Compose's variable interpolation for the **entire**
> compose file, not just that one service. Grep this repo's compose file(s)
> and any `.env.test`-style file for how the existing required secrets (e.g.
> JWT secrets) are threaded through, and replicate that exact pattern for the
> new var in all the same places.
>
> UX gotcha to avoid: do not treat "field left blank, then Save clicked" as an
> implicit "clear the stored value" action — that's a silent-data-loss trap
> for a tech who opens the editor and changes their mind. Disable the Save
> action when the input is blank, and give "clear the stored password" its own
> explicit, separate control with a confirmation step (use whatever
> lightweight destructive-action confirmation pattern this repo already uses
> elsewhere, e.g. `window.confirm`, rather than introducing a new dialog
> component if a simple pattern already exists).
>
> Follow this repo's own contribution workflow (spec → implement → review →
> build/preflight validation → commit message) if one is defined, e.g. in a
> root `CLAUDE.md`; otherwise implement directly. Before finishing, run this
> repo's full build/test/preflight gate — including its test suite in
> whatever isolated environment it normally runs in — and confirm it passes
> clean, not just that the image(s) build. A manual browser click-through of
> reveal/edit/clear is recommended before calling this fully verified, since
> build/typecheck validation alone won't catch UI interaction issues.
