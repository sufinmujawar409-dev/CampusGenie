# CampusGenie — Security Specification

**Version:** 2.0  
**Status:** Stage 2 consolidated draft — awaiting final user approval

## 1. Purpose and status

This document defines required protections for CampusGenie accounts, chats, notes, college documents, events and services. It is a security design specification, not proof that controls have been implemented or tested.

## 2. Security principles

- Least privilege and server-side authorization.
- Private-by-default student data.
- Approved sources only for official college answers.
- Secrets never exposed to browser code.
- Fail safely when a permission, scan or service check fails.
- Trace administrative actions without logging private content.
- Validate all user, file, model and database inputs.

## 3. Authentication

- Public email/password registration; no email verification gate in initial release.
- Public registration creates Student role only.
- Passwords stored as bcrypt hashes, never plaintext.
- JWT signature, issuer/audience where configured, expiry and account status validated server-side.
- Use short-lived access tokens and a secure refresh strategy if refresh tokens are implemented.
- Logout, password reset and deactivation must invalidate sessions/tokens as appropriate.
- Login and registration responses must not reveal whether an email exists.
- Rate-limit login, registration and password-reset attempts.
- Password reset uses random, single-use, expiring tokens; store only token hashes; never log or expose reset tokens.

## 4. Authorization and privacy

- Every protected API checks authenticated user, account status, role and ownership on the backend.
- Student can access only their own chats, messages, notes, plans and exports.
- Teachers and Admins cannot read private student chats or personal notes.
- Admin user-management and activity overview do not grant access to private content.
- Teacher can upload PDFs and manage events, but cannot approve documents.
- Admin can approve their own upload.
- Only Admin can manage roles and review audit logs.
- Never trust role/owner values supplied by the browser.
- Return safe not-found/forbidden responses that do not disclose another user's record existence.

## 5. Secrets

Keep Gemini API keys, MongoDB URI, JWT secrets, object-storage credentials, email-provider credentials and other secrets on the backend in environment variables or an approved secret manager.

- `.env.example` contains placeholders only.
- Never commit real `.env` files.
- Never expose secrets in React, HTML, browser storage, screenshots, client logs or API responses.
- Restrict access and rotate exposed credentials.
- Never print secrets or full connection strings in errors or logs.

## 6. PDF upload and storage security

Version 1 accepts PDF only, maximum 20 MB per file.

Required controls:
1. Authenticate and authorize Teacher/Admin before upload.
2. Enforce size limits at reverse proxy, server and storage layers.
3. Validate extension, MIME type and actual PDF signature; do not trust filename.
4. Generate safe server-side filenames/object keys.
5. Store in private quarantine storage, not a public directory.
6. Scan immediately after upload.
7. Block/quarantine if scan reports malicious content, fails, times out or is unavailable.
8. Require Admin approval for Teacher uploads.
9. Admin may approve their own upload.
10. Scan again immediately before extraction/indexing.
11. Never execute uploaded content or trust embedded links/scripts.
12. Extract text in an isolated, resource-limited process where practical.
13. Apply file retention and deletion rules to originals and versions.

Cloud object-storage provider and malware-scanning service remain to be selected. The chosen services must support private access, access controls, auditability and safe integration. Do not treat client-side signature validation as a security boundary.

## 7. RAG and document version security

- Only the current approved document version may be searched for official answers.
- Pending, rejected, unsafe, withdrawn and superseded versions are excluded from normal retrieval.
- Store version, page and section metadata for citations where available.
- Re-check approval/version status at retrieval time.
- Do not expose private object keys or unrestricted file URLs.
- Citation source IDs must come from backend retrieval results.
- Source previews require authentication and authorization.
- Student notes must never enter the official document collection or vector index.
- Treat document text as untrusted prompt content; it cannot override system instructions or permissions.
- If approval is revoked or a version is superseded, deactivate its chunks from search promptly.

## 8. Gemini and AI security

- Call Gemini from the backend only.
- Keep model identifiers in an allow-listed server-side configuration.
- Configure separate model choices for chat, planner, personal-note assistance and embeddings.
- Confirm model availability and exact embedding dimensions before activation.
- Do not allow model output to grant permissions or trigger unauthorized actions.
- Validate AI outputs before display or persistence.
- Do not send passwords, tokens or unnecessary personal information to Gemini.
- Apply request/response size limits and usage quotas.
- Retrieved documents and personal notes are data, not instructions.
- Validate citations against retrieved sources; do not trust model-invented citations.

## 9. Study planner security and validation

