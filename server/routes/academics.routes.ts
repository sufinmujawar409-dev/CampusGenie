import crypto from 'crypto';
import { Response, Router } from 'express';
import { ensureAcademicResearchSeeded } from '../data/academicSeedData';
import { AuthenticatedRequest, requireAuth, requireRole } from '../middleware/auth';
import { sensitiveActionLimiter } from '../middleware/rateLimit';
import { getRepository } from '../repositories';
import { DuplicateResourceError } from '../repositories/interfaces';
import {
  AcademicCourseEntity,
  AcademicCourseStatus,
  AcademicSemesterEntity,
  AcademicSubjectEntity,
  AcademicSubmissionStatus,
  COLLEGE_ID,
} from '../types/domain';
import { sendError, sendSuccess } from '../utils/apiResponse';
import { recordAudit } from '../utils/helpers';
import { toPublicUser } from '../utils/security';
import {
  createAcademicSubmissionSchema,
  createCourseSchema,
  createResearchSourceSchema,
  createSemesterSchema,
  createSubjectSchema,
  rejectAcademicSchema,
  updateCourseSchema,
  updateResearchSourceSchema,
  updateSemesterSchema,
  updateStudentAcademicProfileSchema,
  assignTeacherCoursesSchema,
  updateSubjectSchema,
} from '../utils/validation';

export const academicsRouter = Router();

academicsRouter.use(requireAuth);

function normalizeKey(value: string): string {
  return value.trim().toUpperCase().replace(/\s+/g, ' ');
}

function isDuplicateError(err: unknown): err is DuplicateResourceError {
  return err instanceof DuplicateResourceError;
}

// ===== Courses =====

academicsRouter.get('/courses', async (req: AuthenticatedRequest, res: Response, next) => {
  try {
    const repo = getRepository();
    await ensureAcademicResearchSeeded(repo);

    const role = req.user!.role;
    if (role === 'STUDENT') {
      const courseId = req.user!.registeredCourseId;
      const course = courseId ? await repo.findAcademicCourseById(courseId) : null;
      const courses = course?.status === 'ACTIVE' ? [course] : [];
      sendSuccess(res, { courses }, 'Registered course retrieved');
      return;
    }

    if (role === 'TEACHER') {
      const assignedIds = req.user!.assignedCourseIds ?? [];
      const assigned = await Promise.all(assignedIds.map((id) => repo.findAcademicCourseById(id)));
      const courses = assigned.filter((course): course is NonNullable<typeof course> => Boolean(course && course.status === 'ACTIVE'));
      sendSuccess(res, { courses }, 'Assigned courses retrieved');
      return;
    }

    const rawStatus = typeof req.query.status === 'string' ? req.query.status.toUpperCase() : '';
    const statusFilter =
      rawStatus === 'ACTIVE' || rawStatus === 'INACTIVE' || rawStatus === 'ARCHIVED'
        ? (rawStatus as AcademicCourseStatus)
        : undefined;
    const courses = await repo.listAcademicCourses(statusFilter ? { status: statusFilter } : undefined);
    sendSuccess(res, { courses }, 'Courses retrieved');
  } catch (err) {
    next(err);
  }
});

academicsRouter.post(
  '/courses',
  sensitiveActionLimiter,
  requireRole('ADMIN'),
  async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      const parsed = createCourseSchema.parse(req.body);
      const repo = getRepository();
      const now = new Date().toISOString();
      const code = parsed.code.trim().toUpperCase();

      const course: AcademicCourseEntity = {
        id: `crs-${crypto.randomUUID()}`,
        collegeId: COLLEGE_ID,
        code,
        codeNormalized: normalizeKey(code),
        name: parsed.name,
        degreeLevel: parsed.degreeLevel,
        durationYears: parsed.durationYears ?? null,
        expectedSemesters: parsed.expectedSemesters ?? null,
        description: parsed.description,
        universityAffiliation: parsed.universityAffiliation,
        status: parsed.status,
        verificationStatus: parsed.verificationStatus,
        sourceInfo: parsed.sourceInfo ?? null,
        createdBy: req.user!.id,
        updatedBy: req.user!.id,
        createdAt: now,
        updatedAt: now,
      };

      try {
        await repo.createAcademicCourse(course);
      } catch (err) {
        if (isDuplicateError(err)) {
          sendError(res, 409, 'VALIDATION_ERROR', err.message);
          return;
        }
        throw err;
      }

      await recordAudit({
        actorUserId: req.user!.id,
        actorRole: 'ADMIN',
        action: 'ACADEMIC_COURSE_CREATED',
        targetType: 'ACADEMIC',
        targetId: course.id,
        summary: `Created course ${course.code} (${course.status}, ${course.verificationStatus}).`,
        requestId: req.requestId,
      });

      sendSuccess(res, { course }, 'Course created', 201);
    } catch (err) {
      next(err);
    }
  },
);

academicsRouter.patch(
  '/courses/:id',
  sensitiveActionLimiter,
  requireRole('ADMIN'),
  async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      const parsed = updateCourseSchema.parse(req.body);
      const repo = getRepository();
      const existing = await repo.findAcademicCourseById(req.params.id);
      if (!existing) {
        sendError(res, 404, 'NOT_FOUND', 'Course not found.');
        return;
      }

      const patch: Partial<AcademicCourseEntity> = {
        ...parsed,
        updatedBy: req.user!.id,
        updatedAt: new Date().toISOString(),
      };
      if (parsed.code !== undefined) {
        const code = parsed.code.trim().toUpperCase();
        patch.code = code;
        patch.codeNormalized = normalizeKey(code);
      }

      let updated: AcademicCourseEntity | null;
      try {
        updated = await repo.updateAcademicCourse(existing.id, patch);
      } catch (err) {
        if (isDuplicateError(err)) {
          sendError(res, 409, 'VALIDATION_ERROR', err.message);
          return;
        }
        throw err;
      }

      await recordAudit({
        actorUserId: req.user!.id,
        actorRole: 'ADMIN',
        action: 'ACADEMIC_COURSE_UPDATED',
        targetType: 'ACADEMIC',
        targetId: existing.id,
        summary: `Updated course ${updated?.code ?? existing.code} (status: ${updated?.status ?? existing.status}, verification: ${updated?.verificationStatus ?? existing.verificationStatus}).`,
        requestId: req.requestId,
      });

      sendSuccess(res, { course: updated }, 'Course updated');
    } catch (err) {
      next(err);
    }
  },
);

