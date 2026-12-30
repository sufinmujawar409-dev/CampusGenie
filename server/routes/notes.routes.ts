import crypto from 'crypto';
import { Router, Response } from 'express';
import { assistWithPersonalNote } from '../ai/notesService';
import { AuthenticatedRequest, requireAuth, requireRole } from '../middleware/auth';
import { sensitiveActionLimiter } from '../middleware/rateLimit';
import { getRepository } from '../repositories';
import { COLLEGE_ID } from '../types/domain';
import { sendError, sendSuccess } from '../utils/apiResponse';
import { todayPeriod } from '../utils/helpers';
import { createNoteSchema, noteAiAssistSchema, updateNoteSchema } from '../utils/validation';

export const notesRouter = Router();

// Personal notes are strictly private to their owning Student.
notesRouter.use(requireAuth, requireRole('STUDENT'));

notesRouter.post('/', async (req: AuthenticatedRequest, res: Response, next) => {
  try {
    const parsed = createNoteSchema.parse(req.body);
    const now = new Date().toISOString();
    const note = await getRepository().createNote({
      id: `note-${crypto.randomUUID()}`,
      collegeId: COLLEGE_ID,
      userId: req.user!.id,
      title: parsed.title,
      subject: parsed.subject,
      content: parsed.content,
      tags: parsed.tags,
      createdAt: now,
      updatedAt: now,
    });
    sendSuccess(res, { note }, 'Personal note created', 201);
  } catch (err) {
    next(err);
  }
});

notesRouter.get('/', async (req: AuthenticatedRequest, res: Response, next) => {
  try {
    const q = typeof req.query.q === 'string' ? req.query.q : undefined;
    const notes = await getRepository().listNotesByUser(req.user!.id, q);
    sendSuccess(res, { notes }, 'Personal notes retrieved');
  } catch (err) {
    next(err);
  }
});

notesRouter.get('/:id', async (req: AuthenticatedRequest, res: Response, next) => {
  try {
    const note = await getRepository().findNoteByIdForUser(req.params.id, req.user!.id);
    if (!note) {
      sendError(res, 404, 'NOT_FOUND', 'Note not found.');
      return;
    }
    sendSuccess(res, { note }, 'Personal note retrieved');
  } catch (err) {
    next(err);
  }
});

notesRouter.patch('/:id', async (req: AuthenticatedRequest, res: Response, next) => {
  try {
    const parsed = updateNoteSchema.parse(req.body);
    const updated = await getRepository().updateNoteForUser(req.params.id, req.user!.id, {
      ...parsed,
      updatedAt: new Date().toISOString(),
    });
    if (!updated) {
      sendError(res, 404, 'NOT_FOUND', 'Note not found.');
      return;
    }
    sendSuccess(res, { note: updated }, 'Personal note updated');
  } catch (err) {
    next(err);
  }
});

notesRouter.delete('/:id', async (req: AuthenticatedRequest, res: Response, next) => {
  try {
    const deleted = await getRepository().deleteNoteForUser(req.params.id, req.user!.id);
    if (!deleted) {
      sendError(res, 404, 'NOT_FOUND', 'Note not found.');
      return;
    }
    sendSuccess(res, { deleted: true }, 'Personal note deleted');
  } catch (err) {
    next(err);
  }
});

notesRouter.post(
  '/:id/ai-assist',
  sensitiveActionLimiter,
  async (req: AuthenticatedRequest, res: Response, next) => {
    const repo = getRepository();
    let quotaReserved = false;
    let quotaUserId = '';
    let quotaPeriod = '';

    try {
      const parsed = noteAiAssistSchema.parse(req.body);
      const userId = req.user!.id;

      // Ownership check MUST happen before quota consumption or AI call.
      const note = await repo.findNoteByIdForUser(req.params.id, userId);
      if (!note) {
        sendError(res, 404, 'NOT_FOUND', 'Note not found.');
        return;
      }

      const limits = await repo.getUsageLimits();
      const period = todayPeriod(limits.resetTimezone);
      const quota = await repo.tryConsumeUsage(userId, 'notes', period, limits.notesAiDailyLimit);
      if (!quota.allowed) {
        sendError(res, 429, 'QUOTA_EXCEEDED', 'Daily notes AI assistance limit reached.');
        return;
      }
      quotaReserved = true;
      quotaUserId = userId;
      quotaPeriod = period;

      const assist = await assistWithPersonalNote({
        note,
        mode: parsed.mode,
      });
      quotaReserved = false;

      sendSuccess(
        res,
        {
          noteId: note.id,
          mode: parsed.mode,
          result: assist.result,
          model: assist.model,
          isOfficialSource: false,
          citations: [],
          quotaUsed: quota.count,
          quotaLimit: limits.notesAiDailyLimit,
        },
        parsed.mode === 'summarize' ? 'Note summarized' : 'Note explained',
      );
    } catch (err) {
      if (quotaReserved) {
        await repo.releaseUsage(quotaUserId, 'notes', quotaPeriod);
      }
      next(err);
    }
  },
);