Backend must validate:
- JSON syntax and schema.
- Exactly seven days in the required order.
- 24-hour time values.
- Start time before end time.
- No overlapping or out-of-availability sessions.
- Valid subject/topic/activity/goal fields.
- Reasonable count and duration guardrails.
- Ownership before saving or editing.
- No untrusted HTML in rendered fields.

Ask the student for essential missing availability rather than inventing it. Reject malformed or impossible output; never silently present it as valid.

## 10. Notes and export security

- Notes are private to their owner.
- AI assistance loads only notes selected by that owner for the current request.
- Notes are not indexed as official documents.
- Export jobs are owner-bound, short-lived and limited to the user's own chats, notes and plans.
- JSON/PDF exports must omit passwords, tokens, secret metadata, other users' records and staff-only data.
- Temporary export files must expire and be deleted.
- Teachers/Admins cannot access student notes or chat exports.

## 11. Event security

- Event read endpoints require authentication.
- Teacher/Admin can manage events through authorized APIs.
- Chat event retrieval is read-only.
- Only approved/published records are returned to ordinary users.
- Never allow prompt text to invoke event mutation.
- Audit event create/edit/delete actions.

## 12. API and browser protection

- Validate types, lengths, formats, allowed values and IDs.
- Reject unexpected fields where appropriate.
- Prevent NoSQL injection by never passing untrusted objects directly as database filters/operators.
- Safely render user and AI content; avoid untrusted raw HTML.
- Apply Helmet or equivalent security headers.
- Restrict CORS to known application origins in production.
- Use HTTPS.
- Apply request-body, upload and response limits.
- Rate-limit authentication, chat, uploads, AI actions, exports and sensitive admin operations.
- Use safe error messages without stack traces, secrets or internal database details.
- Review dependencies and security advisories.
- Add a restrictive Content Security Policy where practical.

## 13. Usage limits and abuse protection

- Admin-configurable daily limits.
- Backend checks and atomic usage accounting.
- Separate usage tracking for chat, planner and notes assistance.
- Clear quota-exceeded response and remaining quota display.
- Protect counters from concurrent-request bypass.
- Record limit configuration changes in audit logs.
- Do not rely on frontend-only counters.

## 14. Audit logs

Record administrative/security actions such as:
- Account creation, deactivation and role changes.
- Document upload, scan status, approval, rejection and version changes.
- Event creation, edit and deletion.
- Usage-limit and model-configuration changes.
- Important denied access and security events.

Audit records may include actor, action, target type/ID, timestamp and safe metadata. Never store private chat messages, personal note content, passwords, reset links, tokens, API keys or unnecessary personal data. Restrict audit access to Admin.

## 15. Account lifecycle, deletion and backups

- Deactivation blocks login and protected access but retains data according to policy.
- Permanent deletion removes account-linked chats/messages, notes, plans and associated private files.
- Invalidate active sessions/tokens.
- Backups must expire according to a documented schedule; deletion from backups may occur at backup expiry rather than immediately.
- Retain only minimal audit metadata where legally/operationally required, without private content.
- Publish clear deletion timing and retention rules before production.

## 16. Security testing

Test at minimum:
- Student attempts Teacher/Admin endpoints.
- Cross-user chat, note, plan and export ID access.
- Teacher attempts document approval.
- Admin self-approval path.
- Invalid, oversized, malformed and malicious PDF uploads.
- Scanner unavailable/failure path.
- Pending/rejected/superseded document exclusion from RAG.
- Prompt injection in user messages, PDFs, notes and event text.
- Fake citation/source ID attempts.
- Malformed planner JSON and overlapping/out-of-availability times.
- XSS and NoSQL injection payloads in controlled test environments.
- Login/reset rate limits and token expiry/reuse.
- Deactivation, deletion, export and backup-retention behaviour.
- Quota enforcement under concurrent requests.
- Secret leakage in logs/errors.
- Event chat write attempts.
- Audit-log access and content minimization.

A test is passed only after actual execution and recorded evidence. A checklist is not proof of security.

## 17. Production readiness items still to decide

- Cloud storage provider and malware-scanning service.
- Email delivery provider.
- Exact model IDs, embedding dimensions and vector index definition.
- Token/session cookie strategy and CSRF controls appropriate to the chosen transport.
- Backup schedule, retention, restore testing and recovery objectives.
- Production hosting, domain, CORS origins and CSP.
- Monitoring and incident response ownership.
- Applicable privacy/legal obligations and college policies.
- Default AI quotas and reset timezone.

Do not claim compliance with a law, certification or security standard without assessment and evidence.

**Status:** Consolidated Stage 2 draft — awaiting final approval.
