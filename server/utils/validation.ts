import { z } from 'zod';
import { env } from '../config/env';

const timeSchema = z.string().regex(/^([01]\d|2[0-3]):([0-5]\d)$/, 'Time must be HH:mm (24-hour).');

export const registerSchema = z
  .object({
    email: z.string().trim().email().max(160),
    password: z.string().min(8).max(128),
    collegeStudentId: z.string().min(2).max(40),
  })
  .strict(); // Official name and course are taken only from the Admin-approved roster.

const adminPasscodeSchema = z
  .string()
  .regex(/^\d{10}$/, 'Admin passcode must be exactly 10 numeric digits.');

export const bootstrapAdminSchema = z
  .object({
    name: z.string().trim().min(2).max(80),
    email: z.string().trim().email().max(160),
    password: z.string().min(10).max(128),
    bootstrapSecret: z.string().trim().min(24).max(256),
    verificationToken: z.string().trim().min(32).max(256),
  })
  .strict();

export const bootstrapRequestSchema = z
  .object({
    email: z.string().trim().email().max(160),
    bootstrapSecret: z.string().trim().min(24).max(256),
  })
  .strict();

export const bootstrapVerifyEmailSchema = z
  .object({
    verificationToken: z.string().trim().min(32).max(256),
  })
  .strict();

export const adminInviteCreateSchema = z
  .object({
    email: z.string().trim().email().max(160),
  })
  .strict();

export const adminAcceptInviteSchema = z
  .object({
    token: z.string().trim().min(32).max(256),
    name: z.string().trim().min(2).max(80),
    password: z.string().min(10).max(128),
  })
  .strict();

export const adminChangePasscodeSchema = z
  .object({
    currentPassword: z.string().min(1).max(128),
    currentPasscode: adminPasscodeSchema,
  })
  .strict();

export const adminCompletePasscodeResetSchema = z
  .object({
    token: z.string().trim().min(32).max(256),
    password: z.string().min(1).max(128),
  })
  .strict();

export const verifyStudentEmailOtpSchema = z
  .object({ email: z.string().trim().email().max(160), otp: z.string().regex(/^\d{6}$/) })
  .strict();

export const resendStudentEmailOtpSchema = z
  .object({ email: z.string().trim().email().max(160) })
  .strict();

export const loginSchema = z
  .object({
    email: z.string().trim().email().max(160),
    password: z.string().min(1).max(128),
    adminPasscode: z.string().max(32).optional(),
    expectedRole: z.enum(['STUDENT', 'TEACHER', 'ADMIN']).optional(),
  })
  .strict();

export const forgotPasswordSchema = z
  .object({
    email: z.string().trim().email().max(160),
  })
  .strict();

export const resetPasswordSchema = z
  .object({
    token: z.string().trim().min(32).max(256),
    newPassword: z.string().min(8).max(128),
  })
  .strict();

export const updateProfileSchema = z
  .object({
    name: z.string().trim().min(2).max(80),
  })
  .strict();

export const createMessageSchema = z
  .object({
    conversationId: z.string().trim().min(1).max(100).optional(),
    content: z.string().trim().min(1).max(4000),
    stream: z.boolean().optional(),
  })
  .strict();

export const renameConversationSchema = z
  .object({
    title: z.string().trim().min(1).max(80),
  })
  .strict();

export const knowledgeAskSchema = z
  .object({
    question: z.string().trim().min(2).max(1500),
  })
  .strict();

const studySessionSchema = z
  .object({
    id: z.string().trim().min(1).max(80),
    subject: z.string().trim().min(1).max(80),
    topic: z.string().trim().min(1).max(160),
    start: timeSchema,
    end: timeSchema,
    activity: z.string().trim().min(1).max(120),
    goal: z.string().trim().min(1).max(160),
    isBreak: z.boolean().optional(),
  })
  .strict();

const DAYS_LIST = [
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
  'Sunday',
] as const;