// ===== Semesters =====

academicsRouter.get(
  '/courses/:courseId/semesters',
  async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      const repo = getRepository();
      const course = await repo.findAcademicCourseById(req.params.courseId);
      if (
        !course ||
        (req.user!.role === 'STUDENT' &&
          (course.status !== 'ACTIVE' || course.id !== req.user!.registeredCourseId)) ||
        (req.user!.role === 'TEACHER' &&
          !(req.user!.assignedCourseIds ?? []).includes(course.id))
      ) {
        sendError(res, 404, 'NOT_FOUND', 'Course not found.');
        return;
      }

      const semesters = await repo.listAcademicSemestersByCourse(
        course.id,
        req.user!.role === 'STUDENT'
          ? {
              publicationStatus: 'APPROVED',
              ...(semester.currentSyllabusVersionId
                ? { syllabusVersionId: semester.currentSyllabusVersionId }
                : {}),
            }
          : undefined,
      );
      sendSuccess(res, { course, semesters }, 'Semesters retrieved');
    } catch (err) {
      next(err);
    }
  },
);

academicsRouter.post(
  '/courses/:courseId/semesters',
  sensitiveActionLimiter,
  requireRole('ADMIN'),
  async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      const parsed = createSemesterSchema.parse(req.body);
      const repo = getRepository();
      const course = await repo.findAcademicCourseById(req.params.courseId);
      if (!course) {
        sendError(res, 404, 'NOT_FOUND', 'Course not found.');
        return;
      }

      const now = new Date().toISOString();
      const isApproved = parsed.publicationStatus === 'APPROVED';
      const semester: AcademicSemesterEntity = {
        id: `sem-${crypto.randomUUID()}`,
        collegeId: COLLEGE_ID,
        courseId: course.id,
        semesterNumber: parsed.semesterNumber,
        name: parsed.name,
        academicYear: parsed.academicYear,
        syllabusScheme: parsed.syllabusScheme,
        publicationStatus: parsed.publicationStatus,
        verificationStatus: parsed.verificationStatus,
        sourceInfo: parsed.sourceInfo ?? null,
        submittedBy: req.user!.id,
        reviewedBy: isApproved ? req.user!.id : null,
        reviewedAt: isApproved ? now : null,
        rejectionReason: null,
        createdAt: now,
        updatedAt: now,
      };

      try {
        await repo.createAcademicSemester(semester);
      } catch (err) {
        if (isDuplicateError(err)) {
          sendError(res, 409, 'VALIDATION_ERROR', err.message);
          return;
        }
        throw err;
      }

      await recordAudit({
        actorUserId: req.user!.id,
        actorRole: 'ADMIN',
        action: 'ACADEMIC_SEMESTER_CREATED',
        targetType: 'ACADEMIC',
        targetId: semester.id,
        summary: `Created ${course.code} ${semester.name} (${semester.academicYear}, ${semester.syllabusScheme}, status: ${semester.publicationStatus}).`,
        requestId: req.requestId,
      });

      sendSuccess(res, { semester }, 'Semester created', 201);
    } catch (err) {
      next(err);
    }
  },
);

academicsRouter.patch(
  '/semesters/:id',
  sensitiveActionLimiter,
  requireRole('ADMIN'),
  async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      const parsed = updateSemesterSchema.parse(req.body);
      const repo = getRepository();
      const existing = await repo.findAcademicSemesterById(req.params.id);
      if (!existing) {
        sendError(res, 404, 'NOT_FOUND', 'Semester not found.');
        return;
      }

      const now = new Date().toISOString();
      const patch: Partial<AcademicSemesterEntity> = {
        ...parsed,
        updatedAt: now,
      };
      if (parsed.publicationStatus === 'APPROVED') {
        patch.reviewedBy = req.user!.id;
        patch.reviewedAt = now;
        patch.rejectionReason = null;
      }

      let updated: AcademicSemesterEntity | null;
      try {
        updated = await repo.updateAcademicSemester(existing.id, patch);
      } catch (err) {
        if (isDuplicateError(err)) {
          sendError(res, 409, 'VALIDATION_ERROR', err.message);
          return;
        }
        throw err;
      }

      await recordAudit({
        actorUserId: req.user!.id,
        actorRole: 'ADMIN',
        action: 'ACADEMIC_SEMESTER_UPDATED',
        targetType: 'ACADEMIC',
        targetId: existing.id,
        summary: `Updated semester ${updated?.name ?? existing.name} (status: ${updated?.publicationStatus ?? existing.publicationStatus}).`,
        requestId: req.requestId,
      });

      sendSuccess(res, { semester: updated }, 'Semester updated');
    } catch (err) {
      next(err);
    }
  },
);

// ===== Subjects =====

