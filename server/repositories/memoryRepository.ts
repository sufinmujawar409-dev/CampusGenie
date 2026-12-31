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
  COLLEGE_ID,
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
import { CampusGenieRepository, DuplicateResourceError } from './interfaces';

/**
 * TEMPORARY / OFFLINE IN-MEMORY REPOSITORY.
 * Used when STORAGE_MODE=memory (offline automated tests and local preview).
 * Zero default accounts, zero hardcoded passwords, zero fabricated college data.
 */
export class MemoryRepository implements CampusGenieRepository {
  readonly storageKind = 'temporary-in-memory' as const;

  private users = new Map<string, UserEntity>();
  private studentRoster = new Map<string, StudentRosterRecord>();
  private adminBootstrapLockOwner: string | null = null;
  private adminBootstrapPermanentlyDisabled = false;
  private adminSetupTokens = new Map<string, AdminSetupTokenEntity>();
  private revokedTokens = new Map<string, { userId: string; expiresAtMs: number }>();
  private resetTokens = new Map<string, PasswordResetTokenEntity>();
  private conversations = new Map<string, ConversationEntity>();
  private messages = new Map<string, MessageEntity>();
  private studyPlans = new Map<string, StudyPlanEntity>();
  private notes = new Map<string, PersonalNoteEntity>();
  private events = new Map<string, EventEntity>();
  private documents = new Map<string, Omit<DocumentEntity, 'versions'>>();
  private documentVersions = new Map<string, DocumentVersionEntity & { documentId: string }>();
  private documentChunks = new Map<string, DocumentChunkEntity>();
  private auditLogs: AuditLogEntity[] = [];
  private usageCounters = new Map<string, UsageCounterEntity>();
  private exportJobs = new Map<string, ExportJobEntity>();
  private deletionRequests = new Map<string, DeletionRequestEntity>();
  private syllabusVersions = new Map<string, SyllabusVersionEntity>();
  private academicCourses = new Map<string, AcademicCourseEntity>();
  private academicSemesters = new Map<string, AcademicSemesterEntity>();
  private academicSubjects = new Map<string, AcademicSubjectEntity>();
  private academicSubmissions = new Map<string, AcademicSubmissionEntity>();
  private academicResearchSources = new Map<string, AcademicResearchSourceEntity>();
  private researchCandidates = new Map<string, ResearchCandidateEntity>();
  private monitorJobRuns = new Map<string, MonitorJobRunEntity>();
  private researchNotifications = new Map<string, ResearchNotificationEntity>();
  private monitorLock: { lockToken: string; jobId: string; lockedAtMs: number; expiresAtMs: number } | null = null;
  private schedulerState: ResearchSchedulerState = {
    lastScheduledRunAt: null,
    nextScheduledRunAt: null,
    updatedAt: new Date().toISOString(),
  };
  private approvalLocks = new Map<string, { lockToken: string; lockedAtMs: number }>();
  // In-memory lock is strictly for single-process tests/dev; MongoRepository uses atomic MongoDB unique _id locks.
  private uploadChecksumLocks = new Map<string, { lockToken: string; expiresAtMs: number }>();
  private googleOAuthCredential: GoogleOAuthCredentialEntity | null = null;
  private gmailBootstrapCompleted = false;

  private usageLimits: UsageLimitsEntity = {
    chatDailyLimit: 30,
    plannerDailyLimit: 5,
    notesAiDailyLimit: 15,
    resetTimezone: 'Asia/Kolkata',
  };

  private modelConfig: ModelConfigEntity = {
    chatModel: 'gemini-helium',
    plannerModel: 'gemini-helium',
    notesModel: 'gemini-helium',
    embeddingModel: 'gemini-embedding-2',
  };

  async ping(): Promise<boolean> {
    return true;
  }

  async close(): Promise<void> {
    // Nothing to close in memory.
  }

  // Users
  async findUserById(id: string): Promise<UserEntity | null> {
    const user = this.users.get(id);
    return user ? { ...user } : null;
  }

  async findUserByEmail(email: string): Promise<UserEntity | null> {
    const normalized = email.trim().toLowerCase();
    for (const user of this.users.values()) {
      if (user.email === normalized && user.collegeId === COLLEGE_ID) {
        return { ...user };
      }
    }
    return null;
  }

  async findAdminByPasscodeFingerprint(fingerprint: string): Promise<UserEntity | null> {
    for (const user of this.users.values()) {
      if (user.collegeId === COLLEGE_ID && user.adminPasscodeFingerprint === fingerprint) {
        return { ...user };
      }
    }
    return null;
  }

  async listUsers(): Promise<UserEntity[]> {
    return Array.from(this.users.values())
      .filter((u) => u.collegeId === COLLEGE_ID)
      .map((u) => ({ ...u }));
  }

  async countAdmins(): Promise<number> {
    let count = 0;
    for (const user of this.users.values()) {
      if (user.role === 'ADMIN' && user.collegeId === COLLEGE_ID) count++;
    }
    return count;
  }

  async createUser(user: UserEntity): Promise<UserEntity> {
    const normalizedEmail = user.email.trim().toLowerCase();
    for (const existing of this.users.values()) {
      if (existing.email === normalizedEmail && existing.collegeId === COLLEGE_ID) {
        throw new DuplicateResourceError('Duplicate email address.');
      }
      if (
        user.role === 'STUDENT' &&
        user.collegeStudentId &&
        existing.role === 'STUDENT' &&
        existing.collegeStudentId?.trim().toUpperCase() === user.collegeStudentId.trim().toUpperCase() &&
        existing.collegeId === COLLEGE_ID
      ) {
        throw new DuplicateResourceError('Duplicate college student ID.');
      }
      if (
        user.adminPasscodeFingerprint &&
        existing.adminPasscodeFingerprint === user.adminPasscodeFingerprint &&
        existing.collegeId === COLLEGE_ID
      ) {
        throw new DuplicateResourceError('Duplicate admin passcode fingerprint.');
      }
    }
    const saved: UserEntity = { ...user, email: normalizedEmail, collegeId: COLLEGE_ID };
    this.users.set(saved.id, saved);
    return { ...saved };
  }

  async updateUser(
    id: string,
    patch: Partial<UserEntity>,
    options?: { incrementTokenVersion?: boolean },
  ): Promise<UserEntity | null> {
    const existing = this.users.get(id);
    if (!existing || existing.collegeId !== COLLEGE_ID) return null;
    if (patch.adminPasscodeFingerprint) {
      for (const other of this.users.values()) {
        if (
          other.id !== id &&
          other.collegeId === COLLEGE_ID &&
          other.adminPasscodeFingerprint === patch.adminPasscodeFingerprint
        ) {
          throw new DuplicateResourceError('Duplicate admin passcode fingerprint.');
        }
      }
    }
    const updated: UserEntity = {
      ...existing,
      ...patch,
      id: existing.id,
      collegeId: COLLEGE_ID,
      tokenVersion: options?.incrementTokenVersion
        ? existing.tokenVersion + 1
        : (patch.tokenVersion ?? existing.tokenVersion),
    };
    this.users.set(id, updated);
    return { ...updated };
  }

  async listStudentRoster(): Promise<StudentRosterRecord[]> {
    return Array.from(this.studentRoster.values()).map((record) => ({ ...record }));
  }

  async findStudentRosterRecord(collegeStudentId: string): Promise<StudentRosterRecord | null> {
    const record = this.studentRoster.get(collegeStudentId.trim());
    return record ? { ...record } : null;
  }

  async saveStudentRosterRecords(records: StudentRosterRecord[]): Promise<number> {
    for (const record of records) {
      const exactId = record.id.trim();
      this.studentRoster.set(exactId, {
        ...record,
        id: exactId,
        collegeId: COLLEGE_ID,
      });
    }
    return records.length;
  }

  // Atomic Admin bootstrap lock
  async hasAdminBootstrapLock(): Promise<boolean> {
    return this.adminBootstrapLockOwner !== null || this.adminBootstrapPermanentlyDisabled;
  }

  async isAdminBootstrapPermanentlyDisabled(): Promise<boolean> {
    return this.adminBootstrapPermanentlyDisabled;
  }

  async claimAdminBootstrapLock(claimedByUserId: string): Promise<boolean> {
    if (this.adminBootstrapLockOwner !== null || this.adminBootstrapPermanentlyDisabled) {
      return false;
    }
    this.adminBootstrapLockOwner = claimedByUserId;
    return true;
  }

  async permanentlySealAdminBootstrap(claimedByUserId: string, _sealedAt: string): Promise<void> {
    if (
      this.adminBootstrapLockOwner === claimedByUserId ||
      this.adminBootstrapLockOwner === null
    ) {
      this.adminBootstrapLockOwner = claimedByUserId;
      this.adminBootstrapPermanentlyDisabled = true;
    }
  }

