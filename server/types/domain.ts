import type { SyllabusExtractionDraft, SyllabusSemesterDraft } from '../academics/syllabusSchema';

export const COLLEGE_ID = 'kle-bca-gokak' as const;

export type UserRole = 'STUDENT' | 'TEACHER' | 'ADMIN';
export type AccountStatus = 'ACTIVE' | 'DEACTIVATED';

export type ErrorCode =
  | 'VALIDATION_ERROR'
  | 'AUTH_REQUIRED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'RATE_LIMITED'
  | 'AI_UNAVAILABLE'
  | 'NO_VERIFIED_SOURCE'
  | 'INVALID_AI_OUTPUT'
  | 'FILE_NOT_ALLOWED'
  | 'FILE_SCAN_FAILED'
  | 'QUOTA_EXCEEDED'
  | 'RESET_TOKEN_INVALID'
  | 'SERVER_ERROR';

export interface StudentRosterRecord {
  id: string; // exact original Registration Number from the official roster
  collegeId: typeof COLLEGE_ID;
  fullName: string;
  courseId: string; // Academic Hub course ID, assigned by Admin
  semesterId?: string | null;
  semesterNumber?: number | null;
  email?: string | null; // informational roster email; not used for student OTP
  academicYear?: string | null;
  isEligible: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface UserEntity {
  id: string;
  collegeId: typeof COLLEGE_ID;
  name: string;
  email: string; // normalized lowercase
  passwordHash: string;
  role: UserRole;
  accountStatus: AccountStatus;
  tokenVersion: number;
  createdAt: string;
  updatedAt: string;
  lastLoginAt: string | null;
  // Optional student academic registration (strictly separate from browsing filters)
  collegeStudentId?: string | null;
  registeredCourseId?: string | null;
  registeredSemesterId?: string | null;
  registeredAcademicYear?: string | null;
  /** Academic Hub course IDs assigned by Admin to teachers. */
  assignedCourseIds?: string[];
  // CG-ADMIN-1: Admin security, passcode hash/fingerprint, and lockout fields (never exposed publicly)
  emailVerifiedAt?: string | null;
  adminPasscodeHash?: string | null;
  adminPasscodeFingerprint?: string | null; // HMAC-SHA256 for uniqueness enforcement (never plaintext)
  adminPasscodeSetAt?: string | null;
  adminPasscodeRevealedAt?: string | null;
  adminFailedAttempts?: number;
  adminLockedUntil?: string | null;
}

export type PublicUser = Omit<
  UserEntity,
  | 'passwordHash'
  | 'collegeStudentId'
  | 'tokenVersion'
  | 'adminPasscodeHash'
  | 'adminPasscodeFingerprint'
  | 'adminFailedAttempts'
  | 'adminLockedUntil'
>;

export interface ConversationEntity {
  id: string;
  collegeId: typeof COLLEGE_ID;
  userId: string;
  title: string;
  createdAt: string;
  updatedAt: string;
}

export interface CitationRef {
  sourceId: string;
  documentTitle: string;
  version?: string;
  pageNumber?: number;
  sectionTitle?: string;
  excerpt?: string;
  previewUrl?: string;
}

export interface MessageEntity {
  id: string;
  collegeId: typeof COLLEGE_ID;
  conversationId: string;
  userId: string;
  role: 'user' | 'assistant';
  content: string;
  citations: CitationRef[];
  createdAt: string;
}

export interface StudySessionData {
  id: string;
  subject: string;
  topic: string;
  start: string; // HH:mm
  end: string; // HH:mm
  activity: string;
  goal: string;
  isBreak?: boolean;
}

export interface StudyDayData {
  day:
    | 'Monday'
    | 'Tuesday'
    | 'Wednesday'
    | 'Thursday'
    | 'Friday'
    | 'Saturday'
    | 'Sunday';
  dailyGoal: string;
  sessions: StudySessionData[];
}

export interface StudyPlanEntity {
  id: string;
  collegeId: typeof COLLEGE_ID;
  userId: string;
  title: string;
  days: StudyDayData[];
  createdAt: string;
  updatedAt: string;
}

export interface PersonalNoteEntity {
  id: string;
  collegeId: typeof COLLEGE_ID;
  userId: string;
  title: string;
  subject: string;
  content: string;
  tags: string[];
  createdAt: string;
  updatedAt: string;
}

export type EventStatus =
  | 'DRAFT'
  | 'PENDING_APPROVAL'
  | 'APPROVED'
  | 'REJECTED'
  | 'CANCELLED'
  | 'ARCHIVED';

export interface EventEntity {
  id: string;
  collegeId: typeof COLLEGE_ID;
  title: string;
  description: string;
  startDate: string;
  endDate: string;
  startTime: string;
  endTime: string;
  venue: string;
  organizer: string;
  status: EventStatus;
  submittedAt?: string | null;
  reviewedBy?: string | null;
  reviewedAt?: string | null;
  rejectionReason?: string | null;
  publishedAt?: string | null;
  department?: string | null;
  targetAudience?: string | null;
  createdBy: string;
  updatedBy: string;
  createdAt: string;
  updatedAt: string;
}

export type KnowledgeCategory =
  | 'College Profile'
  | 'Courses and Departments'
  | 'Faculty Information'
  | 'Admissions and Eligibility'
  | 'Academic Information and Syllabus'
  | 'Examination and Results'
  | 'Fees and Scholarships'
  | 'College Handbook and Policies'
  | 'Hostel and Accommodation'
  | 'Library and Laboratories'
  | 'Canteen and Facilities'
  | 'Sports and Extracurricular Activities'
  | 'Transport'
  | 'Campus Events'
  | 'Notices and Announcements'
  | 'Placements and Career Information'
  | 'Other College Information';

export type DocumentSourceType = 'PDF' | 'MANUAL';

export type DocumentApprovalStatus = 'PENDING' | 'APPROVED' | 'REJECTED';

export type DocumentScanStatus =
  | 'PENDING_SCAN'
  | 'SCANNING'
  | 'CLEAN'
  | 'INFECTED'
  | 'BLOCKED'
  | 'SCAN_FAILED'
  | 'NOT_SCANNED_PREVIEW';

export type DocumentProcessingState =
  | 'NOT_INDEXED'
  | 'PENDING_SCAN'
  | 'SCANNING'
  | 'PENDING_APPROVAL'
  | 'INDEXING'
  | 'INDEXED'
  | 'INDEXING_FAILED'
  | 'SUPERSEDED'
  | 'RETIRED'
  | 'BLOCKED';

export type ChunkIndexingState = 'PENDING_ACTIVATE' | 'INDEXED' | 'SUPERSEDED' | 'RETIRED';

export interface DocumentVersionEntity {
  versionId: string;
  versionNumber: number;
  fileName: string;
  mimeType: string;
  fileSizeBytes: number;
  checksumSha256: string | null;
  storageKey: string; // private GCS object key only — never a public URL
  submittedBy: string;
  approvalStatus: DocumentApprovalStatus;
  scanStatus: DocumentScanStatus;
  processingState?: DocumentProcessingState;
  scanEngine?: string | null;
  scannedAt?: string | null;
  secondScannedAt?: string | null;
  embeddingModel?: string | null;
  embeddingDimensions?: number | null;
  pageCount?: number | null;
  chunkCount?: number | null;
  lastErrorCode?: string | null;
  retentionExpiresAt?: string | null; // 3 academic years policy for older/rejected/retired versions
  reviewedBy: string | null;
  reviewedAt: string | null;
  rejectionReason: string | null;
  isCurrentApproved: boolean;
  // Manual entry source verification fields
  category?: KnowledgeCategory | null;
  sourceTitle?: string | null;
  sourceTypeRef?: string | null;
  sourceUrl?: string | null;
  pageOrSection?: string | null;
  verificationNotes?: string | null;
  verificationStatus?: AcademicVerificationStatus | null;
  createdAt: string;
}

export interface DocumentEntity {
  id: string;
  collegeId: typeof COLLEGE_ID;
  title: string;
  description: string;
  documentType: KnowledgeCategory | 'Handbook' | 'Syllabus' | 'Subject Material' | 'Exam Notice' | 'Calendar' | 'Announcement' | 'Other';
  /** Subject-linked study resources; present only for Subject Material documents. */
  semesterId?: string | null;
  subjectId?: string | null;
  materialType?: 'NOTES' | 'PRACTICAL_MANUAL' | 'QUESTION_BANK' | 'ASSIGNMENT' | 'TEXTBOOK_REFERENCE' | 'SYLLABUS' | 'OTHER' | null;
  /** Academic Hub course ID; null/ALL means common college-wide information. */
  courseId?: string | null;
  sourceType?: DocumentSourceType;
  submittedBy: string;
  approvalStatus: DocumentApprovalStatus;
  processingState?: DocumentProcessingState;
  verificationStatus?: AcademicVerificationStatus | null;
  currentVersionId: string;
  retiredAt?: string | null;
  retiredBy?: string | null;
  lastErrorCode?: string | null;
  versions: DocumentVersionEntity[];
  createdAt: string;
  updatedAt: string;
}

export interface DocumentChunkEntity {
  id: string; // chk-<uuid>
  collegeId: typeof COLLEGE_ID;
  documentId: string;
  versionId: string;
  versionNumber: number;
  documentTitle: string;
  documentType: DocumentEntity['documentType'];
  /** Copied from the parent document during indexing; ALL means college-wide. */
  courseId?: string | null;
  sourceType: DocumentSourceType;
  pageNumber: number | null;
  sectionTitle: string | null;
  chunkIndex: number;
  text: string;
  embedding: number[];
  embeddingModel: string;
  embeddingDimensions: number;
  isCurrentApproved: boolean;
  indexingState: ChunkIndexingState;
  createdAt: string;
  updatedAt: string;
}

export type PublicDocumentChunk = Omit<DocumentChunkEntity, 'embedding'>;

export type PublicDocumentVersion = Omit<DocumentVersionEntity, 'storageKey'>;
export type PublicDocument = Omit<DocumentEntity, 'versions'> & {
  versions: PublicDocumentVersion[];
};

export interface RevokedTokenEntity {
  jti: string;
  userId: string;
  revokedAt: string;
  expiresAt: string;
}

export interface AuditLogEntity {
  id: string;
  actorUserId: string;
  actorRole: UserRole | 'SYSTEM';
  action: string;
  targetType: 'USER' | 'DOCUMENT' | 'EVENT' | 'LIMITS' | 'MODEL' | 'SECURITY' | 'SESSION' | 'ACADEMIC';
  targetId: string | null;
  summary: string;
  requestId: string | null;
  timestamp: string;
}

export interface UsageLimitsEntity {
  chatDailyLimit: number;
  plannerDailyLimit: number;
  notesAiDailyLimit: number;
  resetTimezone: string;
}

export interface UsageCounterEntity {
  userId: string;
  feature: 'chat' | 'planner' | 'notes';
  period: string; // YYYY-MM-DD
  count: number;
  updatedAt: string;
}

export interface ModelConfigEntity {
  chatModel: string;
  plannerModel: string;
  notesModel: string;
  embeddingModel: string;
}

export interface PasswordResetTokenEntity {
  tokenHash: string;
  userId: string;
  expiresAt: string;
  usedAt: string | null;
  createdAt: string;
}

export type AdminSetupTokenPurpose =
  | 'INITIAL_BOOTSTRAP'
  | 'ADMIN_INVITE'
  | 'PASSCODE_RESET'
  | 'GMAIL_BOOTSTRAP_CONNECT'
  | 'STUDENT_EMAIL_VERIFY';

export interface AdminSetupTokenEntity {
  tokenHash: string; // SHA-256 of opaque token; raw token is never persisted
  purpose: AdminSetupTokenPurpose;
  email: string; // normalized lowercase
  userId: string | null; // null for ADMIN_INVITE / INITIAL_BOOTSTRAP until account exists
  invitedBy: string | null;
  createdAt: string;
  expiresAt: string;
  verifiedAt: string | null;
  usedAt: string | null;
  failedAttempts?: number;
  resendCount?: number;
  lastSentAt?: string | null;
}

export interface EncryptedTokenBlobEntity {
  algorithm: 'aes-256-gcm';
  keyVersion: number;
  iv: string;
  authTag: string;
  ciphertext: string;
}

export interface GoogleOAuthCredentialEntity {
  id: 'gmail-primary';
  collegeId: typeof COLLEGE_ID;
  provider: 'google';
  senderEmail: string;
  scopes: string[];
  encryptedRefreshToken: EncryptedTokenBlobEntity;
  encryptedAccessToken: EncryptedTokenBlobEntity | null;
  accessTokenExpiresAt: string | null;
  connectedByUserId: string;
  connectedVia: 'ADMIN_SESSION' | 'BOOTSTRAP_OPERATOR';
  connectedAt: string;
  lastRefreshedAt: string | null;
  lastUsedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ExportJobEntity {
  jobId: string;
  userId: string;
  format: 'json' | 'pdf';
  status: 'READY' | 'NOT_SUPPORTED_IN_STAGE4';
  payload?: unknown;
  expiresAt: string;
  createdAt: string;
}

export interface DeletionRequestEntity {
  id: string;
  userId: string;
  status: 'REQUESTED';
  createdAt: string;
}

// ===== Academic Hub Foundation Entities =====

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
  retrievalDate: string | null; // YYYY-MM-DD
  syllabusScheme?: string | null;
  academicYear?: string | null;
  notes?: string | null;
}

export type SyllabusVersionStatus = 'PENDING_REVIEW' | 'PUBLISHED' | 'ARCHIVED' | 'NEEDS_CORRECTION';

export interface SyllabusVersionEntity {
  id: string;
  collegeId: typeof COLLEGE_ID;
  documentId: string;
  documentVersionId: string;
  courseId: string;
  semesterNumber: number;
  versionNumber: number;
  status: SyllabusVersionStatus;
  correctionReason?: string | null;
  sourceLanguage: SyllabusExtractionDraft['sourceLanguage'];
  semester: SyllabusSemesterDraft;
  createdBy: string;
  createdAt: string;
  publishedBy: string | null;
  publishedAt: string | null;
  archivedAt: string | null;
}

export interface AcademicCourseEntity {
  id: string;
  collegeId: typeof COLLEGE_ID;
  code: string; // e.g., BCA, BBA, BCOM, BA
  codeNormalized: string; // uppercase trimmed unique key
  name: string;
  degreeLevel: AcademicDegreeLevel;
  durationYears: number | null; // never assumed if unverified
  expectedSemesters: number | null; // never assumed if unverified
  description: string;
  universityAffiliation: string;
  status: AcademicCourseStatus;
  verificationStatus: AcademicVerificationStatus;
  sourceInfo: AcademicSourceInfo | null;
  createdBy: string;
  updatedBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface AcademicSemesterEntity {
  id: string;
  collegeId: typeof COLLEGE_ID;
  courseId: string;
  semesterNumber: number;
  name: string;
  academicYear: string; // e.g., 2024-25
  syllabusScheme: string; // e.g., RCU-SEP-UG-2024
  publicationStatus: AcademicPublicationStatus;
  /** Points students to the currently published syllabus-version snapshot. */
  currentSyllabusVersionId?: string | null;
  verificationStatus: AcademicVerificationStatus;
  sourceInfo: AcademicSourceInfo | null;
  submittedBy: string;
  reviewedBy: string | null;
  reviewedAt: string | null;
  rejectionReason: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SubjectUnitEntity {
  unitNumber: number;
  title: string;
  description?: string | null;
  chapters: string[];
  hours?: number | null;
  sourcePages?: number[];
}

export interface AcademicSubjectEntity {
  id: string;
  collegeId: typeof COLLEGE_ID;
  courseId: string;
  semesterId: string;
  name: string;
  nameNormalized: string;
  code: string | null; // never invented
  codeNormalized: string | null;
  description: string;
  credits: number | null; // never invented
  classification: SubjectClassification;
  units: SubjectUnitEntity[];
  // Full official syllabus details retained from the source PDF when present.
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
  /** Version key keeps old and replacement subject rows separate until the current pointer switches. */
  syllabusVersionId?: string | null;
  syllabusDocumentId: string | null; // optional ref to official DocumentEntity
  publicationStatus: AcademicPublicationStatus;
  verificationStatus: AcademicVerificationStatus;
  sourceInfo: AcademicSourceInfo | null;
  submittedBy: string;
  reviewedBy: string | null;
  reviewedAt: string | null;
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

export type AcademicSubmissionStatus = 'PENDING' | 'APPROVED' | 'REJECTED';

export interface AcademicSubmissionEntity {
  id: string;
  collegeId: typeof COLLEGE_ID;
  submissionType: AcademicSubmissionType;
  targetId: string | null; // required for UPDATE_*
  courseId: string | null;
  semesterId: string | null;
  summaryTitle: string;
  proposedData: Record<string, unknown>;
  sourceInfo: AcademicSourceInfo | null;
  verificationStatus: AcademicVerificationStatus;
  status: AcademicSubmissionStatus;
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

export interface AcademicResearchSourceEntity {
  id: string;
  collegeId: typeof COLLEGE_ID;
  courseCode: string; // e.g., BCA, BBA, BCOM, BA, ALL
  semesterRange: string; // e.g., Semesters 1-6, All UG Semesters
  syllabusScheme: string;
  academicYear: string;
  sourceTitle: string;
  officialUrl: string | null;
  retrievalDate: string; // YYYY-MM-DD
  verificationStatus: AcademicVerificationStatus;
  reviewStatus: ResearchReviewStatus;
  notes: string;
  submittedBy: string;
  reviewedBy: string | null;
  reviewedAt: string | null;
  rejectionReason: string | null;
  createdAt: string;
  updatedAt: string;
  // CG-ACADEMIC-3 Research Center & Monitoring extensions (optional for backward compatibility)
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

export interface ResearchCandidateEntity {
  id: string;
  collegeId: typeof COLLEGE_ID;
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

export type MonitorTriggerType = 'SCHEDULED_WEEKLY' | 'MANUAL_RUN_NOW' | 'MANUAL_RETRY';
export type MonitorJobStatus = 'RUNNING' | 'COMPLETED' | 'COMPLETED_WITH_ERRORS' | 'FAILED';

export interface MonitorJobErrorItem {
  sourceId: string;
  url: string | null;
  code: string;
  message: string;
}

export interface MonitorJobRunEntity {
  id: string;
  collegeId: typeof COLLEGE_ID;
  triggerType: MonitorTriggerType;
  targetSourceId: string | null;
  status: MonitorJobStatus;
  startedAt: string;
  endedAt: string | null;
  sourcesChecked: number;
  unchangedCount: number;
  changedCount: number;
  failedCount: number;
  errors: MonitorJobErrorItem[];
  triggeredBy: string;
}

export type ResearchNotificationType = 'SOURCE_CHANGED' | 'NEW_PDF_DISCOVERED' | 'MONITOR_FAILED';

export interface ResearchNotificationEntity {
  id: string;
  collegeId: typeof COLLEGE_ID;
  type: ResearchNotificationType;
  sourceId: string;
  candidateId: string | null;
  jobId: string | null;
  title: string;
  message: string;
  createdAt: string;
  readAt: string | null;
  readBy: string | null;
}

export interface ResearchSchedulerState {
  lastScheduledRunAt: string | null;
  nextScheduledRunAt: string | null;
  updatedAt: string;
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
