# CampusGenie — System Architecture

**Version:** 2.0  
**Status:** Stage 2 consolidated draft — awaiting final user approval  
**Initial college:** KLE College of BCA, Gokak

## 1. Purpose

This document defines the planned application components and how they communicate. It is a design blueprint, not evidence that integrations have already been implemented.

## 2. Technology baseline

| Layer | Technology | Responsibility |
|---|---|---|
| Frontend | React + TypeScript | Screens, interactions, accessible UI |
| Backend | Node.js + Express | Authentication, permissions, validation, APIs and orchestration |
| AI | Google Gemini API | Chat, academic explanation, planner JSON and private-note assistance |
| Main database | MongoDB Atlas | Accounts, chats, plans, notes, events, document metadata and audit records |
| Vector retrieval | MongoDB Atlas Vector Search | Semantic retrieval over approved document chunks |
| Embeddings | Google Gemini Embeddings | Convert approved document chunks and questions to vectors |
| Original PDF storage | Private cloud object storage | Store original PDF versions outside MongoDB |
| Development | Google AI Studio | Primary development workspace |

The cloud storage provider, malware scanner, email delivery provider and exact Gemini model identifiers are not selected yet. Confirm supported model names, embedding dimensions, region, availability and cost before implementation. Do not add another vector database unless explicitly approved.

## 3. High-level flow

```text
Browser: React + TypeScript
          |
          | HTTPS / authenticated API
          v
Express backend
  |-- Authentication and session service
  |-- Role and ownership authorization
  |-- Campus scope / request validation
  |-- Chat orchestration and streaming
  |-- Study planner and JSON validation
  |-- Personal notes service
  |-- Event service (read-only for chat)
  |-- Document upload / approval / processing
  |-- Admin and audit services
          |
          +--> Gemini chat / planner / notes models
          |
          +--> Gemini Embeddings
          |
          +--> MongoDB Atlas + Vector Search
          |
          +--> Private cloud object storage
          |
          +--> Email delivery for password reset
```

The browser never connects directly to MongoDB or cloud storage using privileged credentials. Gemini keys, JWT secrets and storage credentials remain server-side.

## 4. Backend trust boundary

Every protected request must:
1. Validate the session/token.
2. Load the authoritative user and role from trusted server-side data.
3. Check account status.
4. Check role permission and record ownership.
5. Validate input and limits.
6. Execute the permitted service.
7. Return only the caller's allowed data.

Frontend role toggles in the prototype are previews only. They must not be used for real authorization.

## 5. Chat and streaming architecture

- Browser sends a chat request to Express.
- Backend applies campus-only scope and quota checks.
- For official college questions, backend retrieves only current approved document chunks.
- For academic explanations, backend may use the configured Gemini chat model and approved syllabus context where relevant.
- Backend streams response events to the browser using a defined streaming transport (proposed Server-Sent Events, SSE). Confirm exact event names and cancellation semantics in API contract before implementation.
- Backend validates citations against retrieved source IDs; model-generated citation text alone is not trusted.
- Stop generation cancels the server-side generation where supported.
- Regenerate creates a new assistant response for the selected user prompt.
- Conversations/messages are stored under the authenticated owner; no cross-user context is permitted.

## 6. RAG document pipeline

### Upload and review
1. Teacher/Admin submits a PDF (maximum 20 MB).
2. Backend authenticates and checks role, size, extension, MIME and PDF signature.
3. Store the file in private quarantine storage.
4. Run malware scan immediately after upload.
5. If scan fails or is unavailable, block/quarantine the file; do not process.
6. Create document metadata and status.
7. Teacher submission remains Pending until Admin approval. Admin may approve their own upload.
8. Approval triggers a second security scan before extraction and indexing.

### Processing
1. Extract text and page boundaries.
2. Preserve page and section metadata where possible.
3. Chunk text using a documented strategy.
4. Generate vectors with the selected Gemini embedding model.
5. Validate vector dimensions against the configured MongoDB Vector Search index.
6. Store chunk text, metadata, document version and embedding.
7. Mark indexing complete only after all required steps succeed.

