import crypto from 'crypto';
import { Router, Response } from 'express';
import { generateStudyPlanWithAi } from '../ai/plannerService';
import { AuthenticatedRequest, requireAuth, requireRole } from '../middleware/auth';
import { sensitiveActionLimiter } from '../middleware/rateLimit';
import { getRepository } from '../repositories';
import { COLLEGE_ID } from '../types/domain';
import { sendError, sendSuccess } from '../utils/apiResponse';
import { todayPeriod } from '../utils/helpers';
import { generateStudyPlanSchema, studyPlanBodySchema } from '../utils/validation';

export const studyPlansRouter = Router();

studyPlansRouter.use(requireAuth, requireRole('STUDENT'));

studyPlansRouter.post(
  '/generate',
  sensitiveActionLimiter,
  async (req: AuthenticatedRequest, res: Response, next) => {
    const repo = getRepository();
    let quotaReserved = false;
    let quotaUserId = '';
    let quotaPeriod = '';

    try {
      const parsed = generateStudyPlanSchema.parse(req.body);
      const userId = req.user!.id;
      const limits = await repo.getUsageLimits();
      const period = todayPeriod(limits.resetTimezone);

      const quota = await repo.tryConsumeUsage(userId, 'planner', period, limits.plannerDailyLimit);
      if (!quota.allowed) {
        sendError(res, 429, 'QUOTA_EXCEEDED', 'Daily study planner limit reached.');
        return;
      }
      quotaReserved = true;
      quotaUserId = userId;
      quotaPeriod = period;

      const generated = await generateStudyPlanWithAi({
        subjects: parsed.subjects,
        availableHours: parsed.availableHours,
        priorities: parsed.priorities,
        language: parsed.language,
      });
      quotaReserved = false;

      if (generated.needsClarification) {
        sendSuccess(
          res,
          {
            needsClarification: true,
            question: generated.question,
            model: generated.model,
            saved: false,
            quotaUsed: quota.count,
            quotaLimit: limits.plannerDailyLimit,
          },
          'More detail needed to build an accurate timetable.',
        );
        return;
      }

      sendSuccess(
        res,
        {
          needsClarification: false,
          plan: generated.plan,
          model: generated.model,
          saved: false,
          quotaUsed: quota.count,
          quotaLimit: limits.plannerDailyLimit,
        },
        'Validated 7-day study plan generated',
      );
    } catch (err) {
      if (quotaReserved) {
        await repo.releaseUsage(quotaUserId, 'planner', quotaPeriod);
      }
      next(err);
    }
  },
);

studyPlansRouter.post('/', async (req: AuthenticatedRequest, res: Response, next) => {
  try {
    const parsed = studyPlanBodySchema.parse(req.body);
    const now = new Date().toISOString();
    const plan = await getRepository().createStudyPlan({
      id: `plan-${crypto.randomUUID()}`,
      collegeId: COLLEGE_ID,
      userId: req.user!.id,
      title: parsed.title,
      days: parsed.days,
      createdAt: now,
      updatedAt: now,
    });
    sendSuccess(res, { studyPlan: plan }, 'Study plan saved', 201);
  } catch (err) {
    next(err);
  }
});

studyPlansRouter.get('/', async (req: AuthenticatedRequest, res: Response, next) => {
  try {
    const plans = await getRepository().listStudyPlansByUser(req.user!.id);
    sendSuccess(res, { studyPlans: plans }, 'Study plans retrieved');
  } catch (err) {
    next(err);
  }
});

studyPlansRouter.get('/:id', async (req: AuthenticatedRequest, res: Response, next) => {
  try {
    const plan = await getRepository().findStudyPlanByIdForUser(req.params.id, req.user!.id);
    if (!plan) {
      sendError(res, 404, 'NOT_FOUND', 'Study plan not found.');
      return;
    }
    sendSuccess(res, { studyPlan: plan }, 'Study plan retrieved');
  } catch (err) {
    next(err);
  }
});

studyPlansRouter.patch('/:id', async (req: AuthenticatedRequest, res: Response, next) => {
  try {
    const parsed = studyPlanBodySchema.parse(req.body);
    const updated = await getRepository().updateStudyPlanForUser(req.params.id, req.user!.id, {
      title: parsed.title,
      days: parsed.days,
      updatedAt: new Date().toISOString(),
    });
    if (!updated) {
      sendError(res, 404, 'NOT_FOUND', 'Study plan not found.');
      return;
    }
    sendSuccess(res, { studyPlan: updated }, 'Study plan updated');
  } catch (err) {
    next(err);
  }
});

studyPlansRouter.delete('/:id', async (req: AuthenticatedRequest, res: Response, next) => {
  try {
    const deleted = await getRepository().deleteStudyPlanForUser(req.params.id, req.user!.id);
    if (!deleted) {
      sendError(res, 404, 'NOT_FOUND', 'Study plan not found.');
      return;
    }
    sendSuccess(res, { deleted: true }, 'Study plan deleted');
  } catch (err) {
    next(err);
  }
});