const toMinutes = (t: string) => {
  const [h, m] = t.split(':').map(Number);
  return h * 60 + m;
};

export const studyPlanBodySchema = z
  .object({
    title: z.string().trim().min(2).max(120),
    days: z
      .array(
        z
          .object({
            day: z.enum(DAYS_LIST),
            dailyGoal: z.string().trim().min(1).max(160),
            sessions: z.array(studySessionSchema).max(16),
          })
          .strict(),
      )
      .length(7)
      .superRefine((days, ctx) => {
        for (let i = 0; i < 7; i++) {
          if (days[i].day !== DAYS_LIST[i]) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              message: `Day at index ${i} must be ${DAYS_LIST[i]}.`,
            });
          }
          const sorted = [...days[i].sessions].sort(
            (a, b) => toMinutes(a.start) - toMinutes(b.start),
          );
          for (let j = 0; j < sorted.length; j++) {
            const s = sorted[j];
            if (toMinutes(s.end) <= toMinutes(s.start)) {
              ctx.addIssue({
                code: z.ZodIssueCode.custom,
                message: `${days[i].day}: end time must be after start time.`,
              });
            }
            if (j > 0 && toMinutes(s.start) < toMinutes(sorted[j - 1].end)) {
              ctx.addIssue({
                code: z.ZodIssueCode.custom,
                message: `${days[i].day}: overlapping study sessions detected.`,
              });
            }
          }
        }
      }),
  })
  .strict();

export const generateStudyPlanSchema = z
  .object({
    subjects: z.array(z.string().trim().min(1).max(60)).min(1).max(12),
    availableHours: z.string().trim().min(1).max(200),
    priorities: z.string().trim().max(300).optional(),
    language: z.enum(['en', 'hi', 'hinglish']).optional(),
  })
  .strict();

export const createNoteSchema = z
  .object({
    title: z.string().trim().min(1).max(120),
    subject: z.string().trim().min(1).max(80),
    content: z.string().trim().min(1).max(10000),
    tags: z.array(z.string().trim().min(1).max(32)).max(12).default([]),
  })
  .strict();

export const updateNoteSchema = createNoteSchema.partial().strict();

