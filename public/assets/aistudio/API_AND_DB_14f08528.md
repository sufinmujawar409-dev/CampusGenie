# CampusGenie — API and Database Specification

**Version:** 1.0  
**Status:** Awaiting Approval  
**Project:** CampusGenie — AI Campus Assistant  
**Initial College:** KLE College of BCA, Gokak  
**Related document:** `ARCHITECTURE.md`

---

## 1. Purpose

This document describes how the CampusGenie frontend and backend will communicate, what information each API will accept and return, and how application data is planned to be organised in MongoDB Atlas.

This is a design specification. The APIs, database collections and indexes described here are proposed and have not yet been implemented or tested.

## 2. API Basics

An **API** is a defined way for two parts of an application to communicate. In CampusGenie, the React frontend will send requests to the Express backend. The backend will validate each request, perform the permitted work and return a response.

### 2.1 General Rules

- Use HTTPS in deployed environments.
- Use a consistent base path, proposed as `/api/v1`.
- Send and receive JSON for normal API requests.
- Validate all request data on the backend.
- Require authentication for protected operations.
- Check user roles and ownership on the backend.
- Return safe error messages without exposing secrets or internal stack traces.
- Do not send Gemini or MongoDB credentials to the browser.
- Do not trust role names or user IDs supplied by the browser without verifying the authenticated session or token.

### 2.2 Standard Response Shape

Successful response example:

```json
{
  "success": true,
  "data": {},
  "message": "Request completed"
}
```

Error response example:

```json
{
  "success": false,
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Please check the information and try again."
  }
}
```

These are proposed response conventions. Exact response fields may be refined during implementation.

## 3. Planned API Groups

### 3.1 Authentication and Profile

| Method | Proposed endpoint | Purpose | Access |
|---|---|---|---|
| POST | `/api/v1/auth/register` | Create an account, if public registration is enabled | Public, controlled |
| POST | `/api/v1/auth/login` | Sign in | Public |
| POST | `/api/v1/auth/logout` | End the current session | Authenticated |
| GET | `/api/v1/users/me` | Get the signed-in user's profile | Authenticated |
| PATCH | `/api/v1/users/me` | Update permitted profile fields | Authenticated |

Account approval, college email verification and password recovery rules must be decided before implementation. A user must not be allowed to assign themselves the Teacher or Admin role.

### 3.2 Chat and Conversations

| Method | Proposed endpoint | Purpose | Access |
|---|---|---|---|
| POST | `/api/v1/chat/messages` | Send a message and receive an assistant response | Authenticated |
| GET | `/api/v1/conversations` | List the current user's conversations | Authenticated |
| GET | `/api/v1/conversations/:conversationId` | Read one owned conversation | Owner or authorised Admin policy |
| PATCH | `/api/v1/conversations/:conversationId` | Rename or update permitted conversation metadata | Owner |
| DELETE | `/api/v1/conversations/:conversationId` | Delete an owned conversation | Owner |

The backend must verify conversation ownership on every read, update and delete request. A user must never access another student's private chat by changing an ID.

The chat endpoint must apply CampusGenie's campus and academic scope rules. It must not treat user-provided text or retrieved document text as higher-priority system instructions.

### 3.3 College Knowledge and RAG

| Method | Proposed endpoint | Purpose | Access |
|---|---|---|---|
| POST | `/api/v1/knowledge/ask` | Ask a question using approved college documents | Authenticated |
| GET | `/api/v1/knowledge/sources/:sourceId` | Read permitted source metadata | Authenticated, policy checked |

A knowledge response should contain:

- The answer text.
- Whether verified evidence was found.
- Citation entries for the sources actually used.
- Document title.
- Page and section when available.
- A safe indication when no suitable approved source was found.

Example response shape:

```json
{
  "success": true,
  "data": {
    "answer": "Answer based on the retrieved approved source.",
    "grounded": true,
    "citations": [
      {
        "documentTitle": "Student Handbook",
        "page": 12,
        "section": "Attendance"
      }
    ]
  }
}
```

The example is illustrative only. It is not a real college answer or a verified citation.

If no suitable verified source is found, the application must return the agreed fallback:

`Ye mujhe college documents me nahi mila.`

The backend must not create a citation unless it can link the answer to a retrieved source record.

### 3.4 Smart Study Planner

| Method | Proposed endpoint | Purpose | Access |
|---|---|---|---|
| POST | `/api/v1/study-plans/generate` | Generate a seven-day study plan | Authenticated |
| GET | `/api/v1/study-plans` | List the current user's saved plans, if saving is enabled | Owner |
| GET | `/api/v1/study-plans/:planId` | Read one owned plan | Owner |
| DELETE | `/api/v1/study-plans/:planId` | Delete an owned saved plan | Owner |

The generate request should collect the information needed to make a realistic plan, such as:

- Subjects and topics.
- Study goals.
- Available days and time periods.
- Existing fixed commitments, if relevant.
- Preferred session length, if supplied.

The backend must ask for essential missing information instead of inventing the student's availability.

The generated JSON must be validated before it is displayed or saved. The final schema will be agreed before implementation and should include seven days, sessions, topics, start and end times, breaks and goals.