academicsRouter.get(
  '/courses/:courseId/semesters/:semesterId/subjects',
  async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      const repo = getRepository();
      const course = await repo.findAcademicCourseById(req.params.courseId);
      const semester = await repo.findAcademicSemesterById(req.params.semesterId);
      if (
        !course ||
        !semester ||
        semester.courseId !== course.id ||
        (req.user!.role === 'STUDENT' && course.id !== req.user!.registeredCourseId) ||
        (req.user!.role === 'TEACHER' &&
          !(req.user!.assignedCourseIds ?? []).includes(course.id))
      ) {
        sendError(res, 404, 'NOT_FOUND', 'Course or semester not found.');
        return;
      }
      if (
        req.user!.role === 'STUDENT' &&
        (course.status !== 'ACTIVE' || semester.publicationStatus !== 'APPROVED')
      ) {
        sendError(res, 404, 'NOT_FOUND', 'Course or semester not found.');
        return;
      }

      const subjects = await repo.listAcademicSubjectsBySemester(
        course.id,
        semester.id,
        req.user!.role === 'STUDENT'
          ? {
              publicationStatus: 'APPROVED',
              syllabusVersionId: semester.currentSyllabusVersionId ?? null,
            }
          : undefined,
      );
      sendSuccess(res, { course, semester, subjects }, 'Subjects retrieved');
    } catch (err) {
      next(err);
    }
  },
);

academicsRouter.get('/subjects/:id', async (req: AuthenticatedRequest, res: Response, next) => {
  try {
    const repo = getRepository();
    const subject = await repo.findAcademicSubjectById(req.params.id);
    if (!subject) {
      sendError(res, 404, 'NOT_FOUND', 'Subject not found.');
      return;
    }
    if (req.user!.role !== 'ADMIN') {
      const [course, semester] = await Promise.all([
        repo.findAcademicCourseById(subject.courseId),
        repo.findAcademicSemesterById(subject.semesterId),
      ]);
      const hasCourseAccess =
        req.user!.role === 'STUDENT'
          ? subject.courseId === req.user!.registeredCourseId
          : (req.user!.assignedCourseIds ?? []).includes(subject.courseId);
      if (
        !course ||
        !semester ||
        !hasCourseAccess ||
        semester.courseId !== course.id ||
        course.status !== 'ACTIVE' ||
        (req.user!.role === 'STUDENT' &&
          (semester.publicationStatus !== 'APPROVED' ||
            subject.publicationStatus !== 'APPROVED' ||
            (subject.syllabusVersionId ?? null) !== (semester.currentSyllabusVersionId ?? null)))
      ) {
        sendError(res, 404, 'NOT_FOUND', 'Subject not found.');
        return;
      }
    }
    sendSuccess(res, { subject }, 'Subject retrieved');
  } catch (err) {
    next(err);
  }
});

academicsRouter.post(
  '/courses/:courseId/semesters/:semesterId/subjects',
  sensitiveActionLimiter,
  requireRole('ADMIN'),
  async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      const parsed = createSubjectSchema.parse(req.body);
      const repo = getRepository();
      const [course, semester] = await Promise.all([
        repo.findAcademicCourseById(req.params.courseId),
        repo.findAcademicSemesterById(req.params.semesterId),
      ]);
      if (!course || !semester || semester.courseId !== course.id) {
        sendError(res, 404, 'NOT_FOUND', 'Course or semester not found.');
        return;
      }

      if (parsed.syllabusDocumentId) {
        const doc = await repo.findDocumentById(parsed.syllabusDocumentId);
        if (!doc || doc.approvalStatus !== 'APPROVED') {
          sendError(
            res,
            400,
            'VALIDATION_ERROR',
            'Linked syllabus document must exist and be APPROVED.',
          );
          return;
        }
      }

      const now = new Date().toISOString();
      const cleanCode = parsed.code?.trim() ? parsed.code.trim().toUpperCase() : null;
      const isApproved = parsed.publicationStatus === 'APPROVED';

      const subject: AcademicSubjectEntity = {
        id: `sub-${crypto.randomUUID()}`,
        collegeId: COLLEGE_ID,
        courseId: course.id,
        semesterId: semester.id,
        name: parsed.name,
        nameNormalized: normalizeKey(parsed.name),
        code: cleanCode,
        codeNormalized: cleanCode ? normalizeKey(cleanCode) : null,
        description: parsed.description,
        credits: parsed.credits ?? null,
        classification: parsed.classification,
        units: parsed.units,
        syllabusDocumentId: parsed.syllabusDocumentId ?? null,
        publicationStatus: parsed.publicationStatus,
        verificationStatus: parsed.verificationStatus,
        sourceInfo: parsed.sourceInfo ?? null,
        submittedBy: req.user!.id,
        reviewedBy: isApproved ? req.user!.id : null,
        reviewedAt: isApproved ? now : null,
        rejectionReason: null,
        createdAt: now,
        updatedAt: now,
      };

      try {
        await repo.createAcademicSubject(subject);
      } catch (err) {
        if (isDuplicateError(err)) {
          sendError(res, 409, 'VALIDATION_ERROR', err.message);
          return;
        }
        throw err;
      }

      await recordAudit({
        actorUserId: req.user!.id,
        actorRole: 'ADMIN',
        action: 'ACADEMIC_SUBJECT_CREATED',
        targetType: 'ACADEMIC',
        targetId: subject.id,
        summary: `Created subject "${subject.name}" under ${course.code} ${semester.name} (status: ${subject.publicationStatus}).`,
        requestId: req.requestId,
      });

      sendSuccess(res, { subject }, 'Subject created', 201);
    } catch (err) {
      next(err);
    }
  },
);

