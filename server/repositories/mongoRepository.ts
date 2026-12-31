import { Collection, Db } from 'mongodb';
import { closeDatabase, getDatabase, isDuplicateKeyError, pingDatabase } from '../db/mongoClient';
import { DOCUMENT_CHUNKS_VECTOR_INDEX_NAME } from '../db/vectorIndexDefinition';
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
import { escapeRegex } from '../utils/security';
import { CampusGenieRepository, DuplicateResourceError } from './interfaces';

type WithStringId<T> = Omit<T, 'id'> & { _id: string };

const DEFAULT_USAGE_LIMITS: UsageLimitsEntity = {
  chatDailyLimit: 30,
  plannerDailyLimit: 5,
  notesAiDailyLimit: 15,
  resetTimezone: 'Asia/Kolkata',
};

const DEFAULT_MODEL_CONFIG: ModelConfigEntity = {
  chatModel: 'gemini-helium',
  plannerModel: 'gemini-helium',
  notesModel: 'gemini-helium',
  embeddingModel: 'gemini-embedding-2',
};

const LEGACY_PLACEHOLDER_MODELS = new Set(['not-configured-stage4', 'not-configured-stage5', 'not-configured-stage6']);

interface DocumentMetaDoc {
  _id: string;
  collegeId: typeof COLLEGE_ID;
  title: string;
  description: string;
  documentType: DocumentEntity['documentType'];
  courseId?: string | null;
  semesterId?: string | null;
  subjectId?: string | null;
  materialType?: DocumentEntity['materialType'];
  sourceType?: DocumentEntity['sourceType'];
  submittedBy: string;
  approvalStatus: DocumentApprovalStatus;
  processingState?: DocumentProcessingState;
  currentVersionId: string;
  retiredAt?: string | null;
  retiredBy?: string | null;
  lastErrorCode?: string | null;
  createdAt: string;
  updatedAt: string;
}

interface DocumentVersionDoc extends Omit<DocumentVersionEntity, 'versionId'> {
  _id: string;
  collegeId: typeof COLLEGE_ID;
  documentId: string;
  approvalLockToken?: string | null;
  approvalLockedAt?: string | null;
}

type DocumentChunkDoc = Omit<DocumentChunkEntity, 'id'> & { _id: string };

interface RevokedTokenDoc {
  _id: string;
  userId: string;
  revokedAt: string;
  expiresAt: Date;
}

interface ResetTokenDoc {
  _id: string; // tokenHash (SHA-256)
  userId: string;
  createdAt: string;
  expiresAt: Date;
  usedAt: string | null;
}

interface AdminSetupTokenDoc {
  _id: string; // tokenHash (SHA-256)
  purpose: AdminSetupTokenEntity['purpose'];
  email: string;
  userId: string | null;
  invitedBy: string | null;
  createdAt: string;
  expiresAt: Date;
  verifiedAt: string | null;
  usedAt: string | null;
  failedAttempts?: number;
  resendCount?: number;
  lastSentAt?: string | null;
}

interface ExportJobDoc {
  _id: string;
  userId: string;
  format: 'json' | 'pdf';
  status: ExportJobEntity['status'];
  payload?: unknown;
  createdAt: string;
  expiresAt: Date;
}

interface UsageCounterDoc extends UsageCounterEntity {
  _id: string;
}

interface AppSettingDoc {
  _id: string;
  [key: string]: unknown;
}

function fromDocId<T extends { id: string }>(doc: WithStringId<T> | null): T | null {
  if (!doc) return null;
  const { _id, ...rest } = doc;
  return { id: _id, ...rest } as unknown as T;
}

function fromDocList<T extends { id: string }>(docs: WithStringId<T>[]): T[] {
  return docs.map(({ _id, ...rest }) => ({ id: _id, ...rest }) as unknown as T);
}

/**
 * MongoDB Atlas repository using the official `mongodb` Node.js driver.
 * Enforces collegeId + owner isolation, atomic operations, split documentVersions,
 * and zero silent fallback to memory.
 */
export class MongoRepository implements CampusGenieRepository {
  readonly storageKind = 'mongodb-atlas' as const;

  private get db(): Db {
    return getDatabase();
  }

  private col<T extends { _id: string }>(name: string): Collection<T> {
    return this.db.collection<T>(name);
  }

  async ping(): Promise<boolean> {
    return pingDatabase();
  }

  async close(): Promise<void> {
    await closeDatabase();
  }

  // Users
  async findUserById(id: string): Promise<UserEntity | null> {
    const doc = await this.col<WithStringId<UserEntity>>('users').findOne({
      _id: id,
      collegeId: COLLEGE_ID,
    });
    return fromDocId(doc);
  }

  async findUserByEmail(email: string): Promise<UserEntity | null> {
    const normalized = email.trim().toLowerCase();
    const doc = await this.col<WithStringId<UserEntity>>('users').findOne({
      collegeId: COLLEGE_ID,
      email: normalized,
    });
    return fromDocId(doc);
  }

  async findAdminByPasscodeFingerprint(fingerprint: string): Promise<UserEntity | null> {
    const doc = await this.col<WithStringId<UserEntity>>('users').findOne({
      collegeId: COLLEGE_ID,
      adminPasscodeFingerprint: fingerprint,
    });
    return fromDocId(doc);
  }

  async listUsers(): Promise<UserEntity[]> {
    const docs = await this.col<WithStringId<UserEntity>>('users')
      .find({ collegeId: COLLEGE_ID })
      .sort({ createdAt: -1 })
      .toArray();
    return fromDocList(docs);
  }

  async countAdmins(): Promise<number> {
    return this.col<WithStringId<UserEntity>>('users').countDocuments({
      collegeId: COLLEGE_ID,
      role: 'ADMIN',
    });
  }

  async createUser(user: UserEntity): Promise<UserEntity> {
    const { id, ...rest } = user;
    const record: WithStringId<UserEntity> = {
      _id: id,
      ...rest,
      email: rest.email.trim().toLowerCase(),
      collegeId: COLLEGE_ID,
    };
    try {
      await this.col<WithStringId<UserEntity>>('users').insertOne(record);
      return { ...user, email: record.email, collegeId: COLLEGE_ID };
    } catch (err) {
      if (isDuplicateKeyError(err)) {
        throw new DuplicateResourceError('Duplicate email address.');
      }
      throw err;
    }
  }

  async updateUser(
    id: string,
    patch: Partial<UserEntity>,
    options?: { incrementTokenVersion?: boolean },
  ): Promise<UserEntity | null> {
    const { id: _id, collegeId: _cid, tokenVersion: explicitTv, ...safeFields } = patch;
    const updateDoc: Record<string, unknown> = {};
    const setFields: Record<string, unknown> = { ...safeFields };
    if (typeof setFields.email === 'string') {
      setFields.email = setFields.email.trim().toLowerCase();
    }
    if (options?.incrementTokenVersion) {
      updateDoc.$inc = { tokenVersion: 1 };
    } else if (explicitTv !== undefined) {
      setFields.tokenVersion = explicitTv;
    }
    if (Object.keys(setFields).length > 0) {
      updateDoc.$set = setFields;
    }
    if (Object.keys(updateDoc).length === 0) {
      return this.findUserById(id);
    }

    try {
      const updated = await this.col<WithStringId<UserEntity>>('users').findOneAndUpdate(
        { _id: id, collegeId: COLLEGE_ID },
        updateDoc,
        { returnDocument: 'after' },
      );
      return fromDocId(updated);
    } catch (err) {
      if (isDuplicateKeyError(err)) {
        throw new DuplicateResourceError('Duplicate email address.');
      }
      throw err;
    }
  }

  async listStudentRoster(): Promise<StudentRosterRecord[]> {
    const docs = await this.col<WithStringId<StudentRosterRecord>>('studentRoster')
      .find({ collegeId: COLLEGE_ID })
      .sort({ _id: 1 })
      .toArray();
    return fromDocList(docs);
  }

  async findStudentRosterRecord(collegeStudentId: string): Promise<StudentRosterRecord | null> {
    const exactId = collegeStudentId.trim();
    const doc = await this.col<WithStringId<StudentRosterRecord>>('studentRoster').findOne({
      _id: exactId,
      collegeId: COLLEGE_ID,
    });
    return fromDocId(doc);
  }

  async saveStudentRosterRecords(records: StudentRosterRecord[]): Promise<number> {
    if (records.length === 0) return 0;
    const operations = records.map((record) => {
      const exactId = record.id.trim();
      const { id: _id, ...rest } = record;
      return {
        updateOne: {
          filter: { _id: exactId, collegeId: COLLEGE_ID },
          update: { $set: { ...rest, id: exactId, collegeId: COLLEGE_ID } },
          upsert: true,
        },
      };
    });
    const result = await this.col<StudentRosterRecord & { _id: string }>('studentRoster').bulkWrite(operations);
    return result.upsertedCount + result.modifiedCount;
  }

  // Atomic one-time Admin bootstrap lock via appSettings unique _id
  async hasAdminBootstrapLock(): Promise<boolean> {
    const lock = await this.col<AppSettingDoc>('appSettings').findOne({
      _id: 'adminBootstrapLock',
    });
    return Boolean(lock);
  }

  async isAdminBootstrapPermanentlyDisabled(): Promise<boolean> {
    const lock = await this.col<AppSettingDoc>('appSettings').findOne({
      _id: 'adminBootstrapLock',
    });
    return Boolean(lock && lock.permanentlyDisabled === true);
  }

  async claimAdminBootstrapLock(claimedByUserId: string): Promise<boolean> {
    try {
      await this.col<AppSettingDoc>('appSettings').insertOne({
        _id: 'adminBootstrapLock',
        claimedByUserId,
        claimedAt: new Date().toISOString(),
        permanentlyDisabled: false,
      });
      return true;
    } catch (err) {
      if (isDuplicateKeyError(err)) {
        return false;
      }
      throw err;
    }
  }

  async permanentlySealAdminBootstrap(claimedByUserId: string, sealedAt: string): Promise<void> {
    await this.col<AppSettingDoc>('appSettings').updateOne(
      { _id: 'adminBootstrapLock', claimedByUserId },
      { $set: { permanentlyDisabled: true, sealedAt } },
    );
  }

