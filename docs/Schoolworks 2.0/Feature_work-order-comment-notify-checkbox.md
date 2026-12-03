# Feature: Optional notify checkbox on work order comments

**Status:** Implemented and verified in this repo (`scripts/preflight.ps1`,
exit code 0 — mobile card-view guard, backend image build, frontend image
build, 13 backend test files / 79 tests). **Backend:** 3 files. **Frontend:**
3 files. **No Prisma schema or migration change** — no new columns/tables.

This feature is **fully tracked** application code — it lives here only as a
session record, per request.

---

## Request

When a comment is left on a work order, the users involved (the original
submitter, or anyone requested for input) don't currently receive a
notification. Add an **optional** notify checkbox to the comment composer:

1. If a comment is added with **no** accompanying status/priority/assignment/
   input-requested change, show a checkbox to send a notification.
2. If checked, notify the original submitter and anyone currently marked as
   input-requested. If unchecked, don't notify.
3. If any of those other four actions (status, priority, assignment,
   input-requested) **is** part of the same submission, hide/disable the
   checkbox entirely — that action's own existing notification (or lack of
   one) takes priority.
4. Checkbox defaults to **checked** (confirmed with the user after an initial
   proposal to default it unchecked).

## Findings

- "Work order" is modeled as `Ticket` in Prisma (`backend/prisma/schema.prisma`)
  — the API/frontend layer relabels it for display (`ticketNumber` →
  `workOrderNumber`). Comments are `TicketComment`; "input requested" is a
  separate `TicketInputRequest` join table (`requestedOfId`, `dismissedAt:
  null` = active), not a field on `Ticket`.
- There is **no `Notification` model**. Notifications go through
  `backend/src/services/email.service.ts`'s `sendMail()`, which enqueues a
  row onto the `email_queue` table (SMTP-backed worker) and unconditionally
  fans out to Web Push via `notifyPushByEmails()`. `context` strings prefixed
  `work_order_` are already routed client-side to `/work-orders/{id}`, so a
  new context needed no extra routing work.
- Status, priority, assignment, and input-request changes are each their own
  API endpoint (`PUT :id/status`, `PUT :id/priority`, `PUT :id/assign`,
  `POST :id/input-requests`) — not sub-fields of the comment payload. They
  only *appear* combined because the frontend's single composer
  (`WorkOrderDetailPage.tsx`) uses one shared textarea switched by an
  `activeAction` state (`'status' | 'priority' | 'assign' | 'requestInput' |
  null`), where `null` is plain-comment mode. So "no accompanying change"
  maps directly onto `activeAction === null`.
- Adding a comment today **never** notifies anyone, with one narrow
  exception: `notifyInputRequestResponse()` (called on every `addComment`)
  checks whether the commenter is themself the target of an active input
  request, and if so emails the original *requester* that their request was
  answered. That path is unrelated to this feature and was left unchanged.
- An exact structural precedent already existed for this pattern: the
  `notifySubmitter` switch shown only when `newStatus === 'LONG_TERM'`
  (`WorkOrderDetailPage.tsx`), wired through `useUpdateWorkOrderStatus` →
  `updateStatus()` → `sendLongTermEmail()`. This feature mirrors that
  end-to-end shape (validator → service helper → email template → API
  client → mutation hook → composer `Switch`) rather than inventing a new one.

## Implementation

1. **Validator** — added `notify: z.boolean().optional().default(false)` to
   `AddCommentSchema`.
2. **Service** — added a private `sendCommentAddedEmail()` helper on
   `WorkOrderService` that resolves recipients as `ticket.reportedById` +
   every active `TicketInputRequest.requestedOfId` on that ticket (deduped
   via `Set`, commenter excluded), then calls the new email function. Wired
   into `addComment()` behind `if (data.notify)`, fire-and-forget
   (`.catch(() => {})`), matching every other notification call site in this
   file. No-ops silently if the recipient set ends up empty.
3. **Email template** — added `sendWorkOrderCommentAdded()` to
   `email.service.ts`, structurally identical to `sendWorkOrderClosed`/
   `sendWorkOrderLongTerm` (same department-colored header, work-order detail
   table, `escapeHtml()` throughout), with a `context: 'work_order_comment_notify'`
   and the comment body rendered at the bottom.
4. **Frontend API client** — `addComment()` gained an optional `notify`
   param, conditionally spread into the POST body exactly like
   `updateStatus()` already does for `notifySubmitter`.