  async releaseAdminBootstrapLock(claimedByUserId: string): Promise<void> {
    if (
      this.adminBootstrapLockOwner === claimedByUserId &&
      !this.adminBootstrapPermanentlyDisabled
    ) {
      this.adminBootstrapLockOwner = null;
    }
  }

  // Admin setup / email-verification / invite / passcode-reset tokens
  async saveAdminSetupToken(record: AdminSetupTokenEntity): Promise<void> {
    this.adminSetupTokens.set(record.tokenHash, { ...record });
  }

  async findAdminSetupTokenByHash(hash: string): Promise<AdminSetupTokenEntity | null> {
    const rec = this.adminSetupTokens.get(hash);
    return rec ? { ...rec } : null;
  }

  async findLatestStudentEmailOtp(email: string): Promise<AdminSetupTokenEntity | null> {
    const records = [...this.adminSetupTokens.values()].filter((rec) => rec.purpose === 'STUDENT_EMAIL_VERIFY' && rec.email === email && rec.usedAt === null);
    records.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return records[0] ? { ...records[0] } : null;
  }

  async claimStudentEmailOtpResend(hash: string, now: string, cooldownMs: number, maxResends: number): Promise<boolean> {
    const rec = this.adminSetupTokens.get(hash);
    if (!rec || rec.purpose !== 'STUDENT_EMAIL_VERIFY' || rec.usedAt !== null) return false;
    const lastSentAt = new Date(rec.lastSentAt ?? rec.createdAt).getTime();
    const nowMs = new Date(now).getTime();
    if (!Number.isFinite(lastSentAt) || !Number.isFinite(nowMs) ||
        nowMs - lastSentAt < cooldownMs || (rec.resendCount ?? 0) >= maxResends) return false;
    this.adminSetupTokens.set(hash, { ...rec, usedAt: now, lastSentAt: now, resendCount: (rec.resendCount ?? 0) + 1 });
    return true;
  }

  async rollbackStudentEmailOtpResend(hash: string, claimedAt: string, previousLastSentAt: string, previousResendCount: number): Promise<boolean> {
    const rec = this.adminSetupTokens.get(hash);
    if (!rec || rec.purpose !== 'STUDENT_EMAIL_VERIFY' || rec.usedAt !== claimedAt) return false;
    this.adminSetupTokens.set(hash, { ...rec, usedAt: null, lastSentAt: previousLastSentAt, resendCount: previousResendCount });
    return true;
  }

  async incrementStudentEmailOtpAttempts(hash: string, maxAttempts: number): Promise<number | null> {
    const rec = this.adminSetupTokens.get(hash);
    if (!rec || rec.purpose !== 'STUDENT_EMAIL_VERIFY' || rec.usedAt !== null || new Date(rec.expiresAt).getTime() <= Date.now()) return null;
    const attempts = (rec.failedAttempts ?? 0) + 1;
    if (attempts > maxAttempts) return null;
    this.adminSetupTokens.set(hash, { ...rec, failedAttempts: attempts });
    return attempts;
  }

  async markAdminSetupTokenVerified(
    hash: string,
    verifiedAt: string,
  ): Promise<AdminSetupTokenEntity | null> {
    const rec = this.adminSetupTokens.get(hash);
    if (!rec || rec.usedAt !== null || new Date(rec.expiresAt).getTime() <= Date.now()) {
      return null;
    }
    const updated: AdminSetupTokenEntity = {
      ...rec,
      verifiedAt: rec.verifiedAt ?? verifiedAt,
    };
    this.adminSetupTokens.set(hash, updated);
    return { ...updated };
  }

  async consumeAdminSetupToken(
    hash: string,
    usedAt: string,
    expectedPurpose?: AdminSetupTokenEntity['purpose'],
  ): Promise<AdminSetupTokenEntity | null> {
    const rec = this.adminSetupTokens.get(hash);
    if (
      !rec ||
      rec.usedAt !== null ||
      new Date(rec.expiresAt).getTime() <= Date.now() ||
      (expectedPurpose && rec.purpose !== expectedPurpose)
    ) {
      return null;
    }
    const updated: AdminSetupTokenEntity = { ...rec, usedAt };
    this.adminSetupTokens.set(hash, updated);
    return { ...updated };
  }

  // Token revocation
  async revokeJti(jti: string, userId: string, expiresAt: string): Promise<void> {
    this.revokedTokens.set(jti, { userId, expiresAtMs: new Date(expiresAt).getTime() });
  }

  async isJtiRevoked(jti: string): Promise<boolean> {
    const rec = this.revokedTokens.get(jti);
    if (!rec) return false;
    if (rec.expiresAtMs <= Date.now()) {
      this.revokedTokens.delete(jti);
      return false;
    }
    return true;
  }

  // Reset tokens (atomic single-use)
  async saveResetToken(record: PasswordResetTokenEntity): Promise<void> {
    this.resetTokens.set(record.tokenHash, { ...record });
  }

  async findResetTokenByHash(hash: string): Promise<PasswordResetTokenEntity | null> {
    const rec = this.resetTokens.get(hash);
    return rec ? { ...rec } : null;
  }

  async consumeResetToken(hash: string, usedAt: string): Promise<PasswordResetTokenEntity | null> {
    const rec = this.resetTokens.get(hash);
    if (!rec || rec.usedAt !== null || new Date(rec.expiresAt).getTime() <= Date.now()) {
      return null;
    }
    const updated: PasswordResetTokenEntity = { ...rec, usedAt };
    this.resetTokens.set(hash, updated);
    return { ...updated };
  }

  // Conversations & messages
  async listConversationsByUser(userId: string): Promise<ConversationEntity[]> {
    return Array.from(this.conversations.values())
      .filter((c) => c.userId === userId && c.collegeId === COLLEGE_ID)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .map((c) => ({ ...c }));
  }

  async findConversationByIdForUser(
    id: string,
    userId: string,
  ): Promise<ConversationEntity | null> {
    const conv = this.conversations.get(id);
    if (!conv || conv.userId !== userId || conv.collegeId !== COLLEGE_ID) return null;
    return { ...conv };
  }

  async createConversation(conv: ConversationEntity): Promise<ConversationEntity> {
    const saved = { ...conv, collegeId: COLLEGE_ID };
    this.conversations.set(conv.id, saved);
    return { ...saved };
  }

  async updateConversationForUser(
    id: string,
    userId: string,
    patch: Partial<Pick<ConversationEntity, 'title' | 'updatedAt'>>,
  ): Promise<ConversationEntity | null> {
    const conv = this.conversations.get(id);
    if (!conv || conv.userId !== userId || conv.collegeId !== COLLEGE_ID) return null;
    const updated = { ...conv, ...patch };
    this.conversations.set(id, updated);
    return { ...updated };
  }

  async deleteConversationForUser(id: string, userId: string): Promise<boolean> {
    const conv = this.conversations.get(id);
    if (!conv || conv.userId !== userId || conv.collegeId !== COLLEGE_ID) return false;
    this.conversations.delete(id);
    for (const [mid, msg] of this.messages.entries()) {
      if (msg.conversationId === id && msg.userId === userId && msg.collegeId === COLLEGE_ID) {
        this.messages.delete(mid);
      }
    }
    return true;
  }

  async deleteAllConversationsForUser(userId: string): Promise<number> {
    let count = 0;
    for (const [cid, conv] of this.conversations.entries()) {
      if (conv.userId === userId && conv.collegeId === COLLEGE_ID) {
        this.conversations.delete(cid);
        count++;
      }
    }
    for (const [mid, msg] of this.messages.entries()) {
      if (msg.userId === userId && msg.collegeId === COLLEGE_ID) {
        this.messages.delete(mid);
      }
    }
    return count;
  }

  async listMessagesForConversation(
    conversationId: string,
    userId: string,
  ): Promise<MessageEntity[]> {
    return Array.from(this.messages.values())
      .filter(
        (m) =>
          m.conversationId === conversationId &&
          m.userId === userId &&
          m.collegeId === COLLEGE_ID,
      )
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .map((m) => ({ ...m }));
  }

  async createMessage(msg: MessageEntity): Promise<MessageEntity> {
    const saved = { ...msg, collegeId: COLLEGE_ID };
    this.messages.set(msg.id, saved);
    return { ...saved };
  }

  async deleteMessageForUser(
    conversationId: string,
    messageId: string,
    userId: string,
  ): Promise<boolean> {
    const msg = this.messages.get(messageId);
    if (!msg || msg.conversationId !== conversationId || msg.userId !== userId) return false;
    this.messages.delete(messageId);
    return true;
  }

  // Study plans
  async listStudyPlansByUser(userId: string): Promise<StudyPlanEntity[]> {
    return Array.from(this.studyPlans.values())
      .filter((p) => p.userId === userId && p.collegeId === COLLEGE_ID)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .map((p) => ({ ...p }));
  }

