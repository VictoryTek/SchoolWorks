# Feature: Shorten comment notify label, add hover tooltip

**Status:** Implemented and verified in this repo (`scripts/preflight.ps1`,
exit code 0 — mobile card-view guard, backend image build, frontend image
build, 13 backend test files / 79 tests). **Frontend only, one file:**
`frontend/src/pages/WorkOrderDetailPage.tsx`. **No backend change of any
kind.**

This feature is **fully tracked** application code — it lives here only as a
session record, per request.

This is a small follow-up to the notify-checkbox feature documented in
[`Feature_work-order-comment-notify-checkbox.md`](./Feature_work-order-comment-notify-checkbox.md)
in this same directory — that doc covers the end-to-end notify feature
(backend + frontend); this one covers only the label/tooltip polish added
afterward in this session.

---

## Request

The notify checkbox added on the work order comment composer had a long,
spelled-out label: "Notify the submitter and anyone asked for input about
this comment." Shorten the visible label to just "Notify", and move the full
explanation of who gets notified into a hover tooltip on an adjacent info
icon instead.

## Findings

- The checkbox lives in `WorkOrderDetailPage.tsx`'s shared comment composer,
  rendered only when `activeAction === null` (plain-comment mode, i.e. no
  status/priority/assignment/input-request change bundled into the same
  submission).
- `IconButton` was already imported in this file; `Tooltip` was not.
- No existing in-repo precedent for a hover-info icon next to a form control
  label was found in this file or a quick codebase check — this uses the
  standard MUI composition (`Tooltip` wrapping a small `InfoOutlinedIcon`),
  matching the file's existing per-icon import style (`AssignmentIndIcon`,
  `ChatBubbleOutlineIcon`, `HelpOutlineIcon`, etc., each imported
  individually from `@mui/icons-material/<Name>`).

## Fix

1. Added `Tooltip` to the existing `@mui/material` import block.
2. Added `import InfoOutlinedIcon from '@mui/icons-material/InfoOutlined';`.
3. Wrapped the notify `FormControlLabel` in a `Box` flex row alongside a
   `Tooltip`-wrapped `InfoOutlinedIcon`, and shortened the label text from
   the full sentence down to `"Notify"`. The tooltip's `title` carries the
   original explanatory sentence (reworded slightly to read naturally as a
   standalone tooltip: "When on, notifies the submitter and anyone currently
   asked for input about this comment.").

No change to the `notifyOnComment` state, its default (`true`), the
reset-after-submit behavior, or the `activeAction === null` visibility gate —
purely a label/presentation change.

### Files changed

- `frontend/src/pages/WorkOrderDetailPage.tsx`

### Exact diff

```diff
--- a/frontend/src/pages/WorkOrderDetailPage.tsx
+++ b/frontend/src/pages/WorkOrderDetailPage.tsx
@@ -38,6 +38,7 @@ import {
   Skeleton,
   Switch,
   TextField,
+  Tooltip,
   Typography,
 } from '@mui/material';
 import type { ChipProps } from '@mui/material';
@@ -45,6 +46,7 @@ import AssignmentIndIcon from '@mui/icons-material/AssignmentInd';
 import ChatBubbleOutlineIcon from '@mui/icons-material/ChatBubbleOutline';
 import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
 import EditIcon from '@mui/icons-material/Edit';
+import InfoOutlinedIcon from '@mui/icons-material/InfoOutlined';
 import ReplayIcon from '@mui/icons-material/Replay';
 import SwapHorizIcon from '@mui/icons-material/SwapHoriz';
 import PriorityHighIcon from '@mui/icons-material/PriorityHigh';
@@ -1086,6 +1090,24 @@ export default function WorkOrderDetailPage() {
                 />
               )}

-              {activeAction === null && (
-                <FormControlLabel
-                  control={
-                    <Switch
-                      size="small"
-                      checked={notifyOnComment}
-                      onChange={(e) => setNotifyOnComment(e.target.checked)}
-                    />
-                  }
-                  label={<Typography variant="body2">Notify the submitter and anyone asked for input about this comment</Typography>}
-                />
-              )}
+              {activeAction === null && (
+                <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
+                  <FormControlLabel
+                    control={
+                      <Switch
+                        size="small"
+                        checked={notifyOnComment}
+                        onChange={(e) => setNotifyOnComment(e.target.checked)}
+                      />
+                    }
+                    label={<Typography variant="body2">Notify</Typography>}
+                  />
+                  <Tooltip title="When on, notifies the submitter and anyone currently asked for input about this comment.">
+                    <InfoOutlinedIcon fontSize="small" sx={{ color: 'text.secondary' }} />
+                  </Tooltip>
+                </Box>
+              )}

               {/* Action button row — clicking the active one again returns to
                   plain-comment mode. Same clickable-chip style as the status
```

## Verification performed

- `docker compose -f docker-compose.dev.yml build frontend` — `tsc && vite
  build` succeeded with zero type errors.
- Full `scripts/preflight.ps1` — mobile card-view guard, backend image build
  (unaffected, ran as part of the standard gate), frontend image build, and
  the full backend test suite (79 tests) all passed, exit code 0.
- Not independently verified: a live browser check that the tooltip renders
  and positions correctly on hover. No browser automation was available in
  this environment; `tsc`/`vite build` validate compilation only, not visual
  rendering or hover behavior.

## Local spec/review docs

- `.github/docs/subagent_docs/WORK_ORDER_COMMENT_NOTIFY_TOOLTIP_spec.md`

---

## Prompt for Claude — recreate this fix upstream

Paste the block below to a Claude instance working directly in the upstream
repo (this change was made in a local test copy and needs to be reproduced
there — it assumes the notify-checkbox feature from
`Feature_work-order-comment-notify-checkbox.md` has already been applied
upstream first; do this one second):

> On the work order comment composer in this app, there's a "notify" toggle
> (a checkbox or switch) that controls whether adding a plain comment (no
> accompanying status/priority/assignment/input-request change) also sends a
> notification to the work order's submitter and anyone with an active
> "input requested" flag on it. Confirm the actual component/file, the
> state variable name, and the current label text in this repo first, since
> naming may differ from what's described here.
>
> Currently its label spells out the full recipient logic in the visible
> text (something like "Notify the submitter and anyone asked for input
> about this comment"). Change this so that:
>
> 1. The visible label next to the toggle is shortened to just "Notify".
> 2. An info icon (e.g. MUI's `InfoOutlined`, or whatever icon-tooltip
>    pattern this repo already uses elsewhere, if one exists — check for an
>    existing precedent first and match it) is placed immediately next to
>    the toggle's label.
> 3. Hovering that icon shows a tooltip containing the original, full
>    explanation of who gets notified when the toggle is on — reworded to
>    read naturally as a standalone tooltip if needed (e.g. "When on,
>    notifies the submitter and anyone currently asked for input about this
>    comment.").
>
> This is a pure label/presentation change — do not alter the toggle's
> underlying state, default value, reset-after-submit behavior, or the
> condition that controls when it's shown/hidden (it should still only
> appear when no other action is bundled into the same comment submission,
> exactly as it does today). No backend changes are needed for this specific
> follow-up. After implementing, run this repo's own build/typecheck (and
> its full CI/preflight gate if one is defined) and confirm it passes before
> considering this complete. A live browser check that the tooltip renders
> and positions correctly on hover is recommended, since a compile/build
> pass does not verify visual tooltip behavior.
