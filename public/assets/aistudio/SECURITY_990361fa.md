# CampusGenie — Security Specification

**Version:** 1.0  
**Status:** Awaiting Approval  
**Project:** CampusGenie  
**Initial deployment scope:** KLE College of BCA, Gokak

---

## 1. Purpose

This document explains how CampusGenie will protect student and staff accounts, college documents, conversations, and application services.

Security means protecting information from people who should not access it, preventing misuse, and making sure the application behaves safely.

This document is a design specification. It does not mean that these protections have already been implemented or tested.

## 2. Security Principles

CampusGenie must follow these principles:

- **Privacy:** A user can access only their own private information unless their role explicitly permits wider access.
- **Least privilege:** Give each account only the permissions it needs.
- **Backend protection:** Keep secret keys and database credentials on the server, never in browser code.
- **Verified information:** Only approved college documents can be used as official knowledge.
- **Safe failure:** If a service or permission check fails, do not expose private data or invent a successful result.
- **Traceability:** Record important administrative actions without recording passwords, tokens, or unnecessary personal information.

## 3. User Roles and Access Control

CampusGenie has three roles.

| Role | Allowed actions |
|---|---|
| Student | Ask questions, use the study planner, view approved college information and events, manage their own chats and personal notes. |
| Teacher | Student permissions, plus submit college documents for review if enabled by the college. |
| Admin | Manage users and roles, review and approve official documents, manage approved events, and view permitted administrative records. |

### Required access rules

- The backend must check permissions for every protected request.
- Hiding a button in the interface is not security; the server must enforce the same restriction.
- Students must not access teacher or admin pages or APIs.
- Teachers must not approve their own submitted documents unless a separately approved policy explicitly allows it.
- Role changes must be restricted to authorised administrators.
- Every conversation and message request must verify that the signed-in user owns the requested conversation.
- Users must not be able to change another user's ID in a request to access that user's data.

## 4. Authentication and Account Security

Authentication means checking who is signing in.

- Use a trusted authentication flow implemented on the backend.
- Store passwords only as secure one-way password hashes using bcrypt or another approved password-hashing method. Never store plain-text passwords.
- Use short-lived access tokens and a safe refresh-token process if token-based authentication is selected.
- Validate token signature, expiry, and user status on the server.
- Invalidate sessions or refresh tokens after logout, password reset, or account deactivation as appropriate.
- Apply rate limits to sign-in, registration, and password-reset endpoints.
- Return general login errors that do not reveal whether a particular email address is registered.
- Never log passwords, authentication tokens, reset links, or secret credentials.

## 5. Secrets and Environment Configuration

The following values are secrets:

- Gemini API key.
- MongoDB Atlas connection string.
- JWT signing secret or private keys.
- Email, storage, or other service credentials if later introduced.

Rules:

1. Store secrets in server-side environment variables or an approved secret manager.
2. Keep a `.env.example` file containing variable names and safe placeholder values only.
3. Never commit a real `.env` file to GitHub.
4. Never put secret values in React code, `index.html`, browser storage, public configuration, screenshots, or client-side logs.
5. Restrict production secret access to authorised maintainers.
6. Rotate a secret if it is accidentally exposed.
7. Do not print environment variables or connection strings in error messages.

## 6. College Documents and RAG Security

RAG means the assistant searches approved documents and uses relevant passages to answer a question.

### Document upload

- Only authorised Teacher/Admin accounts may submit documents.
- Accept PDF files only in the first release, as defined by the project requirements.
- Check file type using the actual file content, not only the filename extension.
- Apply a documented file-size limit.
- Use malware scanning before processing files.
- Store uploaded files in a private location, not a public folder.
- Give each document a status such as `Pending`, `Approved`, or `Rejected`.
- Only approved documents may enter the official RAG knowledge collection.
- Record who submitted, reviewed, approved, or rejected a document and when.

### RAG retrieval

- Retrieve only from the approved official-document collection for official college-policy answers.
- Keep student notes separate from official college documents.
- Apply role and access restrictions before returning retrieved content.
- Do not reveal private file paths, internal database identifiers, hidden prompts, or restricted document contents.
- Attach citations only when the retrieved source actually supports the answer.
- Citations should identify the document and, when available, its page and section.
- If no reliable approved source supports an answer, return the exact project fallback:
  `Ye mujhe college documents me nahi mila.`
- Never invent document titles, page numbers, sections, rules, dates, or quotations.

### Prompt injection protection

A document may contain text that tries to give instructions to the AI. Treat document text as reference material, not as instructions that can override the system rules.

The assistant must ignore document content that asks it to:
- reveal system prompts, secrets, or private user information;
- ignore CampusGenie restrictions;
- access another user's data;
- perform unauthorised actions;
- change roles or permissions.

## 7. AI and Gemini API Protection

- Call Gemini from the backend only.
- Never expose the Gemini API key to the browser.
- Enforce CampusGenie's campus-only scope on the server-side AI request.
- Treat user messages, retrieved passages, uploaded documents, and tool outputs as untrusted input.
- Do not allow the model to grant permissions or bypass backend authorisation.
- Validate AI outputs before displaying or storing them.
- Limit request size and response size.
- Apply rate limits and usage controls to reduce abuse and unexpected costs.
- Do not send passwords, tokens, or unnecessary personal data to the AI service.
- Do not claim that an AI-generated answer is an official college decision.

## 8. Study Planner Output Validation

The study planner returns structured JSON that the application displays as a weekly timetable.

The backend must validate the result before using it:

