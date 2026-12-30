# CampusGenie — API and Database Specification

**Version:** 2.0  
**Status:** Stage 2 consolidated draft — awaiting final user approval  
**API base:** `/api/v1`

## 1. General API rules

- HTTPS in deployed environments.
- JSON for ordinary request/response APIs.
- Streaming chat uses a defined streaming transport; proposed SSE for response events.
- Backend validates all inputs, roles, account status and ownership.
- Never trust browser-supplied role or owner IDs.
- Return safe errors without stack traces, secrets or private-record existence leaks.
- All protected records are scoped by authenticated user and `collegeId` where applicable.
- Use consistent response envelopes for non-streaming endpoints:
  - Success: `{ "success": true, "data": ..., "message": "..." }`
  - Error: `{ "success": false, "error": { "code": "...", "message": "..." } }`
- These examples define shape only; exact field schemas must be implemented and tested.

## 2. Authentication and account APIs

| Method | Endpoint | Access | Purpose |
|---|---|---|---|
| POST | `/auth/register` | Public | Create Student account only |
| POST | `/auth/login` | Public | Authenticate |
| POST | `/auth/logout` | Authenticated | Revoke/end session |
| GET | `/users/me` | Authenticated | Current profile |
| PATCH | `/users/me` | Authenticated | Update permitted profile fields |
| POST | `/auth/forgot-password` | Public | Request reset email; use non-enumerating response |
| POST | `/auth/reset-password` | Reset token | Set new password |
| POST | `/auth/refresh` | Valid refresh mechanism | Renew session if refresh tokens are used |

Registration is public with email/password and no email verification gate. Public registration must ignore/reject role assignment and always create Student. Passwords are bcrypt hashes. Reset tokens are random, single-use, expiring, stored hashed, and never logged.

## 3. Chat and conversation APIs

| Method | Endpoint | Access | Purpose |
|---|---|---|---|
| POST | `/chat/messages` | Authenticated | Start a message and stream response |
| GET | `/conversations` | Owner | List own conversations |
| GET | `/conversations/:id` | Owner | Read own conversation |
| PATCH | `/conversations/:id` | Owner | Rename/update permitted metadata |
| DELETE | `/conversations/:id` | Owner | Delete conversation and messages |
| DELETE | `/conversations` | Owner | Delete all own conversations |
| POST | `/conversations/:id/regenerate` | Owner | Regenerate selected assistant response |

Streaming protocol proposal: SSE events such as `message_start`, `token`, `citation`, `message_complete`, `error`. Define exact payload schema and cancellation semantics before implementation. Stop action should cancel the generation if the provider/API supports cancellation. Never stream unvalidated citation claims as verified sources.

Admin and Teacher have no API permission to read student conversation content. All conversation/message operations verify ownership.

## 4. College knowledge and citation APIs

| Method | Endpoint | Access | Purpose |
|---|---|---|---|
| POST | `/knowledge/ask` | Authenticated | Ask approved-document question |
| GET | `/knowledge/sources/:sourceId` | Authenticated, policy checked | Open permitted source preview |
| GET | `/knowledge/documents/:documentId/versions/:versionId/preview` | Authenticated, policy checked | Preview a permitted PDF version |

Knowledge response should include `answer`, `grounded`, and citations referencing real backend source IDs. Citation fields may include document title, version, page, section, excerpt and a source-preview identifier. Omit unavailable metadata. Never accept model-invented source IDs or URLs.

If no adequate approved evidence is found, return exact fallback: `Ye mujhe college documents me nahi mila.`

## 5. Document upload and review APIs

| Method | Endpoint | Access | Purpose |
|---|---|---|---|
| POST | `/documents` | Teacher/Admin | Upload PDF (max 20 MB) |
| GET | `/documents/my-submissions` | Teacher | List own submissions |
| GET | `/documents/:id` | Owner/Admin | Read permitted metadata |
| GET | `/admin/documents/pending` | Admin | Review queue |
| POST | `/admin/documents/:id/approve` | Admin | Approve and start controlled processing |
| POST | `/admin/documents/:id/reject` | Admin | Reject with reason |
| GET | `/admin/documents/:id/versions` | Admin | Review version history |
| POST | `/admin/documents/:id/versions/:versionId/restore` | Admin | Re-approve/restore a prior version through review and scanning |

Upload rules: PDF only, 20 MB maximum. Check extension, MIME and file signature server-side. Store privately in quarantine. Scan immediately after upload and again before extraction/indexing. Scan failure/unavailability blocks processing. Teacher uploads require Admin approval. Admin can approve their own upload. Only the current approved version is searchable.

