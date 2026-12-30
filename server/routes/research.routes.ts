import crypto from 'crypto';
import { Response, Router } from 'express';
import { env } from '../config/env';
import { ensureAcademicResearchSeeded } from '../data/academicSeedData';
import { AuthenticatedRequest, requireAuth, requireRole } from '../middleware/auth';
import { sensitiveActionLimiter } from '../middleware/rateLimit';
import { getRepository } from '../repositories';
import {
  isOfficialHostAllowed,
  validateOfficialUrlAndDns,
} from '../research/safeHttpFetcher';
import { runMonitorSweep } from '../research/sourceMonitorService';
import { getResearchSchedulerStatus } from '../research/weeklyScheduler';
import {
  COLLEGE_ID,
  ResearchContentCategory,
  ResearchReviewStatus,
} from '../types/domain';
import { sendError, sendSuccess } from '../utils/apiResponse';
import { recordAudit } from '../utils/helpers';
import {
  createResearchSourceSchema,
  RESEARCH_CONTENT_CATEGORIES,
  RESEARCH_REVIEW_STATUSES,
  researchReviewActionSchema,
  updateResearchSourceSchema,
} from '../utils/validation';

export const researchRouter = Router();

// Entire Admin Research Center router is strictly Admin-only
researchRouter.use(requireAuth, requireRole('ADMIN'));

function parseCategory(raw: unknown): ResearchContentCategory | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  return (RESEARCH_CONTENT_CATEGORIES as readonly string[]).includes(trimmed)
    ? (trimmed as ResearchContentCategory)
    : undefined;
}

function parseReviewStatus(raw: unknown): ResearchReviewStatus | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  return (RESEARCH_REVIEW_STATUSES as readonly string[]).includes(trimmed)
    ? (trimmed as ResearchReviewStatus)
    : undefined;
}

function isMonitorableOfficialUrl(rawUrl: string | null | undefined): boolean {
  if (!rawUrl) return false;
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'https:' && isOfficialHostAllowed(parsed.hostname);
  } catch {
    return false;
  }
}

researchRouter.get('/overview', async (_req: AuthenticatedRequest, res: Response, next) => {
  try {
    const repo = getRepository();
    await ensureAcademicResearchSeeded(repo);

    const [sources, candidates, jobs, notifications, scheduler] = await Promise.all([
      repo.listAcademicResearchSources(),
      repo.listResearchCandidates(),
      repo.listMonitorJobRuns(10),
      repo.listResearchNotifications({ unreadOnly: true, limit: 25 }),
      getResearchSchedulerStatus(),
    ]);

    const categoryCounts: Record<ResearchContentCategory, { total: number; pending: number; monitored: number; failed: number }> = {
      COURSE_SYLLABUS: { total: 0, pending: 0, monitored: 0, failed: 0 },
      SUBJECTS_UNITS: { total: 0, pending: 0, monitored: 0, failed: 0 },
      COLLEGE_PROFILE_DEPARTMENTS: { total: 0, pending: 0, monitored: 0, failed: 0 },
      FACULTY_STAFF: { total: 0, pending: 0, monitored: 0, failed: 0 },
      FACILITIES_CAMPUS: { total: 0, pending: 0, monitored: 0, failed: 0 },
      CALENDAR_NOTICES_EVENTS: { total: 0, pending: 0, monitored: 0, failed: 0 },
      OFFICIAL_SOURCES: { total: 0, pending: 0, monitored: 0, failed: 0 },
    };

    for (const s of sources) {
      const cat = s.contentCategory ?? 'OFFICIAL_SOURCES';
      categoryCounts[cat].total += 1;
      if (s.reviewStatus === 'PENDING_REVIEW' || s.reviewStatus === 'CORRECTION_REQUESTED') {
        categoryCounts[cat].pending += 1;
      }
      if (s.monitoringEnabled && s.reviewStatus === 'APPROVED') {
        categoryCounts[cat].monitored += 1;
      }
      if (s.lastError) {
        categoryCounts[cat].failed += 1;
      }
    }

    const pendingCandidates = candidates.filter(
      (c) => c.reviewStatus === 'PENDING_REVIEW' || c.reviewStatus === 'CORRECTION_REQUESTED',
    ).length;

    const failedSources = sources.filter((s) => Boolean(s.lastError));

    sendSuccess(
      res,
      {
        summary: {
          totalSources: sources.length,
          approvedSources: sources.filter((s) => s.reviewStatus === 'APPROVED').length,
          pendingSources: sources.filter(
            (s) => s.reviewStatus === 'PENDING_REVIEW' || s.reviewStatus === 'CORRECTION_REQUESTED',
          ).length,
          monitoredSources: sources.filter((s) => s.reviewStatus === 'APPROVED' && s.monitoringEnabled).length,
          failedSourcesCount: failedSources.length,
          pendingCandidates,
          unreadNotifications: notifications.length,
          malwareScannerConfigured: env.clamav.configured,
        },
        categoryCounts,
        scheduler,
        latestJob: jobs[0] ?? null,
      },
      'Admin Research Center overview retrieved.',
    );
  } catch (err) {
    next(err);
  }
});