export const createEventSchema = z
  .object({
    title: z.string().trim().min(2).max(120),
    description: z.string().trim().min(2).max(1500),
    startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD date format.'),
    endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD date format.'),
    startTime: timeSchema,
    endTime: timeSchema,
    venue: z.string().trim().min(2).max(160),
    organizer: z.string().trim().min(2).max(120),
    status: z.enum(['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'CANCELLED', 'ARCHIVED']).default('DRAFT'),
    department: z.string().trim().max(100).optional().nullable(),
    targetAudience: z.string().trim().max(100).optional().nullable(),
  })
  .strict();

export const updateEventSchema = createEventSchema.partial().strict();

export const rejectEventSchema = z
  .object({
    reason: z.string().trim().min(2).max(500),
  })
  .strict();

export const submitDocumentMetaSchema = z
  .object({
    title: z.string().trim().min(2).max(160),
    description: z.string().trim().max(1000).default(''),
    documentType: z.enum(['Handbook', 'Syllabus', 'Subject Material', 'Exam Notice', 'Calendar', 'Announcement', 'Other']),
    courseId: z.string().trim().min(2).max(120).optional().default('ALL'),
    semesterId: z.string().trim().min(2).max(120).optional(),
    subjectId: z.string().trim().min(2).max(120).optional(),
    materialType: z.enum(['NOTES', 'PRACTICAL_MANUAL', 'QUESTION_BANK', 'ASSIGNMENT', 'TEXTBOOK_REFERENCE', 'SYLLABUS', 'OTHER']).optional(),
    fileName: z
      .string()
      .trim()
      .min(5)
      .max(200)
      .refine((n) => n.toLowerCase().endsWith('.pdf'), 'Only .pdf files are allowed.'),
    mimeType: z.literal('application/pdf'),
    fileSizeBytes: z.number().int().positive().max(env.maxPdfBytes, 'Maximum PDF size is 20 MB.'),
  })
  .strict();

const noControlChars = (val: string) => !/[\x00-\x1f\x7f]/.test(val);

export const uploadDocumentHeadersSchema = z
  .object({
    title: z
      .string()
      .trim()
      .min(2)
      .max(160)
      .refine(noControlChars, 'Header must not contain control characters.'),
    description: z
      .string()
      .trim()
      .max(1000)
      .refine(noControlChars, 'Header must not contain control characters.')
      .default(''),
    documentType: z.enum(['Handbook', 'Syllabus', 'Subject Material', 'Exam Notice', 'Calendar', 'Announcement', 'Other']),
    courseId: z.string().trim().min(2).max(120).optional().default('ALL'),
    semesterId: z.string().trim().min(2).max(120).optional(),
    subjectId: z.string().trim().min(2).max(120).optional(),
    materialType: z.enum(['NOTES', 'PRACTICAL_MANUAL', 'QUESTION_BANK', 'ASSIGNMENT', 'TEXTBOOK_REFERENCE', 'SYLLABUS', 'OTHER']).optional(),
    fileName: z
      .string()
      .trim()
      .min(5)
      .max(200)
      .refine(noControlChars, 'Filename must not contain control characters.')
      .refine(
        (n) => !n.includes('/') && !n.includes('\\') && !n.includes('..'),
        'Filename must not contain path traversal characters.',
      )
      .refine((n) => n.toLowerCase().endsWith('.pdf'), 'Only .pdf files are allowed.'),
  })
  .strict();

export const rejectDocumentSchema = z
  .object({
    reason: z.string().trim().min(3).max(500),
  })
  .strict();

export const adminCreateUserSchema = z
  .object({
    name: z.string().trim().min(2).max(80),
    email: z.string().trim().email().max(160),
    password: z.string().min(8).max(128),
    role: z.enum(['STUDENT', 'TEACHER', 'ADMIN']),
  })
  .strict();

export const studentRosterImportSchema = z
  .object({
    courseId: z.string().trim().min(2).max(120),
    semesterId: z.string().trim().min(2).max(120),
    records: z.array(
      z.object({
        collegeStudentId: z.string().trim().min(2).max(40).regex(/^[A-Za-z0-9._/-]+$/),
        fullName: z.string().trim().min(2).max(80),
        email: z.string().trim().email().max(160),
        academicYear: z.string().trim().min(4).max(30),
        isEligible: z.boolean().default(true),
      }).strict(),
    ).min(1).max(1000),
  })
  .strict()
  .superRefine((value, ctx) => {
    const exactIds = value.records.map((record) => record.collegeStudentId);
    if (new Set(exactIds).size !== exactIds.length) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Duplicate Registration Numbers found in this import.', path: ['records'] });
    }
    const caseFoldedIds = exactIds.map((id) => id.toLowerCase());
    if (new Set(caseFoldedIds).size !== caseFoldedIds.length) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Registration Numbers that differ only by letter case are ambiguous. Please correct the Excel/CSV file.', path: ['records'] });
    }
  });

export const adminUpdateUserSchema = z
  .object({
    name: z.string().trim().min(2).max(80).optional(),
    accountStatus: z.enum(['ACTIVE', 'DEACTIVATED']).optional(),
  })
  .strict();

export const adminUpdateRoleSchema = z
  .object({
    role: z.enum(['STUDENT', 'TEACHER', 'ADMIN']),
  })
  .strict();

export const usageLimitsSchema = z
  .object({
    chatDailyLimit: z.number().int().min(1).max(500),
    plannerDailyLimit: z.number().int().min(1).max(100),
    notesAiDailyLimit: z.number().int().min(1).max(200),
    resetTimezone: z.string().trim().min(2).max(60),
  })
  .strict();

