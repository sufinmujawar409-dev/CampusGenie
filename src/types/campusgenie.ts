export const COLLEGE_ID = 'kle-bca-gokak' as const;
export const MAX_PDF_BYTES = 20 * 1024 * 1024; // 20 MB per approved v2.0 specs

export type UserRole = 'STUDENT' | 'TEACHER' | 'ADMIN';
export type AccountStatus = 'ACTIVE' | 'DEACTIVATED';
export type ThemeMode = 'light' | 'dark';

export type AppView =
  | 'landing'
  | 'dashboard'
  | 'academics'
  | 'chat'
  | 'planner'
  | 'notes'
  | 'events'
  | 'documents'
  | 'admin';

export interface User {
  id: string;
  collegeId: typeof COLLEGE_ID;
  name: string;
  email: string;
  role: UserRole;
  accountStatus: AccountStatus;
  lastLoginAt: number;
  createdAt: number;
}

export interface Citation {
  sourceId: string;
  documentTitle: string;
  version?: string;
  pageNumber?: number;
  sectionTitle?: string;
  excerpt?: string;
  previewUrl?: string;
  verified: boolean;
  isPreview?: boolean;
}

export type MessageKind =
  | 'academic'
  | 'planner'
  | 'events'
  | 'rag'
  | 'refusal'
  | 'note-assist';

export interface Message {
  id: string;
  conversationId: string;
  role: 'user' | 'assistant';
  content: string;
  kind?: MessageKind;
  createdAt: number;
  pending?: boolean;
  streaming?: boolean;
  feedback?: 'like' | 'dislike' | null;
  citations?: Citation[];
  showPlannerCard?: boolean;
  showEventsNotice?: boolean;
  showMissingDocNotice?: boolean;
  isLive?: boolean;
}

export interface Conversation {
  id: string;
  collegeId: typeof COLLEGE_ID;
  userId: string;
  title: string;
  updatedAt: number;
  createdAt: number;
  messages: Message[];
}

export type DayOfWeek =
  | 'Monday'
  | 'Tuesday'
  | 'Wednesday'
  | 'Thursday'
  | 'Friday'
  | 'Saturday'
  | 'Sunday';

export interface StudySession {
  id: string;
  subject: string;
  topic: string;
  start: string; // HH:mm 24-hour
  end: string; // HH:mm 24-hour
  activity: string;
  goal: string;
  isBreak?: boolean;
}

export interface StudyDay {
  day: DayOfWeek;
  dailyGoal: string;
  sessions: StudySession[];
}

export interface StudyPlan {
  id: string;
  collegeId: typeof COLLEGE_ID;
  userId: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  isPreview: boolean;
  days: StudyDay[];
}

export interface PersonalNote {
  id: string;
  collegeId: typeof COLLEGE_ID;
  userId: string;
  title: string;
  subject: string;
  content: string;
  tags: string[];
  createdAt: number;
  updatedAt: number;
}

export type EventStatus = 'APPROVED' | 'DRAFT' | 'PENDING_APPROVAL' | 'REJECTED' | 'CANCELLED' | 'ARCHIVED';

export interface CampusEvent {
  id: string;
  collegeId: typeof COLLEGE_ID;
  title: string;
  description: string;
  eventDate: string; // YYYY-MM-DD
  startTime: string; // HH:mm
  endTime: string; // HH:mm
  venue: string;
  organizer: string;
  status: EventStatus;
  published: boolean;
  createdBy: string;
  updatedAt: number;
  isPreviewPlaceholder?: boolean;
  department?: string | null;
  targetAudience?: string | null;
  rejectionReason?: string | null;
}

export type DocumentApprovalStatus = 'PENDING' | 'APPROVED' | 'REJECTED';
export type DocumentScanStatus = 'PENDING_SCAN' | 'CLEAN_LOCAL_CHECK' | 'BLOCKED' | 'NOT_SCANNED_PREVIEW';

export interface DocumentVersion {
  versionId: string;
  versionNumber: number;
  fileName: string;
  fileSizeBytes: number;
  submittedBy: string;
  submittedAt?: number | string;
  createdAt?: number | string;
  approvalStatus: DocumentApprovalStatus;
  scanStatus: DocumentScanStatus | string;
  processingState?: string;
  pageCount?: number | null;
  chunkCount?: number | null;
  lastErrorCode?: string | null;
  embeddingModel?: string | null;
  embeddingDimensions?: number | null;
  reviewedBy?: string | null;
  reviewedAt?: number | string | null;
  rejectionReason?: string | null;
  isCurrentApproved?: boolean;
  sourceTitle?: string | null;
  sourceTypeRef?: string | null;
  sourceUrl?: string | null;
  pageOrSection?: string | null;
  verificationNotes?: string | null;
}