5. **Mutation hook** — `useAddWorkOrderComment()`'s variables type gained
   `notify?: boolean`, threaded straight through to the service call.
6. **Composer UI** — `WorkOrderDetailPage.tsx` gained `notifyOnComment` state
   (default `true`), a `FormControlLabel`/`Switch` gated on
   `activeAction === null` and placed directly after the shared comment
   `TextField` (before the action-chip row), and `handleAddComment()` now
   passes `notify: notifyOnComment` and resets it back to `true` after a
   successful submit.

### Files changed

- `backend/src/validators/work-orders.validators.ts`
- `backend/src/services/work-orders.service.ts`
- `backend/src/services/email.service.ts`
- `frontend/src/services/work-order.service.ts`
- `frontend/src/hooks/mutations/useWorkOrderMutations.ts`
- `frontend/src/pages/WorkOrderDetailPage.tsx`

### Exact diff

```diff
diff --git a/backend/src/validators/work-orders.validators.ts b/backend/src/validators/work-orders.validators.ts
index c46501a..dc4431c 100644
--- a/backend/src/validators/work-orders.validators.ts
+++ b/backend/src/validators/work-orders.validators.ts
@@ -232,6 +232,7 @@ export const UpdatePrioritySchema = z.object({
 export const AddCommentSchema = z.object({
   body:       z.string().min(1, 'Comment cannot be empty').max(5000, 'Comment must be 5000 characters or less'),
   isInternal: z.boolean().default(false),
+  notify:     z.boolean().optional().default(false),
 });

diff --git a/backend/src/services/work-orders.service.ts b/backend/src/services/work-orders.service.ts
index 625c480..3ab7d31 100644
--- a/backend/src/services/work-orders.service.ts
+++ b/backend/src/services/work-orders.service.ts
@@ -12,7 +12,7 @@ import { Prisma, PrismaClient, TicketStatus } from '@prisma/client';
 import { NotFoundError, ValidationError, AuthorizationError } from '../utils/errors';
 import { loggers } from '../lib/logger';
 import { SettingsService } from './settings.service';
-import { sendWorkOrderAssigned, sendWorkOrderClosed, sendWorkOrderLongTerm, sendWorkOrderInputRequested, sendWorkOrderInputRequestResponded } from './email.service';
+import { sendWorkOrderAssigned, sendWorkOrderClosed, sendWorkOrderLongTerm, sendWorkOrderInputRequested, sendWorkOrderInputRequestResponded, sendWorkOrderCommentAdded } from './email.service';
 import { canChangeTicketPriority } from '../utils/groupAuth';
 import type {
   CreateWorkOrderDto,
@@ -283,6 +283,54 @@ export class WorkOrderService {
     );
   }

+  /**
+   * Fire-and-forget helper to notify the submitter and any active
+   * input-request recipients about a new comment (opt-in via the comment
+   * composer's notify checkbox). Excludes the commenter themself.
+   */
+  private async sendCommentAddedEmail(
+    workOrderId: string,
+    workOrderNumber: string,
+    department: string,
+    priority: string,
+    officeLocationId: string | null,
+    reportedById: string | null,
+    authorId: string,
+    commentBody: string,
+  ): Promise<void> {
+    const inputRequests = await this.prisma.ticketInputRequest.findMany({
+      where: { ticketId: workOrderId, dismissedAt: null },
+      select: { requestedOfId: true },
+    });
+
+    const recipientIds = new Set<string>();
+    if (reportedById) recipientIds.add(reportedById);
+    for (const r of inputRequests) recipientIds.add(r.requestedOfId);
+    recipientIds.delete(authorId);
+
+    if (recipientIds.size === 0) return;
+
+    const [recipients, location, author] = await Promise.all([
+      this.prisma.user.findMany({ where: { id: { in: [...recipientIds] } }, select: { email: true } }),
+      officeLocationId ? this.prisma.officeLocation.findUnique({ where: { id: officeLocationId }, select: { name: true } }) : null,
+      this.prisma.user.findUnique({ where: { id: authorId }, select: { displayName: true, firstName: true, lastName: true } }),
+    ]);
+
+    const emails = recipients.map((r) => r.email).filter((e): e is string => !!e);
+    if (emails.length === 0) return;
+
+    const authorName = (author?.displayName
+      ?? `${author?.firstName ?? ''} ${author?.lastName ?? ''}`.trim())
+      || 'Unknown';
+
+    await sendWorkOrderCommentAdded(
+      { workOrderNumber, department, priority, locationName: location?.name, workOrderId },
+      emails,
+      authorName,
+      commentBody,
+    );
+  }
+
   /**
    * True when the user has an active (undismissed) input request on this
    * work order — a third access path alongside reporter/assignee.
@@ -1136,6 +1184,13 @@ export class WorkOrderService {

     this.notifyInputRequestResponse(ticketId, userId).catch(() => {});

+    if (data.notify) {
+      this.sendCommentAddedEmail(
+        ticketId, ticket.ticketNumber, ticket.department, ticket.priority,
+        ticket.officeLocationId, ticket.reportedById, userId, data.body,
+      ).catch(() => {});
+    }
+
     return comment;
   }

diff --git a/backend/src/services/email.service.ts b/backend/src/services/email.service.ts
index c29580b..68b168b 100644
--- a/backend/src/services/email.service.ts
+++ b/backend/src/services/email.service.ts
@@ -555,6 +555,51 @@ export async function sendWorkOrderInputRequestResponded(
   });
 }

+/**
+ * Notify the submitter and any active input-request recipients that a new
+ * comment was added to a work order. Opt-in per the caller (the "notify"
+ * checkbox on the comment composer, shown only for plain comments with no
+ * accompanying status/priority/assignment/input-request change).
+ * Email failures are logged but never block the main workflow.
+ */
+export async function sendWorkOrderCommentAdded(
+  workOrder: {
+    workOrderNumber: string;
+    department: string;
+    priority: string;
+    locationName?: string | null;
+    workOrderId?: string;
+  },
+  recipientEmails: string | string[],
+  authorName: string,
+  commentBody: string,
+): Promise<void> {
+  const deptLabel = workOrder.department === 'TECHNOLOGY' ? 'Technology' : 'Maintenance';
+  const deptColor = workOrder.department === 'TECHNOLOGY' ? '#1565C0' : '#E65100';
+
+  await sendMail({
+    to:      recipientEmails,
+    subject: `New Comment on Work Order: ${workOrder.workOrderNumber}`,
+    context: 'work_order_comment_notify',
+    relatedEntityId: workOrder.workOrderId,
+    html: `
+      <h2 style="color:${deptColor};">${escapeHtml(authorName)} Commented on a ${escapeHtml(deptLabel)} Work Order</h2>
+      ${workOrder.workOrderId ? `<p style="margin-top:16px;"><a href="${escapeHtml(process.env.APP_URL ?? '')}/work-orders/${escapeHtml(workOrder.workOrderId)}" style="display:inline-block;padding:10px 20px;background-color:${deptColor};color:#ffffff;text-decoration:none;border-radius:4px;font-weight:bold;">View Work Order</a></p>` : ''}
+      <table style="border-collapse:collapse;width:100%;margin-top:16px;">
+        <tr><td style="padding:4px 8px;font-weight:bold;">Work Order #:</td>
+            <td style="padding:4px 8px;">${escapeHtml(workOrder.workOrderNumber)}</td></tr>
+        <tr><td style="padding:4px 8px;font-weight:bold;">Department:</td>
+            <td style="padding:4px 8px;">${escapeHtml(deptLabel)}</td></tr>
+        <tr><td style="padding:4px 8px;font-weight:bold;">Priority:</td>
+            <td style="padding:4px 8px;">${escapeHtml(workOrder.priority)}</td></tr>
+        ${workOrder.locationName ? `<tr><td style="padding:4px 8px;font-weight:bold;">Location:</td>
+            <td style="padding:4px 8px;">${escapeHtml(workOrder.locationName)}</td></tr>` : ''}
+      </table>
+      <div style="margin-top:16px;"><strong>Comment:</strong><p style="margin:4px 0 0;white-space:pre-wrap;">${escapeHtml(commentBody)}</p></div>
+    `,
+  });
+}
+
 // ---------------------------------------------------------------------------
 // Field Trip approver email snapshot
 // ---------------------------------------------------------------------------

diff --git a/frontend/src/services/work-order.service.ts b/frontend/src/services/work-order.service.ts
index c970418..20b8a71 100644
--- a/frontend/src/services/work-order.service.ts
+++ b/frontend/src/services/work-order.service.ts
@@ -126,8 +126,12 @@ const workOrderService = {
   // Add Comment
   // -------------------------------------------------------------------------

-  addComment: async (id: string, body: string, isInternal = false) => {
-    const res = await api.post(`${BASE}/${id}/comments`, { body, isInternal });
+  addComment: async (id: string, body: string, isInternal = false, notify?: boolean) => {
+    const res = await api.post(`${BASE}/${id}/comments`, {
+      body,
+      isInternal,
+      ...(notify !== undefined && { notify }),
+    });
     return res.data;
   },

diff --git a/frontend/src/hooks/mutations/useWorkOrderMutations.ts b/frontend/src/hooks/mutations/useWorkOrderMutations.ts
index 9448223..494a76e 100644
--- a/frontend/src/hooks/mutations/useWorkOrderMutations.ts
+++ b/frontend/src/hooks/mutations/useWorkOrderMutations.ts
@@ -120,8 +120,8 @@ export function useAddWorkOrderComment() {
   const queryClient = useQueryClient();

   return useMutation({
-    mutationFn: ({ id, body, isInternal }: { id: string; body: string; isInternal?: boolean }) =>
-      workOrderService.addComment(id, body, isInternal ?? false),
+    mutationFn: ({ id, body, isInternal, notify }: { id: string; body: string; isInternal?: boolean; notify?: boolean }) =>
+      workOrderService.addComment(id, body, isInternal ?? false, notify),
     onSuccess: (_, { id }) => {
       queryClient.invalidateQueries({ queryKey: queryKeys.workOrders.detail(id) });
       queryClient.invalidateQueries({ queryKey: queryKeys.workOrders.lists() });

diff --git a/frontend/src/pages/WorkOrderDetailPage.tsx b/frontend/src/pages/WorkOrderDetailPage.tsx
index 414ba78..c8ce51d 100644
--- a/frontend/src/pages/WorkOrderDetailPage.tsx
+++ b/frontend/src/pages/WorkOrderDetailPage.tsx
@@ -675,6 +675,8 @@ export default function WorkOrderDetailPage() {

   // Plain comment error
   const [commentError, setCommentError] = useState<string | null>(null);
+  // Plain-comment notify checkbox — only shown/relevant when activeAction is null
+  const [notifyOnComment, setNotifyOnComment] = useState(true);

   // ── Switch which action the composer is set to, pre-populating its fields ──
   const handleActionChange = (_: unknown, next: ActiveAction) => {
@@ -797,8 +799,9 @@ export default function WorkOrderDetailPage() {
     if (!id || !commentBody.trim()) return;
     setCommentError(null);
     try {
-      await addComment.mutateAsync({ id, body: commentBody.trim() });
+      await addComment.mutateAsync({ id, body: commentBody.trim(), notify: notifyOnComment });
       setCommentBody('');
+      setNotifyOnComment(true);
     } catch {
       setCommentError('Failed to add comment.');
     }
@@ -1086,6 +1089,19 @@ export default function WorkOrderDetailPage() {
                 />
               )}

+              {activeAction === null && (
+                <FormControlLabel
+                  control={
+                    <Switch
+                      size="small"
+                      checked={notifyOnComment}
+                      onChange={(e) => setNotifyOnComment(e.target.checked)}
+                    />
+                  }
+                  label={<Typography variant="body2">Notify the submitter and anyone asked for input about this comment</Typography>}
+                />
+              )}
+
               {/* Action button row — clicking the active one again returns to
                   plain-comment mode. Same clickable-chip style as the status
                   picker below: active = solid blue, inactive = outlined. */}
```