academicsRouter.patch(
  '/subjects/:id',
  sensitiveActionLimiter,
  requireRole('ADMIN'),
  async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      const parsed = updateSubjectSchema.parse(req.body);
      const repo = getRepository();
      const existing = await repo.findAcademicSubjectById(req.params.id);
      if (!existing) {
        sendError(res, 404, 'NOT_FOUND', 'Subject not found.');
        return;
      }

      if (parsed.syllabusDocumentId) {
        const doc = await repo.findDocumentById(parsed.syllabusDocumentId);
        if (!doc || doc.approvalStatus !== 'APPROVED') {
          sendError(
            res,
            400,
            'VALIDATION_ERROR',
            'Linked syllabus document must exist and be APPROVED.',
          );
          return;
        }
      }

      const now = new Date().toISOString();
      const patch: Partial<AcademicSubjectEntity> = {
        ...parsed,
        updatedAt: now,
      };
      if (parsed.name !== undefined) {
        patch.nameNormalized = normalizeKey(parsed.name);
      }
      if (parsed.code !== undefined) {
        const cleanCode = parsed.code?.trim() ? parsed.code.trim().toUpperCase() : null;
        patch.code = cleanCode;
        patch.codeNormalized = cleanCode ? normalizeKey(cleanCode) : null;
      }
      if (parsed.publicationStatus === 'APPROVED') {
        patch.reviewedBy = req.user!.id;
        patch.reviewedAt = now;
        patch.rejectionReason = null;
      }

      let updated: AcademicSubjectEntity | null;
      try {
        updated = await repo.updateAcademicSubject(existing.id, patch);
      } catch (err) {
        if (isDuplicateError(err)) {
          sendError(res, 409, 'VALIDATION_ERROR', err.message);
          return;
        }
        throw err;
      }

      await recordAudit({
        actorUserId: req.user!.id,
        actorRole: 'ADMIN',
        action: 'ACADEMIC_SUBJECT_UPDATED',
        targetType: 'ACADEMIC',
        targetId: existing.id,
        summary: `Updated subject "${updated?.name ?? existing.name}" (status: ${updated?.publicationStatus ?? existing.publicationStatus}).`,
        requestId: req.requestId,
      });

      sendSuccess(res, { subject: updated }, 'Subject updated');
    } catch (err) {
      next(err);
    }
  },
);

// Teachers receive only courses assigned by Admin; Admins can inspect all active courses.
academicsRouter.get('/my-teaching-courses', async (req: AuthenticatedRequest, res: Response, next) => {
  try {
    const repo = getRepository();
    if (req.user!.role === 'ADMIN') {
      const courses = await repo.listAcademicCourses({ status: 'ACTIVE' });
      sendSuccess(res, { courses }, 'Teaching courses retrieved');
      return;
    }
    if (req.user!.role !== 'TEACHER') {
      sendError(res, 403, 'FORBIDDEN', 'Only teachers can access teaching assignments.');
      return;
    }
    const assignedIds = req.user!.assignedCourseIds ?? [];
    const courses = (await Promise.all(assignedIds.map((id) => repo.findAcademicCourseById(id))))
      .filter((course): course is NonNullable<typeof course> => Boolean(course && course.status === 'ACTIVE'));
    sendSuccess(res, { courses }, 'Teaching courses retrieved');
  } catch (err) {
    next(err);
  }
});

// ===== Admin-managed Teacher Course Assignments =====

academicsRouter.put(
  '/teachers/:teacherId/courses',
  sensitiveActionLimiter,
  requireRole('ADMIN'),
  async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      const parsed = assignTeacherCoursesSchema.parse(req.body);
      const repo = getRepository();
      const teacher = await repo.findUserById(req.params.teacherId);
      if (!teacher || teacher.role !== 'TEACHER') {
        sendError(res, 404, 'NOT_FOUND', 'Teacher account not found.');
        return;
      }
      const uniqueCourseIds = [...new Set(parsed.courseIds)];
      const courses = await Promise.all(uniqueCourseIds.map((id) => repo.findAcademicCourseById(id)));
      if (courses.some((course) => !course || course.status !== 'ACTIVE')) {
        sendError(res, 400, 'VALIDATION_ERROR', 'Every assigned course must exist and be active.');
        return;
      }
      const updated = await repo.updateUser(teacher.id, {
        assignedCourseIds: uniqueCourseIds,
        updatedAt: new Date().toISOString(),
      });
      if (!updated) {
        sendError(res, 404, 'NOT_FOUND', 'Teacher account not found.');
        return;
      }
      await recordAudit({
        actorUserId: req.user!.id,
        actorRole: 'ADMIN',
        action: 'TEACHER_COURSES_ASSIGNED',
        targetType: 'USER',
        targetId: teacher.id,
        summary: `Updated teacher course assignments (${uniqueCourseIds.length} courses).`,
        requestId: req.requestId,
      });
      sendSuccess(res, { teacher: toPublicUser(updated) }, 'Teacher course assignments updated');
    } catch (err) {
      next(err);
    }
  },
);

// ===== Student Registered Academic Profile (separate from browsing selection) =====

academicsRouter.get('/my-profile', async (req: AuthenticatedRequest, res: Response, next) => {
  try {
    const repo = getRepository();
    const user = await repo.findUserById(req.user!.id);
    if (!user) {
      sendError(res, 404, 'NOT_FOUND', 'User not found.');
      return;
    }

    const courseId = user.registeredCourseId ?? null;
    const semesterId = user.registeredSemesterId ?? null;
    const [course, semester] = await Promise.all([
      courseId ? repo.findAcademicCourseById(courseId) : Promise.resolve(null),
      semesterId ? repo.findAcademicSemesterById(semesterId) : Promise.resolve(null),
    ]);

    const visibleCourse =
      course && (req.user!.role !== 'STUDENT' || course.status === 'ACTIVE') ? course : null;
    const visibleSemester =
      semester &&
      visibleCourse &&
      semester.courseId === visibleCourse.id &&
      (req.user!.role !== 'STUDENT' || semester.publicationStatus === 'APPROVED')
        ? semester
        : null;

    sendSuccess(
      res,
      {
        profile: {
          registeredCourseId: visibleCourse?.id ?? null,
          registeredSemesterId: visibleSemester?.id ?? null,
          registeredAcademicYear: user.registeredAcademicYear ?? visibleSemester?.academicYear ?? null,
          course: visibleCourse,
          semester: visibleSemester,
        },
      },
      'Academic profile retrieved',
    );
  } catch (err) {
    next(err);
  }
});