  async findStudyPlanByIdForUser(id: string, userId: string): Promise<StudyPlanEntity | null> {
    const plan = this.studyPlans.get(id);
    if (!plan || plan.userId !== userId || plan.collegeId !== COLLEGE_ID) return null;
    return { ...plan };
  }

  async createStudyPlan(plan: StudyPlanEntity): Promise<StudyPlanEntity> {
    const saved = { ...plan, collegeId: COLLEGE_ID };
    this.studyPlans.set(plan.id, saved);
    return { ...saved };
  }

  async updateStudyPlanForUser(
    id: string,
    userId: string,
    patch: Partial<Pick<StudyPlanEntity, 'title' | 'days' | 'updatedAt'>>,
  ): Promise<StudyPlanEntity | null> {
    const existing = this.studyPlans.get(id);
    if (!existing || existing.userId !== userId || existing.collegeId !== COLLEGE_ID) return null;
    const updated = { ...existing, ...patch };
    this.studyPlans.set(id, updated);
    return { ...updated };
  }

  async deleteStudyPlanForUser(id: string, userId: string): Promise<boolean> {
    const existing = this.studyPlans.get(id);
    if (!existing || existing.userId !== userId || existing.collegeId !== COLLEGE_ID) return false;
    this.studyPlans.delete(id);
    return true;
  }

  // Personal notes (strictly owner-scoped)
  async listNotesByUser(userId: string, query?: string): Promise<PersonalNoteEntity[]> {
    const q = (query || '').trim().toLowerCase();
    return Array.from(this.notes.values())
      .filter((n) => {
        if (n.userId !== userId || n.collegeId !== COLLEGE_ID) return false;
        if (!q) return true;
        return (
          n.title.toLowerCase().includes(q) ||
          n.subject.toLowerCase().includes(q) ||
          n.content.toLowerCase().includes(q) ||
          n.tags.some((t) => t.toLowerCase().includes(q))
        );
      })
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .map((n) => ({ ...n }));
  }

  async findNoteByIdForUser(id: string, userId: string): Promise<PersonalNoteEntity | null> {
    const note = this.notes.get(id);
    if (!note || note.userId !== userId || note.collegeId !== COLLEGE_ID) return null;
    return { ...note };
  }

  async createNote(note: PersonalNoteEntity): Promise<PersonalNoteEntity> {
    const saved = { ...note, collegeId: COLLEGE_ID };
    this.notes.set(note.id, saved);
    return { ...saved };
  }

  async updateNoteForUser(
    id: string,
    userId: string,
    patch: Partial<Pick<PersonalNoteEntity, 'title' | 'subject' | 'content' | 'tags' | 'updatedAt'>>,
  ): Promise<PersonalNoteEntity | null> {
    const existing = this.notes.get(id);
    if (!existing || existing.userId !== userId || existing.collegeId !== COLLEGE_ID) return null;
    const updated = { ...existing, ...patch };
    this.notes.set(id, updated);
    return { ...updated };
  }

  async deleteNoteForUser(id: string, userId: string): Promise<boolean> {
    const existing = this.notes.get(id);
    if (!existing || existing.userId !== userId || existing.collegeId !== COLLEGE_ID) return false;
    this.notes.delete(id);
    return true;
  }

  // Events
  async listApprovedEvents(): Promise<EventEntity[]> {
    return Array.from(this.events.values())
      .filter((e) => e.collegeId === COLLEGE_ID && e.status === 'APPROVED')
      .sort((a, b) => a.startDate.localeCompare(b.startDate))
      .map((e) => ({ ...e }));
  }

  async listAllEvents(): Promise<EventEntity[]> {
    return Array.from(this.events.values())
      .filter((e) => e.collegeId === COLLEGE_ID)
      .sort((a, b) => a.startDate.localeCompare(b.startDate))
      .map((e) => ({ ...e }));
  }

  async findEventById(id: string): Promise<EventEntity | null> {
    const ev = this.events.get(id);
    if (!ev || ev.collegeId !== COLLEGE_ID) return null;
    return { ...ev };
  }

  async createEvent(event: EventEntity): Promise<EventEntity> {
    const saved = { ...event, collegeId: COLLEGE_ID };
    this.events.set(event.id, saved);
    return { ...saved };
  }

  async updateEvent(id: string, patch: Partial<EventEntity>): Promise<EventEntity | null> {
    const existing = this.events.get(id);
    if (!existing || existing.collegeId !== COLLEGE_ID) return null;
    const updated = { ...existing, ...patch, id: existing.id, collegeId: COLLEGE_ID };
    this.events.set(id, updated);
    return { ...updated };
  }

  async deleteEvent(id: string): Promise<boolean> {
    return this.events.delete(id);
  }

  // Documents split cleanly to mirror MongoDB documents + documentVersions collections
  private assembleDocument(doc: Omit<DocumentEntity, 'versions'>): DocumentEntity {
    const versions = Array.from(this.documentVersions.values())
      .filter((v) => v.documentId === doc.id)
      .sort((a, b) => a.versionNumber - b.versionNumber)
      .map(({ documentId: _did, ...rest }) => ({ ...rest }));
    return { ...doc, versions };
  }

  async listDocuments(): Promise<DocumentEntity[]> {
    return Array.from(this.documents.values())
      .filter((d) => d.collegeId === COLLEGE_ID)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .map((d) => this.assembleDocument(d));
  }

  async listDocumentsBySubmitter(userId: string): Promise<DocumentEntity[]> {
    const all = await this.listDocuments();
    return all.filter((d) => d.submittedBy === userId);
  }

  async listPendingDocuments(): Promise<DocumentEntity[]> {
    const all = await this.listDocuments();
    return all.filter((d) => d.approvalStatus === 'PENDING');
  }

  async findDocumentById(id: string): Promise<DocumentEntity | null> {
    const doc = this.documents.get(id);
    if (!doc || doc.collegeId !== COLLEGE_ID) return null;
    return this.assembleDocument(doc);
  }

  async updateDocumentCourseScope(documentId: string, courseId: string, updatedAt: string): Promise<DocumentEntity | null> {
    const existing = this.documents.get(documentId);
    if (!existing || existing.collegeId !== COLLEGE_ID) return null;
    this.documents.set(documentId, { ...existing, courseId, updatedAt });
    for (const [id, chunk] of this.documentChunks.entries()) {
      if (chunk.documentId === documentId) this.documentChunks.set(id, { ...chunk, courseId, updatedAt });
    }
    return this.findDocumentById(documentId);
  }

  async findActiveDocumentByChecksum(checksumSha256: string): Promise<DocumentEntity | null> {
    for (const ver of this.documentVersions.values()) {
      if (
        ver.checksumSha256 === checksumSha256 &&
        ver.approvalStatus !== 'REJECTED' &&
        ver.processingState !== 'BLOCKED' &&
        ver.processingState !== 'RETIRED' &&
        ver.processingState !== 'SUPERSEDED'
      ) {
        return this.findDocumentById(ver.documentId);
      }
    }
    return null;
  }

  async claimUploadChecksum(
    checksumSha256: string,
    lockToken: string,
    _userId: string,
  ): Promise<boolean> {
    const existing = this.uploadChecksumLocks.get(checksumSha256);
    const nowMs = Date.now();
    if (existing && existing.expiresAtMs > nowMs) {
      return false;
    }
    this.uploadChecksumLocks.set(checksumSha256, {
      lockToken,
      expiresAtMs: nowMs + 5 * 60 * 1000,
    });
    return true;
  }

  async releaseUploadChecksum(checksumSha256: string, lockToken: string): Promise<void> {
    const existing = this.uploadChecksumLocks.get(checksumSha256);
    if (existing && existing.lockToken === lockToken) {
      this.uploadChecksumLocks.delete(checksumSha256);
    }
  }

  async createDocument(doc: DocumentEntity): Promise<DocumentEntity> {
    const { versions, ...meta } = doc;
    this.documents.set(doc.id, { ...meta, collegeId: COLLEGE_ID });
    for (const v of versions) {
      this.documentVersions.set(v.versionId, { ...v, documentId: doc.id });
    }
    return this.assembleDocument(this.documents.get(doc.id)!);
  }

