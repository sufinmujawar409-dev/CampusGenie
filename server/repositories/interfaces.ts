import {
  AcademicCourseEntity,
  AcademicCourseStatus,
  AcademicPublicationStatus,
  AcademicResearchSourceEntity,
  AcademicSemesterEntity,
  AcademicSubjectEntity,
  AcademicSubmissionEntity,
  AcademicSubmissionStatus,
  AdminSetupTokenEntity,
  AuditLogEntity,
  ConversationEntity,
  DeletionRequestEntity,
  DocumentApprovalStatus,
  DocumentChunkEntity,
  DocumentEntity,
  DocumentProcessingState,
  DocumentScanStatus,
  DocumentVersionEntity,
  EventEntity,
  ExportJobEntity,
  GoogleOAuthCredentialEntity,
  MessageEntity,
  ModelConfigEntity,
  MonitorJobRunEntity,
  PasswordResetTokenEntity,
  PersonalNoteEntity,
  ResearchCandidateEntity,
  ResearchContentCategory,
  ResearchNotificationEntity,
  ResearchReviewStatus,
  ResearchSchedulerState,
  StudyPlanEntity,
  UsageCounterEntity,
  UsageLimitsEntity,
  UserEntity,
  StudentRosterRecord,
  SyllabusVersionEntity,
} from '../types/domain';

export type StorageKind = 'temporary-in-memory' | 'mongodb-atlas';

export class DuplicateResourceError extends Error {
  constructor(message = 'Resource already exists.') {
    super(message);
    this.name = 'DuplicateResourceError';
  }
}

/**
 * Async storage contract supporting both MemoryRepository (offline tests/dev)
 * and MongoRepository (MongoDB Atlas persistence).
 */
export interface CampusGenieRepository {
  readonly storageKind: StorageKind;

  // Connectivity & lifecycle
  ping(): Promise<boolean>;
  close(): Promise<void>;

  // Users
  findUserById(id: string): Promise<UserEntity | null>;
  findUserByEmail(email: string): Promise<UserEntity | null>;
  findAdminByPasscodeFingerprint(fingerprint: string): Promise<UserEntity | null>;
  listUsers(): Promise<UserEntity[]>;
  countAdmins(): Promise<number>;
  createUser(user: UserEntity): Promise<UserEntity>;
  updateUser(
    id: string,
    patch: Partial<UserEntity>,
    options?: { incrementTokenVersion?: boolean },
  ): Promise<UserEntity | null>;

  // Admin-managed student eligibility roster
  listStudentRoster(): Promise<StudentRosterRecord[]>;
  findStudentRosterRecord(collegeStudentId: string): Promise<StudentRosterRecord | null>;
  saveStudentRosterRecords(records: StudentRosterRecord[]): Promise<number>;

  // Atomic one-time Admin bootstrap lock
  hasAdminBootstrapLock(): Promise<boolean>;
  isAdminBootstrapPermanentlyDisabled(): Promise<boolean>;
  claimAdminBootstrapLock(claimedByUserId: string): Promise<boolean>;
  permanentlySealAdminBootstrap(claimedByUserId: string, sealedAt: string): Promise<void>;
  releaseAdminBootstrapLock(claimedByUserId: string): Promise<void>;

  // Admin setup / email-verification / invite / passcode-reset tokens (atomic single-use)
  saveAdminSetupToken(record: AdminSetupTokenEntity): Promise<void>;
  findAdminSetupTokenByHash(hash: string): Promise<AdminSetupTokenEntity | null>;
  findLatestStudentEmailOtp(email: string): Promise<AdminSetupTokenEntity | null>;
  claimStudentEmailOtpResend(hash: string, now: string, cooldownMs: number, maxResends: number): Promise<boolean>;
  rollbackStudentEmailOtpResend(hash: string, claimedAt: string, previousLastSentAt: string, previousResendCount: number): Promise<boolean>;
  incrementStudentEmailOtpAttempts(hash: string, maxAttempts: number): Promise<number | null>;
  markAdminSetupTokenVerified(hash: string, verifiedAt: string): Promise<AdminSetupTokenEntity | null>;
  consumeAdminSetupToken(
    hash: string,
    usedAt: string,
    expectedPurpose?: AdminSetupTokenEntity['purpose'],
  ): Promise<AdminSetupTokenEntity | null>;

  // Token revocation (persistent TTL collection in MongoDB)
  revokeJti(jti: string, userId: string, expiresAt: string): Promise<void>;
  isJtiRevoked(jti: string): Promise<boolean>;

  // Password reset tokens (atomic single-use consumption)
  saveResetToken(record: PasswordResetTokenEntity): Promise<void>;
  findResetTokenByHash(hash: string): Promise<PasswordResetTokenEntity | null>;
  consumeResetToken(hash: string, usedAt: string): Promise<PasswordResetTokenEntity | null>;