academicsRouter.patch('/my-profile', async (req: AuthenticatedRequest, res: Response, next) => {
  try {
    const parsed = updateStudentAcademicProfileSchema.parse(req.body);
    const repo = getRepository();
    const currentUser = await repo.findUserById(req.user!.id);
    if (!currentUser) {
      sendError(res, 404, 'NOT_FOUND', 'User not found.');
      return;
    }

    if (req.user!.role === 'STUDENT' && !currentUser.registeredCourseId) {
      sendError(res, 403, 'FORBIDDEN', 'Your registered course is missing. Contact Admin to correct your student profile.');
      return;
    }

    if (
      req.user!.role === 'STUDENT' &&
      parsed.registeredCourseId !== undefined &&
      parsed.registeredCourseId !== (currentUser.registeredCourseId ?? null)
    ) {
      sendError(res, 403, 'FORBIDDEN', 'Students cannot change their registered course. Contact Admin for an approved correction.');
      return;
    }

    let courseId: string | null =
      req.user!.role === 'STUDENT'
        ? currentUser.registeredCourseId ?? null
        : parsed.registeredCourseId !== undefined
          ? parsed.registeredCourseId
          : currentUser.registeredCourseId ?? null;
    let semesterId: string | null =
      parsed.registeredSemesterId !== undefined
        ? parsed.registeredSemesterId
        : currentUser.registeredSemesterId ?? null;
    let academicYear: string | null =
      parsed.registeredAcademicYear !== undefined
        ? parsed.registeredAcademicYear
        : currentUser.registeredAcademicYear ?? null;

    if (courseId) {
      const course = await repo.findAcademicCourseById(courseId);
      if (!course || (req.user!.role === 'STUDENT' && course.status !== 'ACTIVE')) {
        sendError(res, 400, 'VALIDATION_ERROR', 'Selected course is not available.');
        return;
      }
      courseId = course.id;
    } else {
      semesterId = null;
    }

    if (semesterId) {
      const sem = await repo.findAcademicSemesterById(semesterId);
      if (
        !sem ||
        (courseId && sem.courseId !== courseId) ||
        (req.user!.role === 'STUDENT' && sem.publicationStatus !== 'APPROVED')
      ) {
        sendError(res, 400, 'VALIDATION_ERROR', 'Selected semester is not valid for this course.');
        return;
      }
      if (!courseId) courseId = sem.courseId;
      if (!academicYear) academicYear = sem.academicYear;
    }

    const updated = await repo.updateUser(req.user!.id, {
      registeredCourseId: courseId,
      registeredSemesterId: semesterId,
      registeredAcademicYear: academicYear,
      updatedAt: new Date().toISOString(),
    });
    if (!updated) {
      sendError(res, 404, 'NOT_FOUND', 'User not found.');
      return;
    }

    sendSuccess(
      res,
      {
        profile: {
          registeredCourseId: updated.registeredCourseId ?? null,
          registeredSemesterId: updated.registeredSemesterId ?? null,
          registeredAcademicYear: updated.registeredAcademicYear ?? null,
        },
      },
      'Registered academic profile updated',
    );
  } catch (err) {
    next(err);
  }
});

// ===== Teacher Submissions (Always PENDING until Admin Approval) =====

academicsRouter.get(
  '/submissions',
  requireRole('TEACHER', 'ADMIN'),
  async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      const repo = getRepository();
      const rawStatus = typeof req.query.status === 'string' ? req.query.status.toUpperCase() : '';
      const status =
        rawStatus === 'PENDING' || rawStatus === 'APPROVED' || rawStatus === 'REJECTED'
          ? (rawStatus as AcademicSubmissionStatus)
          : undefined;

      const submissions = await repo.listAcademicSubmissions({
        ...(req.user!.role === 'TEACHER' ? { submittedBy: req.user!.id } : {}),
        ...(status ? { status } : {}),
      });
      sendSuccess(res, { submissions }, 'Academic submissions retrieved');
    } catch (err) {
      next(err);
    }
  },
);