  async reviewDocumentCurrentVersion(
    documentId: string,
    params: {
      approvalStatus: DocumentApprovalStatus;
      reviewedBy: string;
      reviewedAt: string;
      rejectionReason: string | null;
      isCurrentApproved: boolean;
    },
  ): Promise<DocumentEntity | null> {
    const doc = this.documents.get(documentId);
    if (!doc || doc.collegeId !== COLLEGE_ID) return null;

    for (const [vid, ver] of this.documentVersions.entries()) {
      if (ver.documentId !== documentId) continue;
      if (vid === doc.currentVersionId) {
        this.documentVersions.set(vid, {
          ...ver,
          approvalStatus: params.approvalStatus,
          reviewedBy: params.reviewedBy,
          reviewedAt: params.reviewedAt,
          rejectionReason: params.rejectionReason,
          isCurrentApproved: params.isCurrentApproved,
        });
      } else if (params.isCurrentApproved && ver.isCurrentApproved) {
        this.documentVersions.set(vid, { ...ver, isCurrentApproved: false });
      }
    }

    const updated = {
      ...doc,
      approvalStatus: params.approvalStatus,
      updatedAt: params.reviewedAt,
    };
    this.documents.set(documentId, updated);
    return this.assembleDocument(updated);
  }

  async restoreDocumentVersion(
    documentId: string,
    newVersion: DocumentVersionEntity,
    updatedAt: string,
  ): Promise<DocumentEntity | null> {
    const doc = this.documents.get(documentId);
    if (!doc || doc.collegeId !== COLLEGE_ID) return null;
    this.documentVersions.set(newVersion.versionId, { ...newVersion, documentId });
    const updated = {
      ...doc,
      approvalStatus: 'PENDING' as const,
      processingState: newVersion.processingState ?? ('PENDING_SCAN' as const),
      lastErrorCode: null,
      currentVersionId: newVersion.versionId,
      updatedAt,
    };
    this.documents.set(documentId, updated);
    return this.assembleDocument(updated);
  }

  async claimDocumentApproval(
    documentId: string,
    versionId: string,
    lockToken: string,
    _lockedAt: string,
  ): Promise<DocumentEntity | null> {
    const doc = this.documents.get(documentId);
    const ver = this.documentVersions.get(versionId);
    if (
      !doc ||
      doc.collegeId !== COLLEGE_ID ||
      doc.currentVersionId !== versionId ||
      doc.processingState === 'BLOCKED' ||
      doc.processingState === 'RETIRED' ||
      !ver ||
      ver.documentId !== documentId
    ) {
      return null;
    }

    if (
      ver.approvalStatus !== 'PENDING' ||
      !(ver.scanStatus === 'CLEAN' || ver.scanStatus === 'NOT_SCANNED_PREVIEW' || ver.scanStatus === 'SCAN_FAILED') ||
      ver.isCurrentApproved ||
      (ver.processingState && ver.processingState !== 'PENDING_APPROVAL')
    ) {
      return null;
    }

    const lockKey = `${documentId}:${versionId}`;
    const existingLock = this.approvalLocks.get(lockKey);
    const nowMs = Date.now();
    if (existingLock && nowMs - existingLock.lockedAtMs < 5 * 60 * 1000) {
      return null;
    }

    this.approvalLocks.set(lockKey, { lockToken, lockedAtMs: nowMs });
    return this.assembleDocument(doc);
  }

  async finalizeDocumentApproval(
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
  ): Promise<DocumentEntity | null> {
    const lockKey = `${documentId}:${versionId}`;
    const existingLock = this.approvalLocks.get(lockKey);
    if (!existingLock || existingLock.lockToken !== lockToken) {
      return null;
    }

    const doc = this.documents.get(documentId);
    const targetVer = this.documentVersions.get(versionId);
    if (
      !doc ||
      doc.collegeId !== COLLEGE_ID ||
      doc.currentVersionId !== versionId ||
      !targetVer ||
      targetVer.documentId !== documentId ||
      targetVer.approvalStatus !== 'PENDING' ||
      !(targetVer.scanStatus === 'CLEAN' || targetVer.scanStatus === 'NOT_SCANNED_PREVIEW')
    ) {
      this.approvalLocks.delete(lockKey);
      return null;
    }

    for (const [vid, ver] of this.documentVersions.entries()) {
      if (ver.documentId !== documentId) continue;
      if (vid === versionId) {
        this.documentVersions.set(vid, {
          ...ver,
          storageKey: params.promotedStorageKey,
          approvalStatus: 'APPROVED',
          isCurrentApproved: true,
          reviewedBy: params.reviewedBy,
          reviewedAt: params.reviewedAt,
          rejectionReason: null,
          secondScannedAt: params.secondScannedAt,
          scanEngine: params.scanEngine,
        });
      } else if (ver.isCurrentApproved) {
        this.documentVersions.set(vid, { ...ver, isCurrentApproved: false });
      }
    }

    const updated = {
      ...doc,
      approvalStatus: 'APPROVED' as const,
      lastErrorCode: null,
      updatedAt: params.reviewedAt,
    };
    this.documents.set(documentId, updated);
    this.approvalLocks.delete(lockKey);
    return this.assembleDocument(updated);
  }

  async releaseDocumentApprovalClaim(
    documentId: string,
    versionId: string,
    lockToken: string,
  ): Promise<void> {
    const lockKey = `${documentId}:${versionId}`;
    const existingLock = this.approvalLocks.get(lockKey);
    if (existingLock && existingLock.lockToken === lockToken) {
      this.approvalLocks.delete(lockKey);
    }
  }

  async updateDocumentProcessingState(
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
  ): Promise<DocumentEntity | null> {
    const doc = this.documents.get(documentId);
    const ver = this.documentVersions.get(versionId);
    if (!doc || doc.collegeId !== COLLEGE_ID || !ver || ver.documentId !== documentId) {
      return null;
    }

    const { updatedAt, ...versionPatch } = patch;
    this.documentVersions.set(versionId, { ...ver, ...versionPatch });

    const docUpdated = {
      ...doc,
      ...(patch.processingState !== undefined ? { processingState: patch.processingState } : {}),
      ...(patch.lastErrorCode !== undefined ? { lastErrorCode: patch.lastErrorCode } : {}),
      updatedAt,
    };
    this.documents.set(documentId, docUpdated);
    return this.assembleDocument(docUpdated);
  }

  // Official document chunks (strictly isolated from studentNotes)
  async stageDocumentChunks(chunks: DocumentChunkEntity[]): Promise<number> {
    for (const chunk of chunks) {
      this.documentChunks.set(chunk.id, {
        ...chunk,
        collegeId: COLLEGE_ID,
        isCurrentApproved: false,
        indexingState: 'PENDING_ACTIVATE',
      });
    }
    return chunks.length;
  }

  async activateDocumentVersionChunks(params: {
    documentId: string;
    versionId: string;
    activatedAt: string;
  }): Promise<number> {
    let activated = 0;
    for (const [id, chunk] of this.documentChunks.entries()) {
      if (chunk.collegeId !== COLLEGE_ID || chunk.documentId !== params.documentId) continue;
      if (chunk.versionId === params.versionId) {
        this.documentChunks.set(id, {
          ...chunk,
          isCurrentApproved: true,
          indexingState: 'INDEXED',
          updatedAt: params.activatedAt,
        });
        activated += 1;
      } else if (chunk.isCurrentApproved || chunk.indexingState === 'INDEXED') {
        this.documentChunks.set(id, {
          ...chunk,
          isCurrentApproved: false,
          indexingState: 'SUPERSEDED',
          updatedAt: params.activatedAt,
        });
      }
    }
    return activated;
  }

  async deactivateDocumentChunks(params: {
    documentId: string;
    versionId?: string;
    state: 'SUPERSEDED' | 'RETIRED';
    updatedAt: string;
  }): Promise<number> {
    let count = 0;
    for (const [id, chunk] of this.documentChunks.entries()) {
      if (chunk.collegeId !== COLLEGE_ID || chunk.documentId !== params.documentId) continue;
      if (params.versionId && chunk.versionId !== params.versionId) continue;
      this.documentChunks.set(id, {
        ...chunk,
        isCurrentApproved: false,
        indexingState: params.state,
        updatedAt: params.updatedAt,
      });
      count += 1;
    }
    return count;
  }

  async deleteStagedChunksForVersion(documentId: string, versionId: string): Promise<number> {
    let deleted = 0;
    for (const [id, chunk] of this.documentChunks.entries()) {
      if (
        chunk.collegeId === COLLEGE_ID &&
        chunk.documentId === documentId &&
        chunk.versionId === versionId &&
        chunk.indexingState === 'PENDING_ACTIVATE'
      ) {
        this.documentChunks.delete(id);
        deleted += 1;
      }
    }
    return deleted;
  }

  async listApprovedChunksByDocument(
    documentId: string,
    versionId: string,
  ): Promise<DocumentChunkEntity[]> {
    return Array.from(this.documentChunks.values())
      .filter(
        (c) =>
          c.collegeId === COLLEGE_ID &&
          c.documentId === documentId &&
          c.versionId === versionId &&
          c.isCurrentApproved &&
          c.indexingState === 'INDEXED',
      )
      .sort((a, b) => a.chunkIndex - b.chunkIndex)
      .map((c) => ({ ...c }));
  }