export interface DocumentRecord {
  id: string;
  collegeId: typeof COLLEGE_ID;
  title: string;
  description?: string;
  documentType: string;
  courseId?: string | null;
  semesterId?: string | null;
  subjectId?: string | null;
  materialType?: 'NOTES' | 'PRACTICAL_MANUAL' | 'QUESTION_BANK' | 'ASSIGNMENT' | 'TEXTBOOK_REFERENCE' | 'SYLLABUS' | 'OTHER' | null;
  sourceType?: 'PDF' | 'MANUAL';
  collection?: 'OFFICIAL' | 'STUDENT_PRIVATE_NOTE';
  submittedBy: string;
  approvalStatus: DocumentApprovalStatus;
  processingState?: string;
  lastErrorCode?: string | null;
  currentVersionNumber?: number;
  currentVersionId?: string;
  versions: DocumentVersion[];
  createdAt: number | string;
  updatedAt: number | string;
  isPreviewPlaceholder?: boolean;
}

export interface AuditLog {
  id: string;
  actorUserId: string;
  actorRole: UserRole | 'SYSTEM';
  action: string;
  targetType: 'USER' | 'DOCUMENT' | 'EVENT' | 'LIMITS' | 'MODEL' | 'SECURITY' | 'SESSION' | 'ACADEMIC';
  targetId?: string;
  summary: string;
  timestamp: number;
}

export interface UsageLimits {
  chatDailyLimit: number;
  plannerDailyLimit: number;
  notesAiDailyLimit: number;
  resetTimezone: string;
}

export interface UsageCounters {
  chatUsed: number;
  plannerUsed: number;
  notesAiUsed: number;
}

export interface ModelConfig {
  chatModel: string;
  plannerModel: string;
  notesModel: string;
  embeddingModel: string;
}

export interface PreviewAppState {
  theme: ThemeMode;
  activeRole: UserRole;
  activeView: AppView;
  activeChatId: string | null;
  currentUserName: string;
  currentUserEmail: string;
  conversations: Conversation[];
  savedPlans: StudyPlan[];
  activePlan: StudyPlan;
  notes: PersonalNote[];
  events: CampusEvent[];
  documents: DocumentRecord[];
  managedUsers: User[];
  auditLogs: AuditLog[];
  usageLimits: UsageLimits;
  usageCounters: UsageCounters;
  modelConfig: ModelConfig;
}

// ===== Academic Hub Types =====

export type AcademicVerificationStatus =
  | 'VERIFIED_OFFICIAL'
  | 'HISTORICAL'
  | 'PRELIMINARY_RESEARCH'
  | 'NOT_YET_VERIFIED'
  | 'UNAVAILABLE';

export type AcademicCourseStatus = 'ACTIVE' | 'INACTIVE' | 'ARCHIVED';
export type AcademicPublicationStatus = 'DRAFT' | 'PENDING' | 'APPROVED' | 'REJECTED' | 'ARCHIVED';
export type AcademicDegreeLevel = 'UG' | 'PG' | 'DIPLOMA' | 'CERTIFICATE' | 'OTHER';
export type SubjectClassification =
  | 'THEORY'
  | 'PRACTICAL'
  | 'THEORY_AND_PRACTICAL'
  | 'PROJECT'
  | 'INTERNSHIP'
  | 'ELECTIVE'
  | 'LANGUAGE'
  | 'UNSPECIFIED';

export interface AcademicSourceInfo {
  sourceTitle: string;
  officialUrl: string | null;
  retrievalDate: string | null;
  syllabusScheme?: string | null;
  academicYear?: string | null;
  notes?: string | null;
}

export interface AcademicCourse {
  id: string;
  collegeId: typeof COLLEGE_ID;
  code: string;
  name: string;
  degreeLevel: AcademicDegreeLevel;
  durationYears: number | null;
  expectedSemesters: number | null;
  description: string;
  universityAffiliation: string;
  status: AcademicCourseStatus;
  verificationStatus: AcademicVerificationStatus;
  sourceInfo: AcademicSourceInfo | null;
  createdAt: string;
  updatedAt: string;
}

