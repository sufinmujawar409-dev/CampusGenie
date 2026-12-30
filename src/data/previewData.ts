import {
  COLLEGE_ID,
  Conversation,
  DayOfWeek,
  DocumentRecord,
  PersonalNote,
  PreviewAppState,
  StudyPlan,
  User,
} from '../types/campusgenie';

export const REFUSAL_MESSAGE =
  'Sorry, mai CampusGenie hu aur mai sirf campus se related sawalo ke jawab deta hu, jaise handbook, syllabus, exams aur events. College ke baare me kuch puchna hai?';

export const MISSING_DOC_MESSAGE = 'Ye mujhe college documents me nahi mila.';

export const DAYS_ORDER: DayOfWeek[] = [
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
  'Sunday',
];

export const ALLOW_LISTED_MODELS = {
  chat: ['Not yet selected (Backend TBD)', 'gemini-2.5-flash (Allow-list example)'],
  planner: ['Not yet selected (Backend TBD)', 'gemini-2.5-flash (Allow-list example)'],
  notes: ['Not yet selected (Backend TBD)', 'gemini-2.5-flash (Allow-list example)'],
  embedding: ['Not yet selected (Backend TBD)', 'text-embedding-004 (Dimension TBD)'],
};

const HOUR = 3600000;
const DAY = 86400000;

export function createSampleStudyPlan(userId = 'demo-student'): StudyPlan {
  const now = Date.now();
  return {
    id: 'plan-preview-default',
    collegeId: COLLEGE_ID,
    userId,
    title: '7-Day BCA Focus Timetable (Sample Structure)',
    createdAt: now - DAY,
    updatedAt: now - DAY,
    isPreview: true,
    days: [
      {
        day: 'Monday',
        dailyGoal: 'Build core foundations',
        sessions: [
          {
            id: 's-mon-1',
            subject: 'Mathematics',
            topic: 'Matrices & determinants basics',
            start: '18:00',
            end: '19:00',
            activity: 'Concept reading & examples',
            goal: 'Solve 5 starter problems',
          },
          {
            id: 's-mon-b',
            subject: 'Break',
            topic: 'Short rest & hydration',
            start: '19:00',
            end: '19:15',
            activity: 'Rest',
            goal: 'Step away from screen',
            isBreak: true,
          },
          {
            id: 's-mon-2',
            subject: 'DBMS',
            topic: 'Unit 3 normalization overview',
            start: '19:15',
            end: '20:00',
            activity: 'Summary notes',
            goal: 'Understand why redundancy matters',
          },
        ],
      },
      {
        day: 'Tuesday',
        dailyGoal: 'Practice problem steps',
        sessions: [
          {
            id: 's-tue-1',
            subject: 'Mathematics',
            topic: 'Determinant properties',
            start: '18:00',
            end: '19:00',
            activity: 'Guided practice',
            goal: 'Complete 8 problems without peeking',
          },
          {
            id: 's-tue-b',
            subject: 'Break',
            topic: 'Short walk & stretch',
            start: '19:00',
            end: '19:15',
            activity: 'Rest',
            goal: 'Reset focus',
            isBreak: true,
          },
          {
            id: 's-tue-2',
            subject: 'Java',
            topic: 'Classes, objects & constructors',
            start: '19:15',
            end: '20:00',
            activity: 'Hand-trace code examples',
            goal: 'Explain default vs parameterized constructor',
          },
        ],
      },
      {
        day: 'Wednesday',
        dailyGoal: 'Review mistakes carefully',
        sessions: [
          {
            id: 's-wed-1',
            subject: 'Mathematics',
            topic: 'Error log & weak steps',
            start: '18:00',
            end: '19:00',
            activity: 'Re-solve incorrect exercises',
            goal: 'Clear 2 recurring mistakes',
          },
          {
            id: 's-wed-b',
            subject: 'Break',
            topic: 'Light snack & break',
            start: '19:00',
            end: '19:15',
            activity: 'Rest',
            goal: 'Recharge',
            isBreak: true,
          },
          {
            id: 's-wed-2',
            subject: 'Operating Systems',
            topic: 'Process scheduling basics',
            start: '19:15',
            end: '20:00',
            activity: 'Compare FCFS & SJF diagrams',
            goal: 'Sketch 1 Gantt chart example',
          },
        ],
      },
      {
        day: 'Thursday',
        dailyGoal: 'Deepen conceptual clarity',
        sessions: [
          {
            id: 's-thu-1',
            subject: 'Mathematics',
            topic: 'Linear equations practice',
            start: '18:00',
            end: '19:00',
            activity: 'Stepwise drills',
            goal: 'Finish 6 equations accurately',
          },
          {
            id: 's-thu-2',
            subject: 'DBMS',
            topic: '1NF, 2NF & 3NF transformations',
            start: '19:15',
            end: '20:00',
            activity: 'Normalize 1 sample table',
            goal: 'Identify partial & transitive dependencies',
          },
        ],
      },
      {
        day: 'Friday',
        dailyGoal: 'Check recall under timing',
        sessions: [
          {
            id: 's-fri-1',
            subject: 'Mathematics',
            topic: 'Mixed timed self-check',
            start: '18:00',
            end: '19:00',
            activity: 'Timed worksheet',
            goal: 'Check pacing across topics',
          },
          {
            id: 's-fri-2',
            subject: 'English',
            topic: 'Technical writing structure',
            start: '19:15',
            end: '20:00',
            activity: 'Short paragraph practice',
            goal: 'Write concise definitions',
          },
        ],
      },
      {
        day: 'Saturday',
        dailyGoal: 'Weekly revision session',
        sessions: [
          {
            id: 's-sat-1',
            subject: 'Mathematics',
            topic: 'Full week formula recap',
            start: '10:00',
            end: '11:15',
            activity: 'Active recall sheet',
            goal: 'Write key formulas from memory',
          },
          {
            id: 's-sat-b',
            subject: 'Break',
            topic: 'Mid-morning break',
            start: '11:15',
            end: '11:30',
            activity: 'Rest',
            goal: 'Refresh before second block',
            isBreak: true,
          },
          {
            id: 's-sat-2',
            subject: 'DBMS & Java',
            topic: 'Short-answer revision',
            start: '11:30',
            end: '12:30',
            activity: 'Self-quizzing',
            goal: 'Cover key exam definitions',
          },
        ],
      },
      {
        day: 'Sunday',
        dailyGoal: 'Light review & reset',
        sessions: [
          {
            id: 's-sun-1',
            subject: 'Light Review',
            topic: 'Scan weekly notes',
            start: '10:30',
            end: '11:15',
            activity: 'Calm reading',
            goal: 'Mark topics needing help next week',
          },
          {
            id: 's-sun-2',
            subject: 'Planning',
            topic: 'Update next week priorities',
            start: '11:30',
            end: '12:00',
            activity: 'Adjust schedule',
            goal: 'Keep rest of Sunday free',
          },
        ],
      },
    ],
  };
}