  // Conversations & messages (owner-scoped)
  listConversationsByUser(userId: string): Promise<ConversationEntity[]>;
  findConversationByIdForUser(id: string, userId: string): Promise<ConversationEntity | null>;
  createConversation(conv: ConversationEntity): Promise<ConversationEntity>;
  updateConversationForUser(
    id: string,
    userId: string,
    patch: Partial<Pick<ConversationEntity, 'title' | 'updatedAt'>>,
  ): Promise<ConversationEntity | null>;
  deleteConversationForUser(id: string, userId: string): Promise<boolean>;
  deleteAllConversationsForUser(userId: string): Promise<number>;

  listMessagesForConversation(conversationId: string, userId: string): Promise<MessageEntity[]>;
  createMessage(msg: MessageEntity): Promise<MessageEntity>;
  deleteMessageForUser(conversationId: string, messageId: string, userId: string): Promise<boolean>;

  // Study plans (owner-scoped)
  listStudyPlansByUser(userId: string): Promise<StudyPlanEntity[]>;
  findStudyPlanByIdForUser(id: string, userId: string): Promise<StudyPlanEntity | null>;
  createStudyPlan(plan: StudyPlanEntity): Promise<StudyPlanEntity>;
  updateStudyPlanForUser(
    id: string,
    userId: string,
    patch: Partial<Pick<StudyPlanEntity, 'title' | 'days' | 'updatedAt'>>,
  ): Promise<StudyPlanEntity | null>;
  deleteStudyPlanForUser(id: string, userId: string): Promise<boolean>;

  // Personal notes (strictly owner-scoped — excluded from official RAG & Admin)
  listNotesByUser(userId: string, query?: string): Promise<PersonalNoteEntity[]>;
  findNoteByIdForUser(id: string, userId: string): Promise<PersonalNoteEntity | null>;
  createNote(note: PersonalNoteEntity): Promise<PersonalNoteEntity>;
  updateNoteForUser(
    id: string,
    userId: string,
    patch: Partial<Pick<PersonalNoteEntity, 'title' | 'subject' | 'content' | 'tags' | 'updatedAt'>>,
  ): Promise<PersonalNoteEntity | null>;
  deleteNoteForUser(id: string, userId: string): Promise<boolean>;

  // Events
  listApprovedEvents(): Promise<EventEntity[]>;
  listAllEvents(): Promise<EventEntity[]>;
  findEventById(id: string): Promise<EventEntity | null>;
  createEvent(event: EventEntity): Promise<EventEntity>;
  updateEvent(id: string, patch: Partial<EventEntity>): Promise<EventEntity | null>;
  deleteEvent(id: string): Promise<boolean>;

  // Official documents (split into documents + documentVersions collections in MongoDB)
  listDocuments(): Promise<DocumentEntity[]>;
  listDocumentsBySubmitter(userId: string): Promise<DocumentEntity[]>;
  listPendingDocuments(): Promise<DocumentEntity[]>;
  findDocumentById(id: string): Promise<DocumentEntity | null>;
  updateDocumentCourseScope(documentId: string, courseId: string, updatedAt: string): Promise<DocumentEntity | null>;
  findActiveDocumentByChecksum(checksumSha256: string): Promise<DocumentEntity | null>;
  claimUploadChecksum(checksumSha256: string, lockToken: string, userId: string): Promise<boolean>;
  releaseUploadChecksum(checksumSha256: string, lockToken: string): Promise<void>;
  createDocument(doc: DocumentEntity): Promise<DocumentEntity>;
  reviewDocumentCurrentVersion(
    documentId: string,
    params: {
      approvalStatus: DocumentApprovalStatus;
      reviewedBy: string;
      reviewedAt: string;
      rejectionReason: string | null;
      isCurrentApproved: boolean;
    },
  ): Promise<DocumentEntity | null>;
  restoreDocumentVersion(
    documentId: string,
    newVersion: DocumentVersionEntity,
    updatedAt: string,
  ): Promise<DocumentEntity | null>;
  claimDocumentApproval(
    documentId: string,
    versionId: string,
    lockToken: string,
    lockedAt: string,
  ): Promise<DocumentEntity | null>;
  finalizeDocumentApproval(
    documentId: string,
    versionId: string,
    lockToken: string,
    params: {
      reviewedBy: string;
      reviewedAt: string;
      promotedStorageKey: string;
      secondScannedAt: string | null;
      scanEngine: string;
    },
  ): Promise<DocumentEntity | null>;
  releaseDocumentApprovalClaim(
    documentId: string,
    versionId: string,
    lockToken: string,
  ): Promise<void>;
  updateDocumentProcessingState(
    documentId: string,
    versionId: string,
    patch: {
      processingState?: DocumentProcessingState;
      scanStatus?: DocumentScanStatus;
      scanEngine?: string | null;
      scannedAt?: string | null;
      secondScannedAt?: string | null;
      embeddingModel?: string | null;
      embeddingDimensions?: number | null;
      pageCount?: number | null;
      chunkCount?: number | null;
      lastErrorCode?: string | null;
      retentionExpiresAt?: string | null;
      updatedAt: string;
    },
  ): Promise<DocumentEntity | null>;

