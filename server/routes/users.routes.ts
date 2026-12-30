import crypto from 'crypto';
import { Router, Response } from 'express';
import { env } from '../config/env';
import { AuthenticatedRequest, requireAuth } from '../middleware/auth';
import { sensitiveActionLimiter } from '../middleware/rateLimit';
import { getRepository } from '../repositories';
import { sendError, sendSuccess } from '../utils/apiResponse';
import { recordAudit, todayPeriod } from '../utils/helpers';
import { toPublicUser } from '../utils/security';
import { exportRequestSchema, updateProfileSchema } from '../utils/validation';

export const usersRouter = Router();

usersRouter.use(requireAuth);

usersRouter.get('/me', async (req: AuthenticatedRequest, res: Response, next) => {
  try {
    const user = await getRepository().findUserById(req.user!.id);
    if (!user) {
      sendError(res, 404, 'NOT_FOUND', 'User not found.');
      return;
    }
    sendSuccess(res, { user: toPublicUser(user) }, 'Profile retrieved');
  } catch (err) {
    next(err);
  }
});

usersRouter.patch('/me', async (req: AuthenticatedRequest, res: Response, next) => {
  try {
    const parsed = updateProfileSchema.parse(req.body);
    const updated = await getRepository().updateUser(req.user!.id, {
      name: parsed.name,
      updatedAt: new Date().toISOString(),
    });
    if (!updated) {
      sendError(res, 404, 'NOT_FOUND', 'User not found.');
      return;
    }
    sendSuccess(res, { user: toPublicUser(updated) }, 'Profile updated');
  } catch (err) {
    next(err);
  }
});

usersRouter.post(
  '/me/deactivate',
  sensitiveActionLimiter,
  async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      const repo = getRepository();
      const existing = await repo.findUserById(req.user!.id);
      if (!existing) {
        sendError(res, 404, 'NOT_FOUND', 'User not found.');
        return;
      }
      if (req.authJti) {
        const expiresAt =
          req.authExpIso ?? new Date(Date.now() + env.jwtAccessTtlMs).toISOString();
        await repo.revokeJti(req.authJti, existing.id, expiresAt);
      }
      await repo.updateUser(
        existing.id,
        { accountStatus: 'DEACTIVATED', updatedAt: new Date().toISOString() },
        { incrementTokenVersion: true },
      );
      await recordAudit({
        actorUserId: existing.id,
        actorRole: existing.role,
        action: 'ACCOUNT_DEACTIVATED',
        targetType: 'USER',
        targetId: existing.id,
        summary: 'User deactivated own account.',
        requestId: req.requestId,
      });
      sendSuccess(res, { deactivated: true }, 'Account deactivated and active sessions revoked.');
    } catch (err) {
      next(err);
    }
  },
);

usersRouter.post(
  '/me/deletion-request',
  sensitiveActionLimiter,
  async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      const request = await getRepository().saveDeletionRequest({
        id: `del-${crypto.randomUUID()}`,
        userId: req.user!.id,
        status: 'REQUESTED',
        createdAt: new Date().toISOString(),
      });
      await recordAudit({
        actorUserId: req.user!.id,
        actorRole: req.user!.role,
        action: 'DELETION_REQUESTED',
        targetType: 'USER',
        targetId: req.user!.id,
        summary: 'User submitted account deletion request.',
        requestId: req.requestId,
      });
      sendSuccess(res, { request }, 'Deletion request recorded', 201);
    } catch (err) {
      next(err);
    }
  },
);

usersRouter.post(
  '/me/export',
  sensitiveActionLimiter,
  async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      const parsed = exportRequestSchema.parse(req.body);
      const repo = getRepository();
      const userId = req.user!.id;
      const now = new Date();
      const jobId = `exp-${crypto.randomUUID()}`;

      if (parsed.format === 'pdf') {
        const job = await repo.saveExportJob({
          jobId,
          userId,
          format: 'pdf',
          status: 'NOT_SUPPORTED_IN_STAGE4',
          expiresAt: new Date(now.getTime() + 15 * 60 * 1000).toISOString(),
          createdAt: now.toISOString(),
        });
        sendSuccess(
          res,
          { jobId: job.jobId, format: job.format, status: job.status, expiresAt: job.expiresAt },
          'PDF export generation is not implemented in Stage 5.',
          202,
        );
        return;
      }

      const rawConvs = await repo.listConversationsByUser(userId);
      const conversations = await Promise.all(
        rawConvs.map(async (c) => ({
          ...c,
          messages: await repo.listMessagesForConversation(c.id, userId),
        })),
      );
      const [studyPlans, notes] = await Promise.all([
        repo.listStudyPlansByUser(userId),
        repo.listNotesByUser(userId),
      ]);

      const job = await repo.saveExportJob({
        jobId,
        userId,
        format: 'json',
        status: 'READY',
        payload: {
          exportedAt: now.toISOString(),
          user: req.user,
          conversations,
          studyPlans,
          notes,
        },
        expiresAt: new Date(now.getTime() + 15 * 60 * 1000).toISOString(),
        createdAt: now.toISOString(),
      });

      await recordAudit({
        actorUserId: userId,
        actorRole: req.user!.role,
        action: 'EXPORT_CREATED',
        targetType: 'USER',
        targetId: userId,
        summary: 'User generated personal JSON data export.',
        requestId: req.requestId,
      });

      sendSuccess(
        res,
        { jobId: job.jobId, format: job.format, status: job.status, expiresAt: job.expiresAt },
        'JSON export ready',
        201,
      );
    } catch (err) {
      next(err);
    }
  },
);

usersRouter.get('/me/export/:jobId', async (req: AuthenticatedRequest, res: Response, next) => {
  try {
    const job = await getRepository().findExportJobForUser(req.params.jobId, req.user!.id);
    if (!job) {
      sendError(res, 404, 'NOT_FOUND', 'Export job not found or expired.');
      return;
    }
    sendSuccess(res, job, 'Export job retrieved');
  } catch (err) {
    next(err);
  }
});

usersRouter.get('/me/usage', async (req: AuthenticatedRequest, res: Response, next) => {
  try {
    const repo = getRepository();
    const limits = await repo.getUsageLimits();
    const period = todayPeriod(limits.resetTimezone);
    const counters = await repo.getUsageForUser(req.user!.id, period);
    sendSuccess(res, { period, limits, usage: counters }, 'Usage retrieved');
  } catch (err) {
    next(err);
  }
});