## Verification performed

- `docker compose -f docker-compose.dev.yml build backend` — `tsc` (shared +
  backend) and `prisma generate` succeeded with zero errors.
- `docker compose -f docker-compose.dev.yml build frontend` — `tsc && vite
  build` succeeded with zero type errors; only pre-existing, unrelated
  warnings emitted (dynamic-import chunking, chunk-size notice).
- Full `scripts/preflight.ps1` — mobile card-view guard, backend image build,
  frontend image build, and the full backend test suite (13 files / 79 tests,
  run against an isolated `db-test` container) all passed, exit code 0.
- Not independently verified: a live browser click-through of the checkbox
  appearing/disappearing as `activeAction` changes, or an actual received
  email/push notification (no SMTP/browser available in this environment).
  Build and test success confirm compilation and existing-suite regressions
  only, not this specific new UI behavior or the email template's rendered
  appearance — a manual check is recommended before considering this fully
  verified end-to-end.

## Local spec/review docs

- `.github/docs/subagent_docs/WORK_ORDER_COMMENT_NOTIFICATION_spec.md`
- `.github/docs/subagent_docs/WORK_ORDER_COMMENT_NOTIFICATION_review.md`

---

## Prompt for Claude — recreate this fix upstream

Paste the block below to a Claude instance working directly in the upstream
repo (this feature was built in a local test copy and needs to be reproduced
there):