export interface AcademicSemester {
  id: string;
  collegeId: typeof COLLEGE_ID;
  courseId: string;
  semesterNumber: number;
  name: string;
  academicYear: string;
  syllabusScheme: string;
  publicationStatus: AcademicPublicationStatus;
  currentSyllabusVersionId?: string | null;
  verificationStatus: AcademicVerificationStatus;
  sourceInfo: AcademicSourceInfo | null;
  rejectionReason: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SubjectUnit {
  unitNumber: number;
  title: string;
  description?: string | null;
  chapters: string[];
  hours?: number | null;
  sourcePages?: number[];
}

export interface AcademicSubject {
  id: string;
  collegeId: typeof COLLEGE_ID;
  courseId: string;
  semesterId: string;
  name: string;
  code: string | null;
  description: string;
  credits: number | null;
  classification: SubjectClassification;
  units: SubjectUnit[];
  category?: string | null;
  lectureHours?: number | null;
  practicalHours?: number | null;
  tutorialHours?: number | null;
  objectives?: string[];
  outcomes?: string[];
  practicals?: string[];
  assignments?: string[];
  assessment?: string[];
  textbooks?: string[];
  references?: string[];
  sourcePages?: number[];
  syllabusVersionId?: string | null;
  syllabusDocumentId: string | null;
  publicationStatus: AcademicPublicationStatus;
  verificationStatus: AcademicVerificationStatus;
  sourceInfo: AcademicSourceInfo | null;
  rejectionReason: string | null;
  createdAt: string;
  updatedAt: string;
}

export type AcademicSubmissionType =
  | 'CREATE_COURSE'
  | 'UPDATE_COURSE'
  | 'CREATE_SEMESTER'
  | 'UPDATE_SEMESTER'
  | 'CREATE_SUBJECT'
  | 'UPDATE_SUBJECT';

export interface AcademicSubmission {
  id: string;
  submissionType: AcademicSubmissionType;
  targetId: string | null;
  courseId: string | null;
  semesterId: string | null;
  summaryTitle: string;
  proposedData: Record<string, unknown>;
  sourceInfo: AcademicSourceInfo | null;
  verificationStatus: AcademicVerificationStatus;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  submittedBy: string;
  submittedByName: string;
  reviewedBy: string | null;
  reviewedAt: string | null;
  rejectionReason: string | null;
  appliedEntityId: string | null;
  createdAt: string;
  updatedAt: string;
}

export type ResearchContentCategory =
  | 'COURSE_SYLLABUS'
  | 'SUBJECTS_UNITS'
  | 'COLLEGE_PROFILE_DEPARTMENTS'
  | 'FACULTY_STAFF'
  | 'FACILITIES_CAMPUS'
  | 'CALENDAR_NOTICES_EVENTS'
  | 'OFFICIAL_SOURCES';

export type ResearchReviewStatus =
  | 'PENDING_REVIEW'
  | 'APPROVED'
  | 'REJECTED'
  | 'CORRECTION_REQUESTED';

export interface ResearchSnapshot {
  sourceTitle: string;
  officialUrl: string | null;
  httpStatus: number | null;
  etag: string | null;
  lastModified: string | null;
  contentHash: string | null;
  pageTitle: string | null;
  excerpt: string | null;
  discoveredPdfUrls: string[];
  capturedAt: string;
}

export interface AcademicResearchSource {
  id: string;
  courseCode: string;
  semesterRange: string;
  syllabusScheme: string;
  academicYear: string;
  sourceTitle: string;
  officialUrl: string | null;
  retrievalDate: string;
  verificationStatus: AcademicVerificationStatus;
  reviewStatus: ResearchReviewStatus;
  notes: string;
  submittedBy: string;
  reviewedBy: string | null;
  reviewedAt: string | null;
  rejectionReason: string | null;
  contentCategory?: ResearchContentCategory;
  monitoringEnabled?: boolean;
  lastCheckedAt?: string | null;
  lastSuccessAt?: string | null;
  lastChangeDetectedAt?: string | null;
  lastHttpStatus?: number | null;
  lastEtag?: string | null;
  lastModified?: string | null;
  lastContentHash?: string | null;
  lastError?: string | null;
  lastSnapshotTitle?: string | null;
  lastSnapshotExcerpt?: string | null;
  discoveredPdfUrls?: string[];
  currentCandidateVersion?: number;
}

export interface ResearchCandidate {
  id: string;
  sourceId: string;
  versionNumber: number;
  contentCategory: ResearchContentCategory;
  sourceTitle: string;
  officialUrl: string | null;
  retrievalDate: string;
  courseCode: string;
  academicYear: string;
  syllabusScheme: string;
  changeSummary: string;
  previousSnapshot: ResearchSnapshot | null;
  newSnapshot: ResearchSnapshot;
  verificationStatus: AcademicVerificationStatus;
  reviewStatus: ResearchReviewStatus;
  reviewedBy: string | null;
  reviewedAt: string | null;
  reviewReason: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface MonitorJobRun {
  id: string;
  triggerType: 'SCHEDULED_WEEKLY' | 'MANUAL_RUN_NOW' | 'MANUAL_RETRY';
  targetSourceId: string | null;
  status: 'RUNNING' | 'COMPLETED' | 'COMPLETED_WITH_ERRORS' | 'FAILED';
  startedAt: string;
  endedAt: string | null;
  sourcesChecked: number;
  unchangedCount: number;
  changedCount: number;
  failedCount: number;
  errors: Array<{ sourceId: string; url: string | null; code: string; message: string }>;
  triggeredBy: string;
}

export interface ResearchNotification {
  id: string;
  type: 'SOURCE_CHANGED' | 'NEW_PDF_DISCOVERED' | 'MONITOR_FAILED';
  sourceId: string;
  candidateId: string | null;
  jobId: string | null;
  title: string;
  message: string;
  createdAt: string;
  readAt: string | null;
  readBy: string | null;
}

export interface ResearchSchedulerStatus {
  schedulerType: 'in-process-node-timer-with-db-lock';
  scheduleExpression: string;
  timezone: string;
  intervalMs: number;
  activeInCurrentProcess: boolean;
  externalSchedulerConfigured: boolean;
  nextRunAt: string | null;
  lastRunAt: string | null;
  runningJobId: string | null;
  limitationNotice: string;
}

export interface StudentAcademicProfile {
  registeredCourseId: string | null;
  registeredSemesterId: string | null;
  registeredAcademicYear: string | null;
  course: AcademicCourse | null;
  semester: AcademicSemester | null;
}