export const ALLOWED_GENERATION_MODELS = new Set(['gemini-helium']);

export const ALLOWED_EMBEDDING_MODELS = new Set([
  'not-configured-stage6',
  'gemini-embedding-2',
]);

export const modelConfigSchema = z
  .object({
    chatModel: z
      .string()
      .refine((m) => ALLOWED_GENERATION_MODELS.has(m), 'Generation model not allow-listed.'),
    plannerModel: z
      .string()
      .refine((m) => ALLOWED_GENERATION_MODELS.has(m), 'Generation model not allow-listed.'),
    notesModel: z
      .string()
      .refine((m) => ALLOWED_GENERATION_MODELS.has(m), 'Generation model not allow-listed.'),
    embeddingModel: z
      .string()
      .refine((m) => ALLOWED_EMBEDDING_MODELS.has(m), 'Embedding model not allow-listed.'),
  })
  .strict();

export const exportRequestSchema = z
  .object({
    format: z.enum(['json', 'pdf']),
  })
  .strict();

export const noteAiAssistSchema = z
  .object({
    mode: z.enum(['summarize', 'explain']),
  })
  .strict();

export const documentProcessingStateSchema = z.enum([
  'NOT_INDEXED',
  'PENDING_SCAN',
  'SCANNING',
  'PENDING_APPROVAL',
  'INDEXING',
  'INDEXED',
  'INDEXING_FAILED',
  'SUPERSEDED',
  'RETIRED',
  'BLOCKED',
]);

export const chunkIndexingStateSchema = z.enum([
  'PENDING_ACTIVATE',
  'INDEXED',
  'SUPERSEDED',
  'RETIRED',
]);

export const documentChunkSchema = z
  .object({
    id: z.string().trim().min(4).max(120),
    collegeId: z.literal('kle-bca-gokak'),
    documentId: z.string().trim().min(4).max(120),
    versionId: z.string().trim().min(4).max(120),
    versionNumber: z.number().int().positive(),
    documentTitle: z.string().trim().min(1).max(200),
    documentType: z.enum([
      'Handbook',
      'Syllabus',
      'Exam Notice',
      'Calendar',
      'Announcement',
      'Other',
    ]),
    sourceType: z.literal('PDF'),
    pageNumber: z.number().int().positive().nullable(),
    sectionTitle: z.string().trim().min(1).max(200).nullable(),
    chunkIndex: z.number().int().min(0),
    text: z.string().trim().min(1).max(10000),
    embedding: z.array(z.number().finite()).min(128).max(3072),
    embeddingModel: z
      .string()
      .refine((m) => ALLOWED_EMBEDDING_MODELS.has(m) && m !== 'not-configured-stage6', {
        message: 'Embedding model must be an active allow-listed model.',
      }),
    embeddingDimensions: z.number().int().min(128).max(3072),
    isCurrentApproved: z.boolean(),
    indexingState: chunkIndexingStateSchema,
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
  })
  .strict()
  .superRefine((chunk, ctx) => {
    if (chunk.embedding.length !== chunk.embeddingDimensions) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'embedding length must match embeddingDimensions.',
        path: ['embedding'],
      });
    }
  });

export const ragConfigSchema = z
  .object({
    objectStorageProvider: z.enum(['gcs', 'local']),
    malwareScannerProvider: z.literal('clamav'),
    embeddingModel: z
      .string()
      .refine((m) => ALLOWED_EMBEDDING_MODELS.has(m), 'Embedding model not allow-listed.'),
    embeddingDimensions: z.number().int().min(128).max(3072),
    chunkSizeChars: z.number().int().min(400).max(8000),
    chunkOverlapChars: z.number().int().min(0).max(2000),
    topK: z.number().int().min(1).max(20),
    minSimilarity: z.number().min(0).max(1),
    documentRetentionYears: z.number().int().min(1).max(10),
  })
  .strict()
  .superRefine((cfg, ctx) => {
    if (cfg.chunkOverlapChars > Math.floor(cfg.chunkSizeChars / 2)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'chunkOverlapChars must not exceed half of chunkSizeChars.',
        path: ['chunkOverlapChars'],
      });
    }
  });