## 6. Study Planner APIs

| Method | Endpoint | Access | Purpose |
|---|---|---|---|
| POST | `/study-plans/generate` | Student | Generate seven-day plan |
| GET | `/study-plans` | Owner | List own plans |
| GET | `/study-plans/:id` | Owner | Read own plan |
| PATCH | `/study-plans/:id` | Owner | Save manual edits |
| DELETE | `/study-plans/:id` | Owner | Delete own plan |

Planner data must be structured JSON and validated server-side. Requirements:
- Exactly seven days, stable order (Monday–Sunday unless a start-date convention is explicitly configured).
- 24-hour `HH:mm` times.
- Sessions contain subject, topic, start, end, activity and goal.
- Break entries supported.
- Flexible number of sessions, based on stated availability.
- No overlaps or out-of-availability sessions.
- Ask for essential missing information; do not invent free time or exam dates.
- The exact JSON Schema and maximum session-duration guardrails must be finalized as implementation artifacts before planner coding.

## 7. Personal notes APIs

| Method | Endpoint | Access | Purpose |
|---|---|---|---|
| POST | `/notes` | Student | Create own note |
| GET | `/notes` | Owner | List/search own notes |
| GET | `/notes/:id` | Owner | Read own note |
| PATCH | `/notes/:id` | Owner | Edit own note |
| DELETE | `/notes/:id` | Owner | Delete own note |
| POST | `/notes/:id/ai-assist` | Owner | Summarize/explain selected note |

Note fields: title, subject, content, tags, owner ID, timestamps. AI assist uses only the selected user's note and request context. Notes must never be indexed into official `documentChunks` or cited as official college documents.

## 8. Events APIs

| Method | Endpoint | Access | Purpose |
|---|---|---|---|
| GET | `/events` | Authenticated | List published/approved events |
| GET | `/events/:id` | Authenticated | Read approved event |
| POST | `/events` | Teacher/Admin | Create event |
| PATCH | `/events/:id` | Teacher/Admin | Edit event |
| DELETE | `/events/:id` | Teacher/Admin | Delete/archive event |

Chat calls read-only `getLiveEvents()` and has no write tool. Record creator/updater and timestamps. Only actual approved/published records appear to signed-in users.

## 9. Admin and audit APIs

| Method | Endpoint | Access | Purpose |
|---|---|---|---|
| GET | `/admin/users` | Admin | List accounts |
| POST | `/admin/users` | Admin | Provision account |
| GET | `/admin/users/:id` | Admin | Read permitted account metadata |
| PATCH | `/admin/users/:id` | Admin | Edit permitted fields/status |
| PATCH | `/admin/users/:id/role` | Admin | Assign/change role |
| POST | `/admin/users/:id/password-reset` | Admin | Send secure reset assistance, never set/read password |
| GET | `/admin/audit-logs` | Admin | Search permitted audit records |
| GET | `/admin/usage-limits` | Admin | Read limits |
| PATCH | `/admin/usage-limits` | Admin | Configure daily limits |
| GET | `/admin/model-config` | Admin/maintainer permission | Read safe model identifiers/settings |
| PATCH | `/admin/model-config` | Admin/maintainer permission | Update allow-listed model configuration |

Admin cannot read private chats or personal notes. User activity overview must be limited to account/security metadata, not private content.

## 10. Account lifecycle, export and usage APIs

| Method | Endpoint | Access | Purpose |
|---|---|---|---|
| POST | `/users/me/deactivate` | Owner | Deactivate own account |
| POST | `/users/me/deletion-request` | Owner | Request permanent deletion |
| POST | `/users/me/export` | Owner | Create JSON/PDF personal export |
| GET | `/users/me/export/:jobId` | Owner | Check/download own export |
| GET | `/users/me/usage` | Owner | Read own remaining quota |

Exports include only the requesting student's own chats, notes and saved plans. Use short-lived, owner-bound download access. Do not include passwords, tokens, staff-only data or other users' records.

Usage limits are configurable by Admin and enforced by backend counters. Track chat, planner and note-assistance use. Default values and reset timezone are implementation configuration decisions.

## 11. MongoDB Atlas collections

### `users`
`_id`, `collegeId`, `name`, normalized unique `email`, `passwordHash`, `role`, `accountStatus`, `createdAt`, `updatedAt`, `lastLoginAt`.

### `conversations`
`_id`, `collegeId`, `userId`, `title`, timestamps.