  async releaseAdminBootstrapLock(claimedByUserId: string): Promise<void> {
    await this.col<AppSettingDoc>('appSettings').deleteOne({
      _id: 'adminBootstrapLock',
      claimedByUserId,
      permanentlyDisabled: { $ne: true },
    });
  }

  // Admin setup / email-verification / invite / passcode-reset tokens (TTL + atomic single-use)
  async saveAdminSetupToken(record: AdminSetupTokenEntity): Promise<void> {
    const doc: AdminSetupTokenDoc = {
      _id: record.tokenHash,
      purpose: record.purpose,
      email: record.email.trim().toLowerCase(),
      userId: record.userId,
      invitedBy: record.invitedBy,
      createdAt: record.createdAt,
      expiresAt: new Date(record.expiresAt),
      verifiedAt: record.verifiedAt,
      usedAt: record.usedAt,
      failedAttempts: record.failedAttempts ?? 0,
      resendCount: record.resendCount ?? 0,
      lastSentAt: record.lastSentAt ?? record.createdAt,
    };
    await this.col<AdminSetupTokenDoc>('adminSetupTokens').insertOne(doc);
  }

  async findAdminSetupTokenByHash(hash: string): Promise<AdminSetupTokenEntity | null> {
    const doc = await this.col<AdminSetupTokenDoc>('adminSetupTokens').findOne({ _id: hash });
    if (!doc) return null;
    return {
      tokenHash: doc._id,
      purpose: doc.purpose,
      email: doc.email,
      userId: doc.userId,
      invitedBy: doc.invitedBy,
      createdAt: doc.createdAt,
      expiresAt: doc.expiresAt.toISOString(),
      verifiedAt: doc.verifiedAt,
      usedAt: doc.usedAt,
      failedAttempts: doc.failedAttempts ?? 0,
      resendCount: doc.resendCount ?? 0,
      lastSentAt: doc.lastSentAt ?? doc.createdAt,
    };
  }

  async findLatestStudentEmailOtp(email: string): Promise<AdminSetupTokenEntity | null> {
    const doc = await this.col<AdminSetupTokenDoc>('adminSetupTokens').findOne(
      { purpose: 'STUDENT_EMAIL_VERIFY', email: email.trim().toLowerCase(), usedAt: null },
      { sort: { createdAt: -1 } },
    );
    if (!doc) return null;
    return { tokenHash: doc._id, purpose: doc.purpose, email: doc.email, userId: doc.userId, invitedBy: doc.invitedBy, createdAt: doc.createdAt, expiresAt: doc.expiresAt.toISOString(), verifiedAt: doc.verifiedAt, usedAt: doc.usedAt, failedAttempts: doc.failedAttempts ?? 0, resendCount: doc.resendCount ?? 0, lastSentAt: doc.lastSentAt ?? doc.createdAt };
  }

  async claimStudentEmailOtpResend(hash: string, now: string, cooldownMs: number, maxResends: number): Promise<boolean> {
    const nowDate = new Date(now);
    const cutoff = new Date(nowDate.getTime() - cooldownMs);
    const result = await this.col<AdminSetupTokenDoc>('adminSetupTokens').updateOne(
      {
        _id: hash,
        purpose: 'STUDENT_EMAIL_VERIFY',
        usedAt: null,
        resendCount: { $lt: maxResends },
        $or: [
          { lastSentAt: { $lte: cutoff.toISOString() } },
          { lastSentAt: { $exists: false }, createdAt: { $lte: cutoff.toISOString() } },
        ],
      },
      { $set: { usedAt: now, lastSentAt: now }, $inc: { resendCount: 1 } },
    );
    return result.modifiedCount === 1;
  }

  async rollbackStudentEmailOtpResend(hash: string, claimedAt: string, previousLastSentAt: string, previousResendCount: number): Promise<boolean> {
    const result = await this.col<AdminSetupTokenDoc>('adminSetupTokens').updateOne(
      { _id: hash, purpose: 'STUDENT_EMAIL_VERIFY', usedAt: claimedAt },
      { $set: { usedAt: null, lastSentAt: previousLastSentAt, resendCount: previousResendCount } },
    );
    return result.modifiedCount === 1;
  }

  async incrementStudentEmailOtpAttempts(hash: string, maxAttempts: number): Promise<number | null> {
    const doc = await this.col<AdminSetupTokenDoc>('adminSetupTokens').findOneAndUpdate(
      { _id: hash, purpose: 'STUDENT_EMAIL_VERIFY', usedAt: null, expiresAt: { $gt: new Date() }, failedAttempts: { $lt: maxAttempts } },
      { $inc: { failedAttempts: 1 } },
      { returnDocument: 'after' },
    );
    return doc ? (doc.failedAttempts ?? 0) : null;
  }

  async markAdminSetupTokenVerified(
    hash: string,
    verifiedAt: string,
  ): Promise<AdminSetupTokenEntity | null> {
    const doc = await this.col<AdminSetupTokenDoc>('adminSetupTokens').findOneAndUpdate(
      {
        _id: hash,
        usedAt: null,
        expiresAt: { $gt: new Date() },
      },
      { $set: { verifiedAt } },
      { returnDocument: 'after' },
    );
    if (!doc) return null;
    return {
      tokenHash: doc._id,
      purpose: doc.purpose,
      email: doc.email,
      userId: doc.userId,
      invitedBy: doc.invitedBy,
      createdAt: doc.createdAt,
      expiresAt: doc.expiresAt.toISOString(),
      verifiedAt: doc.verifiedAt,
      usedAt: doc.usedAt,
    };
  }

  async consumeAdminSetupToken(
    hash: string,
    usedAt: string,
    expectedPurpose?: AdminSetupTokenEntity['purpose'],
  ): Promise<AdminSetupTokenEntity | null> {
    const filter: Record<string, unknown> = {
      _id: hash,
      usedAt: null,
      expiresAt: { $gt: new Date() },
    };
    if (expectedPurpose) {
      filter.purpose = expectedPurpose;
    }
    const doc = await this.col<AdminSetupTokenDoc>('adminSetupTokens').findOneAndUpdate(
      filter,
      { $set: { usedAt } },
      { returnDocument: 'after' },
    );
    if (!doc) return null;
    return {
      tokenHash: doc._id,
      purpose: doc.purpose,
      email: doc.email,
      userId: doc.userId,
      invitedBy: doc.invitedBy,
      createdAt: doc.createdAt,
      expiresAt: doc.expiresAt.toISOString(),
      verifiedAt: doc.verifiedAt,
      usedAt: doc.usedAt,
    };
  }

  // Token revocation (TTL-indexed collection)
  async revokeJti(jti: string, userId: string, expiresAt: string): Promise<void> {
    const record: RevokedTokenDoc = {
      _id: jti,
      userId,
      revokedAt: new Date().toISOString(),
      expiresAt: new Date(expiresAt),
    };
    await this.col<RevokedTokenDoc>('revokedTokens').updateOne(
      { _id: jti },
      { $setOnInsert: record },
      { upsert: true },
    );
  }

  async isJtiRevoked(jti: string): Promise<boolean> {
    const doc = await this.col<RevokedTokenDoc>('revokedTokens').findOne({
      _id: jti,
      expiresAt: { $gt: new Date() },
    });
    return Boolean(doc);
  }

  // Password reset tokens (TTL + atomic single-use)
  async saveResetToken(record: PasswordResetTokenEntity): Promise<void> {
    const doc: ResetTokenDoc = {
      _id: record.tokenHash,
      userId: record.userId,
      createdAt: record.createdAt,
      expiresAt: new Date(record.expiresAt),
      usedAt: record.usedAt,
    };
    await this.col<ResetTokenDoc>('passwordResetTokens').insertOne(doc);
  }

  async findResetTokenByHash(hash: string): Promise<PasswordResetTokenEntity | null> {
    const doc = await this.col<ResetTokenDoc>('passwordResetTokens').findOne({ _id: hash });
    if (!doc) return null;
    return {
      tokenHash: doc._id,
      userId: doc.userId,
      createdAt: doc.createdAt,
      expiresAt: doc.expiresAt.toISOString(),
      usedAt: doc.usedAt,
    };
  }

  async consumeResetToken(hash: string, usedAt: string): Promise<PasswordResetTokenEntity | null> {
    const doc = await this.col<ResetTokenDoc>('passwordResetTokens').findOneAndUpdate(
      {
        _id: hash,
        usedAt: null,
        expiresAt: { $gt: new Date() },
      },
      { $set: { usedAt } },
      { returnDocument: 'after' },
    );
    if (!doc) return null;
    return {
      tokenHash: doc._id,
      userId: doc.userId,
      createdAt: doc.createdAt,
      expiresAt: doc.expiresAt.toISOString(),
      usedAt: doc.usedAt,
    };
  }

  // Conversations & messages (owner-scoped)
  async listConversationsByUser(userId: string): Promise<ConversationEntity[]> {
    const docs = await this.col<WithStringId<ConversationEntity>>('conversations')
      .find({ collegeId: COLLEGE_ID, userId })
      .sort({ updatedAt: -1 })
      .toArray();
    return fromDocList(docs);
  }

  async findConversationByIdForUser(
    id: string,
    userId: string,
  ): Promise<ConversationEntity | null> {
    const doc = await this.col<WithStringId<ConversationEntity>>('conversations').findOne({
      _id: id,
      collegeId: COLLEGE_ID,
      userId,
    });
    return fromDocId(doc);
  }

  async createConversation(conv: ConversationEntity): Promise<ConversationEntity> {
    const { id, ...rest } = conv;
    await this.col<WithStringId<ConversationEntity>>('conversations').insertOne({
      _id: id,
      ...rest,
      collegeId: COLLEGE_ID,
    });
    return { ...conv, collegeId: COLLEGE_ID };
  }