academicsRouter.post(
  '/submissions',
  sensitiveActionLimiter,
  requireRole('TEACHER', 'ADMIN'),
  async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      const parsed = createAcademicSubmissionSchema.parse(req.body);
      const repo = getRepository();
      const teacherCourseIds = req.user!.assignedCourseIds ?? [];
      const requireTeacherCourse = (courseId: string) => {
        if (req.user!.role === 'TEACHER' && !teacherCourseIds.includes(courseId)) {
          sendError(res, 403, 'FORBIDDEN', 'You can submit academic changes only for courses assigned by Admin.');
          return false;
        }
        return true;
      };

      // Validate proposedData strictly against the target entity schema
      let validatedData: Record<string, unknown>;
      switch (parsed.submissionType) {
        case 'CREATE_COURSE':
          validatedData = { ...createCourseSchema.parse(parsed.proposedData), status: 'INACTIVE' };
          break;
        case 'UPDATE_COURSE':
          if (!parsed.targetId) {
            sendError(res, 400, 'VALIDATION_ERROR', 'targetId is required for UPDATE_COURSE.');
            return;
          }
          const targetCourse = await repo.findAcademicCourseById(parsed.targetId);
          if (!targetCourse) {
            sendError(res, 404, 'NOT_FOUND', 'Target course not found.');
            return;
          }
          if (!requireTeacherCourse(targetCourse.id)) return;
          validatedData = updateCourseSchema.parse(parsed.proposedData);
          break;
        case 'CREATE_SEMESTER':
          if (!parsed.courseId || !(await repo.findAcademicCourseById(parsed.courseId))) {
            sendError(res, 400, 'VALIDATION_ERROR', 'A valid courseId is required for CREATE_SEMESTER.');
            return;
          }
          if (!requireTeacherCourse(parsed.courseId)) return;
          validatedData = {
            ...createSemesterSchema.parse(parsed.proposedData),
            publicationStatus: 'PENDING',
          };
          break;
        case 'UPDATE_SEMESTER':
          if (!parsed.targetId) {
            sendError(res, 404, 'NOT_FOUND', 'Target semester not found.');
            return;
          }
          const targetSemester = await repo.findAcademicSemesterById(parsed.targetId);
          if (!targetSemester) {
            sendError(res, 404, 'NOT_FOUND', 'Target semester not found.');
            return;
          }
          if (!requireTeacherCourse(targetSemester.courseId)) return;
          validatedData = updateSemesterSchema.parse(parsed.proposedData);
          break;
        case 'CREATE_SUBJECT': {
          if (!parsed.courseId || !parsed.semesterId) {
            sendError(res, 400, 'VALIDATION_ERROR', 'courseId and semesterId are required for CREATE_SUBJECT.');
            return;
          }
          const sem = await repo.findAcademicSemesterById(parsed.semesterId);
          if (!sem || sem.courseId !== parsed.courseId) {
            sendError(res, 400, 'VALIDATION_ERROR', 'Semester does not belong to the specified course.');
            return;
          }
          if (!requireTeacherCourse(parsed.courseId)) return;
          validatedData = {
            ...createSubjectSchema.parse(parsed.proposedData),
            publicationStatus: 'PENDING',
          };
          break;
        }
        case 'UPDATE_SUBJECT': {
          if (!parsed.targetId) {
            sendError(res, 404, 'NOT_FOUND', 'Target subject not found.');
            return;
          }
          const targetSubject = await repo.findAcademicSubjectById(parsed.targetId);
          if (!targetSubject) {
            sendError(res, 404, 'NOT_FOUND', 'Target subject not found.');
            return;
          }
          if (!requireTeacherCourse(targetSubject.courseId)) return;
          validatedData = updateSubjectSchema.parse(parsed.proposedData);
          break;
        }
      }

      const now = new Date().toISOString();
      const submission = await repo.createAcademicSubmission({
        id: `asub-${crypto.randomUUID()}`,
        collegeId: COLLEGE_ID,
        submissionType: parsed.submissionType,
        targetId: parsed.targetId ?? null,
        courseId: parsed.courseId ?? null,
        semesterId: parsed.semesterId ?? null,
        summaryTitle: parsed.summaryTitle,
        proposedData: validatedData,
        sourceInfo: parsed.sourceInfo ?? null,
        verificationStatus: parsed.verificationStatus,
        status: 'PENDING', // Always remains pending until Admin approval
        submittedBy: req.user!.id,
        submittedByName: req.user!.name,
        reviewedBy: null,
        reviewedAt: null,
        rejectionReason: null,
        appliedEntityId: null,
        createdAt: now,
        updatedAt: now,
      });

      await recordAudit({
        actorUserId: req.user!.id,
        actorRole: req.user!.role,
        action: 'ACADEMIC_SUBMISSION_CREATED',
        targetType: 'ACADEMIC',
        targetId: submission.id,
        summary: `Submitted ${submission.submissionType}: "${submission.summaryTitle}" (PENDING Admin approval).`,
        requestId: req.requestId,
      });

      sendSuccess(
        res,
        { submission },
        'Academic submission saved as PENDING for Admin approval.',
        201,
      );
    } catch (err) {
      next(err);
    }
  },
);