  async listAllApprovedIndexedChunks(options?: {
    documentTypes?: Array<DocumentEntity['documentType']>;
  }): Promise<DocumentChunkEntity[]> {
    const allowedTypes =
      options?.documentTypes && options.documentTypes.length > 0
        ? new Set(options.documentTypes)
        : null;
    return Array.from(this.documentChunks.values())
      .filter(
        (c) =>
          c.collegeId === COLLEGE_ID &&
          c.isCurrentApproved &&
          c.indexingState === 'INDEXED' &&
          (!allowedTypes || allowedTypes.has(c.documentType)),
      )
      .map((c) => ({ ...c }));
  }

  async searchApprovedChunksByVector(params: {
    queryVector: number[];
    topK: number;
    minSimilarity: number;
    documentTypes?: Array<DocumentEntity['documentType']>;
    courseIds?: string[];
  }): Promise<{
    results: Array<{ chunk: DocumentChunkEntity; score: number }>;
    engine: 'atlas-vector-search' | 'cosine-fallback';
  }> {
    if (params.courseIds && params.courseIds.length === 0) {
      return { results: [], engine: 'cosine-fallback' };
    }
    const allowedCourses = params.courseIds ? new Set(params.courseIds) : null;
    const candidates = (await this.listAllApprovedIndexedChunks({
      documentTypes: params.documentTypes,
    })).filter((chunk) => !allowedCourses || allowedCourses.has(chunk.courseId ?? 'ALL'));
    const scored: Array<{ chunk: DocumentChunkEntity; score: number }> = [];
    for (const chunk of candidates) {
      const a = params.queryVector;
      const b = chunk.embedding;
      if (!a.length || a.length !== b.length) continue;
      let dot = 0;
      let normA = 0;
      let normB = 0;
      for (let i = 0; i < a.length; i++) {
        dot += a[i] * b[i];
        normA += a[i] * a[i];
        normB += b[i] * b[i];
      }
      const score = normA === 0 || normB === 0 ? 0 : dot / (Math.sqrt(normA) * Math.sqrt(normB));
      if (score >= params.minSimilarity) {
        scored.push({ chunk, score });
      }
    }
    scored.sort((x, y) => y.score - x.score);
    return {
      results: scored.slice(0, params.topK),
      engine: 'cosine-fallback',
    };
  }

  async findChunkById(chunkId: string): Promise<DocumentChunkEntity | null> {
    const c = this.documentChunks.get(chunkId);
    if (!c || c.collegeId !== COLLEGE_ID) return null;
    return { ...c };
  }

  async countChunksForVersion(documentId: string, versionId: string): Promise<number> {
    let count = 0;
    for (const c of this.documentChunks.values()) {
      if (c.collegeId === COLLEGE_ID && c.documentId === documentId && c.versionId === versionId) {
        count += 1;
      }
    }
    return count;
  }

  // Audit logs
  async addAuditLog(log: AuditLogEntity): Promise<AuditLogEntity> {
    this.auditLogs.unshift({ ...log });
    if (this.auditLogs.length > 500) this.auditLogs.pop();
    return { ...log };
  }

  async listAuditLogs(filters?: { action?: string; actorRole?: string }): Promise<AuditLogEntity[]> {
    const actionQ = (filters?.action || '').trim().toLowerCase();
    const roleQ = (filters?.actorRole || '').trim().toUpperCase();
    return this.auditLogs
      .filter((l) => {
        if (actionQ && !l.action.toLowerCase().includes(actionQ)) return false;
        if (roleQ && l.actorRole !== roleQ) return false;
        return true;
      })
      .map((l) => ({ ...l }));
  }

  // Usage limits & atomic counters
  async getUsageLimits(): Promise<UsageLimitsEntity> {
    return { ...this.usageLimits };
  }

  async updateUsageLimits(limits: UsageLimitsEntity): Promise<UsageLimitsEntity> {
    this.usageLimits = { ...limits };
    return { ...this.usageLimits };
  }

  async getUsageForUser(userId: string, period: string): Promise<UsageCounterEntity[]> {
    const out: UsageCounterEntity[] = [];
    for (const feature of ['chat', 'planner', 'notes'] as const) {
      const key = `${userId}:${feature}:${period}`;
      const existing = this.usageCounters.get(key);
      out.push(
        existing
          ? { ...existing }
          : {
              userId,
              feature,
              period,
              count: 0,
              updatedAt: new Date().toISOString(),
            },
      );
    }
    return out;
  }

  async tryConsumeUsage(
    userId: string,
    feature: 'chat' | 'planner' | 'notes',
    period: string,
    limit: number,
  ): Promise<{ allowed: boolean; count: number }> {
    const key = `${userId}:${feature}:${period}`;
    const existing = this.usageCounters.get(key);
    const current = existing?.count ?? 0;
    if (current >= limit) {
      return { allowed: false, count: current };
    }
    const nextCount = current + 1;
    this.usageCounters.set(key, {
      userId,
      feature,
      period,
      count: nextCount,
      updatedAt: new Date().toISOString(),
    });
    return { allowed: true, count: nextCount };
  }

  async releaseUsage(
    userId: string,
    feature: 'chat' | 'planner' | 'notes',
    period: string,
  ): Promise<void> {
    const key = `${userId}:${feature}:${period}`;
    const existing = this.usageCounters.get(key);
    if (!existing || existing.count <= 0) return;
    this.usageCounters.set(key, {
      ...existing,
      count: existing.count - 1,
      updatedAt: new Date().toISOString(),
    });
  }

  // Model config
  async getModelConfig(): Promise<ModelConfigEntity> {
    return { ...this.modelConfig };
  }

  async updateModelConfig(config: ModelConfigEntity): Promise<ModelConfigEntity> {
    this.modelConfig = { ...config };
    return { ...this.modelConfig };
  }

  // Exports & deletion requests
  async saveExportJob(job: ExportJobEntity): Promise<ExportJobEntity> {
    this.exportJobs.set(job.jobId, { ...job });
    return { ...job };
  }

  async findExportJobForUser(jobId: string, userId: string): Promise<ExportJobEntity | null> {
    const job = this.exportJobs.get(jobId);
    if (!job || job.userId !== userId) return null;
    if (new Date(job.expiresAt).getTime() <= Date.now()) {
      this.exportJobs.delete(jobId);
      return null;
    }
    return { ...job };
  }

  async saveDeletionRequest(req: DeletionRequestEntity): Promise<DeletionRequestEntity> {
    this.deletionRequests.set(req.id, { ...req });
    return { ...req };
  }

  // AI Syllabus Import — immutable semester-version history
  async listSyllabusVersions(filters?: {
    courseId?: string;
    semesterNumber?: number;
    documentId?: string;
  }): Promise<SyllabusVersionEntity[]> {
    return Array.from(this.syllabusVersions.values())
      .filter((version) =>
        version.collegeId === COLLEGE_ID &&
        (!filters?.courseId || version.courseId === filters.courseId) &&
        (filters?.semesterNumber === undefined || version.semesterNumber === filters.semesterNumber) &&
        (!filters?.documentId || version.documentId === filters.documentId),
      )
      .sort((a, b) =>
        a.semesterNumber - b.semesterNumber ||
        b.versionNumber - a.versionNumber ||
        b.createdAt.localeCompare(a.createdAt),
      )
      .map((version) => ({ ...version, semester: JSON.parse(JSON.stringify(version.semester)) as SyllabusVersionEntity['semester'] }));
  }

  async createSyllabusVersion(version: SyllabusVersionEntity): Promise<SyllabusVersionEntity> {
    if (this.syllabusVersions.has(version.id) || Array.from(this.syllabusVersions.values()).some((existing) =>
      existing.collegeId === version.collegeId &&
      existing.courseId === version.courseId &&
      existing.semesterNumber === version.semesterNumber &&
      existing.versionNumber === version.versionNumber,
    )) {
      throw new DuplicateResourceError('Syllabus semester version number already exists.');
    }
    const copy = { ...version, semester: JSON.parse(JSON.stringify(version.semester)) as SyllabusVersionEntity['semester'] };
    this.syllabusVersions.set(version.id, copy);
    return { ...copy, semester: JSON.parse(JSON.stringify(copy.semester)) as SyllabusVersionEntity['semester'] };
  }

  async updateSyllabusVersion(id: string, patch: Partial<SyllabusVersionEntity>): Promise<SyllabusVersionEntity | null> {
    const existing = this.syllabusVersions.get(id);
    if (!existing || existing.collegeId !== COLLEGE_ID) return null;
    const updated: SyllabusVersionEntity = {
      ...existing,
      ...patch,
      id: existing.id,
      collegeId: COLLEGE_ID,
      semester: patch.semester
        ? JSON.parse(JSON.stringify(patch.semester)) as SyllabusVersionEntity['semester']
        : JSON.parse(JSON.stringify(existing.semester)) as SyllabusVersionEntity['semester'],
    };
    this.syllabusVersions.set(id, updated);
    return { ...updated, semester: JSON.parse(JSON.stringify(updated.semester)) as SyllabusVersionEntity['semester'] };
  }