  async updateConversationForUser(
    id: string,
    userId: string,
    patch: Partial<Pick<ConversationEntity, 'title' | 'updatedAt'>>,
  ): Promise<ConversationEntity | null> {
    const updated = await this.col<WithStringId<ConversationEntity>>(
      'conversations',
    ).findOneAndUpdate(
      { _id: id, collegeId: COLLEGE_ID, userId },
      { $set: patch },
      { returnDocument: 'after' },
    );
    return fromDocId(updated);
  }

  async deleteConversationForUser(id: string, userId: string): Promise<boolean> {
    const res = await this.col<WithStringId<ConversationEntity>>('conversations').deleteOne({
      _id: id,
      collegeId: COLLEGE_ID,
      userId,
    });
    if (res.deletedCount === 0) return false;
    await this.col<WithStringId<MessageEntity>>('messages').deleteMany({
      collegeId: COLLEGE_ID,
      conversationId: id,
      userId,
    });
    return true;
  }

  async deleteAllConversationsForUser(userId: string): Promise<number> {
    const res = await this.col<WithStringId<ConversationEntity>>('conversations').deleteMany({
      collegeId: COLLEGE_ID,
      userId,
    });
    await this.col<WithStringId<MessageEntity>>('messages').deleteMany({
      collegeId: COLLEGE_ID,
      userId,
    });
    return res.deletedCount;
  }

  async listMessagesForConversation(
    conversationId: string,
    userId: string,
  ): Promise<MessageEntity[]> {
    const docs = await this.col<WithStringId<MessageEntity>>('messages')
      .find({ collegeId: COLLEGE_ID, conversationId, userId })
      .sort({ createdAt: 1 })
      .toArray();
    return fromDocList(docs);
  }

  async createMessage(msg: MessageEntity): Promise<MessageEntity> {
    const { id, ...rest } = msg;
    await this.col<WithStringId<MessageEntity>>('messages').insertOne({
      _id: id,
      ...rest,
      collegeId: COLLEGE_ID,
    });
    return { ...msg, collegeId: COLLEGE_ID };
  }

  async deleteMessageForUser(
    conversationId: string,
    messageId: string,
    userId: string,
  ): Promise<boolean> {
    const res = await this.col<WithStringId<MessageEntity>>('messages').deleteOne({
      _id: messageId,
      collegeId: COLLEGE_ID,
      conversationId,
      userId,
    });
    return res.deletedCount > 0;
  }

  // Study plans (owner-scoped)
  async listStudyPlansByUser(userId: string): Promise<StudyPlanEntity[]> {
    const docs = await this.col<WithStringId<StudyPlanEntity>>('studyPlans')
      .find({ collegeId: COLLEGE_ID, userId })
      .sort({ updatedAt: -1 })
      .toArray();
    return fromDocList(docs);
  }

  async findStudyPlanByIdForUser(id: string, userId: string): Promise<StudyPlanEntity | null> {
    const doc = await this.col<WithStringId<StudyPlanEntity>>('studyPlans').findOne({
      _id: id,
      collegeId: COLLEGE_ID,
      userId,
    });
    return fromDocId(doc);
  }

  async createStudyPlan(plan: StudyPlanEntity): Promise<StudyPlanEntity> {
    const { id, ...rest } = plan;
    await this.col<WithStringId<StudyPlanEntity>>('studyPlans').insertOne({
      _id: id,
      ...rest,
      collegeId: COLLEGE_ID,
    });
    return { ...plan, collegeId: COLLEGE_ID };
  }

  async updateStudyPlanForUser(
    id: string,
    userId: string,
    patch: Partial<Pick<StudyPlanEntity, 'title' | 'days' | 'updatedAt'>>,
  ): Promise<StudyPlanEntity | null> {
    const updated = await this.col<WithStringId<StudyPlanEntity>>('studyPlans').findOneAndUpdate(
      { _id: id, collegeId: COLLEGE_ID, userId },
      { $set: patch },
      { returnDocument: 'after' },
    );
    return fromDocId(updated);
  }

  async deleteStudyPlanForUser(id: string, userId: string): Promise<boolean> {
    const res = await this.col<WithStringId<StudyPlanEntity>>('studyPlans').deleteOne({
      _id: id,
      collegeId: COLLEGE_ID,
      userId,
    });
    return res.deletedCount > 0;
  }

  // Personal notes (strictly owner-scoped — excluded from official RAG & Admin)
  async listNotesByUser(userId: string, query?: string): Promise<PersonalNoteEntity[]> {
    const filter: Record<string, unknown> = { collegeId: COLLEGE_ID, userId };
    const trimmed = (query || '').trim();
    if (trimmed) {
      const safeRegex = { $regex: escapeRegex(trimmed), $options: 'i' };
      filter.$or = [
        { title: safeRegex },
        { subject: safeRegex },
        { content: safeRegex },
        { tags: safeRegex },
      ];
    }
    const docs = await this.col<WithStringId<PersonalNoteEntity>>('studentNotes')
      .find(filter)
      .sort({ updatedAt: -1 })
      .toArray();
    return fromDocList(docs);
  }

  async findNoteByIdForUser(id: string, userId: string): Promise<PersonalNoteEntity | null> {
    const doc = await this.col<WithStringId<PersonalNoteEntity>>('studentNotes').findOne({
      _id: id,
      collegeId: COLLEGE_ID,
      userId,
    });
    return fromDocId(doc);
  }

  async createNote(note: PersonalNoteEntity): Promise<PersonalNoteEntity> {
    const { id, ...rest } = note;
    await this.col<WithStringId<PersonalNoteEntity>>('studentNotes').insertOne({
      _id: id,
      ...rest,
      collegeId: COLLEGE_ID,
    });
    return { ...note, collegeId: COLLEGE_ID };
  }

  async updateNoteForUser(
    id: string,
    userId: string,
    patch: Partial<Pick<PersonalNoteEntity, 'title' | 'subject' | 'content' | 'tags' | 'updatedAt'>>,
  ): Promise<PersonalNoteEntity | null> {
    const updated = await this.col<WithStringId<PersonalNoteEntity>>(
      'studentNotes',
    ).findOneAndUpdate(
      { _id: id, collegeId: COLLEGE_ID, userId },
      { $set: patch },
      { returnDocument: 'after' },
    );
    return fromDocId(updated);
  }

  async deleteNoteForUser(id: string, userId: string): Promise<boolean> {
    const res = await this.col<WithStringId<PersonalNoteEntity>>('studentNotes').deleteOne({
      _id: id,
      collegeId: COLLEGE_ID,
      userId,
    });
    return res.deletedCount > 0;
  }

  // Events
  async listApprovedEvents(): Promise<EventEntity[]> {
    const docs = await this.col<WithStringId<EventEntity>>('events')
      .find({ collegeId: COLLEGE_ID, status: 'APPROVED' })
      .sort({ startDate: 1 })
      .toArray();
    return fromDocList(docs);
  }

  async listAllEvents(): Promise<EventEntity[]> {
    const docs = await this.col<WithStringId<EventEntity>>('events')
      .find({ collegeId: COLLEGE_ID })
      .sort({ startDate: 1 })
      .toArray();
    return fromDocList(docs);
  }

  async findEventById(id: string): Promise<EventEntity | null> {
    const doc = await this.col<WithStringId<EventEntity>>('events').findOne({
      _id: id,
      collegeId: COLLEGE_ID,
    });
    return fromDocId(doc);
  }

  async createEvent(event: EventEntity): Promise<EventEntity> {
    const { id, ...rest } = event;
    await this.col<WithStringId<EventEntity>>('events').insertOne({
      _id: id,
      ...rest,
      collegeId: COLLEGE_ID,
    });
    return { ...event, collegeId: COLLEGE_ID };
  }

  async updateEvent(id: string, patch: Partial<EventEntity>): Promise<EventEntity | null> {
    const { id: _id, collegeId: _cid, ...safePatch } = patch;
    const updated = await this.col<WithStringId<EventEntity>>('events').findOneAndUpdate(
      { _id: id, collegeId: COLLEGE_ID },
      { $set: safePatch },
      { returnDocument: 'after' },
    );
    return fromDocId(updated);
  }

  async deleteEvent(id: string): Promise<boolean> {
    const res = await this.col<WithStringId<EventEntity>>('events').deleteOne({
      _id: id,
      collegeId: COLLEGE_ID,
    });
    return res.deletedCount > 0;
  }

  // Documents split across `documents` and `documentVersions` collections
  private async assembleDocument(meta: DocumentMetaDoc): Promise<DocumentEntity> {
    const versionDocs = await this.col<DocumentVersionDoc>('documentVersions')
      .find({ collegeId: COLLEGE_ID, documentId: meta._id })
      .sort({ versionNumber: 1 })
      .toArray();
    const versions: DocumentVersionEntity[] = versionDocs.map(
      ({
        _id,
        collegeId: _cid,
        documentId: _did,
        approvalLockToken: _alt,
        approvalLockedAt: _ala,
        ...rest
      }) => ({
        versionId: _id,
        ...rest,
      }),
    );
    const { _id, ...docRest } = meta;
    return { id: _id, ...docRest, versions };
  }

  async listDocuments(): Promise<DocumentEntity[]> {
    const metas = await this.col<DocumentMetaDoc>('documents')
      .find({ collegeId: COLLEGE_ID })
      .sort({ updatedAt: -1 })
      .toArray();
    return Promise.all(metas.map((m) => this.assembleDocument(m)));
  }

  async listDocumentsBySubmitter(userId: string): Promise<DocumentEntity[]> {
    const metas = await this.col<DocumentMetaDoc>('documents')
      .find({ collegeId: COLLEGE_ID, submittedBy: userId })
      .sort({ updatedAt: -1 })
      .toArray();
    return Promise.all(metas.map((m) => this.assembleDocument(m)));
  }

  async listPendingDocuments(): Promise<DocumentEntity[]> {
    const metas = await this.col<DocumentMetaDoc>('documents')
      .find({ collegeId: COLLEGE_ID, approvalStatus: 'PENDING' })
      .sort({ createdAt: -1 })
      .toArray();
    return Promise.all(metas.map((m) => this.assembleDocument(m)));
  }