export const KNOWLEDGE_CATEGORIES = [
  'College Profile',
  'Courses and Departments',
  'Faculty Information',
  'Admissions and Eligibility',
  'Academic Information and Syllabus',
  'Examination and Results',
  'Fees and Scholarships',
  'College Handbook and Policies',
  'Hostel and Accommodation',
  'Library and Laboratories',
  'Canteen and Facilities',
  'Sports and Extracurricular Activities',
  'Transport',
  'Campus Events',
  'Notices and Announcements',
  'Placements and Career Information',
  'Other College Information',
] as const;

export const createManualEntrySchema = z
  .object({
    category: z.enum(KNOWLEDGE_CATEGORIES),
    courseId: z.string().trim().min(2).max(120).optional().default('ALL'),
    title: z.string().trim().min(3).max(180),
    description: z.string().trim().min(10).max(5000),
    sourceTitle: z.string().trim().min(2).max(160),
    sourceTypeRef: z.string().trim().min(2).max(80),
    sourceUrl: z.string().trim().url().max(500).optional().or(z.literal('')),
    pageOrSection: z.string().trim().max(100).optional().or(z.literal('')),
    verificationNotes: z.string().trim().max(1000).optional().or(z.literal('')),
  })
  .strict();

export const updateManualEntrySchema = createManualEntrySchema.partial().strict();

// ===== Academic Hub Validation Schemas =====

const safeHttpUrlSchema = z
  .string()
  .trim()
  .max(500)
  .refine((val) => {
    if (!val) return true;
    try {
      const parsed = new URL(val);
      return parsed.protocol === 'https:' || parsed.protocol === 'http:';
    } catch {
      return false;
    }
  }, 'Source URL must use http:// or https://.')
  .nullable()
  .optional();

const isoDateOptionalSchema = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD date format.')
  .nullable()
  .optional();

export const ACADEMIC_VERIFICATION_STATUSES = [
  'VERIFIED_OFFICIAL',
  'HISTORICAL',
  'PRELIMINARY_RESEARCH',
  'NOT_YET_VERIFIED',
  'UNAVAILABLE',
] as const;

export const ACADEMIC_COURSE_STATUSES = ['ACTIVE', 'INACTIVE', 'ARCHIVED'] as const;

export const ACADEMIC_PUBLICATION_STATUSES = [
  'DRAFT',
  'PENDING',
  'APPROVED',
  'REJECTED',
  'ARCHIVED',
] as const;

export const ACADEMIC_DEGREE_LEVELS = ['UG', 'PG', 'DIPLOMA', 'CERTIFICATE', 'OTHER'] as const;

export const SUBJECT_CLASSIFICATIONS = [
  'THEORY',
  'PRACTICAL',
  'THEORY_AND_PRACTICAL',
  'PROJECT',
  'INTERNSHIP',
  'ELECTIVE',
  'LANGUAGE',
  'UNSPECIFIED',
] as const;

export const academicSourceInfoSchema = z
  .object({
    sourceTitle: z.string().trim().min(2).max(200),
    officialUrl: safeHttpUrlSchema.transform((v) => (v && v.length > 0 ? v : null)),
    retrievalDate: isoDateOptionalSchema.transform((v) => (v && v.length > 0 ? v : null)),
    syllabusScheme: z.string().trim().max(100).nullable().optional(),
    academicYear: z.string().trim().max(40).nullable().optional(),
    notes: z.string().trim().max(1000).nullable().optional(),
  })
  .strict();

