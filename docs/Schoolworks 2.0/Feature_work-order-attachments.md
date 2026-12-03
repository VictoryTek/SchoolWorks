# Feature: Attachments on work orders and work order comments

## Request

Let users attach a file (mostly photos) to a work order, or to a comment on a work order.

Decisions made:

| Question | Decision |
|---|---|
| File types | JPEG, PNG, WebP, GIF, PDF, plus Office: .docx .xlsx .pptx .doc .xls |
| Where | New Work Order form (uploaded right after create), work order detail page, and comments |
| Who can delete | The uploader, or an admin (WORK_ORDERS level 5) |
| Limits | 10 MB per file, 5 files per upload request |

The design copies the existing damage-incident photo pattern (multer disk storage, magic-byte
check, files served only through an authenticated route, static `/uploads/...` blocked).

## What changed

### Database
- `backend/prisma/schema.prisma` — new `TicketAttachment` model (`ticket_attachments`):
  `ticketId`, nullable `commentId` (null = attached to the work order itself), `fileName`
  (uuid + ext on disk), `originalName`, `fileType`, `fileSize`, `uploadedById`, `uploadedAt`.
  Cascade delete from both `Ticket` and `TicketComment`. Back-relations added on `Ticket`,
  `TicketComment`, and `User` (`TicketAttachmentUploader`).
- `backend/prisma/migrations/20261029120000_add_ticket_attachments/migration.sql` — hand-written
  DDL (table, two indexes, three FKs). Applied by `prisma migrate deploy` on container start.

### Backend
- `backend/Dockerfile` — `public/uploads/work-orders` added to the `mkdir`.
- `backend/src/app.ts` — `/uploads/work-orders` returns 403, mirroring damage-incidents, before
  the generic static `/uploads` line.
- `backend/src/utils/fileMagic.ts` — `validateFileContentType` now also recognises Office files:
  a ZIP signature is accepted as docx/xlsx/pptx and an OLE2 signature as doc/xls, only when the
  original file extension matches. After a file passes, `file.mimetype` is overwritten with the
  detected type so the stored type is the verified one. Labels added to `MIME_TO_EXT`.
- `backend/src/validators/work-orders.validators.ts` — `WorkOrderAttachmentParamSchema`.
- `backend/src/services/work-orders.service.ts`
  - Exports `ATTACHMENT_UPLOAD_DIR`; `ATTACHMENT_SELECT` (never selects `fileName`).
  - `WORK_ORDER_DETAIL_INCLUDE` and `getWorkOrderById` now include work-order-level
    `attachments` (`commentId: null`) and per-comment `attachments`. Comment attachments follow
    the existing `isInternal` filter.
  - New: `addAttachments`, `loadAttachment` (private), `getAttachmentFile`, `deleteAttachment`,
    `removeAttachmentFiles` (private).
  - `deleteComment` and `deleteWorkOrder` delete the files from disk after the DB cascade.
- `backend/src/controllers/work-orders.controller.ts` — `uploadAttachments`, `getAttachment`
  (sets `Content-Type`, `X-Content-Type-Options: nosniff`, and `Content-Disposition` inline for
  images/PDF, attachment for Office), `deleteAttachment`. `mapTicket` now adds a `url`
  (`/api/work-orders/:id/attachments/:attId`) to every attachment.
- `backend/src/routes/work-orders.routes.ts` — multer (10 MB, 5 files, extension allow-list) +
  `validateFileContentType`, and four routes:

| Method | Path | Level |
|---|---|---|
| POST | `/:id/attachments` | 1 (access asserted in service) |
| POST | `/:id/comments/:commentId/attachments` | 2 (author-only, in service) |
| GET | `/:id/attachments/:attachmentId` | 1 |
| DELETE | `/:id/attachments/:attachmentId` | 1 (uploader or level 5, in service) |

### Shared / frontend types
- `shared/src/work-order.types.ts` and `frontend/src/types/work-order.types.ts` — new
  `WorkOrderAttachment`; optional `attachments` on `WorkOrderComment` and `WorkOrderDetail`.

### Frontend
- `frontend/src/services/work-order.service.ts` — `uploadAttachments(id, files, commentId?)`,
  `deleteAttachment(id, attachmentId)` (FormData, field `files`).
- `frontend/src/hooks/mutations/useWorkOrderMutations.ts` — `useUploadWorkOrderAttachments`,
  `useDeleteWorkOrderAttachment` (invalidate the work order detail query).
- New `frontend/src/components/work-orders/AttachmentPicker.tsx` — controlled file chooser with
  client-side type / 10 MB / 5-file checks.
- New `frontend/src/components/work-orders/AttachmentList.tsx` — image thumbnails with a
  lightbox, other files as chips, delete icon for uploader or level 5 (display only).
- `frontend/src/pages/NewWorkOrderPage.tsx` — picker under Description; files uploaded after
  create. If the upload fails it still navigates and passes `state.attachmentsFailed`.
- `frontend/src/pages/WorkOrderDetailPage.tsx` — new `WorkOrderAttachmentsSection` card,
  `CommentCard` shows its attachments, composer picker (plain-comment mode only) uploads to the
  new comment after it posts, and a warning alert for `attachmentsFailed`.

## Verification done
`scripts/preflight.ps1` passed (backend + frontend image builds, 79 existing backend tests).
**Not yet done:** running the app. After redeploying
(`docker compose -f docker-compose.dev.yml up -d backend frontend`) check:
- Create a work order with 2 photos; they show on the detail page.
- Comment with a PDF and a .docx: the PDF opens inline, the .docx downloads.
- A `.exe` renamed to `.jpg` is rejected (400); a file over 10 MB is rejected.
- A level-1 user who is not the reporter gets 403 on an attachment URL.
- An attachment on an internal comment returns 404 for a level 1/2 user.
- A non-uploader, non-admin gets 403 on delete; the uploader can delete and the file is removed
  from the `backend_uploads_dev` volume.