  async findDocumentById(id: string): Promise<DocumentEntity | null> {
    const meta = await this.col<DocumentMetaDoc>('documents').findOne({
      _id: id,
      collegeId: COLLEGE_ID,
    });
    if (!meta) return null;
    return this.assembleDocument(meta);
  }

  async updateDocumentCourseScope(documentId: string, courseId: string, updatedAt: string): Promise<DocumentEntity | null> {
    const result = await this.col<DocumentMetaDoc>('documents').updateOne(
      { _id: documentId, collegeId: COLLEGE_ID },
      { $set: { courseId, updatedAt } },
    );
    if (result.matchedCount === 0) return null;
    await this.col<WithStringId<DocumentChunkEntity>>('documentChunks').updateMany(
      { collegeId: COLLEGE_ID, documentId },
      { $set: { courseId, updatedAt } },
    );
    return this.findDocumentById(documentId);
  }

  async findActiveDocumentByChecksum(checksumSha256: string): Promise<DocumentEntity | null> {
    const version = await this.col<DocumentVersionDoc>('documentVersions').findOne({
      collegeId: COLLEGE_ID,
      checksumSha256,
      approvalStatus: { $ne: 'REJECTED' },
      processingState: { $nin: ['BLOCKED', 'RETIRED', 'SUPERSEDED'] },
    });
    if (!version) return null;
    return this.findDocumentById(version.documentId);
  }

  async claimUploadChecksum(
    checksumSha256: string,
    lockToken: string,
    userId: string,
  ): Promise<boolean> {
    const lockId = `upload-lock:${COLLEGE_ID}:${checksumSha256}`;
    const nowMs = Date.now();
    // Prune expired abandoned lock before atomic insertOne (enforced across processes via unique _id).
    await this.col<AppSettingDoc>('appSettings').deleteOne({
      _id: lockId,
      expiresAtMs: { $lt: nowMs },
    });
    try {
      await this.col<AppSettingDoc>('appSettings').insertOne({
        _id: lockId,
        collegeId: COLLEGE_ID,
        checksumSha256,
        lockToken,
        userId,
        createdAt: new Date(nowMs).toISOString(),
        expiresAtMs: nowMs + 5 * 60 * 1000,
      });
      return true;
    } catch (err) {
      if (isDuplicateKeyError(err)) {
        return false;
      }
      throw err;
    }
  }

  async releaseUploadChecksum(checksumSha256: string, lockToken: string): Promise<void> {
    await this.col<AppSettingDoc>('appSettings').deleteOne({
      _id: `upload-lock:${COLLEGE_ID}:${checksumSha256}`,
      lockToken,
    });
  }

  async createDocument(doc: DocumentEntity): Promise<DocumentEntity> {
    const { id, versions, ...meta } = doc;
    const metaDoc: DocumentMetaDoc = { _id: id, ...meta, collegeId: COLLEGE_ID };
    await this.col<DocumentMetaDoc>('documents').insertOne(metaDoc);
    if (versions.length > 0) {
      const versionDocs: DocumentVersionDoc[] = versions.map(({ versionId, ...v }) => ({
        _id: versionId,
        collegeId: COLLEGE_ID,
        documentId: id,
        ...v,
      }));
      try {
        await this.col<DocumentVersionDoc>('documentVersions').insertMany(versionDocs);
      } catch (err) {
        // Compensate partial metadata insert if documentVersions write fails
        await this.col<DocumentMetaDoc>('documents')
          .deleteOne({ _id: id, collegeId: COLLEGE_ID })
          .catch(() => undefined);
        throw err;
      }
    }
    return this.assembleDocument(metaDoc);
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
    const meta = await this.col<DocumentMetaDoc>('documents').findOne({
      _id: documentId,
      collegeId: COLLEGE_ID,
    });
    if (!meta) return null;

    if (params.isCurrentApproved) {
      await this.col<DocumentVersionDoc>('documentVersions').updateMany(
        { collegeId: COLLEGE_ID, documentId, _id: { $ne: meta.currentVersionId } },
        { $set: { isCurrentApproved: false } },
      );
    }

    await this.col<DocumentVersionDoc>('documentVersions').updateOne(
      { _id: meta.currentVersionId, collegeId: COLLEGE_ID, documentId },
      {
        $set: {
          approvalStatus: params.approvalStatus,
          reviewedBy: params.reviewedBy,
          reviewedAt: params.reviewedAt,
          rejectionReason: params.rejectionReason,
          isCurrentApproved: params.isCurrentApproved,
        },
      },
    );

    const updated = await this.col<DocumentMetaDoc>('documents').findOneAndUpdate(
      { _id: documentId, collegeId: COLLEGE_ID },
      { $set: { approvalStatus: params.approvalStatus, updatedAt: params.reviewedAt } },
      { returnDocument: 'after' },
    );
    return updated ? this.assembleDocument(updated) : null;
  }

  async restoreDocumentVersion(
    documentId: string,
    newVersion: DocumentVersionEntity,
    updatedAt: string,
  ): Promise<DocumentEntity | null> {
    const meta = await this.col<DocumentMetaDoc>('documents').findOne({
      _id: documentId,
      collegeId: COLLEGE_ID,
    });
    if (!meta) return null;

    const { versionId, ...rest } = newVersion;
    await this.col<DocumentVersionDoc>('documentVersions').insertOne({
      _id: versionId,
      collegeId: COLLEGE_ID,
      documentId,
      ...rest,
    });

    const updated = await this.col<DocumentMetaDoc>('documents').findOneAndUpdate(
      { _id: documentId, collegeId: COLLEGE_ID },
      {
        $set: {
          approvalStatus: 'PENDING',
          processingState: newVersion.processingState ?? 'PENDING_SCAN',
          lastErrorCode: null,
          currentVersionId: versionId,
          updatedAt,
        },
      },
      { returnDocument: 'after' },
    );
    return updated ? this.assembleDocument(updated) : null;
  }

  async claimDocumentApproval(
    documentId: string,
    versionId: string,
    lockToken: string,
    lockedAt: string,
  ): Promise<DocumentEntity | null> {
    const meta = await this.col<DocumentMetaDoc>('documents').findOne({
      _id: documentId,
      collegeId: COLLEGE_ID,
      currentVersionId: versionId,
      processingState: { $nin: ['BLOCKED', 'RETIRED'] },
    });
    if (!meta) return null;

    const staleCutoff = new Date(Date.now() - 5 * 60 * 1000).toISOString();
    const claimedVersion = await this.col<DocumentVersionDoc>('documentVersions').findOneAndUpdate(
      {
        _id: versionId,
        collegeId: COLLEGE_ID,
        documentId,
        approvalStatus: 'PENDING',
        scanStatus: { $in: ['CLEAN', 'NOT_SCANNED_PREVIEW', 'SCAN_FAILED'] },
        isCurrentApproved: false,
        $and: [
          {
            $or: [
              { processingState: 'PENDING_APPROVAL' },
              { processingState: { $exists: false } },
              { processingState: null as unknown as DocumentProcessingState },
            ],
          },
          {
            $or: [
              { approvalLockToken: null },
              { approvalLockToken: { $exists: false } },
              { approvalLockedAt: { $lt: staleCutoff } },
            ],
          },
        ],
      },
      {
        $set: {
          approvalLockToken: lockToken,
          approvalLockedAt: lockedAt,
        },
      },
      { returnDocument: 'after' },
    );

    if (!claimedVersion) return null;
    return this.assembleDocument(meta);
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
    const targetUpdated = await this.col<DocumentVersionDoc>('documentVersions').findOneAndUpdate(
      {
        _id: versionId,
        collegeId: COLLEGE_ID,
        documentId,
        approvalLockToken: lockToken,
        approvalStatus: 'PENDING',
        scanStatus: { $in: ['CLEAN', 'NOT_SCANNED_PREVIEW'] },
      },
      {
        $set: {
          storageKey: params.promotedStorageKey,
          approvalStatus: 'APPROVED',
          isCurrentApproved: true,
          reviewedBy: params.reviewedBy,
          reviewedAt: params.reviewedAt,
          rejectionReason: null,
          secondScannedAt: params.secondScannedAt,
          scanEngine: params.scanEngine,
          approvalLockToken: null,
          approvalLockedAt: null,
        },
      },
      { returnDocument: 'after' },
    );
    if (!targetUpdated) return null;

    await this.col<DocumentVersionDoc>('documentVersions').updateMany(
      { collegeId: COLLEGE_ID, documentId, _id: { $ne: versionId }, isCurrentApproved: true },
      { $set: { isCurrentApproved: false } },
    );

    const updated = await this.col<DocumentMetaDoc>('documents').findOneAndUpdate(
      { _id: documentId, collegeId: COLLEGE_ID },
      {
        $set: {
          approvalStatus: 'APPROVED',
          lastErrorCode: null,
          updatedAt: params.reviewedAt,
        },
      },
      { returnDocument: 'after' },
    );
    return updated ? this.assembleDocument(updated) : null;
  }

  async releaseDocumentApprovalClaim(
    documentId: string,
    versionId: string,
    lockToken: string,
  ): Promise<void> {
    await this.col<DocumentVersionDoc>('documentVersions').updateOne(
      {
        _id: versionId,
        collegeId: COLLEGE_ID,
        documentId,
        approvalLockToken: lockToken,
      },
      {
        $set: {
          approvalLockToken: null,
          approvalLockedAt: null,
        },
      },
    );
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
    const { updatedAt, ...versionPatch } = patch;
    const versionUpdate = await this.col<DocumentVersionDoc>('documentVersions').updateOne(
      { _id: versionId, collegeId: COLLEGE_ID, documentId },
      { $set: versionPatch },
    );
    if (versionUpdate.matchedCount === 0) return null;

    const docPatch: Record<string, unknown> = { updatedAt };
    if (patch.processingState !== undefined) docPatch.processingState = patch.processingState;
    if (patch.lastErrorCode !== undefined) docPatch.lastErrorCode = patch.lastErrorCode;

    const updated = await this.col<DocumentMetaDoc>('documents').findOneAndUpdate(
      { _id: documentId, collegeId: COLLEGE_ID },
      { $set: docPatch },
      { returnDocument: 'after' },
    );
    return updated ? this.assembleDocument(updated) : null;
  }