export const createCourseSchema = z
  .object({
    code: z
      .string()
      .trim()
      .min(2)
      .max(20)
      .regex(/^[A-Za-z0-9._-]+$/, 'Course code may contain letters, numbers, dots, underscores, and hyphens.'),
    name: z.string().trim().min(2).max(160),
    degreeLevel: z.enum(ACADEMIC_DEGREE_LEVELS).default('UG'),
    durationYears: z.number().min(0.5).max(8).nullable().optional(),
    expectedSemesters: z.number().int().min(1).max(16).nullable().optional(),
    description: z.string().trim().max(1500).default(''),
    universityAffiliation: z.string().trim().min(2).max(180).default('Rani Channamma University (RCU), Belagavi'),
    status: z.enum(ACADEMIC_COURSE_STATUSES).default('INACTIVE'),
    verificationStatus: z.enum(ACADEMIC_VERIFICATION_STATUSES).default('NOT_YET_VERIFIED'),
    sourceInfo: academicSourceInfoSchema.nullable().optional(),
  })
  .strict();

export const updateCourseSchema = createCourseSchema.partial().strict();

export const createSemesterSchema = z
  .object({
    semesterNumber: z.number().int().min(1).max(16),
    name: z.string().trim().min(2).max(100),
    academicYear: z.string().trim().min(4).max(30),
    syllabusScheme: z.string().trim().min(2).max(100),
    publicationStatus: z.enum(ACADEMIC_PUBLICATION_STATUSES).default('DRAFT'),
    verificationStatus: z.enum(ACADEMIC_VERIFICATION_STATUSES).default('NOT_YET_VERIFIED'),
    sourceInfo: academicSourceInfoSchema.nullable().optional(),
  })
  .strict();

export const updateSemesterSchema = createSemesterSchema.partial().strict();

export const subjectUnitSchema = z
  .object({
    unitNumber: z.number().int().min(1).max(30),
    title: z.string().trim().min(1).max(160),
    chapters: z.array(z.string().trim().min(1).max(200)).max(30).default([]),
    hours: z.number().int().min(1).max(200).nullable().optional(),
  })
  .strict();

export const createSubjectSchema = z
  .object({
    name: z.string().trim().min(2).max(180),
    code: z.string().trim().min(1).max(40).nullable().optional(),
    description: z.string().trim().max(2000).default(''),
    credits: z.number().min(0).max(30).nullable().optional(),
    classification: z.enum(SUBJECT_CLASSIFICATIONS).default('UNSPECIFIED'),
    units: z.array(subjectUnitSchema).max(20).default([]),
    syllabusDocumentId: z.string().trim().min(2).max(120).nullable().optional(),
    publicationStatus: z.enum(ACADEMIC_PUBLICATION_STATUSES).default('DRAFT'),
    verificationStatus: z.enum(ACADEMIC_VERIFICATION_STATUSES).default('NOT_YET_VERIFIED'),
    sourceInfo: academicSourceInfoSchema.nullable().optional(),
  })
  .strict();

export const updateSubjectSchema = createSubjectSchema.partial().strict();

export const academicSubmissionTypeSchema = z.enum([
  'CREATE_COURSE',
  'UPDATE_COURSE',
  'CREATE_SEMESTER',
  'UPDATE_SEMESTER',
  'CREATE_SUBJECT',
  'UPDATE_SUBJECT',
]);

export const createAcademicSubmissionSchema = z
  .object({
    submissionType: academicSubmissionTypeSchema,
    targetId: z.string().trim().min(2).max(120).nullable().optional(),
    courseId: z.string().trim().min(2).max(120).nullable().optional(),
    semesterId: z.string().trim().min(2).max(120).nullable().optional(),
    summaryTitle: z.string().trim().min(3).max(180),
    proposedData: z.record(z.string(), z.unknown()),
    sourceInfo: academicSourceInfoSchema.nullable().optional(),
    verificationStatus: z.enum(ACADEMIC_VERIFICATION_STATUSES).default('NOT_YET_VERIFIED'),
  })
  .strict();