- `/uploads/work-orders/<file>` returns 403.

## Known limitations / follow-ups
- Office files are checked by container signature plus extension, so a ZIP renamed `.docx` passes.
  They are only served as downloads with `nosniff`.
- A comment still requires body text, so a photo-only comment is not possible.
- Pre-existing and untouched: `addComment` in `work-orders.service.ts` does not call
  `assertTicketAccess`.
- No automated tests cover the new endpoints.

---

## Prompt to recreate this on upstream

```
Add file attachments to work orders and to work order comments in Tech-V2.

Follow CLAUDE.md (phased workflow, no forbidden commands). Model it on the existing damage
incident photo upload (DamageIncidentPhoto, damageIncident.routes.ts / .service.ts /
.controller.ts, PhotoUploadGrid.tsx, fileMagic.ts).

Requirements:
- Types: JPEG, PNG, WebP, GIF, PDF, .docx, .xlsx, .pptx, .doc, .xls. Limits: 10 MB per file,
  5 files per upload request.
- Attach to a work order (New Work Order form, uploaded right after create; and the detail
  page) and to a comment (the composer, plain-comment mode only; uploaded after the comment
  posts). Comment attachments can only be added by that comment's author.
- Delete: the uploader or WORK_ORDERS permLevel 5 only.

Backend:
1. schema.prisma: add model TicketAttachment (@@map "ticket_attachments") with ticketId,
   nullable commentId, fileName (uuid+ext on disk), originalName, fileType, fileSize,
   uploadedById, uploadedAt; onDelete Cascade from Ticket and TicketComment; back-relations on
   Ticket, TicketComment and User ("TicketAttachmentUploader"). Hand-write the migration SQL in
   backend/prisma/migrations/<timestamp>_add_ticket_attachments/. Do NOT run any prisma migrate
   command.
2. backend/Dockerfile: add public/uploads/work-orders to the mkdir. app.ts: add a 403 handler
   for /uploads/work-orders before the generic static /uploads line.
3. fileMagic.ts: extend validateFileContentType so a ZIP signature (50 4B 03 04) is accepted as
   docx/xlsx/pptx and an OLE2 signature (D0 CF 11 E0) as doc/xls only when the original
   extension matches; add labels to MIME_TO_EXT; set file.mimetype to the detected type after
   a file passes. Existing image/PDF callers must keep working.
4. work-orders.validators.ts: WorkOrderAttachmentParamSchema { id, attachmentId } (uuid).
5. work-orders.service.ts: export ATTACHMENT_UPLOAD_DIR; an ATTACHMENT_SELECT that never
   selects fileName; include work-order-level (commentId null) attachments in
   WORK_ORDER_DETAIL_INCLUDE and getWorkOrderById, and attachments on each comment (so the
   existing isInternal filter applies). Add addAttachments (assertTicketAccess; if commentId,
   reuse assertOwnComment; create rows in one $transaction; unlink the uploaded files if
   anything fails), getAttachmentFile and deleteAttachment (both assertTicketAccess first;
   404 if the attachment is not on that ticket or is on an internal comment and permLevel < 3;
   delete only if uploader or permLevel >= 5). deleteComment and deleteWorkOrder must unlink
   the attachments' files after the DB delete.
6. work-orders.controller.ts: uploadAttachments, getAttachment (headers: Content-Type,
   X-Content-Type-Options nosniff, Content-Disposition inline for images/PDF and attachment
   with an encoded filename for Office), deleteAttachment. In mapTicket add a url
   (/api/work-orders/:id/attachments/:attId) to every attachment on the ticket and its comments.
7. work-orders.routes.ts: multer diskStorage to the work-orders upload dir, uuid filenames,
   limits {fileSize 10MB, files 5}, extension allow-list in fileFilter, then
   validateFileContentType. Routes: POST /:id/attachments (level 1), POST
   /:id/comments/:commentId/attachments (level 2), GET and DELETE
   /:id/attachments/:attachmentId (level 1). CSRF is already applied router-wide.

Shared/frontend:
8. Add WorkOrderAttachment { id, originalName, fileType, fileSize, uploadedAt,
   uploadedBy {id, displayName}, url } and optional attachments on WorkOrderComment and
   WorkOrderDetail in both shared/src/work-order.types.ts and frontend/src/types/work-order.types.ts.
9. work-order.service.ts: uploadAttachments(id, files, commentId?) (FormData field "files") and
   deleteAttachment. useWorkOrderMutations.ts: useUploadWorkOrderAttachments and
   useDeleteWorkOrderAttachment, invalidating the detail query.
10. New components in frontend/src/components/work-orders/: AttachmentPicker (controlled,
    client-side type/size/count checks) and AttachmentList (image thumbnails with lightbox,
    other files as chips, delete shown for uploader or level 5).
11. NewWorkOrderPage: picker under Description; upload after create; if the upload fails still
    navigate and pass router state attachmentsFailed. WorkOrderDetailPage: an Attachments card,
    attachments in CommentCard, a composer picker uploaded after the comment posts, and a
    warning Alert for attachmentsFailed.

Finish with the review doc, scripts/preflight.ps1 (must exit 0), and a commit message for me
to run. Do not run git add/commit/push. In your summary, flag (do not fix) that addComment in
work-orders.service.ts does not call assertTicketAccess.
```