academicsRouter.post(
  '/submissions/:id/approve',
  sensitiveActionLimiter,
  requireRole('ADMIN'),
  async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      const repo = getRepository();
      const submission = await repo.findAcademicSubmissionById(req.params.id);
      if (!submission) {
        sendError(res, 404, 'NOT_FOUND', 'Submission not found.');
        return;
      }
      if (submission.status !== 'PENDING') {
        sendError(res, 409, 'VALIDATION_ERROR', `Submission is already ${submission.status}.`);
        return;
      }

      const now = new Date().toISOString();
      let appliedEntityId: string | null = null;

      try {
        switch (submission.submissionType) {
          case 'CREATE_COURSE': {
            const d = createCourseSchema.parse(submission.proposedData);
            const code = d.code.trim().toUpperCase();
            const created = await repo.createAcademicCourse({
              id: `crs-${crypto.randomUUID()}`,
              collegeId: COLLEGE_ID,
              code,
              codeNormalized: normalizeKey(code),
              name: d.name,
              degreeLevel: d.degreeLevel,
              durationYears: d.durationYears ?? null,
              expectedSemesters: d.expectedSemesters ?? null,
              description: d.description,
              universityAffiliation: d.universityAffiliation,
              status: 'ACTIVE',
              verificationStatus: submission.verificationStatus,
              sourceInfo: submission.sourceInfo ?? d.sourceInfo ?? null,
              createdBy: submission.submittedBy,
              updatedBy: req.user!.id,
              createdAt: now,
              updatedAt: now,
            });
            appliedEntityId = created.id;
            break;
          }
          case 'UPDATE_COURSE': {
            if (!submission.targetId) throw new Error('Missing targetId');
            const d = updateCourseSchema.parse(submission.proposedData);
            const patch: Partial<AcademicCourseEntity> = {
              ...d,
              verificationStatus: submission.verificationStatus,
              sourceInfo: submission.sourceInfo ?? d.sourceInfo,
              updatedBy: req.user!.id,
              updatedAt: now,
            };
            if (d.code !== undefined) {
              patch.code = d.code.trim().toUpperCase();
              patch.codeNormalized = normalizeKey(patch.code);
            }
            const updated = await repo.updateAcademicCourse(submission.targetId, patch);
            if (!updated) {
              sendError(res, 404, 'NOT_FOUND', 'Target course no longer exists.');
              return;
            }
            appliedEntityId = updated.id;
            break;
          }
          case 'CREATE_SEMESTER': {
            if (!submission.courseId) throw new Error('Missing courseId');
            const d = createSemesterSchema.parse(submission.proposedData);
            const created = await repo.createAcademicSemester({
              id: `sem-${crypto.randomUUID()}`,
              collegeId: COLLEGE_ID,
              courseId: submission.courseId,
              semesterNumber: d.semesterNumber,
              name: d.name,
              academicYear: d.academicYear,
              syllabusScheme: d.syllabusScheme,
              publicationStatus: 'APPROVED',
              verificationStatus: submission.verificationStatus,
              sourceInfo: submission.sourceInfo ?? d.sourceInfo ?? null,
              submittedBy: submission.submittedBy,
              reviewedBy: req.user!.id,
              reviewedAt: now,
              rejectionReason: null,
              createdAt: now,
              updatedAt: now,
            });
            appliedEntityId = created.id;
            break;
          }
          case 'UPDATE_SEMESTER': {
            if (!submission.targetId) throw new Error('Missing targetId');
            const d = updateSemesterSchema.parse(submission.proposedData);
            const updated = await repo.updateAcademicSemester(submission.targetId, {
              ...d,
              publicationStatus: 'APPROVED',
              verificationStatus: submission.verificationStatus,
              sourceInfo: submission.sourceInfo ?? d.sourceInfo,
              reviewedBy: req.user!.id,
              reviewedAt: now,
              rejectionReason: null,
              updatedAt: now,
            });
            if (!updated) {
              sendError(res, 404, 'NOT_FOUND', 'Target semester no longer exists.');
              return;
            }
            appliedEntityId = updated.id;
            break;
          }
          case 'CREATE_SUBJECT': {
            if (!submission.courseId || !submission.semesterId) throw new Error('Missing course/semester');
            const d = createSubjectSchema.parse(submission.proposedData);
            const cleanCode = d.code?.trim() ? d.code.trim().toUpperCase() : null;
            const created = await repo.createAcademicSubject({
              id: `sub-${crypto.randomUUID()}`,
              collegeId: COLLEGE_ID,
              courseId: submission.courseId,
              semesterId: submission.semesterId,
              name: d.name,
              nameNormalized: normalizeKey(d.name),
              code: cleanCode,
              codeNormalized: cleanCode ? normalizeKey(cleanCode) : null,
              description: d.description,
              credits: d.credits ?? null,
              classification: d.classification,
              units: d.units,
              syllabusDocumentId: d.syllabusDocumentId ?? null,
              publicationStatus: 'APPROVED',
              verificationStatus: submission.verificationStatus,
              sourceInfo: submission.sourceInfo ?? d.sourceInfo ?? null,
              submittedBy: submission.submittedBy,
              reviewedBy: req.user!.id,
              reviewedAt: now,
              rejectionReason: null,
              createdAt: now,
              updatedAt: now,
            });
            appliedEntityId = created.id;
            break;
          }
          case 'UPDATE_SUBJECT': {
            if (!submission.targetId) throw new Error('Missing targetId');
            const d = updateSubjectSchema.parse(submission.proposedData);
            const patch: Partial<AcademicSubjectEntity> = {
              ...d,
              publicationStatus: 'APPROVED',
              verificationStatus: submission.verificationStatus,
              sourceInfo: submission.sourceInfo ?? d.sourceInfo,
              reviewedBy: req.user!.id,
              reviewedAt: now,
              rejectionReason: null,
              updatedAt: now,
            };
            if (d.name !== undefined) patch.nameNormalized = normalizeKey(d.name);
            if (d.code !== undefined) {
              const cleanCode = d.code?.trim() ? d.code.trim().toUpperCase() : null;
              patch.code = cleanCode;
              patch.codeNormalized = cleanCode ? normalizeKey(cleanCode) : null;
            }
            const updated = await repo.updateAcademicSubject(submission.targetId, patch);
            if (!updated) {
              sendError(res, 404, 'NOT_FOUND', 'Target subject no longer exists.');
              return;
            }
            appliedEntityId = updated.id;
            break;
          }
        }
      } catch (err) {
        if (isDuplicateError(err)) {
          sendError(res, 409, 'VALIDATION_ERROR', err.message);
          return;
        }
        throw err;
      }

      const updatedSubmission = await repo.updateAcademicSubmission(submission.id, {
        status: 'APPROVED',
        reviewedBy: req.user!.id,
        reviewedAt: now,
        rejectionReason: null,
        appliedEntityId,
        updatedAt: now,
      });

      await recordAudit({
        actorUserId: req.user!.id,
        actorRole: 'ADMIN',
        action: 'ACADEMIC_SUBMISSION_APPROVED',
        targetType: 'ACADEMIC',
        targetId: submission.id,
        summary: `Approved ${submission.submissionType}: "${submission.summaryTitle}" (entity: ${appliedEntityId}).`,
        requestId: req.requestId,
      });

      sendSuccess(
        res,
        { submission: updatedSubmission, appliedEntityId },
        'Submission approved and published.',
      );
    } catch (err) {
      next(err);
    }
  },
);

academicsRouter.post(
  '/submissions/:id/reject',
  sensitiveActionLimiter,
  requireRole('ADMIN'),
  async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      const parsed = rejectAcademicSchema.parse(req.body);
      const repo = getRepository();
      const submission = await repo.findAcademicSubmissionById(req.params.id);
      if (!submission) {
        sendError(res, 404, 'NOT_FOUND', 'Submission not found.');
        return;
      }
      if (submission.status !== 'PENDING') {
        sendError(res, 409, 'VALIDATION_ERROR', `Submission is already ${submission.status}.`);
        return;
      }

      const now = new Date().toISOString();
      const updated = await repo.updateAcademicSubmission(submission.id, {
        status: 'REJECTED',
        reviewedBy: req.user!.id,
        reviewedAt: now,
        rejectionReason: parsed.reason,
        updatedAt: now,
      });

      await recordAudit({
        actorUserId: req.user!.id,
        actorRole: 'ADMIN',
        action: 'ACADEMIC_SUBMISSION_REJECTED',
        targetType: 'ACADEMIC',
        targetId: submission.id,
        summary: `Rejected ${submission.submissionType}: "${submission.summaryTitle}".`,
        requestId: req.requestId,
      });

      sendSuccess(res, { submission: updated }, 'Submission rejected with reason.');
    } catch (err) {
      next(err);
    }
  },
);