  // Official document chunks (`documentChunks` collection — strictly isolated from studentNotes)
  async stageDocumentChunks(chunks: DocumentChunkEntity[]): Promise<number> {
    if (chunks.length === 0) return 0;
    const docs: DocumentChunkDoc[] = chunks.map(({ id, ...rest }) => ({
      _id: id,
      ...rest,
      collegeId: COLLEGE_ID,
      isCurrentApproved: false,
      indexingState: 'PENDING_ACTIVATE',
    }));
    await this.col<DocumentChunkDoc>('documentChunks').insertMany(docs);
    return docs.length;
  }

  async activateDocumentVersionChunks(params: {
    documentId: string;
    versionId: string;
    activatedAt: string;
  }): Promise<number> {
    const col = this.col<DocumentChunkDoc>('documentChunks');
    // Activate new chunks first, then supersede any older approved version chunks.
    const activated = await col.updateMany(
      {
        collegeId: COLLEGE_ID,
        documentId: params.documentId,
        versionId: params.versionId,
      },
      {
        $set: {
          isCurrentApproved: true,
          indexingState: 'INDEXED',
          updatedAt: params.activatedAt,
        },
      },
    );
    await col.updateMany(
      {
        collegeId: COLLEGE_ID,
        documentId: params.documentId,
        versionId: { $ne: params.versionId },
        $or: [{ isCurrentApproved: true }, { indexingState: 'INDEXED' }],
      },
      {
        $set: {
          isCurrentApproved: false,
          indexingState: 'SUPERSEDED',
          updatedAt: params.activatedAt,
        },
      },
    );
    return activated.modifiedCount;
  }

  async deactivateDocumentChunks(params: {
    documentId: string;
    versionId?: string;
    state: 'SUPERSEDED' | 'RETIRED';
    updatedAt: string;
  }): Promise<number> {
    const filter: Record<string, unknown> = {
      collegeId: COLLEGE_ID,
      documentId: params.documentId,
    };
    if (params.versionId) {
      filter.versionId = params.versionId;
    }
    const res = await this.col<DocumentChunkDoc>('documentChunks').updateMany(filter, {
      $set: {
        isCurrentApproved: false,
        indexingState: params.state,
        updatedAt: params.updatedAt,
      },
    });
    return res.modifiedCount;
  }

  async deleteStagedChunksForVersion(documentId: string, versionId: string): Promise<number> {
    const res = await this.col<DocumentChunkDoc>('documentChunks').deleteMany({
      collegeId: COLLEGE_ID,
      documentId,
      versionId,
      indexingState: 'PENDING_ACTIVATE',
    });
    return res.deletedCount;
  }

  async listApprovedChunksByDocument(
    documentId: string,
    versionId: string,
  ): Promise<DocumentChunkEntity[]> {
    const docs = await this.col<DocumentChunkDoc>('documentChunks')
      .find({
        collegeId: COLLEGE_ID,
        documentId,
        versionId,
        isCurrentApproved: true,
        indexingState: 'INDEXED',
      })
      .sort({ chunkIndex: 1 })
      .toArray();
    return docs.map(({ _id, ...rest }) => ({ id: _id, ...rest }));
  }