export const rejectAcademicSchema = z
  .object({
    reason: z.string().trim().min(3).max(600),
  })
  .strict();

export const RESEARCH_CONTENT_CATEGORIES = [
  'COURSE_SYLLABUS',
  'SUBJECTS_UNITS',
  'COLLEGE_PROFILE_DEPARTMENTS',
  'FACULTY_STAFF',
  'FACILITIES_CAMPUS',
  'CALENDAR_NOTICES_EVENTS',
  'OFFICIAL_SOURCES',
] as const;

export const RESEARCH_REVIEW_STATUSES = [
  'PENDING_REVIEW',
  'APPROVED',
  'REJECTED',
  'CORRECTION_REQUESTED',
] as const;

export const createResearchSourceSchema = z
  .object({
    courseCode: z.string().trim().min(2).max(20),
    semesterRange: z.string().trim().min(2).max(80),
    syllabusScheme: z.string().trim().min(2).max(100),
    academicYear: z.string().trim().min(4).max(30),
    sourceTitle: z.string().trim().min(3).max(200),
    officialUrl: safeHttpUrlSchema.transform((v) => (v && v.length > 0 ? v : null)),
    retrievalDate: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD date format.'),
    verificationStatus: z.enum(ACADEMIC_VERIFICATION_STATUSES),
    contentCategory: z.enum(RESEARCH_CONTENT_CATEGORIES).default('OFFICIAL_SOURCES'),
    monitoringEnabled: z.boolean().default(false),
    notes: z.string().trim().max(1500).default(''),
  })
  .strict();

export const updateResearchSourceSchema = z
  .object({
    sourceTitle: z.string().trim().min(3).max(200).optional(),
    courseCode: z.string().trim().min(2).max(20).optional(),
    semesterRange: z.string().trim().min(2).max(80).optional(),
    syllabusScheme: z.string().trim().min(2).max(100).optional(),
    academicYear: z.string().trim().min(4).max(30).optional(),
    verificationStatus: z.enum(ACADEMIC_VERIFICATION_STATUSES).optional(),
    reviewStatus: z.enum(RESEARCH_REVIEW_STATUSES).optional(),
    contentCategory: z.enum(RESEARCH_CONTENT_CATEGORIES).optional(),
    monitoringEnabled: z.boolean().optional(),
    rejectionReason: z.string().trim().max(600).nullable().optional(),
    notes: z.string().trim().max(1500).optional(),
    officialUrl: safeHttpUrlSchema.transform((v) => (v && v.length > 0 ? v : null)),
  })
  .strict();

export const researchReviewActionSchema = z
  .object({
    action: z.enum(['approve', 'reject', 'request_correction']),
    reason: z.string().trim().max(600).optional(),
    verificationStatus: z.enum(ACADEMIC_VERIFICATION_STATUSES).optional(),
    enableMonitoring: z.boolean().optional(),
  })
  .strict()
  .superRefine((val, ctx) => {
    if (
      (val.action === 'reject' || val.action === 'request_correction') &&
      (!val.reason || val.reason.trim().length < 3)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'A reason (at least 3 characters) is required when rejecting or requesting correction.',
        path: ['reason'],
      });
    }
  });

export const classifyLegacyDocumentSchema = z.object({
  courseId: z.string().trim().min(2).max(120),
}).strict();

export const assignTeacherCoursesSchema = z.object({
  courseIds: z.array(z.string().trim().min(2).max(120)).max(30),
}).strict();

export const updateStudentAcademicProfileSchema = z
  .object({
    registeredCourseId: z.string().trim().min(2).max(120).nullable().optional(),
    registeredSemesterId: z.string().trim().min(2).max(120).nullable().optional(),
    registeredAcademicYear: z.string().trim().max(30).nullable().optional(),
  })
  .strict();