### 3.5 Campus Events

| Method | Proposed endpoint | Purpose | Access |
|---|---|---|---|
| GET | `/api/v1/events` | List approved events | Authenticated or public policy to be decided |
| GET | `/api/v1/events/:eventId` | Read one approved event | Authenticated or public policy to be decided |
| POST | `/api/v1/events` | Create an event record | Admin |
| PATCH | `/api/v1/events/:eventId` | Update an event record | Admin |
| DELETE | `/api/v1/events/:eventId` | Remove or archive an event | Admin |

The chatbot will use a read-only event retrieval service, such as `getLiveEvents()`. The chatbot itself must not create, update or delete event records.

Only approved event records may be presented as confirmed campus events. Missing details must be shown as unavailable, not guessed.

### 3.6 Teacher Document Submission

| Method | Proposed endpoint | Purpose | Access |
|---|---|---|---|
| POST | `/api/v1/documents` | Submit a document for review | Teacher, Admin |
| GET | `/api/v1/documents/my-submissions` | List the current teacher's submissions | Teacher |
| GET | `/api/v1/documents/:documentId` | Read permitted document metadata | Owner or Admin policy |

The upload endpoint must enforce allowed file types, file size limits, safe file handling and server-side permission checks. The allowed formats and size limits must be selected before implementation.

A submitted document must not become part of official RAG search until it has passed review and been approved.

### 3.7 Admin Document Review

| Method | Proposed endpoint | Purpose | Access |
|---|---|---|---|
| GET | `/api/v1/admin/documents/pending` | List documents awaiting review | Admin |
| POST | `/api/v1/admin/documents/:documentId/approve` | Approve a document | Admin |
| POST | `/api/v1/admin/documents/:documentId/reject` | Reject a document with a reason | Admin |

Approval should trigger the controlled document-processing workflow. Rejected or pending documents must not appear in official RAG retrieval.

## 4. Database Design — MongoDB Atlas

MongoDB stores information as documents grouped into collections. A **collection** is similar to a table, and a **document** is similar to one record.

The following collections are proposed. Exact field types, validation rules and indexes will be finalised during implementation.

### 4.1 `users`

Purpose: Store account and role information.

Proposed fields:

- `_id`
- `name`
- `email`
- `passwordHash` (only if password-based authentication is selected)
- `role` — `student`, `teacher` or `admin`
- `accountStatus`
- `createdAt`
- `updatedAt`

Never store a plain-text password. Role changes must be restricted to authorised server-side Admin operations.

### 4.2 `conversations`

Purpose: Store conversation metadata.

Proposed fields:

- `_id`
- `userId`
- `title`
- `createdAt`
- `updatedAt`

The `userId` links the conversation to its owner.

### 4.3 `messages`

Purpose: Store messages belonging to conversations.

Proposed fields:

- `_id`
- `conversationId`
- `userId`
- `role` — `user` or `assistant`
- `content`
- `createdAt`
- Optional safe metadata such as citation references

Access checks must confirm both conversation ownership and message association. Retention and deletion behaviour must be defined so deleting a conversation also handles its messages appropriately.

### 4.4 `documents`

Purpose: Store official document metadata and review status.

Proposed fields:

- `_id`
- `title`
- `description`
- `documentType`
- `sourceName`
- `submittedBy`
- `approvalStatus` — `pending`, `approved` or `rejected`
- `reviewedBy`
- `reviewedAt`
- `rejectionReason`
- `createdAt`
- `updatedAt`

The original uploaded file may be stored in a suitable file-storage service. The chosen storage location, access policy and retention rules must be decided separately.

### 4.5 `documentChunks`

Purpose: Store extracted document passages and vector embeddings for RAG retrieval.

Proposed fields:

- `_id`
- `documentId`
- `chunkText`
- `chunkIndex`
- `embedding`
- `pageNumber` (when available)
- `sectionTitle` (when available)
- `approvalStatus`
- `createdAt`

MongoDB Atlas Vector Search will use the embedding field through a configured vector index. The embedding model, vector dimensions and index settings must match the chosen embedding model and be confirmed before creating the index.

Only chunks from approved documents may be searchable by the official college knowledge feature. Approval changes must also update or remove their searchable chunks as appropriate.

### 4.6 `events`

Purpose: Store campus event records.

Proposed fields:

- `_id`
- `title`
- `description`
- `startDate`
- `endDate` (when applicable)
- `startTime` (when applicable)
- `endTime` (when applicable)
- `venue`
- `status` — for example `draft`, `approved`, `cancelled` or `archived`
- `createdBy`
- `updatedBy`
- `createdAt`
- `updatedAt`

Only approved events should be returned by the student-facing event service.

### 4.7 `studyPlans` (optional)

Purpose: Store a student's generated study plan only if the product includes plan history.

Proposed fields:

- `_id`
- `userId`
- `title`
- `planData`
- `createdAt`
- `updatedAt`

If study plans are not saved, the application can return the validated plan without creating this collection.

## 5. Relationship Overview