  // Academic Hub — Courses
  async listAcademicCourses(filters?: {
    status?: AcademicCourseStatus;
  }): Promise<AcademicCourseEntity[]> {
    return Array.from(this.academicCourses.values())
      .filter((c) => c.collegeId === COLLEGE_ID && (!filters?.status || c.status === filters.status))
      .sort((a, b) => a.code.localeCompare(b.code))
      .map((c) => ({ ...c, sourceInfo: c.sourceInfo ? { ...c.sourceInfo } : null }));
  }

  async findAcademicCourseById(id: string): Promise<AcademicCourseEntity | null> {
    const c = this.academicCourses.get(id);
    if (!c || c.collegeId !== COLLEGE_ID) return null;
    return { ...c, sourceInfo: c.sourceInfo ? { ...c.sourceInfo } : null };
  }

  async createAcademicCourse(course: AcademicCourseEntity): Promise<AcademicCourseEntity> {
    for (const existing of this.academicCourses.values()) {
      if (existing.collegeId === course.collegeId && existing.codeNormalized === course.codeNormalized) {
        throw new DuplicateResourceError(`Course code "${course.code}" already exists.`);
      }
    }
    this.academicCourses.set(course.id, {
      ...course,
      sourceInfo: course.sourceInfo ? { ...course.sourceInfo } : null,
    });
    return { ...course, sourceInfo: course.sourceInfo ? { ...course.sourceInfo } : null };
  }

  async updateAcademicCourse(
    id: string,
    patch: Partial<AcademicCourseEntity>,
  ): Promise<AcademicCourseEntity | null> {
    const existing = this.academicCourses.get(id);
    if (!existing || existing.collegeId !== COLLEGE_ID) return null;
    if (patch.codeNormalized && patch.codeNormalized !== existing.codeNormalized) {
      for (const other of this.academicCourses.values()) {
        if (
          other.id !== id &&
          other.collegeId === COLLEGE_ID &&
          other.codeNormalized === patch.codeNormalized
        ) {
          throw new DuplicateResourceError(`Course code "${patch.code ?? patch.codeNormalized}" already exists.`);
        }
      }
    }
    const updated: AcademicCourseEntity = {
      ...existing,
      ...patch,
      id: existing.id,
      collegeId: COLLEGE_ID,
      sourceInfo:
        patch.sourceInfo !== undefined
          ? patch.sourceInfo
            ? { ...patch.sourceInfo }
            : null
          : existing.sourceInfo
            ? { ...existing.sourceInfo }
            : null,
    };
    this.academicCourses.set(id, updated);
    return { ...updated, sourceInfo: updated.sourceInfo ? { ...updated.sourceInfo } : null };
  }

  // Academic Hub — Semesters
  async listAcademicSemestersByCourse(
    courseId: string,
    filters?: { publicationStatus?: AcademicPublicationStatus },
  ): Promise<AcademicSemesterEntity[]> {
    return Array.from(this.academicSemesters.values())
      .filter(
        (s) =>
          s.collegeId === COLLEGE_ID &&
          s.courseId === courseId &&
          (!filters?.publicationStatus || s.publicationStatus === filters.publicationStatus) &&
      )
      .sort((a, b) => a.semesterNumber - b.semesterNumber || b.academicYear.localeCompare(a.academicYear))
      .map((s) => ({ ...s, sourceInfo: s.sourceInfo ? { ...s.sourceInfo } : null }));
  }

  async findAcademicSemesterById(id: string): Promise<AcademicSemesterEntity | null> {
    const s = this.academicSemesters.get(id);
    if (!s || s.collegeId !== COLLEGE_ID) return null;
    return { ...s, sourceInfo: s.sourceInfo ? { ...s.sourceInfo } : null };
  }

  async createAcademicSemester(semester: AcademicSemesterEntity): Promise<AcademicSemesterEntity> {
    for (const existing of this.academicSemesters.values()) {
      if (
        existing.collegeId === semester.collegeId &&
        existing.courseId === semester.courseId &&
        existing.semesterNumber === semester.semesterNumber &&
        existing.academicYear.trim().toLowerCase() === semester.academicYear.trim().toLowerCase() &&
        existing.syllabusScheme.trim().toLowerCase() === semester.syllabusScheme.trim().toLowerCase()
      ) {
        throw new DuplicateResourceError(
          `Semester ${semester.semesterNumber} (${semester.academicYear}, ${semester.syllabusScheme}) already exists for this course.`,
        );
      }
    }
    this.academicSemesters.set(semester.id, {
      ...semester,
      sourceInfo: semester.sourceInfo ? { ...semester.sourceInfo } : null,
    });
    return { ...semester, sourceInfo: semester.sourceInfo ? { ...semester.sourceInfo } : null };
  }

  async updateAcademicSemester(
    id: string,
    patch: Partial<AcademicSemesterEntity>,
  ): Promise<AcademicSemesterEntity | null> {
    const existing = this.academicSemesters.get(id);
    if (!existing || existing.collegeId !== COLLEGE_ID) return null;
    const nextNum = patch.semesterNumber ?? existing.semesterNumber;
    const nextYear = (patch.academicYear ?? existing.academicYear).trim().toLowerCase();
    const nextScheme = (patch.syllabusScheme ?? existing.syllabusScheme).trim().toLowerCase();
    const nextCourse = patch.courseId ?? existing.courseId;
    for (const other of this.academicSemesters.values()) {
      if (
        other.id !== id &&
        other.collegeId === COLLEGE_ID &&
        other.courseId === nextCourse &&
        other.semesterNumber === nextNum &&
        other.academicYear.trim().toLowerCase() === nextYear &&
        other.syllabusScheme.trim().toLowerCase() === nextScheme
      ) {
        throw new DuplicateResourceError(
          `Semester ${nextNum} (${patch.academicYear ?? existing.academicYear}, ${patch.syllabusScheme ?? existing.syllabusScheme}) already exists for this course.`,
        );
      }
    }
    const updated: AcademicSemesterEntity = {
      ...existing,
      ...patch,
      id: existing.id,
      collegeId: COLLEGE_ID,
      sourceInfo:
        patch.sourceInfo !== undefined
          ? patch.sourceInfo
            ? { ...patch.sourceInfo }
            : null
          : existing.sourceInfo
            ? { ...existing.sourceInfo }
            : null,
    };
    this.academicSemesters.set(id, updated);
    return { ...updated, sourceInfo: updated.sourceInfo ? { ...updated.sourceInfo } : null };
  }

  // Academic Hub — Subjects
  async listAcademicSubjectsBySemester(
    courseId: string,
    semesterId: string,
    filters?: { publicationStatus?: AcademicPublicationStatus; syllabusVersionId?: string | null },
  ): Promise<AcademicSubjectEntity[]> {
    return Array.from(this.academicSubjects.values())
      .filter(
        (s) =>
          s.collegeId === COLLEGE_ID &&
          s.courseId === courseId &&
          s.semesterId === semesterId &&
          (!filters?.publicationStatus || s.publicationStatus === filters.publicationStatus) &&
          (filters?.syllabusVersionId === undefined || (s.syllabusVersionId ?? null) === filters.syllabusVersionId),
      )
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((s) => ({
        ...s,
        units: s.units.map((u) => ({ ...u, chapters: [...u.chapters] })),
        sourceInfo: s.sourceInfo ? { ...s.sourceInfo } : null,
      }));
  }

  async findAcademicSubjectById(id: string): Promise<AcademicSubjectEntity | null> {
    const s = this.academicSubjects.get(id);
    if (!s || s.collegeId !== COLLEGE_ID) return null;
    return {
      ...s,
      units: s.units.map((u) => ({ ...u, chapters: [...u.chapters] })),
      sourceInfo: s.sourceInfo ? { ...s.sourceInfo } : null,
    };
  }

  async createAcademicSubject(subject: AcademicSubjectEntity): Promise<AcademicSubjectEntity> {
    for (const existing of this.academicSubjects.values()) {
      if (
        existing.collegeId === subject.collegeId &&
        existing.courseId === subject.courseId &&
        existing.semesterId === subject.semesterId &&
        (existing.syllabusVersionId ?? null) === (subject.syllabusVersionId ?? null) &&
        existing.publicationStatus !== 'ARCHIVED' &&
        (existing.nameNormalized === subject.nameNormalized ||
          (subject.codeNormalized && existing.codeNormalized === subject.codeNormalized))
      ) {
        throw new DuplicateResourceError(
          `A subject with the same name or code already exists in this semester.`,
        );
      }
    }
    const copy: AcademicSubjectEntity = {
      ...subject,
      units: subject.units.map((u) => ({ ...u, chapters: [...u.chapters] })),
      sourceInfo: subject.sourceInfo ? { ...subject.sourceInfo } : null,
    };
    this.academicSubjects.set(subject.id, copy);
    return {
      ...copy,
      units: copy.units.map((u) => ({ ...u, chapters: [...u.chapters] })),
      sourceInfo: copy.sourceInfo ? { ...copy.sourceInfo } : null,
    };
  }

