import { Db } from 'mongodb';

export interface IndexSummary {
  collection: string;
  indexes: string[];
}

/**
 * Idempotent index initialization for MongoDB Atlas.
 * Creates standard B-tree/TTL indexes only.
 * Does NOT create the Atlas Vector Search index on `documentChunks`
 * (see `server/db/vectorIndexDefinition.ts` — deferred until embedding dimensions are verified).
 */
export async function ensureIndexes(db: Db): Promise<IndexSummary[]> {
  const definitions: Array<{
    collection: string;
    specs: Array<{
      key: Record<string, 1 | -1>;
      name: string;
      unique?: boolean;
      expireAfterSeconds?: number;
      partialFilterExpression?: Record<string, unknown>;
    }>;
  }> = [
    {
      collection: 'users',
      specs: [
        { key: { collegeId: 1, email: 1 }, name: 'uniq_users_college_email', unique: true },
        { key: { role: 1, collegeId: 1 }, name: 'idx_users_role_college' },
        {
          key: { collegeId: 1, adminPasscodeFingerprint: 1 },
          name: 'uniq_users_admin_passcode_fingerprint',
          unique: true,
          partialFilterExpression: { adminPasscodeFingerprint: { $type: 'string' } },
        },
      ],
    },
    {
      collection: 'revokedTokens',
      specs: [
        { key: { expiresAt: 1 }, name: 'ttl_revoked_tokens_expiry', expireAfterSeconds: 0 },
      ],
    },
    {
      collection: 'passwordResetTokens',
      specs: [
        { key: { expiresAt: 1 }, name: 'ttl_reset_tokens_expiry', expireAfterSeconds: 0 },
      ],
    },
    {
      collection: 'adminSetupTokens',
      specs: [
        { key: { expiresAt: 1 }, name: 'ttl_admin_setup_tokens_expiry', expireAfterSeconds: 0 },
        {
          key: { purpose: 1, email: 1, usedAt: 1 },
          name: 'idx_admin_setup_tokens_purpose_email',
        },
      ],
    },
    {
      collection: 'conversations',
      specs: [
        {
          key: { collegeId: 1, userId: 1, updatedAt: -1 },
          name: 'idx_conversations_owner_updated',
        },
      ],
    },
    {
      collection: 'messages',
      specs: [
        {
          key: { collegeId: 1, userId: 1, conversationId: 1, createdAt: 1 },
          name: 'idx_messages_owner_conv_created',
        },
      ],
    },
    {
      collection: 'studyPlans',
      specs: [
        { key: { collegeId: 1, userId: 1, updatedAt: -1 }, name: 'idx_study_plans_owner_updated' },
      ],
    },
    {
      collection: 'studentNotes',
      specs: [
        {
          key: { collegeId: 1, userId: 1, updatedAt: -1 },
          name: 'idx_student_notes_owner_updated',
        },
      ],
    },
    {
      collection: 'events',
      specs: [
        { key: { collegeId: 1, status: 1, startDate: 1 }, name: 'idx_events_college_status_date' },
      ],
    },
    {
      collection: 'documents',
      specs: [
        {
          key: { collegeId: 1, approvalStatus: 1, createdAt: -1 },
          name: 'idx_documents_college_status_created',
        },
        {
          key: { collegeId: 1, submittedBy: 1, updatedAt: -1 },
          name: 'idx_documents_college_submitter',
        },
      ],
    },
    {
      collection: 'documentVersions',
      specs: [
        {
          key: { documentId: 1, versionNumber: 1 },
          name: 'uniq_document_versions_doc_num',
          unique: true,
        },
        {
          key: { documentId: 1, isCurrentApproved: 1 },
          name: 'idx_document_versions_current_approved',
        },
      ],
    },
    {
      collection: 'documentChunks',
      specs: [
        {
          key: { documentId: 1, versionId: 1, chunkIndex: 1 },
          name: 'uniq_document_chunks_doc_ver_idx',
          unique: true,
        },
        {
          key: { collegeId: 1, isCurrentApproved: 1, indexingState: 1 },
          name: 'idx_document_chunks_college_approved_state',
        },
        {
          key: { collegeId: 1, documentId: 1, versionId: 1, indexingState: 1 },
          name: 'idx_document_chunks_doc_ver_state',
        },
      ],
    },
    {
      collection: 'auditLogs',
      specs: [
        { key: { timestamp: -1, actorRole: 1, action: 1 }, name: 'idx_audit_logs_time_role_action' },
      ],
    },
    {
      collection: 'usageCounters',
      specs: [
        {
          key: { userId: 1, feature: 1, period: 1 },
          name: 'uniq_usage_counters_user_feature_period',
          unique: true,
        },
      ],
    },
    {
      collection: 'exportJobs',
      specs: [{ key: { expiresAt: 1 }, name: 'ttl_export_jobs_expiry', expireAfterSeconds: 0 }],
    },
    {
      collection: 'deletionRequests',
      specs: [{ key: { userId: 1, createdAt: -1 }, name: 'idx_deletion_requests_user_created' }],
    },
    {
      collection: 'syllabusVersions',
      specs: [
        {
          key: { collegeId: 1, courseId: 1, semesterNumber: 1, versionNumber: 1 },
          name: 'uniq_syllabus_versions_course_semester_number',
          unique: true,
        },
        {
          key: { collegeId: 1, courseId: 1, semesterNumber: 1, status: 1, createdAt: -1 },
          name: 'idx_syllabus_versions_course_semester_status',
        },
        {
          key: { collegeId: 1, documentId: 1, documentVersionId: 1 },
          name: 'idx_syllabus_versions_document_version',
        },
      ],
    },
    {
      collection: 'academicCourses',
      specs: [
        {
          key: { collegeId: 1, codeNormalized: 1 },
          name: 'uniq_academic_courses_college_code',
          unique: true,
        },
        { key: { collegeId: 1, status: 1 }, name: 'idx_academic_courses_college_status' },
      ],
    },
    {
      collection: 'academicSemesters',
      specs: [
        {
          key: { collegeId: 1, courseId: 1, semesterNumber: 1, academicYear: 1, syllabusScheme: 1 },
          name: 'uniq_academic_semesters_course_num_year_scheme',
          unique: true,
        },
        {
          key: { collegeId: 1, courseId: 1, publicationStatus: 1 },
          name: 'idx_academic_semesters_course_pub',
        },
      ],
    },
    {
      collection: 'academicSubjects',
      specs: [
        {
          key: { collegeId: 1, courseId: 1, semesterId: 1, syllabusVersionId: 1, nameNormalized: 1 },
          name: 'uniq_academic_subjects_course_sem_version_name_active',
          unique: true,
          partialFilterExpression: { publicationStatus: { $in: ['DRAFT', 'PENDING', 'APPROVED', 'REJECTED'] } },
        },
        {
          key: { collegeId: 1, courseId: 1, semesterId: 1, publicationStatus: 1 },
          name: 'idx_academic_subjects_course_sem_pub',
        },
      ],
    },
    {
      collection: 'academicSubmissions',
      specs: [
        {
          key: { collegeId: 1, status: 1, createdAt: -1 },
          name: 'idx_academic_submissions_status_created',
        },
        {
          key: { collegeId: 1, submittedBy: 1, createdAt: -1 },
          name: 'idx_academic_submissions_submitter_created',
        },
      ],
    },
    {
      collection: 'academicResearchSources',
      specs: [
        {
          key: { collegeId: 1, courseCode: 1, verificationStatus: 1 },
          name: 'idx_academic_research_course_status',
        },
        {
          key: { collegeId: 1, reviewStatus: 1, retrievalDate: -1 },
          name: 'idx_academic_research_review_date',
        },
        {
          key: { collegeId: 1, contentCategory: 1, monitoringEnabled: 1 },
          name: 'idx_academic_research_category_monitor',
        },
      ],
    },
    {
      collection: 'researchCandidates',
      specs: [
        {
          key: { collegeId: 1, sourceId: 1, versionNumber: -1 },
          name: 'uniq_research_candidates_source_ver',
          unique: true,
        },
        {
          key: { collegeId: 1, reviewStatus: 1, createdAt: -1 },
          name: 'idx_research_candidates_review_created',
        },
        {
          key: { collegeId: 1, contentCategory: 1, createdAt: -1 },
          name: 'idx_research_candidates_category_created',
        },
      ],
    },
    {
      collection: 'researchMonitorJobs',
      specs: [
        {
          key: { collegeId: 1, startedAt: -1 },
          name: 'idx_research_monitor_jobs_started',
        },
        {
          key: { collegeId: 1, status: 1 },
          name: 'idx_research_monitor_jobs_status',
        },
      ],
    },
    {
      collection: 'researchNotifications',
      specs: [
        {
          key: { collegeId: 1, readAt: 1, createdAt: -1 },
          name: 'idx_research_notifications_read_created',
        },
      ],
    },
    {
      collection: 'oauthCredentials',
      specs: [
        {
          key: { collegeId: 1, provider: 1 },
          name: 'idx_oauth_credentials_college_provider',
        },
      ],
    },
  ];

  // Replace the legacy all-rows unique subject index. Archived syllabus rows are
  // retained for history and must not block a new published syllabus version.
  const academicSubjectCollection = db.collection('academicSubjects');
  const subjectCollectionExists = await db.listCollections(
    { name: 'academicSubjects' },
    { nameOnly: true },
  ).hasNext();
  if (subjectCollectionExists) {
    const existingSubjectIndexes = await academicSubjectCollection.indexes();
    for (const legacyIndexName of [
      'uniq_academic_subjects_course_sem_name',
      'uniq_academic_subjects_course_sem_name_active',
    ]) {
      if (existingSubjectIndexes.some((index) => index.name === legacyIndexName)) {
        await academicSubjectCollection.dropIndex(legacyIndexName);
      }
    }
  }

  const summaries: IndexSummary[] = [];

  for (const def of definitions) {
    const col = db.collection(def.collection);
    const created: string[] = [];
    for (const spec of def.specs) {
      await col.createIndex(spec.key, {
        name: spec.name,
        ...(spec.unique ? { unique: true } : {}),
        ...(spec.expireAfterSeconds !== undefined
          ? { expireAfterSeconds: spec.expireAfterSeconds }
          : {}),
        ...(spec.partialFilterExpression
          ? { partialFilterExpression: spec.partialFilterExpression }
          : {}),
      });
      created.push(spec.name);
    }
    summaries.push({ collection: def.collection, indexes: created });
  }

  return summaries;
}
