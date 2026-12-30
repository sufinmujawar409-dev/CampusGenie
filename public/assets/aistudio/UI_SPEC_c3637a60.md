# CampusGenie — UI Specification

**Version:** 2.0  
**Status:** Stage 2 consolidated draft — awaiting final user approval  
**Visual reference:** Newer standalone CampusGenie HTML prototype selected by the user

## 1. Design direction

Use the newer standalone HTML prototype as the visual and interaction reference. Its editorial academic style includes Fraunces, Plus Jakarta Sans and IBM Plex Mono typography, collegiate navy navigation, light/dark themes and responsive mobile navigation.

The HTML is a design reference and local preview only. It is not the production application and its demo behaviours must not be represented as connected backend functionality.

Design principles:
- Professional, distinctive academic product identity.
- Clear hierarchy, consistent spacing, readable typography and meaningful icons.
- Light and dark themes.
- Desktop, tablet and mobile support.
- Subtle motion only where useful.
- Avoid generic repeated card grids, excessive gradients/glows, emoji icons, fake testimonials/statistics and decorative controls without real actions.
- Use accessible labels, keyboard navigation, visible focus and sufficient contrast.

## 2. Application shell

### Sidebar
- CampusGenie branding.
- New Chat.
- Search conversations.
- Conversation groups: Today, Yesterday, Previous 7 Days and Earlier (exact grouping may be tuned to actual data).
- Conversation rename and delete actions.
- Navigation to Study Planner, Personal Notes, Campus Events and Settings, according to role.
- User profile and sign-out.

### Main workspace
- Responsive top bar and mobile drawer.
- Theme toggle.
- Welcome state and four suggestion cards.
- Conversation message list.
- Composer with send/stop and supported attachment affordance.
- Streaming state, errors and retry states.
- Message actions: copy, regenerate and feedback.

## 3. Welcome and suggestion cards

Welcome copy: “Hi, I'm Genie. How can I help you today?”

Four primary cards:
1. Attendance Rules — asks about handbook rules and retrieves approved documents.
2. AI Study Planner — starts a seven-day planning flow.
3. Campus Events — retrieves approved event records.
4. Academic Explanation — explains a subject or syllabus topic.

Cards must launch real feature flows. Demo data must be clearly marked as demo.

## 4. Chat experience

- Student messages and Genie messages have distinct visual treatment.
- AI response streams progressively.
- Provide stop generation, regenerate, copy, and feedback.
- Display loading, empty, network failure, AI unavailable and quota-reached states.
- Chat history persists until student deletion.
- Support new chat, search, rename, individual delete and delete-all.
- No Admin or Teacher interface may expose private student chat content.
- Citation blocks appear next to the claims they support. Clicking a citation opens a permitted source preview, not an unrestricted public file URL.

## 5. Study Planner screens

Planner input flow collects:
- Subjects and topics.
- Priority/difficulty and goals.
- Available days and time windows.
- Fixed commitments and exam dates, if supplied.
- Optional preferred session length.

If essential availability is missing, ask a concise follow-up before generation.

Timetable:
- Exactly seven days.
- 24-hour time display.
- Flexible number of sessions.
- Each session shows subject, topic, start/end, activity and goal.
- Breaks are visually distinct.
- Edit subject, topic, day and time; add/remove sessions.
- Save and reopen a student's own plans.
- Provide a JSON view for structured output inspection where appropriate, but never expose unsafe internal fields.
- Validation errors must be understandable and must not display invalid output as a valid timetable.

## 6. Personal Notes screens

- Notes list with subject, tags, title and search.
- Create, edit and delete note.
- Note detail/editor with clear save state.
- AI actions: summarize and explain this note.
- Show a clear privacy label: personal notes are private and are not official college documents.
- Do not show another student's notes to Teacher/Admin.

## 7. Campus Events screens

- Logged-in users can view approved event cards/list.
- Show title, description, date/time, venue and organizer only when present in actual records.
- Teacher/Admin event management includes create, edit and delete.
- Student view is read-only.
- Chat event answers must originate from backend event retrieval.
- Empty and service-unavailable states must be distinct.

## 8. Authentication screens

- Public sign-up with name, email and password.
- Public registration always creates a Student account; no role selector.
- Login.
- Forgot-password and reset-password screens using an emailed, expiring link.
- No email verification gate in initial registration flow.
- Clear validation and safe generic authentication errors.
- Teacher/Admin accounts are provisioned or assigned by Admin through protected administration workflows.

## 9. Teacher interface

- Document upload form: PDF only, maximum 20 MB.
- Upload progress and security scan status.
- Submission list with Pending, Approved or Rejected status and review reason where available.
- Teacher can submit but cannot approve their own document.
- Event management: create, edit and delete events.
- No private student chat or note access.

## 10. Admin interface

- Dashboard summary using real operational data only.
- User management: create/edit accounts, assign/change roles, activate/deactivate, initiate secure reset assistance, and view basic account/login activity.
- Document review queue: inspect metadata/preview, approve/reject with reason, and review version history.
- Admin may approve their own uploaded document.
- Event management.
- Audit log viewer with filters and timestamps.
- Configurable AI daily usage limits and model configuration controls where permitted.
- No private student chat or note content.
- Audit logs must not include private content.

## 11. Citation and source preview UI

A citation should show document title, page, section and a source-preview action where those fields are available. Source previews must enforce login and document access rules. Missing metadata must be omitted, not invented. Show a verified-source indicator only when backend evidence confirms approval and retrieval.

## 12. Settings and personal data controls

- Profile and password actions.
- Theme preference.
- Usage quota display.
- Export personal data in JSON and PDF.
- Deactivate account or request permanent deletion with clear confirmation and consequences.
- Chat history controls.
- Explain that deletion may take the documented backup-retention period to complete across backups.

## 13. Responsive and accessibility requirements

Desktop: persistent sidebar and workspace.  
Tablet: compact or collapsible sidebar.  
Mobile: drawer navigation, touch-friendly controls, readable timetable layout and responsive note/event views.

All controls need accessible names, keyboard operation, visible focus, appropriate contrast and clear status/error announcements. Do not communicate status using colour alone.

## 14. Prototype-to-production boundary

The selected HTML prototype provides visual direction and interaction examples. Local canned responses, localStorage history, preview role toggles, hardcoded events/timetable and client-side PDF checks are not production security or backend integration. Rebuild production features in React + TypeScript and connect them to authenticated Express APIs. Server-side validation and permission checks are mandatory.

**Status:** Consolidated Stage 2 draft — awaiting final approval.