  // Official document chunks (strictly isolated from studentNotes; Vector Search index deferred)
  stageDocumentChunks(chunks: DocumentChunkEntity[]): Promise<number>;
  activateDocumentVersionChunks(params: {
    documentId: string;
    versionId: string;
    activatedAt: string;
  }): Promise<number>;
  deactivateDocumentChunks(params: {
    documentId: string;
    versionId?: string;
    state: 'SUPERSEDED' | 'RETIRED';
    updatedAt: string;
  }): Promise<number>;
  deleteStagedChunksForVersion(documentId: string, versionId: string): Promise<number>;
  listApprovedChunksByDocument(
    documentId: string,
    versionId: string,
  ): Promise<DocumentChunkEntity[]>;
  listAllApprovedIndexedChunks(options?: {
    documentTypes?: Array<DocumentEntity['documentType']>;
  }): Promise<DocumentChunkEntity[]>;
  searchApprovedChunksByVector(params: {
    queryVector: number[];
    topK: number;
    minSimilarity: number;
    documentTypes?: Array<DocumentEntity['documentType']>;
    courseIds?: string[];
  }): Promise<{
    results: Array<{ chunk: DocumentChunkEntity; score: number }>;
    engine: 'atlas-vector-search' | 'cosine-fallback';
  }>;
  findChunkById(chunkId: string): Promise<DocumentChunkEntity | null>;
  countChunksForVersion(documentId: string, versionId: string): Promise<number>;

  // Audit logs (no private content)
  addAuditLog(log: AuditLogEntity): Promise<AuditLogEntity>;
  listAuditLogs(filters?: { action?: string; actorRole?: string }): Promise<AuditLogEntity[]>;

  // Usage limits & atomic counters
  getUsageLimits(): Promise<UsageLimitsEntity>;
  updateUsageLimits(limits: UsageLimitsEntity): Promise<UsageLimitsEntity>;
  getUsageForUser(userId: string, period: string): Promise<UsageCounterEntity[]>;
  tryConsumeUsage(
    userId: string,
    feature: 'chat' | 'planner' | 'notes',
    period: string,
    limit: number,
  ): Promise<{ allowed: boolean; count: number }>;
  releaseUsage(
    userId: string,
    feature: 'chat' | 'planner' | 'notes',
    period: string,
  ): Promise<void>;

  // Allow-listed model configuration
  getModelConfig(): Promise<ModelConfigEntity>;
  updateModelConfig(config: ModelConfigEntity): Promise<ModelConfigEntity>;

  // Exports & deletion requests
  saveExportJob(job: ExportJobEntity): Promise<ExportJobEntity>;
  findExportJobForUser(jobId: string, userId: string): Promise<ExportJobEntity | null>;
  saveDeletionRequest(req: DeletionRequestEntity): Promise<DeletionRequestEntity>;

  // AI Syllabus Import — immutable semester-version history
  listSyllabusVersions(filters?: {
    courseId?: string;
    semesterNumber?: number;
    documentId?: string;
  }): Promise<SyllabusVersionEntity[]>;
  createSyllabusVersion(version: SyllabusVersionEntity): Promise<SyllabusVersionEntity>;
  updateSyllabusVersion(id: string, patch: Partial<SyllabusVersionEntity>): Promise<SyllabusVersionEntity | null>;

  // Academic Hub — Courses
  listAcademicCourses(filters?: { status?: AcademicCourseStatus }): Promise<AcademicCourseEntity[]>;
  findAcademicCourseById(id: string): Promise<AcademicCourseEntity | null>;
  createAcademicCourse(course: AcademicCourseEntity): Promise<AcademicCourseEntity>;
  updateAcademicCourse(
    id: string,
    patch: Partial<AcademicCourseEntity>,
  ): Promise<AcademicCourseEntity | null>;

  // Academic Hub — Semesters
  listAcademicSemestersByCourse(
    courseId: string,
    filters?: { publicationStatus?: AcademicPublicationStatus },
  ): Promise<AcademicSemesterEntity[]>;
  findAcademicSemesterById(id: string): Promise<AcademicSemesterEntity | null>;
  createAcademicSemester(semester: AcademicSemesterEntity): Promise<AcademicSemesterEntity>;
  updateAcademicSemester(
    id: string,
    patch: Partial<AcademicSemesterEntity>,
  ): Promise<AcademicSemesterEntity | null>;