### Retrieval
1. Embed the student's query using the compatible embedding model.
2. Search only chunks for the current approved document version.
3. Apply college, approval and access filters.
4. Pass retrieved passages to Gemini as untrusted reference data, never as instructions.
5. Validate answer claims/citations against retrieved passages.
6. Return answer with real source metadata and clickable source preview references.
7. If evidence is insufficient, return the exact missing-document fallback.

### Version changes
Keep older PDF versions in private storage and preserve their history. Only the current approved version is included in ordinary RAG retrieval. Replacing, rejecting or withdrawing a current version must deactivate its chunks from retrieval. Deletion and backup retention follow the data-retention policy.

## 7. Study planner architecture

- Collect user-provided subjects, topics, goals, priorities, availability and fixed commitments.
- Ask for essential missing schedule details rather than inventing availability.
- Call the configured planner model with a strict JSON schema.
- Validate JSON server-side: exact seven days, required fields, valid 24-hour times, positive intervals, no invalid overlaps, reasonable session limits and consistency with availability.
- Return only validated plan data.
- Save plan under the authenticated student.
- Edits are validated by backend before update.
- Model output is not trusted merely because it is valid JSON.

## 8. Personal notes architecture

- Notes are owned by one student.
- CRUD and search are scoped by authenticated user ID.
- AI note assistance loads only notes explicitly selected by that student and only for that request.
- Notes are not copied to official document collections, not embedded in official vector index and not cited as college policy.
- No staff role can read student notes.

## 9. Events architecture

Teachers and Admins manage event records through protected APIs. Students and other signed-in users can read published/approved records. Chat calls a read-only `getLiveEvents()` service. Chat has no event-write tools. Event visibility requires authentication.

## 10. Authentication and account lifecycle

- Public email/password registration creates Student role only.
- No email verification required for initial login.
- Passwords use bcrypt hashing.
- JWT authentication with expiry and server-side validation.
- Secure logout and token/session invalidation where supported.
- Password reset via expiring, single-use email link.
- Admin can provision accounts and assign Teacher role; Admin role assignment must be restricted to an existing authorized Admin process.
- Deactivation blocks login and protected access.
- Password reset and account deactivation invalidate active sessions/tokens as appropriate.
- Permanent deletion removes user-owned chats, messages, notes, saved plans and associated private files. Backups follow documented expiry; legally required audit metadata may be retained without private content.

## 11. Usage and model configuration

Admin-configurable daily AI limits are enforced by backend counters, not frontend counters. Track chat, planner and note-assistance use. Exact defaults and reset timezone are implementation settings.

Model configuration is separated by feature: chat, study planner, personal-note assistance and embeddings. Only approved, supported model identifiers may be configured. Validate model capability and embedding dimensions before activation. Never expose model credentials or privileged configuration to students.

## 12. Data and service components

Planned MongoDB collections:
- `users`
- `conversations`
- `messages`
- `documents`
- `documentVersions`
- `documentChunks`
- `events`
- `studyPlans`
- `studentNotes`
- `auditLogs`
- `usageCounters`
- `passwordResetTokens` or equivalent secure reset-token records

The final schema, indexes, TTL settings and retention jobs are specified in `API_AND_DB.md` and refined during implementation.

## 13. Database integration sequence

Follow the user's development constraint: database integration is late-stage. First build and test frontend and backend layers with clearly labelled controlled temporary data. Then add Gemini service logic and RAG pipeline interfaces. After application-layer review, connect MongoDB Atlas, create collections/indexes and test ownership, vector search, failure behaviour and end-to-end flows. Never use production credentials or run migrations without review and explicit approval.

## 14. Deployment choices still open

Hosting provider, domain, object-storage provider, malware scanner, email provider, production CORS origins, CSP, backups, recovery objectives, retention schedule and monitoring ownership must be selected and verified before production. Do not claim production readiness until those controls are tested.

**Status:** Consolidated Stage 2 draft — awaiting final approval.