  async listAllApprovedIndexedChunks(options?: {
    documentTypes?: Array<DocumentEntity['documentType']>;
  }): Promise<DocumentChunkEntity[]> {
    const filter: Record<string, unknown> = {
      collegeId: COLLEGE_ID,
      isCurrentApproved: true,
      indexingState: 'INDEXED',
    };
    if (options?.documentTypes && options.documentTypes.length > 0) {
      filter.documentType = { $in: options.documentTypes };
    }
    const docs = await this.col<DocumentChunkDoc>('documentChunks').find(filter).toArray();
    return docs.map(({ _id, ...rest }) => ({ id: _id, ...rest }));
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
    const filter: Record<string, unknown> = {
      collegeId: COLLEGE_ID,
      isCurrentApproved: true,
      indexingState: 'INDEXED',
    };
    if (params.courseIds) filter.courseId = { $in: params.courseIds };
    if (params.documentTypes && params.documentTypes.length > 0) {
      filter.documentType = { $in: params.documentTypes };
    }

    // Prefer native MongoDB Atlas $vectorSearch when index is provisioned;
    // gracefully fall back to in-memory cosine similarity over strictly filtered approved chunks.
    try {
      const pipeline = [
        {
          $vectorSearch: {
            index: DOCUMENT_CHUNKS_VECTOR_INDEX_NAME,
            path: 'embedding',
            queryVector: params.queryVector,
            numCandidates: Math.max(params.topK * 15, 60),
            limit: Math.max(params.topK * 2, 10),
            filter,
          },
        },
        {
          $addFields: {
            _vectorScore: { $meta: 'vectorSearchScore' },
          },
        },
      ];
      const docs = await this.col<DocumentChunkDoc & { _vectorScore?: number }>('documentChunks')
        .aggregate<DocumentChunkDoc & { _vectorScore?: number }>(pipeline)
        .toArray();

      const results = docs
        .map(({ _id, _vectorScore, ...rest }) => ({
          chunk: { id: _id, ...rest } as DocumentChunkEntity,
          score: typeof _vectorScore === 'number' ? _vectorScore : 0,
        }))
        .filter((item) => item.score >= params.minSimilarity)
        .sort((a, b) => b.score - a.score)
        .slice(0, params.topK);
      // A successful Atlas query with no matches is a real empty result, not a reason
      // to download every approved embedding and run cosine similarity in Node.
      return { results, engine: 'atlas-vector-search' };
    } catch (err) {
      const reason = err instanceof Error ? err.message.slice(0, 180) : 'unknown Atlas Vector Search error';
      console.warn(`[CampusGenie RAG] Atlas Vector Search unavailable; using filtered cosine fallback. reason=${reason}`);
    }

    // Keep the fallback bounded by the same authorization filters in MongoDB.
    // Previously course filtering happened after loading every approved chunk.
    const candidates = (await this.col<DocumentChunkDoc>('documentChunks')
      .find(filter)
      .toArray())
      .map(({ _id, ...rest }) => ({ id: _id, ...rest } as DocumentChunkEntity));
    const scored: Array<{ chunk: DocumentChunkEntity; score: number }> = [];
    for (const chunk of candidates) {
      const a = params.queryVector;
      const b = chunk.embedding;
      if (!Array.isArray(b) || !a.length || a.length !== b.length) continue;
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
    const doc = await this.col<DocumentChunkDoc>('documentChunks').findOne({
      _id: chunkId,
      collegeId: COLLEGE_ID,
    });
    if (!doc) return null;
    const { _id, ...rest } = doc;
    return { id: _id, ...rest };
  }

  async countChunksForVersion(documentId: string, versionId: string): Promise<number> {
    return this.col<DocumentChunkDoc>('documentChunks').countDocuments({
      collegeId: COLLEGE_ID,
      documentId,
      versionId,
    });
  }

  // Audit logs (no private content)
  async addAuditLog(log: AuditLogEntity): Promise<AuditLogEntity> {
    const { id, ...rest } = log;
    await this.col<WithStringId<AuditLogEntity>>('auditLogs').insertOne({
      _id: id,
      ...rest,
    });
    return { ...log };
  }

  async listAuditLogs(filters?: { action?: string; actorRole?: string }): Promise<AuditLogEntity[]> {
    const filter: Record<string, unknown> = {};
    const actionQ = (filters?.action || '').trim();
    const roleQ = (filters?.actorRole || '').trim().toUpperCase();
    if (actionQ) filter.action = { $regex: escapeRegex(actionQ), $options: 'i' };
    if (roleQ) filter.actorRole = roleQ;

    const docs = await this.col<WithStringId<AuditLogEntity>>('auditLogs')
      .find(filter)
      .sort({ timestamp: -1 })
      .limit(200)
      .toArray();
    return fromDocList(docs);
  }

  // Usage limits & atomic quota counters
  async getUsageLimits(): Promise<UsageLimitsEntity> {
    const doc = await this.col<AppSettingDoc>('appSettings').findOne({ _id: 'usageLimits' });
    if (!doc) return { ...DEFAULT_USAGE_LIMITS };
    return {
      chatDailyLimit: Number(doc.chatDailyLimit ?? DEFAULT_USAGE_LIMITS.chatDailyLimit),
      plannerDailyLimit: Number(doc.plannerDailyLimit ?? DEFAULT_USAGE_LIMITS.plannerDailyLimit),
      notesAiDailyLimit: Number(doc.notesAiDailyLimit ?? DEFAULT_USAGE_LIMITS.notesAiDailyLimit),
      resetTimezone: String(doc.resetTimezone ?? DEFAULT_USAGE_LIMITS.resetTimezone),
    };
  }

  async updateUsageLimits(limits: UsageLimitsEntity): Promise<UsageLimitsEntity> {
    await this.col<AppSettingDoc>('appSettings').updateOne(
      { _id: 'usageLimits' },
      { $set: { ...limits, updatedAt: new Date().toISOString() } },
      { upsert: true },
    );
    return { ...limits };
  }

  async getUsageForUser(userId: string, period: string): Promise<UsageCounterEntity[]> {
    const docs = await this.col<UsageCounterDoc>('usageCounters')
      .find({ userId, period })
      .toArray();
    const byFeature = new Map(docs.map((d) => [d.feature, d]));
    return (['chat', 'planner', 'notes'] as const).map((feature) => {
      const existing = byFeature.get(feature);
      return existing
        ? {
            userId: existing.userId,
            feature: existing.feature,
            period: existing.period,
            count: existing.count,
            updatedAt: existing.updatedAt,
          }
        : {
            userId,
            feature,
            period,
            count: 0,
            updatedAt: new Date().toISOString(),
          };
    });
  }

  /**
   * Race-safe atomic quota check-and-increment using unique compound index
   * `{ userId: 1, feature: 1, period: 1 }`.
   */
  async tryConsumeUsage(
    userId: string,
    feature: 'chat' | 'planner' | 'notes',
    period: string,
    limit: number,
  ): Promise<{ allowed: boolean; count: number }> {
    const col = this.col<UsageCounterDoc>('usageCounters');
    const now = new Date().toISOString();
    const id = `${userId}:${feature}:${period}`;

    for (let attempt = 0; attempt < 3; attempt++) {
      const incremented = await col.findOneAndUpdate(
        { userId, feature, period, count: { $lt: limit } },
        { $inc: { count: 1 }, $set: { updatedAt: now } },
        { returnDocument: 'after' },
      );
      if (incremented) {
        return { allowed: true, count: incremented.count };
      }

      const existing = await col.findOne({ userId, feature, period });
      if (existing) {
        return { allowed: false, count: existing.count };
      }

      if (limit <= 0) {
        return { allowed: false, count: 0 };
      }

      try {
        await col.insertOne({ _id: id, userId, feature, period, count: 1, updatedAt: now });
        return { allowed: true, count: 1 };
      } catch (err) {
        if (isDuplicateKeyError(err)) {
          continue; // Concurrent creator won the insert — retry conditional $inc
        }
        throw err;
      }
    }

    const latest = await col.findOne({ userId, feature, period });
    return { allowed: false, count: latest?.count ?? limit };
  }

  async releaseUsage(
    userId: string,
    feature: 'chat' | 'planner' | 'notes',
    period: string,
  ): Promise<void> {
    await this.col<UsageCounterDoc>('usageCounters').updateOne(
      { userId, feature, period, count: { $gt: 0 } },
      { $inc: { count: -1 }, $set: { updatedAt: new Date().toISOString() } },
    );
  }

  // Model config
  async getModelConfig(): Promise<ModelConfigEntity> {
    const doc = await this.col<AppSettingDoc>('appSettings').findOne({ _id: 'modelConfig' });
    if (!doc) return { ...DEFAULT_MODEL_CONFIG };
    const normalize = (val: unknown, fallback: string) => {
      const s = typeof val === 'string' ? val.trim() : '';
      return !s || LEGACY_PLACEHOLDER_MODELS.has(s) ? fallback : s;
    };
    return {
      chatModel: normalize(doc.chatModel, DEFAULT_MODEL_CONFIG.chatModel),
      plannerModel: normalize(doc.plannerModel, DEFAULT_MODEL_CONFIG.plannerModel),
      notesModel: normalize(doc.notesModel, DEFAULT_MODEL_CONFIG.notesModel),
      embeddingModel: normalize(doc.embeddingModel, DEFAULT_MODEL_CONFIG.embeddingModel),
    };
  }

  async updateModelConfig(config: ModelConfigEntity): Promise<ModelConfigEntity> {
    await this.col<AppSettingDoc>('appSettings').updateOne(
      { _id: 'modelConfig' },
      { $set: { ...config, updatedAt: new Date().toISOString() } },
      { upsert: true },
    );
    return { ...config };
  }

  // Exports & deletion requests
  async saveExportJob(job: ExportJobEntity): Promise<ExportJobEntity> {
    const doc: ExportJobDoc = {
      _id: job.jobId,
      userId: job.userId,
      format: job.format,
      status: job.status,
      ...(job.payload !== undefined ? { payload: job.payload } : {}),
      createdAt: job.createdAt,
      expiresAt: new Date(job.expiresAt),
    };
    await this.col<ExportJobDoc>('exportJobs').insertOne(doc);
    return { ...job };
  }

  async findExportJobForUser(jobId: string, userId: string): Promise<ExportJobEntity | null> {
    const doc = await this.col<ExportJobDoc>('exportJobs').findOne({
      _id: jobId,
      userId,
      expiresAt: { $gt: new Date() },
    });
    if (!doc) return null;
    return {
      jobId: doc._id,
      userId: doc.userId,
      format: doc.format,
      status: doc.status,
      ...(doc.payload !== undefined ? { payload: doc.payload } : {}),
      createdAt: doc.createdAt,
      expiresAt: doc.expiresAt.toISOString(),
    };
  }

  async saveDeletionRequest(req: DeletionRequestEntity): Promise<DeletionRequestEntity> {
    const { id, ...rest } = req;
    await this.col<WithStringId<DeletionRequestEntity>>('deletionRequests').insertOne({
      _id: id,
      ...rest,
    });
    return { ...req };
  }

  // AI Syllabus Import — immutable semester-version history
  async listSyllabusVersions(filters?: {
    courseId?: string;
    semesterNumber?: number;
    documentId?: string;
  }): Promise<SyllabusVersionEntity[]> {
    const query: Record<string, unknown> = { collegeId: COLLEGE_ID };
    if (filters?.courseId) query.courseId = filters.courseId;
    if (filters?.semesterNumber !== undefined) query.semesterNumber = filters.semesterNumber;
    if (filters?.documentId) query.documentId = filters.documentId;
    const docs = await this.col<WithStringId<SyllabusVersionEntity>>('syllabusVersions')
      .find(query)
      .sort({ semesterNumber: 1, versionNumber: -1, createdAt: -1 })
      .toArray();
    return docs.map(({ _id, ...rest }) => ({ id: _id, ...rest }));
  }

  async createSyllabusVersion(version: SyllabusVersionEntity): Promise<SyllabusVersionEntity> {
    const { id, ...rest } = version;
    try {
      await this.col<WithStringId<SyllabusVersionEntity>>('syllabusVersions').insertOne({
        _id: id,
        ...rest,
      });
    } catch (err) {
      if (isDuplicateKeyError(err)) {
        throw new DuplicateResourceError('Syllabus version record already exists.');
      }
      throw err;
    }
    return { ...version, semester: JSON.parse(JSON.stringify(version.semester)) as SyllabusVersionEntity['semester'] };
  }

  async updateSyllabusVersion(id: string, patch: Partial<SyllabusVersionEntity>): Promise<SyllabusVersionEntity | null> {
    const { id: _ignoredId, collegeId: _ignoredCollege, ...safePatch } = patch;
    const updated = await this.col<WithStringId<SyllabusVersionEntity>>('syllabusVersions').findOneAndUpdate(
      { _id: id, collegeId: COLLEGE_ID },
      { $set: safePatch },
      { returnDocument: 'after' },
    );
    if (!updated) return null;
    const { _id, ...rest } = updated;
    return { id: _id, ...rest };
  }

  // Academic Hub — Courses
  async listAcademicCourses(filters?: {
    status?: AcademicCourseStatus;
  }): Promise<AcademicCourseEntity[]> {
    const query: Record<string, unknown> = { collegeId: COLLEGE_ID };
    if (filters?.status) query.status = filters.status;
    const docs = await this.col<WithStringId<AcademicCourseEntity>>('academicCourses')
      .find(query)
      .sort({ code: 1 })
      .toArray();
    return docs.map(({ _id, ...rest }) => ({ id: _id, ...rest }));
  }

  async findAcademicCourseById(id: string): Promise<AcademicCourseEntity | null> {
    const doc = await this.col<WithStringId<AcademicCourseEntity>>('academicCourses').findOne({
      _id: id,
      collegeId: COLLEGE_ID,
    });
    if (!doc) return null;
    const { _id, ...rest } = doc;
    return { id: _id, ...rest };
  }

  async createAcademicCourse(course: AcademicCourseEntity): Promise<AcademicCourseEntity> {
    const { id, ...rest } = course;
    try {
      await this.col<WithStringId<AcademicCourseEntity>>('academicCourses').insertOne({
        _id: id,
        ...rest,
      });
    } catch (err) {
      if (isDuplicateKeyError(err)) {
        throw new DuplicateResourceError(`Course code "${course.code}" already exists.`);
      }
      throw err;
    }
    return { ...course };
  }

  async updateAcademicCourse(
    id: string,
    patch: Partial<AcademicCourseEntity>,
  ): Promise<AcademicCourseEntity | null> {
    const { id: _ignoredId, collegeId: _ignoredCollege, ...safePatch } = patch;
    try {
      const updated = await this.col<WithStringId<AcademicCourseEntity>>(
        'academicCourses',
      ).findOneAndUpdate(
        { _id: id, collegeId: COLLEGE_ID },
        { $set: safePatch },
        { returnDocument: 'after' },
      );
      if (!updated) return null;
      const { _id, ...rest } = updated;
      return { id: _id, ...rest };
    } catch (err) {
      if (isDuplicateKeyError(err)) {
        throw new DuplicateResourceError('A course with that code already exists.');
      }
      throw err;
    }
  }

  // Academic Hub — Semesters
  async listAcademicSemestersByCourse(
    courseId: string,
    filters?: { publicationStatus?: AcademicPublicationStatus },
  ): Promise<AcademicSemesterEntity[]> {
    const query: Record<string, unknown> = { collegeId: COLLEGE_ID, courseId };
    if (filters?.publicationStatus) query.publicationStatus = filters.publicationStatus;
    const docs = await this.col<WithStringId<AcademicSemesterEntity>>('academicSemesters')
      .find(query)
      .sort({ semesterNumber: 1, academicYear: -1 })
      .toArray();
    return docs.map(({ _id, ...rest }) => ({ id: _id, ...rest }));
  }

  async findAcademicSemesterById(id: string): Promise<AcademicSemesterEntity | null> {
    const doc = await this.col<WithStringId<AcademicSemesterEntity>>('academicSemesters').findOne({
      _id: id,
      collegeId: COLLEGE_ID,
    });
    if (!doc) return null;
    const { _id, ...rest } = doc;
    return { id: _id, ...rest };
  }

  async createAcademicSemester(semester: AcademicSemesterEntity): Promise<AcademicSemesterEntity> {
    const { id, ...rest } = semester;
    try {
      await this.col<WithStringId<AcademicSemesterEntity>>('academicSemesters').insertOne({
        _id: id,
        ...rest,
      });
    } catch (err) {
      if (isDuplicateKeyError(err)) {
        throw new DuplicateResourceError(
          `Semester ${semester.semesterNumber} (${semester.academicYear}, ${semester.syllabusScheme}) already exists for this course.`,
        );
      }
      throw err;
    }
    return { ...semester };
  }

  async updateAcademicSemester(
    id: string,
    patch: Partial<AcademicSemesterEntity>,
  ): Promise<AcademicSemesterEntity | null> {
    const { id: _ignoredId, collegeId: _ignoredCollege, ...safePatch } = patch;
    try {
      const updated = await this.col<WithStringId<AcademicSemesterEntity>>(
        'academicSemesters',
      ).findOneAndUpdate(
        { _id: id, collegeId: COLLEGE_ID },
        { $set: safePatch },
        { returnDocument: 'after' },
      );
      if (!updated) return null;
      const { _id, ...rest } = updated;
      return { id: _id, ...rest };
    } catch (err) {
      if (isDuplicateKeyError(err)) {
        throw new DuplicateResourceError(
          'A semester with the same number, academic year, and syllabus scheme already exists.',
        );
      }
      throw err;
    }
  }

  // Academic Hub — Subjects
  async listAcademicSubjectsBySemester(
    courseId: string,
    semesterId: string,
    filters?: { publicationStatus?: AcademicPublicationStatus; syllabusVersionId?: string | null },
  ): Promise<AcademicSubjectEntity[]> {
    const query: Record<string, unknown> = { collegeId: COLLEGE_ID, courseId, semesterId };
    if (filters?.publicationStatus) query.publicationStatus = filters.publicationStatus;
    if (filters?.syllabusVersionId !== undefined) query.syllabusVersionId = filters.syllabusVersionId;
    const docs = await this.col<WithStringId<AcademicSubjectEntity>>('academicSubjects')
      .find(query)
      .sort({ name: 1 })
      .toArray();
    return docs.map(({ _id, ...rest }) => ({ id: _id, ...rest }));
  }

  async findAcademicSubjectById(id: string): Promise<AcademicSubjectEntity | null> {
    const doc = await this.col<WithStringId<AcademicSubjectEntity>>('academicSubjects').findOne({
      _id: id,
      collegeId: COLLEGE_ID,
    });
    if (!doc) return null;
    const { _id, ...rest } = doc;
    return { id: _id, ...rest };
  }

  async createAcademicSubject(subject: AcademicSubjectEntity): Promise<AcademicSubjectEntity> {
    // Also guard duplicate non-empty codeNormalized inside the same semester
    if (subject.codeNormalized) {
      const dupCode = await this.col<WithStringId<AcademicSubjectEntity>>(
        'academicSubjects',
      ).findOne({
        collegeId: COLLEGE_ID,
        courseId: subject.courseId,
        semesterId: subject.semesterId,
        syllabusVersionId: subject.syllabusVersionId ?? null,
        codeNormalized: subject.codeNormalized,
        publicationStatus: { $ne: 'ARCHIVED' },
      });
      if (dupCode) {
        throw new DuplicateResourceError(
          `A subject with code "${subject.code}" already exists in this semester.`,
        );
      }
    }
    const { id, ...rest } = subject;
    try {
      await this.col<WithStringId<AcademicSubjectEntity>>('academicSubjects').insertOne({
        _id: id,
        ...rest,
      });
    } catch (err) {
      if (isDuplicateKeyError(err)) {
        throw new DuplicateResourceError(
          'A subject with the same name already exists in this semester.',
        );
      }
      throw err;
    }
    return { ...subject };
  }

  async updateAcademicSubject(
    id: string,
    patch: Partial<AcademicSubjectEntity>,
  ): Promise<AcademicSubjectEntity | null> {
    const { id: _ignoredId, collegeId: _ignoredCollege, ...safePatch } = patch;
    if (safePatch.codeNormalized) {
      const existing = await this.findAcademicSubjectById(id);
      if (existing) {
        const dupCode = await this.col<WithStringId<AcademicSubjectEntity>>(
          'academicSubjects',
        ).findOne({
          _id: { $ne: id },
          collegeId: COLLEGE_ID,
          courseId: safePatch.courseId ?? existing.courseId,
          semesterId: safePatch.semesterId ?? existing.semesterId,
          syllabusVersionId: safePatch.syllabusVersionId ?? existing.syllabusVersionId ?? null,
          codeNormalized: safePatch.codeNormalized,
          publicationStatus: { $ne: 'ARCHIVED' },
        });
        if (dupCode) {
          throw new DuplicateResourceError(
            'A subject with that code already exists in this semester.',
          );
        }
      }
    }
    try {
      const updated = await this.col<WithStringId<AcademicSubjectEntity>>(
        'academicSubjects',
      ).findOneAndUpdate(
        { _id: id, collegeId: COLLEGE_ID },
        { $set: safePatch },
        { returnDocument: 'after' },
      );
      if (!updated) return null;
      const { _id, ...rest } = updated;
      return { id: _id, ...rest };
    } catch (err) {
      if (isDuplicateKeyError(err)) {
        throw new DuplicateResourceError(
          'A subject with the same name already exists in this semester.',
        );
      }
      throw err;
    }
  }

  // Academic Hub — Teacher Submissions
  async listAcademicSubmissions(filters?: {
    submittedBy?: string;
    status?: AcademicSubmissionStatus;
  }): Promise<AcademicSubmissionEntity[]> {
    const query: Record<string, unknown> = { collegeId: COLLEGE_ID };
    if (filters?.submittedBy) query.submittedBy = filters.submittedBy;
    if (filters?.status) query.status = filters.status;
    const docs = await this.col<WithStringId<AcademicSubmissionEntity>>('academicSubmissions')
      .find(query)
      .sort({ createdAt: -1 })
      .toArray();
    return docs.map(({ _id, ...rest }) => ({ id: _id, ...rest }));
  }

  async findAcademicSubmissionById(id: string): Promise<AcademicSubmissionEntity | null> {
    const doc = await this.col<WithStringId<AcademicSubmissionEntity>>(
      'academicSubmissions',
    ).findOne({ _id: id, collegeId: COLLEGE_ID });
    if (!doc) return null;
    const { _id, ...rest } = doc;
    return { id: _id, ...rest };
  }

  async createAcademicSubmission(
    submission: AcademicSubmissionEntity,
  ): Promise<AcademicSubmissionEntity> {
    const { id, ...rest } = submission;
    await this.col<WithStringId<AcademicSubmissionEntity>>('academicSubmissions').insertOne({
      _id: id,
      ...rest,
    });
    return { ...submission };
  }

  async updateAcademicSubmission(
    id: string,
    patch: Partial<AcademicSubmissionEntity>,
  ): Promise<AcademicSubmissionEntity | null> {
    const { id: _ignoredId, collegeId: _ignoredCollege, ...safePatch } = patch;
    const updated = await this.col<WithStringId<AcademicSubmissionEntity>>(
      'academicSubmissions',
    ).findOneAndUpdate(
      { _id: id, collegeId: COLLEGE_ID },
      { $set: safePatch },
      { returnDocument: 'after' },
    );
    if (!updated) return null;
    const { _id, ...rest } = updated;
    return { id: _id, ...rest };
  }

  // Academic Hub — Official Research Sources
  async listAcademicResearchSources(filters?: {
    courseCode?: string;
    reviewStatus?: AcademicResearchSourceEntity['reviewStatus'];
    contentCategory?: ResearchContentCategory;
    monitoringEnabled?: boolean;
  }): Promise<AcademicResearchSourceEntity[]> {
    const query: Record<string, unknown> = { collegeId: COLLEGE_ID };
    if (filters?.courseCode) {
      query.courseCode = { $in: [filters.courseCode.trim().toUpperCase(), 'ALL'] };
    }
    if (filters?.reviewStatus) query.reviewStatus = filters.reviewStatus;
    if (filters?.contentCategory) {
      query.contentCategory = filters.contentCategory;
    }
    if (filters?.monitoringEnabled !== undefined) {
      query.monitoringEnabled = filters.monitoringEnabled;
    }
    const docs = await this.col<WithStringId<AcademicResearchSourceEntity>>(
      'academicResearchSources',
    )
      .find(query)
      .sort({ retrievalDate: -1, sourceTitle: 1 })
      .toArray();
    return docs.map(({ _id, ...rest }) => ({ id: _id, ...rest }));
  }

  async findAcademicResearchSourceById(id: string): Promise<AcademicResearchSourceEntity | null> {
    const doc = await this.col<WithStringId<AcademicResearchSourceEntity>>(
      'academicResearchSources',
    ).findOne({ _id: id, collegeId: COLLEGE_ID });
    if (!doc) return null;
    const { _id, ...rest } = doc;
    return { id: _id, ...rest };
  }

  async createAcademicResearchSource(
    source: AcademicResearchSourceEntity,
  ): Promise<AcademicResearchSourceEntity> {
    const { id, ...rest } = source;
    await this.col<WithStringId<AcademicResearchSourceEntity>>('academicResearchSources').insertOne({
      _id: id,
      ...rest,
    });
    return { ...source };
  }

  async updateAcademicResearchSource(
    id: string,
    patch: Partial<AcademicResearchSourceEntity>,
  ): Promise<AcademicResearchSourceEntity | null> {
    const { id: _ignoredId, collegeId: _ignoredCollege, ...safePatch } = patch;
    const updated = await this.col<WithStringId<AcademicResearchSourceEntity>>(
      'academicResearchSources',
    ).findOneAndUpdate(
      { _id: id, collegeId: COLLEGE_ID },
      { $set: safePatch },
      { returnDocument: 'after' },
    );
    if (!updated) return null;
    const { _id, ...rest } = updated;
    return { id: _id, ...rest };
  }

  // Research Center — Change Candidates & Version Diffs
  async listResearchCandidates(filters?: {
    sourceId?: string;
    contentCategory?: ResearchContentCategory;
    reviewStatus?: ResearchReviewStatus;
  }): Promise<ResearchCandidateEntity[]> {
    const query: Record<string, unknown> = { collegeId: COLLEGE_ID };
    if (filters?.sourceId) query.sourceId = filters.sourceId;
    if (filters?.contentCategory) query.contentCategory = filters.contentCategory;
    if (filters?.reviewStatus) query.reviewStatus = filters.reviewStatus;
    const docs = await this.col<WithStringId<ResearchCandidateEntity>>('researchCandidates')
      .find(query)
      .sort({ createdAt: -1 })
      .toArray();
    return docs.map(({ _id, ...rest }) => ({ id: _id, ...rest }));
  }

  async findResearchCandidateById(id: string): Promise<ResearchCandidateEntity | null> {
    const doc = await this.col<WithStringId<ResearchCandidateEntity>>('researchCandidates').findOne({
      _id: id,
      collegeId: COLLEGE_ID,
    });
    if (!doc) return null;
    const { _id, ...rest } = doc;
    return { id: _id, ...rest };
  }

  async createResearchCandidate(
    candidate: ResearchCandidateEntity,
  ): Promise<ResearchCandidateEntity> {
    const { id, ...rest } = candidate;
    try {
      await this.col<WithStringId<ResearchCandidateEntity>>('researchCandidates').insertOne({
        _id: id,
        ...rest,
      });
    } catch (err) {
      if (isDuplicateKeyError(err)) {
        throw new DuplicateResourceError(
          `Research candidate version ${candidate.versionNumber} already exists for source ${candidate.sourceId}.`,
        );
      }
      throw err;
    }
    return { ...candidate };
  }

  async updateResearchCandidate(
    id: string,
    patch: Partial<ResearchCandidateEntity>,
  ): Promise<ResearchCandidateEntity | null> {
    const { id: _ignoredId, collegeId: _ignoredCollege, ...safePatch } = patch;
    const updated = await this.col<WithStringId<ResearchCandidateEntity>>(
      'researchCandidates',
    ).findOneAndUpdate(
      { _id: id, collegeId: COLLEGE_ID },
      { $set: safePatch },
      { returnDocument: 'after' },
    );
    if (!updated) return null;
    const { _id, ...rest } = updated;
    return { id: _id, ...rest };
  }

  // Research Center — Monitor Jobs & Atomic Lock
  async listMonitorJobRuns(limit = 30): Promise<MonitorJobRunEntity[]> {
    const docs = await this.col<WithStringId<MonitorJobRunEntity>>('researchMonitorJobs')
      .find({ collegeId: COLLEGE_ID })
      .sort({ startedAt: -1 })
      .limit(Math.max(1, limit))
      .toArray();
    return docs.map(({ _id, ...rest }) => ({ id: _id, ...rest }));
  }

  async findMonitorJobRunById(id: string): Promise<MonitorJobRunEntity | null> {
    const doc = await this.col<WithStringId<MonitorJobRunEntity>>('researchMonitorJobs').findOne({
      _id: id,
      collegeId: COLLEGE_ID,
    });
    if (!doc) return null;
    const { _id, ...rest } = doc;
    return { id: _id, ...rest };
  }

  async createMonitorJobRun(job: MonitorJobRunEntity): Promise<MonitorJobRunEntity> {
    const { id, ...rest } = job;
    await this.col<WithStringId<MonitorJobRunEntity>>('researchMonitorJobs').insertOne({
      _id: id,
      ...rest,
    });
    return { ...job };
  }

  async updateMonitorJobRun(
    id: string,
    patch: Partial<MonitorJobRunEntity>,
  ): Promise<MonitorJobRunEntity | null> {
    const { id: _ignoredId, collegeId: _ignoredCollege, ...safePatch } = patch;
    const updated = await this.col<WithStringId<MonitorJobRunEntity>>(
      'researchMonitorJobs',
    ).findOneAndUpdate(
      { _id: id, collegeId: COLLEGE_ID },
      { $set: safePatch },
      { returnDocument: 'after' },
    );
    if (!updated) return null;
    const { _id, ...rest } = updated;
    return { id: _id, ...rest };
  }

  async acquireMonitorLock(lockToken: string, jobId: string, ttlMs: number): Promise<boolean> {
    const col = this.col<AppSettingDoc>('appSettings');
    const lockId = `researchMonitorLock:${COLLEGE_ID}`;
    const now = Date.now();
    const lockedAt = new Date(now).toISOString();
    const expiresAtMs = now + ttlMs;
    const expiresAt = new Date(expiresAtMs).toISOString();

    const replaced = await col.findOneAndUpdate(
      {
        _id: lockId,
        $or: [{ expiresAtMs: { $lte: now } }, { expiresAtMs: { $exists: false } }],
      },
      { $set: { lockToken, jobId, lockedAt, expiresAt, expiresAtMs } },
      { returnDocument: 'after' },
    );
    if (replaced) return true;

    try {
      await col.insertOne({ _id: lockId, lockToken, jobId, lockedAt, expiresAt, expiresAtMs });
      return true;
    } catch (err) {
      if (isDuplicateKeyError(err)) return false;
      throw err;
    }
  }

  async releaseMonitorLock(lockToken: string): Promise<void> {
    await this.col<AppSettingDoc>('appSettings').deleteOne({
      _id: `researchMonitorLock:${COLLEGE_ID}`,
      lockToken,
    });
  }

  async getActiveMonitorLock(): Promise<{ jobId: string; lockedAt: string; expiresAt: string } | null> {
    const doc = await this.col<AppSettingDoc>('appSettings').findOne({
      _id: `researchMonitorLock:${COLLEGE_ID}`,
    });
    if (!doc) return null;
    if (typeof doc.expiresAtMs !== 'number' || doc.expiresAtMs <= Date.now()) return null;
    return {
      jobId: String(doc.jobId ?? ''),
      lockedAt: String(doc.lockedAt ?? ''),
      expiresAt: String(doc.expiresAt ?? ''),
    };
  }

  // Research Center — Scheduler State & Admin Notifications
  async getResearchSchedulerState(): Promise<ResearchSchedulerState> {
    const doc = await this.col<AppSettingDoc>('appSettings').findOne({
      _id: `researchSchedulerState:${COLLEGE_ID}`,
    });
    if (!doc) {
      return {
        lastScheduledRunAt: null,
        nextScheduledRunAt: null,
        updatedAt: new Date().toISOString(),
      };
    }
    return {
      lastScheduledRunAt:
        typeof doc.lastScheduledRunAt === 'string' ? doc.lastScheduledRunAt : null,
      nextScheduledRunAt:
        typeof doc.nextScheduledRunAt === 'string' ? doc.nextScheduledRunAt : null,
      updatedAt: typeof doc.updatedAt === 'string' ? doc.updatedAt : new Date().toISOString(),
    };
  }

  async updateResearchSchedulerState(
    state: ResearchSchedulerState,
  ): Promise<ResearchSchedulerState> {
    await this.col<AppSettingDoc>('appSettings').updateOne(
      { _id: `researchSchedulerState:${COLLEGE_ID}` },
      { $set: { ...state } },
      { upsert: true },
    );
    return { ...state };
  }

  async listResearchNotifications(filters?: {
    unreadOnly?: boolean;
    limit?: number;
  }): Promise<ResearchNotificationEntity[]> {
    const query: Record<string, unknown> = { collegeId: COLLEGE_ID };
    if (filters?.unreadOnly) query.readAt = null;
    const docs = await this.col<WithStringId<ResearchNotificationEntity>>('researchNotifications')
      .find(query)
      .sort({ createdAt: -1 })
      .limit(Math.max(1, filters?.limit ?? 50))
      .toArray();
    return docs.map(({ _id, ...rest }) => ({ id: _id, ...rest }));
  }

  async createResearchNotification(
    notification: ResearchNotificationEntity,
  ): Promise<ResearchNotificationEntity> {
    const { id, ...rest } = notification;
    await this.col<WithStringId<ResearchNotificationEntity>>('researchNotifications').insertOne({
      _id: id,
      ...rest,
    });
    return { ...notification };
  }

  async markResearchNotificationRead(
    id: string,
    readBy: string,
    readAt: string,
  ): Promise<ResearchNotificationEntity | null> {
    const updated = await this.col<WithStringId<ResearchNotificationEntity>>(
      'researchNotifications',
    ).findOneAndUpdate(
      { _id: id, collegeId: COLLEGE_ID },
      { $set: { readAt, readBy } },
      { returnDocument: 'after' },
    );
    if (!updated) return null;
    const { _id, ...rest } = updated;
    return { id: _id, ...rest };
  }

  // Google Gmail OAuth 2.0 encrypted-at-rest credentials & one-time bootstrap seal
  async getGoogleOAuthCredential(): Promise<GoogleOAuthCredentialEntity | null> {
    const doc = await this.col<WithStringId<GoogleOAuthCredentialEntity>>('oauthCredentials').findOne({
      _id: 'gmail-primary',
      collegeId: COLLEGE_ID,
    });
    if (!doc) return null;
    const { _id, ...rest } = doc;
    return { id: _id as 'gmail-primary', ...rest };
  }

  async saveGoogleOAuthCredential(
    cred: GoogleOAuthCredentialEntity,
  ): Promise<GoogleOAuthCredentialEntity> {
    const { id, ...rest } = cred;
    await this.col<WithStringId<GoogleOAuthCredentialEntity>>('oauthCredentials').replaceOne(
      { _id: id, collegeId: COLLEGE_ID },
      { ...rest, collegeId: COLLEGE_ID },
      { upsert: true },
    );
    return { ...cred, collegeId: COLLEGE_ID };
  }

  async deleteGoogleOAuthCredential(): Promise<boolean> {
    const res = await this.col<WithStringId<GoogleOAuthCredentialEntity>>('oauthCredentials').deleteOne({
      _id: 'gmail-primary',
      collegeId: COLLEGE_ID,
    });
    return res.deletedCount > 0;
  }

  async isGmailBootstrapCompleted(): Promise<boolean> {
    const lock = await this.col<AppSettingDoc>('appSettings').findOne({
      _id: 'gmailBootstrapLock',
    });
    return Boolean(lock && lock.completed === true);
  }

  async markGmailBootstrapCompleted(completedAt: string, connectedByUserId: string): Promise<void> {
    await this.col<AppSettingDoc>('appSettings').updateOne(
      { _id: 'gmailBootstrapLock' },
      { $set: { completed: true, completedAt, connectedByUserId } },
      { upsert: true },
    );
  }
}

export const mongoRepository = new MongoRepository();