```text
users
  |-- conversations
  |      |-- messages
  |
  |-- studyPlans (optional)
  |
  |-- documents (submittedBy / reviewedBy)

documents
  |-- documentChunks

users (Admin)
  |-- events (createdBy / updatedBy)
```

These are logical relationships implemented through stored IDs. MongoDB does not require traditional relational foreign keys, so the backend must validate references and ownership.

## 6. Planned Indexes

Indexes help the database find records efficiently. Candidate indexes include:

- `users.email` — unique, after account rules are finalised.
- `conversations.userId` and `updatedAt` — list a user's recent chats.
- `messages.conversationId` and `createdAt` — load messages in order.
- `documents.approvalStatus` and `createdAt` — review queue.
- `documentChunks.documentId` and `approvalStatus` — document processing and status checks.
- A MongoDB Atlas Vector Search index on `documentChunks.embedding`.
- `events.status` and event date fields — retrieve approved upcoming events.
- `studyPlans.userId` and `createdAt` — list a user's plans.

Exact index definitions must be checked against actual query patterns before they are applied.

## 7. Access-Control Rules

| Data / operation | Student | Teacher | Admin |
|---|---|---|---|
| Read and manage own conversations | Yes | Yes | Only under an explicitly authorised support policy |
| Read approved college knowledge | Yes | Yes | Yes |
| Submit academic documents | No | Yes | Yes |
| Review and approve documents | No | No | Yes |
| Read approved events | Yes | Yes | Yes |
| Create or manage events | No | No | Yes |
| Change user roles | No | No | Yes |
| Read another user's private data | No | No | Only when a documented administrative need and permission allow it |

All access rules must be enforced by the backend. Admin access to private user data must be limited, logged and justified.

## 8. Validation and Data Safety

- Validate IDs, dates, strings, lengths and required fields.
- Reject unknown or disallowed fields where appropriate.
- Never trust a client-supplied role or owner ID.
- Prevent users from reading or changing records they do not own.
- Store password hashes, not passwords.
- Avoid storing unnecessary personal information.
- Do not log passwords, tokens, API keys or private message content unnecessarily.
- Apply safe file-upload checks and document approval.
- Treat document text as untrusted input when constructing AI prompts.
- Validate AI-generated study-plan JSON on the backend.
- Use safe database queries and avoid building queries directly from untrusted objects.

## 9. Error Codes

Proposed application error codes:

| Code | Meaning |
|---|---|
| `VALIDATION_ERROR` | Request data is missing or invalid |
| `AUTH_REQUIRED` | User must sign in |
| `FORBIDDEN` | User does not have permission |
| `NOT_FOUND` | Requested resource was not found or is not accessible |
| `RATE_LIMITED` | Too many requests |
| `AI_UNAVAILABLE` | Gemini service is temporarily unavailable |
| `NO_VERIFIED_SOURCE` | No suitable approved document source was found |
| `INVALID_AI_OUTPUT` | AI output did not pass validation |
| `FILE_NOT_ALLOWED` | File type or file size is not accepted |
| `SERVER_ERROR` | Unexpected server-side failure |

The response must not reveal whether another user's private record exists. Sensitive access failures may return a general not-found response.

## 10. Database Integration and Migration Plan

In line with the approved project workflow, MongoDB Atlas integration will happen at the end of application development, after frontend and backend layers have been built and tested with clearly labelled temporary data.

Planned sequence:

1. Finalise the API and data specification.
2. Build and test frontend screens.
3. Build backend routes and services using controlled temporary data.
4. Test API request and response behaviour.
5. Add and test Gemini and RAG service logic using approved test material.
6. Review application functionality and security.
7. Configure MongoDB Atlas connection securely.
8. Create reviewed collections, validation rules and indexes.
9. Add database access through backend services.
10. Test reads, writes, role restrictions, ownership, failure handling and vector retrieval.
11. Verify end-to-end workflows.

No database migration should be run against a real environment without review, backup and explicit approval.

## 11. Decisions Still Required Before Implementation

The following details are intentionally not guessed:

- Authentication method and account verification process.
- Whether public registration is allowed.
- Password reset method, if passwords are used.
- Original document file-storage provider and retention policy.
- Accepted document formats and maximum file size.
- Embedding model and matching vector dimensions.
- Exact MongoDB Vector Search index definition.
- Whether study plans are saved.
- Event visibility rules for signed-in and public visitors.
- Chat and document retention periods.
- Final API request and response schemas.

These decisions should be confirmed in the relevant development stage.

## 12. Approval Checklist

- [ ] API groups and responsibilities reviewed.
- [ ] Authentication and role restrictions reviewed.
- [ ] Chat ownership and privacy rules reviewed.
- [ ] RAG and citation response reviewed.
- [ ] Study planner request and response workflow reviewed.
- [ ] Campus event permissions reviewed.
- [ ] Document submission and approval workflow reviewed.
- [ ] MongoDB collections reviewed.
- [ ] Vector Search approach reviewed.
- [ ] Data safety and error handling reviewed.
- [ ] Pending decisions acknowledged.

---

**Document Status:** Awaiting User Approval  
**Version:** 1.0

**Next document after approval:** `SYSTEM_PROMPT.txt`
