# CampusGenie — UI Specification

**Version:** 1.0  
**Status:** Awaiting Approval  
**Reference:** Approved CampusGenie HTML Prototype  
**Project:** CampusGenie — AI Campus Assistant  
**Initial College:** KLE College of BCA, Gokak

---

## 1. Design Direction

CampusGenie will use a premium, modern AI-chat interface.

- Dark navy sidebar.
- Clean, spacious chat workspace.
- Lavender and teal accent colours.
- Rounded interface elements.
- Clear typography and readable text.
- Responsive design for desktop, tablet and mobile.
- Light and dark themes.

The approved HTML prototype is the main visual reference. No unnecessary redesign.

## 2. Main Layout

### A. Sidebar

- CampusGenie logo and name.
- New Chat button.
- Search conversations.
- Recent chat history.
- Conversation grouping.
- User profile.
- Settings.

### B. Main Workspace

- Top navigation bar.
- Theme toggle.
- Clear conversation option.
- Welcome message.
- Four main feature cards.
- Chat message area.
- Message input area.

## 3. Main AI Features

### Feature 1: College Knowledge

Students can ask questions about:

- College handbook.
- Attendance rules.
- College policies.
- Academic documents.
- Syllabus and curriculum.

**Required behaviour:** Answers must include document citations wherever supported. Never invent official information.

### Feature 2: Smart Study Planner

Students can request a seven-day study plan.

**Required behaviour:**

- Collect necessary study information.
- Generate structured JSON.
- Validate the JSON.
- Display the result as a weekly timetable.
- Show subjects, topics, study sessions, breaks and goals.

### Feature 3: Campus Events

Students can ask about upcoming college events.

**Required behaviour:**

- Retrieve approved event information from the backend.
- Show event name, date, time and location when available.
- Never invent events.

### Feature 4: Subject Learning

Students can ask academic questions.

**Examples:**

- Explain DBMS Unit 3.
- Explain Java concepts.
- Help understand programming topics.
- Simplify difficult academic subjects.

## 4. Chat Interface

The chat interface must support:

- User and AI message bubbles.
- Streaming AI responses.
- Loading indicator.
- Copy response.
- Regenerate response.
- Conversation history.
- Clear conversation.
- Error messages.
- Responsive input area.

## 5. User Roles

### Student

- Ask college-related questions.
- Use the study planner.
- View approved college information.
- View campus events.
- Manage personal conversations.

### Teacher

- Access student features.
- Upload academic documents.
- Manage permitted academic content.
- Submit documents for approval.

### Admin

- Manage users and roles.
- Review uploaded documents.
- Approve or reject official documents.
- Manage approved campus events.
- Monitor application activity.

## 6. Responsive Behaviour

**Desktop:** Sidebar and chat workspace displayed together.

**Tablet:** Compact sidebar and adaptable workspace.

**Mobile:** Collapsible navigation and mobile-friendly chat interface.

## 7. Accessibility

- Readable text.
- Clear button labels.
- Keyboard-friendly navigation.
- Good colour contrast.
- Visible interaction states.
- Meaningful error messages.

## 8. Important Design Rules

1. Preserve the approved visual identity.
2. Do not add unnecessary features.
3. Avoid decorative clutter.
4. Do not use fake statistics or testimonials.
5. Do not display fake college information.
6. Keep the interface professional.
7. Ensure all visible buttons have meaningful functionality.

## 9. Approval Criteria

The UI specification is ready for approval when:

- All four AI features are represented.
- All three user roles are defined.
- Responsive behaviour is documented.
- Chat interactions are documented.
- The approved prototype remains the visual reference.

---

**Document Status:** Awaiting User Approval  
**Version:** 1.0