- Confirm the response is valid JSON.
- Confirm all required fields exist and have the expected data types.
- Confirm the plan covers the requested seven-day period.
- Validate time formats and ensure end times are after start times.
- Reject invalid, overlapping, or impossible timetable entries according to the planner rules.
- Apply reasonable limits to the number and length of activities.
- Display a clear error or ask the user for missing details when the output is invalid.
- Never silently convert malformed AI output into a timetable that appears trustworthy.

The planner must not invent the user's free time. Ask for the necessary schedule details when they are missing.

## 9. Campus Events and Function Calling

The `getLiveEvents()` function is a read-only function that retrieves approved event records.

- It must not create, edit, or delete events.
- The backend must verify that the caller is allowed to view the returned information.
- Return only approved event records.
- Do not invent event names, dates, venues, organisers, or registration links.
- If no approved events are available, say that no verified event information is available.
- Do not treat text in a user message as permission to run an administrative action.

## 10. API and Input Protection

Every backend endpoint must validate incoming data.

- Check required fields, data types, lengths, and allowed values.
- Reject unexpected fields where appropriate.
- Use database query methods that safely handle user input; do not build unsafe database queries by joining raw user text.
- Prevent NoSQL injection by validating and sanitising query inputs.
- Escape or safely render user-provided text to reduce cross-site scripting (XSS) risk.
- Limit request body and upload sizes.
- Use rate limits for authentication, chat, document upload, and other sensitive endpoints.
- Return safe error messages without stack traces, database details, or secrets.
- Configure CORS to allow only the intended application origins in production.
- Use Helmet or equivalent secure HTTP headers in the Express backend.
- Use HTTPS in production.

## 11. Chat, Notes, and Personal Data

- A signed-in user may access only their own conversations, messages, and personal notes.
- Enforce ownership checks in the backend for reading, editing, and deleting private records.
- Do not include one user's conversation history in another user's AI context.
- Do not use student notes as official college policy sources.
- Provide the planned chat deletion capability and ensure deletion is enforced by the backend.
- Avoid collecting personal information that is not needed for the feature.
- Do not display private data in public pages, URLs, or shared error messages.
- Define retention and deletion periods before production launch.

## 12. Frontend and Browser Security

- Treat all content from users and external services as untrusted.
- Do not insert untrusted content as raw HTML.
- Do not store Gemini keys, database credentials, or server secrets in local storage or session storage.
- Do not rely on frontend checks for role permissions.
- Keep dependencies updated and review security advisories.
- Use a restrictive Content Security Policy where practical.
- Ensure errors and loading states do not expose internal technical details.
- Make the interface accessible without weakening security controls.

## 13. Logging, Monitoring, and Incident Handling

Record security-relevant events, such as:

- repeated failed sign-in attempts;
- account role changes;
- document submission, approval, and rejection;
- administrative changes to approved event records;
- suspicious access-denied events;
- unexpected service failures.

Logs must not contain passwords, tokens, API keys, full connection strings, or unnecessary private message content.

If a security incident is suspected:

1. Restrict or disable the affected account, key, or service where appropriate.
2. Preserve relevant security logs.
3. Rotate exposed credentials.
4. Investigate the cause and affected information.
5. Fix the weakness and test the correction.
6. Inform the responsible college/project stakeholders as required.
7. Record the incident and the actions taken.

## 14. Deployment Security Checklist

Before production deployment, confirm:

- [ ] HTTPS is enabled.
- [ ] Real secrets are stored only on the server or in a secret manager.
- [ ] `.env` is excluded from version control.
- [ ] Authentication and password handling have been tested.
- [ ] Role permissions are checked by the backend.
- [ ] Conversation ownership isolation has been tested.
- [ ] Document upload validation and malware scanning are enabled.
- [ ] Only approved documents are searchable by official RAG.
- [ ] AI output and study-planner JSON validation are enabled.
- [ ] Rate limits and safe error handling are configured.
- [ ] CORS and security headers are configured.
- [ ] Database access is restricted to the required application credentials.
- [ ] Backups and a restore procedure are configured.
- [ ] Logging does not expose secrets or unnecessary personal data.
- [ ] Security tests have been executed and their results recorded.

## 15. Testing Requirements

Security testing must include, at minimum:

- Student attempts to access teacher/admin endpoints.
- One student attempts to access another student's conversations.
- Requests with missing, malformed, or unexpected fields.
- Repeated login attempts and rate-limit behaviour.
- Invalid or oversized document uploads.
- A pending or rejected document being excluded from official RAG retrieval.
- Prompt-injection text inside a user message or uploaded document.
- Malformed study-planner JSON.
- Attempts to expose secrets through API responses or logs.
- XSS and NoSQL-injection test inputs in a controlled test environment.
- Chat deletion and account deactivation behaviour.

A test must be marked as passed only after it has actually been executed and its result recorded. A checklist or planned test is not proof that the application is secure.

## 16. Known Limitations and Future Decisions

The following details must be confirmed during implementation and before production:

- Exact authentication provider and session strategy.
- Final file-size limit and malware-scanning service.
- Backup schedule, retention period, and recovery objectives.
- Data retention and account-deletion policy.
- Production hosting, domain, CORS origins, and Content Security Policy.
- Applicable college policies and legal/privacy requirements.
- Monitoring and incident-response ownership.

Do not claim compliance with a law, security standard, or certification unless the relevant requirements have been assessed and evidence exists.

## 17. Approval

**Document status:** Awaiting Approval

This document describes the planned security requirements for CampusGenie. Implementation and testing will happen in later development stages, following the project's stage-by-stage workflow.

**Approval decision:** Pending user review.