  async updateAcademicSubject(
    id: string,
    patch: Partial<AcademicSubjectEntity>,
  ): Promise<AcademicSubjectEntity | null> {
    const existing = this.academicSubjects.get(id);
    if (!existing || existing.collegeId !== COLLEGE_ID) return null;
    const nextNameNorm = patch.nameNormalized ?? existing.nameNormalized;
    const nextCodeNorm = patch.codeNormalized !== undefined ? patch.codeNormalized : existing.codeNormalized;
    for (const other of this.academicSubjects.values()) {
      if (
        other.id !== id &&
        other.collegeId === COLLEGE_ID &&
        other.courseId === (patch.courseId ?? existing.courseId) &&
        other.semesterId === (patch.semesterId ?? existing.semesterId) &&
        (other.syllabusVersionId ?? null) === (patch.syllabusVersionId ?? existing.syllabusVersionId ?? null) &&
        other.publicationStatus !== 'ARCHIVED' &&
        (other.nameNormalized === nextNameNorm ||
          (nextCodeNorm && other.codeNormalized === nextCodeNorm))
      ) {
        throw new DuplicateResourceError(
          `A subject with the same name or code already exists in this semester.`,
        );
      }
    }
    const updated: AcademicSubjectEntity = {
      ...existing,
      ...patch,
      id: existing.id,
      collegeId: COLLEGE_ID,
      units: (patch.units ?? existing.units).map((u) => ({ ...u, chapters: [...u.chapters] })),
      sourceInfo:
        patch.sourceInfo !== undefined
          ? patch.sourceInfo
            ? { ...patch.sourceInfo }
            : null
          : existing.sourceInfo
            ? { ...existing.sourceInfo }
            : null,
    };
    this.academicSubjects.set(id, updated);
    return {
      ...updated,
      units: updated.units.map((u) => ({ ...u, chapters: [...u.chapters] })),
      sourceInfo: updated.sourceInfo ? { ...updated.sourceInfo } : null,
    };
  }

  // Academic Hub — Teacher Submissions
  async listAcademicSubmissions(filters?: {
    submittedBy?: string;
    status?: AcademicSubmissionStatus;
  }): Promise<AcademicSubmissionEntity[]> {
    return Array.from(this.academicSubmissions.values())
      .filter(
        (sub) =>
          sub.collegeId === COLLEGE_ID &&
          (!filters?.submittedBy || sub.submittedBy === filters.submittedBy) &&
          (!filters?.status || sub.status === filters.status),
      )
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((sub) => ({
        ...sub,
        proposedData: { ...sub.proposedData },
        sourceInfo: sub.sourceInfo ? { ...sub.sourceInfo } : null,
      }));
  }

  async findAcademicSubmissionById(id: string): Promise<AcademicSubmissionEntity | null> {
    const sub = this.academicSubmissions.get(id);
    if (!sub || sub.collegeId !== COLLEGE_ID) return null;
    return {
      ...sub,
      proposedData: { ...sub.proposedData },
      sourceInfo: sub.sourceInfo ? { ...sub.sourceInfo } : null,
    };
  }

  async createAcademicSubmission(
    submission: AcademicSubmissionEntity,
  ): Promise<AcademicSubmissionEntity> {
    const copy: AcademicSubmissionEntity = {
      ...submission,
      proposedData: { ...submission.proposedData },
      sourceInfo: submission.sourceInfo ? { ...submission.sourceInfo } : null,
    };
    this.academicSubmissions.set(submission.id, copy);
    return {
      ...copy,
      proposedData: { ...copy.proposedData },
      sourceInfo: copy.sourceInfo ? { ...copy.sourceInfo } : null,
    };
  }

  async updateAcademicSubmission(
    id: string,
    patch: Partial<AcademicSubmissionEntity>,
  ): Promise<AcademicSubmissionEntity | null> {
    const existing = this.academicSubmissions.get(id);
    if (!existing || existing.collegeId !== COLLEGE_ID) return null;
    const updated: AcademicSubmissionEntity = {
      ...existing,
      ...patch,
      id: existing.id,
      collegeId: COLLEGE_ID,
      proposedData: patch.proposedData ? { ...patch.proposedData } : { ...existing.proposedData },
      sourceInfo:
        patch.sourceInfo !== undefined
          ? patch.sourceInfo
            ? { ...patch.sourceInfo }
            : null
          : existing.sourceInfo
            ? { ...existing.sourceInfo }
            : null,
    };
    this.academicSubmissions.set(id, updated);
    return {
      ...updated,
      proposedData: { ...updated.proposedData },
      sourceInfo: updated.sourceInfo ? { ...updated.sourceInfo } : null,
    };
  }

  // Academic Hub — Official Research Sources
  async listAcademicResearchSources(filters?: {
    courseCode?: string;
    reviewStatus?: AcademicResearchSourceEntity['reviewStatus'];
    contentCategory?: ResearchContentCategory;
    monitoringEnabled?: boolean;
  }): Promise<AcademicResearchSourceEntity[]> {
    const codeNorm = filters?.courseCode?.trim().toUpperCase();
    return Array.from(this.academicResearchSources.values())
      .filter(
        (s) =>
          s.collegeId === COLLEGE_ID &&
          (!codeNorm || s.courseCode.toUpperCase() === codeNorm || s.courseCode.toUpperCase() === 'ALL') &&
          (!filters?.reviewStatus || s.reviewStatus === filters.reviewStatus) &&
          (!filters?.contentCategory || (s.contentCategory ?? 'OFFICIAL_SOURCES') === filters.contentCategory) &&
          (filters?.monitoringEnabled === undefined || Boolean(s.monitoringEnabled) === filters.monitoringEnabled),
      )
      .sort((a, b) => b.retrievalDate.localeCompare(a.retrievalDate) || a.sourceTitle.localeCompare(b.sourceTitle))
      .map((s) => ({
        ...s,
        discoveredPdfUrls: s.discoveredPdfUrls ? [...s.discoveredPdfUrls] : undefined,
      }));
  }

  async findAcademicResearchSourceById(id: string): Promise<AcademicResearchSourceEntity | null> {
    const s = this.academicResearchSources.get(id);
    if (!s || s.collegeId !== COLLEGE_ID) return null;
    return {
      ...s,
      discoveredPdfUrls: s.discoveredPdfUrls ? [...s.discoveredPdfUrls] : undefined,
    };
  }

  async createAcademicResearchSource(
    source: AcademicResearchSourceEntity,
  ): Promise<AcademicResearchSourceEntity> {
    this.academicResearchSources.set(source.id, {
      ...source,
      discoveredPdfUrls: source.discoveredPdfUrls ? [...source.discoveredPdfUrls] : undefined,
    });
    return {
      ...source,
      discoveredPdfUrls: source.discoveredPdfUrls ? [...source.discoveredPdfUrls] : undefined,
    };
  }

  async updateAcademicResearchSource(
    id: string,
    patch: Partial<AcademicResearchSourceEntity>,
  ): Promise<AcademicResearchSourceEntity | null> {
    const existing = this.academicResearchSources.get(id);
    if (!existing || existing.collegeId !== COLLEGE_ID) return null;
    const updated: AcademicResearchSourceEntity = {
      ...existing,
      ...patch,
      id: existing.id,
      collegeId: COLLEGE_ID,
      discoveredPdfUrls:
        patch.discoveredPdfUrls !== undefined
          ? [...patch.discoveredPdfUrls]
          : existing.discoveredPdfUrls
            ? [...existing.discoveredPdfUrls]
            : undefined,
    };
    this.academicResearchSources.set(id, updated);
    return {
      ...updated,
      discoveredPdfUrls: updated.discoveredPdfUrls ? [...updated.discoveredPdfUrls] : undefined,
    };
  }

  // Research Center — Change Candidates & Version Diffs
  async listResearchCandidates(filters?: {
    sourceId?: string;
    contentCategory?: ResearchContentCategory;
    reviewStatus?: ResearchReviewStatus;
  }): Promise<ResearchCandidateEntity[]> {
    return Array.from(this.researchCandidates.values())
      .filter(
        (c) =>
          c.collegeId === COLLEGE_ID &&
          (!filters?.sourceId || c.sourceId === filters.sourceId) &&
          (!filters?.contentCategory || c.contentCategory === filters.contentCategory) &&
          (!filters?.reviewStatus || c.reviewStatus === filters.reviewStatus),
      )
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((c) => ({
        ...c,
        previousSnapshot: c.previousSnapshot
          ? { ...c.previousSnapshot, discoveredPdfUrls: [...c.previousSnapshot.discoveredPdfUrls] }
          : null,
        newSnapshot: { ...c.newSnapshot, discoveredPdfUrls: [...c.newSnapshot.discoveredPdfUrls] },
      }));
  }