> This app has a work order system (internally modeled as `Ticket`/
> `TicketComment` in Prisma, but may be named/labeled differently upstream —
> confirm the actual model names, file paths, and notification infrastructure
> in this repo rather than assuming they match). When a comment is added to a
> work order, no one is currently notified — not the original submitter, nor
> anyone with an open "input requested" request on that ticket (if this repo
> has an equivalent "ask someone for input" concept; confirm its actual name
> and data model first).
>
> Add an **optional** notify checkbox to the comment-adding UI, with this
> exact behavior:
>
> 1. If a comment is being added with **no** other change bundled into the
>    same submission (no status change, no priority change, no assignment
>    change, no input-requested change), show a checkbox/toggle offering to
>    send a notification.
> 2. If checked, notify: the original submitter of the work order, and anyone
>    who currently has an active "input requested" flag on that work order
>    (if that concept exists in this repo).
> 3. If unchecked, no notification is sent for that comment (this is the
>    current, unchanged default behavior when the checkbox is absent).
> 4. If the comment submission **does** bundle one of the other four actions
>    (status/priority/assignment/input-requested), the checkbox must be
>    **hidden entirely** — not just disabled — because that action's own
>    existing notification behavior (whatever it is, including "none") takes
>    priority and should not be second-guessed by this new toggle.
> 5. The checkbox should **default to checked**.
>
> Before implementing, investigate this repo's actual architecture for the
> following, since assumptions from another codebase will likely be wrong
> here:
> - How "work order" comments are added today (route → controller/handler →
>   service/model layer) — confirm the exact field/endpoint names.
> - Whether this repo has any existing notification precedent to mirror —
>   e.g. an opt-in notify toggle on some other action (status change,
>   assignment, etc.) that already exists and can be copied structurally
>   (validator/schema field → backend handler → notification send function →
>   frontend API client → frontend state/UI). If one exists, match its shape,
>   naming conventions, and default-value/reset-after-submit behavior closely
>   rather than inventing a new pattern.
>   - If this repo's equivalent of `docker-compose.dev.yml` or the FieldTrip
>     patch above has a similar `notifySubmitter`-style field, use that as the
>     template.
>   - If no such precedent exists, design the wiring as a single new optional
>     boolean field threaded end-to-end (validator/schema → handler →
>     notification function → API client → mutation/state hook → UI control),
>     matching how similar optional boolean fields are already handled
>     elsewhere in this repo's forms.
> - How "who to notify" should be resolved: the original submitter/reporter
>   field, and, if an "input requested" concept exists, the currently-active
>   recipients of that (exclude the commenter from the notified set so no one
>   gets notified about their own comment). If there's no dedupe-safe way to
>   collect these into an email list, check for an existing multi-recipient
>   notification helper to reuse (e.g. a shared "send email" utility that
>   accepts a list of addresses) rather than writing a bespoke loop.
> - How existing notifications are actually delivered here (email service,
>   push notifications, in-app notification records, etc.) — reuse whatever
>   the existing status/assignment notifications already use; do not
>   introduce a new notification channel or a `Notification` database model
>   unless this repo genuinely has neither an email nor push mechanism at all.
> - Whether the "which action is currently active" state for the comment
>   composer is tracked client-side (e.g. a single shared form/composer
>   component with a mode/tab state) — the checkbox's visibility should be
>   driven by that same state (only shown in "plain comment" mode), not by a
>   new parallel check.
>
> Do not add a new database table/model for notifications unless one
> genuinely doesn't already exist for any other purpose in this app. Do not
> change the behavior of the existing status/priority/assignment/
> input-requested notification paths — only add the new opt-in path for plain
> comments and ensure it's mutually exclusive with those. After implementing,
> follow this repo's own contribution workflow (spec → implement → review →
> build/test validation, e.g. via a `CLAUDE.md`-defined process or whatever
> CI/build gate this repo defines) rather than skipping straight to a commit.
> Note that email/push delivery and the exact on-screen checkbox
> show/hide behavior were not visually verified in the original
> implementation (no live SMTP or browser available) — recommend a manual
> check of both before calling this complete.