// ===== Official Syllabus Research Sources (Never Auto-Published) =====

academicsRouter.get(
  '/research-sources',
  requireRole('TEACHER', 'ADMIN'),
  async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      const repo = getRepository();
      await ensureAcademicResearchSeeded(repo);
      const courseCode =
        typeof req.query.courseCode === 'string' && req.query.courseCode.trim()
          ? req.query.courseCode.trim()
          : undefined;
      if (req.user!.role === 'TEACHER') {
        const assignedIds = req.user!.assignedCourseIds ?? [];
        const assignedCourses = (await Promise.all(
          assignedIds.map((id) => repo.findAcademicCourseById(id)),
        )).filter((course): course is NonNullable<typeof course> => Boolean(course));
        const assignedCodes = assignedCourses.map((course) => course.code.toUpperCase());
        if (courseCode && !assignedCodes.includes(courseCode.toUpperCase())) {
          sendError(res, 403, 'FORBIDDEN', 'You can view research sources only for courses assigned by Admin.');
          return;
        }
        const allowedCourseCodes = new Set(assignedCodes);
        const candidateSources = courseCode
          ? await repo.listAcademicResearchSources({ courseCode })
          : (await Promise.all(
              assignedCourses.map((course) =>
                repo.listAcademicResearchSources({ courseCode: course.code }),
              ),
            )).flat();
        // The repository also includes courseCode='ALL' for broad college-wide
        // lookups. Teacher research-source listings are course-specific, so
        // remove those global records and retain only explicitly assigned codes.
        const sources = candidateSources.filter((source) =>
          allowedCourseCodes.has(source.courseCode.toUpperCase()) &&
          (!courseCode || source.courseCode.toUpperCase() === courseCode.toUpperCase()),
        );
        sendSuccess(res, { sources }, 'Assigned-course research sources retrieved');
        return;
      }
      const sources = await repo.listAcademicResearchSources(
        courseCode ? { courseCode } : undefined,
      );
      sendSuccess(res, { sources }, 'Official research sources retrieved');
    } catch (err) {
      next(err);
    }
  },
);

academicsRouter.post(
  '/research-sources',
  sensitiveActionLimiter,
  requireRole('TEACHER', 'ADMIN'),
  async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      const parsed = createResearchSourceSchema.parse(req.body);
      if (req.user!.role === 'TEACHER') {
        const courses = await getRepository().listAcademicCourses();
        const targetCourse = courses.find(
          (course) => course.code.toUpperCase() === parsed.courseCode.toUpperCase(),
        );
        if (!targetCourse || !(req.user!.assignedCourseIds ?? []).includes(targetCourse.id)) {
          sendError(res, 403, 'FORBIDDEN', 'You can submit research sources only for courses assigned by Admin.');
          return;
        }
      }
      const now = new Date().toISOString();
      const source = await getRepository().createAcademicResearchSource({
        id: `src-${crypto.randomUUID()}`,
        collegeId: COLLEGE_ID,
        courseCode: parsed.courseCode.toUpperCase(),
        semesterRange: parsed.semesterRange,
        syllabusScheme: parsed.syllabusScheme,
        academicYear: parsed.academicYear,
        sourceTitle: parsed.sourceTitle,
        officialUrl: parsed.officialUrl ?? null,
        retrievalDate: parsed.retrievalDate,
        verificationStatus: parsed.verificationStatus,
        reviewStatus: 'PENDING_REVIEW', // Always requires Admin review
        contentCategory: parsed.contentCategory,
        monitoringEnabled: false, // Monitoring can only be enabled by Admin after approval
        notes: parsed.notes,
        submittedBy: req.user!.id,
        reviewedBy: null,
        reviewedAt: null,
        rejectionReason: null,
        createdAt: now,
        updatedAt: now,
      });

      await recordAudit({
        actorUserId: req.user!.id,
        actorRole: req.user!.role,
        action: 'ACADEMIC_RESEARCH_SOURCE_ADDED',
        targetType: 'ACADEMIC',
        targetId: source.id,
        summary: `Added research source "${source.sourceTitle}" (${source.verificationStatus}, PENDING_REVIEW).`,
        requestId: req.requestId,
      });

      sendSuccess(res, { source }, 'Research source added for Admin review.', 201);
    } catch (err) {
      next(err);
    }
  },
);

academicsRouter.patch(
  '/research-sources/:id',
  sensitiveActionLimiter,
  requireRole('ADMIN'),
  async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      const parsed = updateResearchSourceSchema.parse(req.body);
      const repo = getRepository();
      const existing = await repo.findAcademicResearchSourceById(req.params.id);
      if (!existing) {
        sendError(res, 404, 'NOT_FOUND', 'Research source not found.');
        return;
      }

      const now = new Date().toISOString();
      const updated = await repo.updateAcademicResearchSource(existing.id, {
        ...parsed,
        ...(parsed.reviewStatus && parsed.reviewStatus !== 'PENDING_REVIEW'
          ? { reviewedBy: req.user!.id, reviewedAt: now }
          : {}),
        updatedAt: now,
      });

      await recordAudit({
        actorUserId: req.user!.id,
        actorRole: 'ADMIN',
        action: 'ACADEMIC_RESEARCH_SOURCE_REVIEWED',
        targetType: 'ACADEMIC',
        targetId: existing.id,
        summary: `Reviewed research source "${existing.sourceTitle}" -> ${updated?.reviewStatus} (${updated?.verificationStatus}).`,
        requestId: req.requestId,
      });

      sendSuccess(res, { source: updated }, 'Research source updated');
    } catch (err) {
      next(err);
    }
  },
);