  // Academic Hub — Subjects
  listAcademicSubjectsBySemester(
    courseId: string,
    semesterId: string,
    filters?: { publicationStatus?: AcademicPublicationStatus; syllabusVersionId?: string | null },
  ): Promise<AcademicSubjectEntity[]>;
  findAcademicSubjectById(id: string): Promise<AcademicSubjectEntity | null>;
  createAcademicSubject(subject: AcademicSubjectEntity): Promise<AcademicSubjectEntity>;
  updateAcademicSubject(
    id: string,
    patch: Partial<AcademicSubjectEntity>,
  ): Promise<AcademicSubjectEntity | null>;

  // Academic Hub — Teacher Submissions
  listAcademicSubmissions(filters?: {
    submittedBy?: string;
    status?: AcademicSubmissionStatus;
  }): Promise<AcademicSubmissionEntity[]>;
  findAcademicSubmissionById(id: string): Promise<AcademicSubmissionEntity | null>;
  createAcademicSubmission(submission: AcademicSubmissionEntity): Promise<AcademicSubmissionEntity>;
  updateAcademicSubmission(
    id: string,
    patch: Partial<AcademicSubmissionEntity>,
  ): Promise<AcademicSubmissionEntity | null>;

  // Academic Hub — Official Research Sources
  listAcademicResearchSources(filters?: {
    courseCode?: string;
    reviewStatus?: AcademicResearchSourceEntity['reviewStatus'];
    contentCategory?: ResearchContentCategory;
    monitoringEnabled?: boolean;
  }): Promise<AcademicResearchSourceEntity[]>;
  findAcademicResearchSourceById(id: string): Promise<AcademicResearchSourceEntity | null>;
  createAcademicResearchSource(
    source: AcademicResearchSourceEntity,
  ): Promise<AcademicResearchSourceEntity>;
  updateAcademicResearchSource(
    id: string,
    patch: Partial<AcademicResearchSourceEntity>,
  ): Promise<AcademicResearchSourceEntity | null>;

  // Research Center — Change Candidates & Version Diffs
  listResearchCandidates(filters?: {
    sourceId?: string;
    contentCategory?: ResearchContentCategory;
    reviewStatus?: ResearchReviewStatus;
  }): Promise<ResearchCandidateEntity[]>;
  findResearchCandidateById(id: string): Promise<ResearchCandidateEntity | null>;
  createResearchCandidate(candidate: ResearchCandidateEntity): Promise<ResearchCandidateEntity>;
  updateResearchCandidate(
    id: string,
    patch: Partial<ResearchCandidateEntity>,
  ): Promise<ResearchCandidateEntity | null>;

  // Research Center — Monitor Jobs & Atomic Lock
  listMonitorJobRuns(limit?: number): Promise<MonitorJobRunEntity[]>;
  findMonitorJobRunById(id: string): Promise<MonitorJobRunEntity | null>;
  createMonitorJobRun(job: MonitorJobRunEntity): Promise<MonitorJobRunEntity>;
  updateMonitorJobRun(
    id: string,
    patch: Partial<MonitorJobRunEntity>,
  ): Promise<MonitorJobRunEntity | null>;
  acquireMonitorLock(lockToken: string, jobId: string, ttlMs: number): Promise<boolean>;
  releaseMonitorLock(lockToken: string): Promise<void>;
  getActiveMonitorLock(): Promise<{ jobId: string; lockedAt: string; expiresAt: string } | null>;

  // Research Center — Scheduler State & Admin Notifications
  getResearchSchedulerState(): Promise<ResearchSchedulerState>;
  updateResearchSchedulerState(state: ResearchSchedulerState): Promise<ResearchSchedulerState>;
  listResearchNotifications(filters?: { unreadOnly?: boolean; limit?: number }): Promise<ResearchNotificationEntity[]>;
  createResearchNotification(notification: ResearchNotificationEntity): Promise<ResearchNotificationEntity>;
  markResearchNotificationRead(
    id: string,
    readBy: string,
    readAt: string,
  ): Promise<ResearchNotificationEntity | null>;

  // Google Gmail OAuth 2.0 encrypted-at-rest credentials & one-time bootstrap seal
  getGoogleOAuthCredential(): Promise<GoogleOAuthCredentialEntity | null>;
  saveGoogleOAuthCredential(cred: GoogleOAuthCredentialEntity): Promise<GoogleOAuthCredentialEntity>;
  deleteGoogleOAuthCredential(): Promise<boolean>;
  isGmailBootstrapCompleted(): Promise<boolean>;
  markGmailBootstrapCompleted(completedAt: string, connectedByUserId: string): Promise<void>;
}