researchRouter.get('/sources', async (req: AuthenticatedRequest, res: Response, next) => {
  try {
    const repo = getRepository();
    await ensureAcademicResearchSeeded(repo);
    const category = parseCategory(req.query.category);
    const reviewStatus = parseReviewStatus(req.query.reviewStatus);
    const sources = await repo.listAcademicResearchSources({
      ...(category ? { contentCategory: category } : {}),
      ...(reviewStatus ? { reviewStatus } : {}),
    });
    sendSuccess(res, { sources }, 'Research sources retrieved.');
  } catch (err) {
    next(err);
  }
});

researchRouter.post(
  '/sources',
  sensitiveActionLimiter,
  async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      const parsed = createResearchSourceSchema.parse(req.body);
      if (parsed.monitoringEnabled && !isMonitorableOfficialUrl(parsed.officialUrl)) {
        sendError(
          res,
          400,
          'VALIDATION_ERROR',
          'Weekly monitoring can only be enabled for https:// URLs on rcub.ac.in or klebcagokak.com.',
        );
        return;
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
        reviewStatus: 'PENDING_REVIEW',
        contentCategory: parsed.contentCategory,
        monitoringEnabled: false, // Enabled only after Admin approves the source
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
        actorRole: 'ADMIN',
        action: 'RESEARCH_SOURCE_CREATED',
        targetType: 'ACADEMIC',
        targetId: source.id,
        summary: `Added "${source.sourceTitle}" under ${source.contentCategory} (PENDING_REVIEW).`,
        requestId: req.requestId,
      });

      sendSuccess(res, { source }, 'Research source created and queued for review.', 201);
    } catch (err) {
      next(err);
    }
  },
);

researchRouter.patch(
  '/sources/:id',
  sensitiveActionLimiter,
  async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      const parsed = updateResearchSourceSchema.parse(req.body);
      const repo = getRepository();
      const existing = await repo.findAcademicResearchSourceById(req.params.id);
      if (!existing) {
        sendError(res, 404, 'NOT_FOUND', 'Research source not found.');
        return;
      }

      const nextUrl = parsed.officialUrl !== undefined ? parsed.officialUrl : existing.officialUrl;
      const nextReviewStatus = parsed.reviewStatus ?? existing.reviewStatus;

      if (parsed.monitoringEnabled === true) {
        if (nextReviewStatus !== 'APPROVED') {
          sendError(
            res,
            400,
            'VALIDATION_ERROR',
            'Approve this source before enabling weekly monitoring.',
          );
          return;
        }
        if (!isMonitorableOfficialUrl(nextUrl)) {
          sendError(
            res,
            400,
            'VALIDATION_ERROR',
            'Monitoring requires an https:// URL on rcub.ac.in or klebcagokak.com.',
          );
          return;
        }
        // Validate DNS does not resolve to private/loopback/metadata IP
        await validateOfficialUrlAndDns(nextUrl!);
      }

      const now = new Date().toISOString();
      const updated = await repo.updateAcademicResearchSource(existing.id, {
        ...parsed,
        ...(parsed.courseCode ? { courseCode: parsed.courseCode.toUpperCase() } : {}),
        ...(parsed.reviewStatus && parsed.reviewStatus !== existing.reviewStatus
          ? { reviewedBy: req.user!.id, reviewedAt: now }
          : {}),
        updatedAt: now,
      });

      await recordAudit({
        actorUserId: req.user!.id,
        actorRole: 'ADMIN',
        action: 'RESEARCH_SOURCE_UPDATED',
        targetType: 'ACADEMIC',
        targetId: existing.id,
        summary: `Updated "${existing.sourceTitle}" (monitoring=${String(updated?.monitoringEnabled ?? false)}, status=${updated?.reviewStatus}).`,
        requestId: req.requestId,
      });

      sendSuccess(res, { source: updated }, 'Research source updated.');
    } catch (err) {
      next(err);
    }
  },
);