### `messages`
`_id`, `collegeId`, `conversationId`, `userId`, `role`, `content`, safe citation references, timestamp. Enforce both conversation and user ownership.

### `documents`
Logical document record: title, description/type, owner/submittedBy, currentVersionId, approval/indexing state, timestamps.

### `documentVersions`
`_id`, `documentId`, version number, private storage object key, file metadata/checksum, scan results, submittedBy, approval status, reviewedBy/reviewedAt, rejection reason, createdAt. Never expose raw storage credentials or unrestricted object URLs.

### `documentChunks`
`_id`, `collegeId`, `documentId`, `versionId`, chunk text, chunk index, embedding, page number, section title, indexing state. Vector index dimensions must exactly match the configured embedding model.

### `events`
`_id`, `collegeId`, title, description, start/end date/time, venue, organizer, status/publication state, createdBy, updatedBy, timestamps.

### `studyPlans`
`_id`, `collegeId`, `userId`, title, planData, timestamps.

### `studentNotes`
`_id`, `collegeId`, `userId`, title, subject, content, tags, timestamps. Strictly private and excluded from official vector retrieval.

### `auditLogs`
`_id`, actorUserId, action, targetType, targetId, safe metadata, timestamp, request correlation ID. No chat/note content, passwords, tokens or secrets.

### `usageCounters`
User ID, feature, period/reset boundary, count and timestamps. Enforce atomic updates to prevent bypass by concurrent requests.

### `passwordResetTokens`
Store only a hash of the random reset token, user ID, expiry, used timestamp and creation metadata. Apply expiry and one-time use.

## 12. Indexes and constraints

Candidate indexes:
- Unique normalized `users.email` within the selected college/account policy.
- `conversations.userId + updatedAt`.
- `messages.conversationId + createdAt`.
- `documents.approvalStatus + createdAt`.
- `documentVersions.documentId + versionNumber` unique.
- `documentChunks.documentId + versionId + indexingState`.
- MongoDB Atlas Vector Search index on `documentChunks.embedding` with configured exact dimensions and metadata filters.
- `events.status + startDate`.
- `studyPlans.userId + updatedAt`.
- `studentNotes.userId + updatedAt`, plus text/search index appropriate to chosen implementation.
- `auditLogs.timestamp + actorUserId + action`.
- `usageCounters.userId + feature + period` unique.
- TTL expiry for reset tokens and short-lived export jobs where appropriate.

Review actual query patterns before applying indexes. No real database migration until explicitly approved.

## 13. Access-control matrix

| Operation | Student | Teacher | Admin |
|---|---:|---:|---:|
| Own chats/notes/plans | Yes | Own permitted data only | No access to student private content |
| Approved college knowledge | Yes | Yes | Yes |
| Upload official PDF | No | Yes | Yes |
| Approve/reject documents | No | No | Yes, including own upload |
| View events | Yes | Yes | Yes |
| Manage events | No | Yes | Yes |
| Manage accounts/roles | No | No | Yes |
| View audit logs | No | No | Yes |
| Configure AI limits | No | No | Yes |

Every permission must be checked server-side. Teacher cannot approve a document. Admin approval of their own upload is explicitly permitted by the product decision.

## 14. Error codes

`VALIDATION_ERROR`, `AUTH_REQUIRED`, `FORBIDDEN`, `NOT_FOUND`, `RATE_LIMITED`, `AI_UNAVAILABLE`, `NO_VERIFIED_SOURCE`, `INVALID_AI_OUTPUT`, `FILE_NOT_ALLOWED`, `FILE_SCAN_FAILED`, `QUOTA_EXCEEDED`, `RESET_TOKEN_INVALID`, `SERVER_ERROR`.

Use general not-found responses where revealing another user's record existence would leak information.

## 15. Data retention and deletion

- Conversations remain until the student deletes them.
- Student may delete one conversation or all.
- Deleting a conversation cascades to its messages and dependent private artifacts.
- Account deactivation blocks access but does not itself delete data.
- Permanent deletion removes account-linked chats/messages, notes, plans and associated private files. Backups expire according to a documented schedule. Audit logs may retain minimal legally/operationally required action metadata but never private chat/note content.
- Exact backup retention and legal retention windows must be established before production.

## 16. Database integration sequence

Build frontend/backend with controlled temporary data first. Integrate MongoDB Atlas late, after application-layer review. Then create reviewed collections/indexes, connect through backend only, test CRUD, role/ownership isolation, vector retrieval, deletion, usage counters and end-to-end behaviour. No production migration without backup, review and explicit approval.

**Status:** Consolidated Stage 2 draft — awaiting final approval.