  async findResearchCandidateById(id: string): Promise<ResearchCandidateEntity | null> {
    const c = this.researchCandidates.get(id);
    if (!c || c.collegeId !== COLLEGE_ID) return null;
    return {
      ...c,
      previousSnapshot: c.previousSnapshot
        ? { ...c.previousSnapshot, discoveredPdfUrls: [...c.previousSnapshot.discoveredPdfUrls] }
        : null,
      newSnapshot: { ...c.newSnapshot, discoveredPdfUrls: [...c.newSnapshot.discoveredPdfUrls] },
    };
  }

  async createResearchCandidate(candidate: ResearchCandidateEntity): Promise<ResearchCandidateEntity> {
    for (const existing of this.researchCandidates.values()) {
      if (
        existing.collegeId === candidate.collegeId &&
        existing.sourceId === candidate.sourceId &&
        existing.versionNumber === candidate.versionNumber
      ) {
        throw new DuplicateResourceError(
          `Research candidate version ${candidate.versionNumber} already exists for source ${candidate.sourceId}.`,
        );
      }
    }
    const copy: ResearchCandidateEntity = {
      ...candidate,
      previousSnapshot: candidate.previousSnapshot
        ? {
            ...candidate.previousSnapshot,
            discoveredPdfUrls: [...candidate.previousSnapshot.discoveredPdfUrls],
          }
        : null,
      newSnapshot: {
        ...candidate.newSnapshot,
        discoveredPdfUrls: [...candidate.newSnapshot.discoveredPdfUrls],
      },
    };
    this.researchCandidates.set(candidate.id, copy);
    return copy;
  }

  async updateResearchCandidate(
    id: string,
    patch: Partial<ResearchCandidateEntity>,
  ): Promise<ResearchCandidateEntity | null> {
    const existing = this.researchCandidates.get(id);
    if (!existing || existing.collegeId !== COLLEGE_ID) return null;
    const updated: ResearchCandidateEntity = {
      ...existing,
      ...patch,
      id: existing.id,
      collegeId: COLLEGE_ID,
    };
    this.researchCandidates.set(id, updated);
    return {
      ...updated,
      previousSnapshot: updated.previousSnapshot
        ? {
            ...updated.previousSnapshot,
            discoveredPdfUrls: [...updated.previousSnapshot.discoveredPdfUrls],
          }
        : null,
      newSnapshot: {
        ...updated.newSnapshot,
        discoveredPdfUrls: [...updated.newSnapshot.discoveredPdfUrls],
      },
    };
  }

  // Research Center — Monitor Jobs & Atomic Lock
  async listMonitorJobRuns(limit = 30): Promise<MonitorJobRunEntity[]> {
    return Array.from(this.monitorJobRuns.values())
      .filter((j) => j.collegeId === COLLEGE_ID)
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
      .slice(0, Math.max(1, limit))
      .map((j) => ({ ...j, errors: j.errors.map((e) => ({ ...e })) }));
  }

  async findMonitorJobRunById(id: string): Promise<MonitorJobRunEntity | null> {
    const j = this.monitorJobRuns.get(id);
    if (!j || j.collegeId !== COLLEGE_ID) return null;
    return { ...j, errors: j.errors.map((e) => ({ ...e })) };
  }

  async createMonitorJobRun(job: MonitorJobRunEntity): Promise<MonitorJobRunEntity> {
    const copy: MonitorJobRunEntity = { ...job, errors: job.errors.map((e) => ({ ...e })) };
    this.monitorJobRuns.set(job.id, copy);
    return copy;
  }

  async updateMonitorJobRun(
    id: string,
    patch: Partial<MonitorJobRunEntity>,
  ): Promise<MonitorJobRunEntity | null> {
    const existing = this.monitorJobRuns.get(id);
    if (!existing || existing.collegeId !== COLLEGE_ID) return null;
    const updated: MonitorJobRunEntity = {
      ...existing,
      ...patch,
      id: existing.id,
      collegeId: COLLEGE_ID,
      errors: (patch.errors ?? existing.errors).map((e) => ({ ...e })),
    };
    this.monitorJobRuns.set(id, updated);
    return { ...updated, errors: updated.errors.map((e) => ({ ...e })) };
  }

  async acquireMonitorLock(lockToken: string, jobId: string, ttlMs: number): Promise<boolean> {
    const now = Date.now();
    if (this.monitorLock && this.monitorLock.expiresAtMs > now) {
      return false;
    }
    this.monitorLock = {
      lockToken,
      jobId,
      lockedAtMs: now,
      expiresAtMs: now + ttlMs,
    };
    return true;
  }

  async releaseMonitorLock(lockToken: string): Promise<void> {
    if (this.monitorLock && this.monitorLock.lockToken === lockToken) {
      this.monitorLock = null;
    }
  }

  async getActiveMonitorLock(): Promise<{ jobId: string; lockedAt: string; expiresAt: string } | null> {
    if (!this.monitorLock) return null;
    if (this.monitorLock.expiresAtMs <= Date.now()) {
      this.monitorLock = null;
      return null;
    }
    return {
      jobId: this.monitorLock.jobId,
      lockedAt: new Date(this.monitorLock.lockedAtMs).toISOString(),
      expiresAt: new Date(this.monitorLock.expiresAtMs).toISOString(),
    };
  }

  // Research Center — Scheduler State & Admin Notifications
  async getResearchSchedulerState(): Promise<ResearchSchedulerState> {
    return { ...this.schedulerState };
  }

  async updateResearchSchedulerState(
    state: ResearchSchedulerState,
  ): Promise<ResearchSchedulerState> {
    this.schedulerState = { ...state };
    return { ...this.schedulerState };
  }

  async listResearchNotifications(filters?: {
    unreadOnly?: boolean;
    limit?: number;
  }): Promise<ResearchNotificationEntity[]> {
    return Array.from(this.researchNotifications.values())
      .filter((n) => n.collegeId === COLLEGE_ID && (!filters?.unreadOnly || !n.readAt))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, Math.max(1, filters?.limit ?? 50))
      .map((n) => ({ ...n }));
  }

  async createResearchNotification(
    notification: ResearchNotificationEntity,
  ): Promise<ResearchNotificationEntity> {
    this.researchNotifications.set(notification.id, { ...notification });
    return { ...notification };
  }

  async markResearchNotificationRead(
    id: string,
    readBy: string,
    readAt: string,
  ): Promise<ResearchNotificationEntity | null> {
    const existing = this.researchNotifications.get(id);
    if (!existing || existing.collegeId !== COLLEGE_ID) return null;
    const updated: ResearchNotificationEntity = { ...existing, readAt, readBy };
    this.researchNotifications.set(id, updated);
    return { ...updated };
  }

  // Google Gmail OAuth 2.0 encrypted-at-rest credentials & one-time bootstrap seal
  async getGoogleOAuthCredential(): Promise<GoogleOAuthCredentialEntity | null> {
    if (!this.googleOAuthCredential) return null;
    return {
      ...this.googleOAuthCredential,
      scopes: [...this.googleOAuthCredential.scopes],
      encryptedRefreshToken: { ...this.googleOAuthCredential.encryptedRefreshToken },
      encryptedAccessToken: this.googleOAuthCredential.encryptedAccessToken
        ? { ...this.googleOAuthCredential.encryptedAccessToken }
        : null,
    };
  }

  async saveGoogleOAuthCredential(
    cred: GoogleOAuthCredentialEntity,
  ): Promise<GoogleOAuthCredentialEntity> {
    this.googleOAuthCredential = {
      ...cred,
      collegeId: COLLEGE_ID,
      scopes: [...cred.scopes],
      encryptedRefreshToken: { ...cred.encryptedRefreshToken },
      encryptedAccessToken: cred.encryptedAccessToken ? { ...cred.encryptedAccessToken } : null,
    };
    return (await this.getGoogleOAuthCredential())!;
  }

  async deleteGoogleOAuthCredential(): Promise<boolean> {
    const existed = this.googleOAuthCredential !== null;
    this.googleOAuthCredential = null;
    return existed;
  }

  async isGmailBootstrapCompleted(): Promise<boolean> {
    return this.gmailBootstrapCompleted;
  }

  async markGmailBootstrapCompleted(_completedAt: string, _connectedByUserId: string): Promise<void> {
    this.gmailBootstrapCompleted = true;
  }
}

export const memoryRepository = new MemoryRepository();