export function createInitialPreviewState(): PreviewAppState {
  const now = Date.now();
  const samplePlan = createSampleStudyPlan();

  const conversations: Conversation[] = [
    {
      id: 'conv-today-dbms',
      collegeId: COLLEGE_ID,
      userId: 'demo-student',
      title: 'DBMS Unit 3 explanation',
      createdAt: now - 2 * HOUR,
      updatedAt: now - 2 * HOUR,
      messages: [
        {
          id: 'm-dbms-1',
          conversationId: 'conv-today-dbms',
          role: 'user',
          content: 'DBMS ka Unit 3 simple language me samjhao.',
          createdAt: now - 2 * HOUR,
        },
        {
          id: 'm-dbms-2',
          conversationId: 'conv-today-dbms',
          role: 'assistant',
          content:
            'Simple language me **Normalization** ka matlab hota hai database table ko cleanly organize karna taaki duplicate data aur update errors na aayein.\n\n• **1NF (First Normal Form):** Har cell me sirf ek single (atomic) value honi chahiye — comma-separated lists nahi.\n• **2NF (Second Normal Form):** Table 1NF me ho aur har non-key column pure primary key pe depend kare.\n• **3NF (Third Normal Form):** Table 2NF me ho aur koi non-key column dusre non-key column pe depend na kare.\n\nNote: Yeh local preview explanation hai. Live Gemini connection aur approved KLE BCA syllabus PDF backend integration ke baad connect honge.',
          kind: 'academic',
          createdAt: now - 2 * HOUR + 2000,
          feedback: null,
        },
      ],
    },
    {
      id: 'conv-yesterday-plan',
      collegeId: COLLEGE_ID,
      userId: 'demo-student',
      title: '7-day study plan structure',
      createdAt: now - DAY - 2 * HOUR,
      updatedAt: now - DAY - 2 * HOUR,
      messages: [
        {
          id: 'm-plan-1',
          conversationId: 'conv-yesterday-plan',
          role: 'user',
          content: 'Mere liye 7 din ka study plan banao, Maths weak hai.',
          createdAt: now - DAY - 2 * HOUR,
        },
        {
          id: 'm-plan-2',
          conversationId: 'conv-yesterday-plan',
          role: 'assistant',
          content:
            'Here is a **sample 7-day timetable structure** showing how CampusGenie displays validated 24-hour JSON schedules with subjects, topics, breaks, and daily goals.\n\nLive version me main pehle aapke real free hours, fixed classes aur exam dates puchunga — main schedule guess nahi karta.',
          kind: 'planner',
          showPlannerCard: true,
          createdAt: now - DAY - 2 * HOUR + 2000,
          feedback: null,
        },
      ],
    },
    {
      id: 'conv-week-scope',
      collegeId: COLLEGE_ID,
      userId: 'demo-student',
      title: 'Campus-only refusal check',
      createdAt: now - 4 * DAY,
      updatedAt: now - 4 * DAY,
      messages: [
        {
          id: 'm-scope-1',
          conversationId: 'conv-week-scope',
          role: 'user',
          content: 'Kal ka cricket match kaun jeeta?',
          createdAt: now - 4 * DAY,
        },
        {
          id: 'm-scope-2',
          conversationId: 'conv-week-scope',
          role: 'assistant',
          content: REFUSAL_MESSAGE,
          kind: 'refusal',
          createdAt: now - 4 * DAY + 1500,
          feedback: null,
        },
      ],
    },
    {
      id: 'conv-earlier-rag',
      collegeId: COLLEGE_ID,
      userId: 'demo-student',
      title: 'Attendance handbook fallback',
      createdAt: now - 12 * DAY,
      updatedAt: now - 12 * DAY,
      messages: [
        {
          id: 'm-rag-1',
          conversationId: 'conv-earlier-rag',
          role: 'user',
          content: 'Attendance rule kya hai handbook ke hisaab se?',
          createdAt: now - 12 * DAY,
        },
        {
          id: 'm-rag-2',
          conversationId: 'conv-earlier-rag',
          role: 'assistant',
          content: MISSING_DOC_MESSAGE,
          kind: 'rag',
          showMissingDocNotice: true,
          createdAt: now - 12 * DAY + 1500,
          feedback: null,
        },
      ],
    },
  ];

  const notes: PersonalNote[] = [
    {
      id: 'note-preview-1',
      collegeId: COLLEGE_ID,
      userId: 'demo-student',
      title: 'DBMS Normalization Quick Recap',
      subject: 'DBMS',
      content:
        '1NF removes repeating groups and ensures atomic values. 2NF removes partial functional dependency on composite primary keys. 3NF removes transitive dependency between non-key attributes.',
      tags: ['unit-3', 'exam-prep'],
      createdAt: now - 2 * DAY,
      updatedAt: now - 6 * HOUR,
    },
    {
      id: 'note-preview-2',
      collegeId: COLLEGE_ID,
      userId: 'demo-student',
      title: 'Java Constructors Checklist',
      subject: 'Java',
      content:
        'A constructor shares the exact class name and has no return type. Default constructor is provided only when no explicit constructor is declared. Use this() to chain constructors inside the same class.',
      tags: ['oop', 'revision'],
      createdAt: now - 5 * DAY,
      updatedAt: now - 3 * DAY,
    },
  ];

  const documents: DocumentRecord[] = [
    {
      id: 'doc-preview-pending',
      collegeId: COLLEGE_ID,
      title: 'Sample Submission Placeholder (Not Real College Policy)',
      documentType: 'Handbook',
      collection: 'OFFICIAL',
      submittedBy: 'Teacher Preview Account',
      approvalStatus: 'PENDING',
      currentVersionNumber: 1,
      versions: [
        {
          versionId: 'v-sample-1',
          versionNumber: 1,
          fileName: 'sample-placeholder-v1.pdf',
          fileSizeBytes: 420 * 1024,
          submittedBy: 'Teacher Preview Account',
          submittedAt: now - DAY,
          approvalStatus: 'PENDING',
          scanStatus: 'NOT_SCANNED_PREVIEW',
          isCurrentApproved: false,
        },
      ],
      createdAt: now - DAY,
      updatedAt: now - DAY,
      isPreviewPlaceholder: true,
    },
    {
      id: 'doc-preview-note',
      collegeId: COLLEGE_ID,
      title: 'Private Student Revision PDF (Sample Placeholder)',
      documentType: 'Other',
      collection: 'STUDENT_PRIVATE_NOTE',
      submittedBy: 'Demo Student',
      approvalStatus: 'PENDING',
      currentVersionNumber: 1,
      versions: [
        {
          versionId: 'v-note-1',
          versionNumber: 1,
          fileName: 'my-personal-notes.pdf',
          fileSizeBytes: 180 * 1024,
          submittedBy: 'Demo Student',
          submittedAt: now - 2 * DAY,
          approvalStatus: 'PENDING',
          scanStatus: 'NOT_SCANNED_PREVIEW',
          isCurrentApproved: false,
        },
      ],
      createdAt: now - 2 * DAY,
      updatedAt: now - 2 * DAY,
      isPreviewPlaceholder: true,
    },
  ];

  const managedUsers: User[] = [
    {
      id: 'usr-preview-student',
      collegeId: COLLEGE_ID,
      name: 'Demo Student Account',
      email: 'student.preview@example.invalid',
      role: 'STUDENT',
      accountStatus: 'ACTIVE',
      lastLoginAt: now - 30 * 60000,
      createdAt: now - 20 * DAY,
    },
    {
      id: 'usr-preview-teacher',
      collegeId: COLLEGE_ID,
      name: 'Demo Teacher Account',
      email: 'teacher.preview@example.invalid',
      role: 'TEACHER',
      accountStatus: 'ACTIVE',
      lastLoginAt: now - 4 * HOUR,
      createdAt: now - 30 * DAY,
    },
    {
      id: 'usr-preview-admin',
      collegeId: COLLEGE_ID,
      name: 'Demo Admin Account',
      email: 'admin.preview@example.invalid',
      role: 'ADMIN',
      accountStatus: 'ACTIVE',
      lastLoginAt: now - 15 * 60000,
      createdAt: now - 45 * DAY,
    },
  ];

  return {
    theme: 'light',
    activeRole: 'STUDENT',
    activeView: 'landing',
    activeChatId: null,
    currentUserName: 'Demo Student',
    currentUserEmail: 'student.preview@example.invalid',
    conversations,
    savedPlans: [samplePlan],
    activePlan: samplePlan,
    notes,
    events: [], // Intentionally empty — zero fabricated official college events
    documents,
    managedUsers,
    auditLogs: [
      {
        id: 'log-init-1',
        actorUserId: 'system',
        actorRole: 'SYSTEM',
        action: 'PREVIEW_BOOT',
        targetType: 'SESSION',
        summary: 'Stage 3 React frontend loaded in local preview mode (backend/DB not connected).',
        timestamp: now - 60000,
      },
      {
        id: 'log-init-2',
        actorUserId: 'usr-preview-student',
        actorRole: 'STUDENT',
        action: 'SCOPE_REFUSAL',
        targetType: 'SECURITY',
        summary: 'Out-of-scope query blocked with mandatory PRD refusal message.',
        timestamp: now - 4 * DAY,
      },
    ],
    usageLimits: {
      chatDailyLimit: 30,
      plannerDailyLimit: 5,
      notesAiDailyLimit: 15,
      resetTimezone: 'Asia/Kolkata (TBD)',
    },
    usageCounters: {
      chatUsed: 4,
      plannerUsed: 1,
      notesAiUsed: 0,
    },
    modelConfig: {
      chatModel: 'Not yet selected (Backend TBD)',
      plannerModel: 'Not yet selected (Backend TBD)',
      notesModel: 'Not yet selected (Backend TBD)',
      embeddingModel: 'Not yet selected (Backend TBD)',
    },
  };
}