researchRouter.post(
  '/sources/:id/review',
  sensitiveActionLimiter,
  async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      const parsed = researchReviewActionSchema.parse(req.body);
      const repo = getRepository();
      const existing = await repo.findAcademicResearchSourceById(req.params.id);
      if (!existing) {
        sendError(res, 404, 'NOT_FOUND', 'Research source not found.');
        return;
      }

      const now = new Date().toISOString();
      let nextReviewStatus: ResearchReviewStatus;
      let nextMonitoring = existing.monitoringEnabled ?? false;

      if (parsed.action === 'approve') {
        nextReviewStatus = 'APPROVED';
        if (parsed.enableMonitoring === true) {
          if (!isMonitorableOfficialUrl(existing.officialUrl)) {
            sendError(
              res,
              400,
              'VALIDATION_ERROR',
              'Cannot enable monitoring: URL must use https:// on rcub.ac.in or klebcagokak.com.',
            );
            return;
          }
          nextMonitoring = true;
        }
      } else if (parsed.action === 'reject') {
        nextReviewStatus = 'REJECTED';
        nextMonitoring = false;
      } else {
        nextReviewStatus = 'CORRECTION_REQUESTED';
        nextMonitoring = false;
      }

      const updated = await repo.updateAcademicResearchSource(existing.id, {
        reviewStatus: nextReviewStatus,
        monitoringEnabled: nextMonitoring,
        ...(parsed.verificationStatus ? { verificationStatus: parsed.verificationStatus } : {}),
        rejectionReason: parsed.action === 'approve' ? null : (parsed.reason ?? null),
        reviewedBy: req.user!.id,
        reviewedAt: now,
        updatedAt: now,
      });

      await recordAudit({
        actorUserId: req.user!.id,
        actorRole: 'ADMIN',
        action: `RESEARCH_SOURCE_${parsed.action.toUpperCase()}`,
        targetType: 'ACADEMIC',
        targetId: existing.id,
        summary: `Reviewed source "${existing.sourceTitle}" -> ${nextReviewStatus} (monitoring=${String(nextMonitoring)}).`,
        requestId: req.requestId,
      });

      sendSuccess(res, { source: updated }, `Research source ${nextReviewStatus.toLowerCase().replace('_', ' ')}.`);
    } catch (err) {
      next(err);
    }
  },
);

researchRouter.get('/candidates', async (req: AuthenticatedRequest, res: Response, next) => {
  try {
    const repo = getRepository();
    const category = parseCategory(req.query.category);
    const reviewStatus = parseReviewStatus(req.query.reviewStatus);
    const sourceId =
      typeof req.query.sourceId === 'string' && req.query.sourceId.trim()
        ? req.query.sourceId.trim()
        : undefined;

    const candidates = await repo.listResearchCandidates({
      ...(sourceId ? { sourceId } : {}),
      ...(category ? { contentCategory: category } : {}),
      ...(reviewStatus ? { reviewStatus } : {}),
    });

    sendSuccess(res, { candidates }, 'Research change candidates retrieved.');
  } catch (err) {
    next(err);
  }
});

researchRouter.post(
  '/candidates/:id/review',
  sensitiveActionLimiter,
  async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      const parsed = researchReviewActionSchema.parse(req.body);
      const repo = getRepository();
      const candidate = await repo.findResearchCandidateById(req.params.id);
      if (!candidate) {
        sendError(res, 404, 'NOT_FOUND', 'Research candidate not found.');
        return;
      }

      const now = new Date().toISOString();
      const nextReviewStatus: ResearchReviewStatus =
        parsed.action === 'approve'
          ? 'APPROVED'
          : parsed.action === 'reject'
            ? 'REJECTED'
            : 'CORRECTION_REQUESTED';

      // NOTE: Approving a candidate marks the research change as reviewed only.
      // It NEVER auto-overwrites structured academic course/semester/subject tables
      // and NEVER bypasses ClamAV scanning / Knowledge Center approval for RAG indexing.
      const updated = await repo.updateResearchCandidate(candidate.id, {
        reviewStatus: nextReviewStatus,
        ...(parsed.verificationStatus ? { verificationStatus: parsed.verificationStatus } : {}),
        reviewReason: parsed.action === 'approve' ? null : (parsed.reason ?? null),
        reviewedBy: req.user!.id,
        reviewedAt: now,
        updatedAt: now,
      });

      await recordAudit({
        actorUserId: req.user!.id,
        actorRole: 'ADMIN',
        action: `RESEARCH_CANDIDATE_${parsed.action.toUpperCase()}`,
        targetType: 'ACADEMIC',
        targetId: candidate.id,
        summary: `Reviewed change candidate v${candidate.versionNumber} for "${candidate.sourceTitle}" -> ${nextReviewStatus}.`,
        requestId: req.requestId,
      });

      sendSuccess(
        res,
        {
          candidate: updated,
          notice:
            parsed.action === 'approve'
              ? 'Candidate marked approved. Structured academic records remain unchanged until updated explicitly; any newly discovered PDFs still require upload, ClamAV scan, and Knowledge Center approval before RAG indexing.'
              : 'Candidate review recorded.',
        },
        `Candidate ${nextReviewStatus.toLowerCase().replace('_', ' ')}.`,
      );
    } catch (err) {
      next(err);
    }
  },
);

researchRouter.get('/jobs', async (_req: AuthenticatedRequest, res: Response, next) => {
  try {
    const repo = getRepository();
    const [jobs, scheduler] = await Promise.all([
      repo.listMonitorJobRuns(30),
      getResearchSchedulerStatus(),
    ]);
    sendSuccess(res, { jobs, scheduler }, 'Monitor job history retrieved.');
  } catch (err) {
    next(err);
  }
});

researchRouter.post(
  '/monitor/run-now',
  sensitiveActionLimiter,
  async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      await ensureAcademicResearchSeeded(getRepository());
      const job = await runMonitorSweep({
        triggerType: 'MANUAL_RUN_NOW',
        triggeredBy: req.user!.id,
      });

      await recordAudit({
        actorUserId: req.user!.id,
        actorRole: 'ADMIN',
        action: 'RESEARCH_MONITOR_RUN_NOW',
        targetType: 'ACADEMIC',
        targetId: job.id,
        summary: `Manual monitor sweep finished (${job.status}): checked=${job.sourcesChecked}, changed=${job.changedCount}, failed=${job.failedCount}.`,
        requestId: req.requestId,
      });

      sendSuccess(res, { job }, 'Source monitoring sweep completed.');
    } catch (err) {
      next(err);
    }
  },
);

researchRouter.post(
  '/monitor/retry/:sourceId',
  sensitiveActionLimiter,
  async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      const source = await getRepository().findAcademicResearchSourceById(req.params.sourceId);
      if (!source) {
        sendError(res, 404, 'NOT_FOUND', 'Research source not found.');
        return;
      }
      if (!source.officialUrl) {
        sendError(res, 400, 'VALIDATION_ERROR', 'This source does not have an official URL to check.');
        return;
      }

      const job = await runMonitorSweep({
        triggerType: 'MANUAL_RETRY',
        triggeredBy: req.user!.id,
        targetSourceId: source.id,
      });

      await recordAudit({
        actorUserId: req.user!.id,
        actorRole: 'ADMIN',
        action: 'RESEARCH_MONITOR_RETRY',
        targetType: 'ACADEMIC',
        targetId: source.id,
        summary: `Retried monitor check for "${source.sourceTitle}" (${job.status}).`,
        requestId: req.requestId,
      });

      sendSuccess(res, { job }, 'Source monitor retry completed.');
    } catch (err) {
      next(err);
    }
  },
);

researchRouter.get('/notifications', async (req: AuthenticatedRequest, res: Response, next) => {
  try {
    const unreadOnly = req.query.unreadOnly === 'true';
    const notifications = await getRepository().listResearchNotifications({
      unreadOnly,
      limit: 50,
    });
    sendSuccess(res, { notifications }, 'Research notifications retrieved.');
  } catch (err) {
    next(err);
  }
});

researchRouter.post(
  '/notifications/:id/read',
  sensitiveActionLimiter,
  async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      const updated = await getRepository().markResearchNotificationRead(
        req.params.id,
        req.user!.id,
        new Date().toISOString(),
      );
      if (!updated) {
        sendError(res, 404, 'NOT_FOUND', 'Notification not found.');
        return;
      }
      sendSuccess(res, { notification: updated }, 'Notification marked as read.');
    } catch (err) {
      next(err);
    }
  },
);
