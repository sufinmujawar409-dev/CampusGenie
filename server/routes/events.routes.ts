import crypto from 'crypto';
import { Router, Response } from 'express';
import { AuthenticatedRequest, requireAuth, requireRole } from '../middleware/auth';
import { sensitiveActionLimiter } from '../middleware/rateLimit';
import { getRepository } from '../repositories';
import { COLLEGE_ID, EventEntity } from '../types/domain';
import { sendError, sendSuccess } from '../utils/apiResponse';
import { recordAudit } from '../utils/helpers';
import { createEventSchema, updateEventSchema, rejectEventSchema } from '../utils/validation';

export const eventsRouter = Router();

eventsRouter.use(requireAuth);

eventsRouter.get('/', async (req: AuthenticatedRequest, res: Response, next) => {
  try {
    const repo = getRepository();
    const role = req.user!.role;
    const userId = req.user!.id;

    if (role === 'STUDENT') {
      const events = await repo.listApprovedEvents();
      sendSuccess(res, { events }, 'Events retrieved');
      return;
    }

    const allEvents = await repo.listAllEvents();
    if (role === 'ADMIN' || req.query.all === 'true') {
      sendSuccess(res, { events: allEvents }, 'Events retrieved');
      return;
    }

    // Teachers see their own events + all approved events
    const teacherEvents = allEvents.filter(
      (ev) => ev.createdBy === userId || ev.status === 'APPROVED'
    );
    sendSuccess(res, { events: teacherEvents }, 'Events retrieved');
  } catch (err) {
    next(err);
  }
});

eventsRouter.get('/:id', async (req: AuthenticatedRequest, res: Response, next) => {
  try {
    const event = await getRepository().findEventById(req.params.id);
    if (!event) {
      sendError(res, 404, 'NOT_FOUND', 'Event not found.');
      return;
    }
    const role = req.user!.role;
    if (role === 'STUDENT' && event.status !== 'APPROVED') {
      sendError(res, 404, 'NOT_FOUND', 'Event not found.');
      return;
    }
    if (role === 'TEACHER' && event.status !== 'APPROVED' && event.createdBy !== req.user!.id) {
      sendError(res, 404, 'NOT_FOUND', 'Event not found.');
      return;
    }
    sendSuccess(res, { event }, 'Event retrieved');
  } catch (err) {
    next(err);
  }
});

eventsRouter.post(
  '/',
  sensitiveActionLimiter,
  requireRole('TEACHER', 'ADMIN'),
  async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      const parsed = createEventSchema.parse(req.body);
      if (parsed.endDate < parsed.startDate) {
        sendError(res, 400, 'VALIDATION_ERROR', 'Event end date cannot be before start date.');
        return;
      }

      const now = new Date().toISOString();
      const role = req.user!.role;

      let status = parsed.status;
      let submittedAt: string | null = null;
      let publishedAt: string | null = null;
      let reviewedBy: string | null = null;
      let reviewedAt: string | null = null;

      if (role === 'TEACHER') {
        if (status === 'APPROVED') {
          sendError(res, 403, 'FORBIDDEN', 'Teachers cannot create or publish APPROVED events.');
          return;
        }
        if (status === 'PENDING_APPROVAL') {
          submittedAt = now;
        } else {
          status = 'DRAFT';
        }
      } else if (role === 'ADMIN') {
        if (status === 'APPROVED') {
          publishedAt = now;
          reviewedBy = req.user!.id;
          reviewedAt = now;
        }
      }

      const event: EventEntity = {
        id: `evt-${crypto.randomUUID()}`,
        collegeId: COLLEGE_ID,
        title: parsed.title,
        description: parsed.description,
        startDate: parsed.startDate,
        endDate: parsed.endDate,
        startTime: parsed.startTime,
        endTime: parsed.endTime,
        venue: parsed.venue,
        organizer: parsed.organizer,
        status,
        submittedAt,
        reviewedBy,
        reviewedAt,
        rejectionReason: null,
        publishedAt,
        department: parsed.department ?? null,
        targetAudience: parsed.targetAudience ?? null,
        createdBy: req.user!.id,
        updatedBy: req.user!.id,
        createdAt: now,
        updatedAt: now,
      };

      const created = await getRepository().createEvent(event);
      await recordAudit({
        actorUserId: req.user!.id,
        actorRole: req.user!.role,
        action: 'EVENT_CREATED',
        targetType: 'EVENT',
        targetId: created.id,
        summary: `Event created with status ${created.status}.`,
        requestId: req.requestId,
      });

      sendSuccess(res, { event: created }, 'Event created', 201);
    } catch (err) {
      next(err);
    }
  },
);

eventsRouter.post(
  '/:id/submit',
  sensitiveActionLimiter,
  requireRole('TEACHER', 'ADMIN'),
  async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      const repo = getRepository();
      const existing = await repo.findEventById(req.params.id);
      if (!existing) {
        sendError(res, 404, 'NOT_FOUND', 'Event not found.');
        return;
      }
      if (req.user!.role === 'TEACHER' && existing.createdBy !== req.user!.id) {
        sendError(res, 403, 'FORBIDDEN', 'You can only submit your own events.');
        return;
      }
      if (existing.status === 'APPROVED') {
        sendError(res, 409, 'VALIDATION_ERROR', 'Event is already approved and published.');
        return;
      }

      const now = new Date().toISOString();
      const updated = await repo.updateEvent(req.params.id, {
        status: 'PENDING_APPROVAL',
        submittedAt: now,
        rejectionReason: null,
        updatedBy: req.user!.id,
        updatedAt: now,
      });

      await recordAudit({
        actorUserId: req.user!.id,
        actorRole: req.user!.role,
        action: 'EVENT_SUBMITTED',
        targetType: 'EVENT',
        targetId: req.params.id,
        summary: 'Event submitted for Admin approval.',
        requestId: req.requestId,
      });

      sendSuccess(res, { event: updated }, 'Event submitted for Admin approval');
    } catch (err) {
      next(err);
    }
  },
);

eventsRouter.post(
  '/:id/approve',
  sensitiveActionLimiter,
  requireRole('ADMIN'),
  async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      const repo = getRepository();
      const existing = await repo.findEventById(req.params.id);
      if (!existing) {
        sendError(res, 404, 'NOT_FOUND', 'Event not found.');
        return;
      }

      const now = new Date().toISOString();
      const updated = await repo.updateEvent(req.params.id, {
        status: 'APPROVED',
        reviewedBy: req.user!.id,
        reviewedAt: now,
        publishedAt: now,
        rejectionReason: null,
        updatedBy: req.user!.id,
        updatedAt: now,
      });

      await recordAudit({
        actorUserId: req.user!.id,
        actorRole: 'ADMIN',
        action: 'EVENT_APPROVED',
        targetType: 'EVENT',
        targetId: req.params.id,
        summary: 'Event approved and published by Admin.',
        requestId: req.requestId,
      });

      sendSuccess(res, { event: updated }, 'Event approved and published');
    } catch (err) {
      next(err);
    }
  },
);

eventsRouter.post(
  '/:id/reject',
  sensitiveActionLimiter,
  requireRole('ADMIN'),
  async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      const parsed = rejectEventSchema.parse(req.body);
      const repo = getRepository();
      const existing = await repo.findEventById(req.params.id);
      if (!existing) {
        sendError(res, 404, 'NOT_FOUND', 'Event not found.');
        return;
      }

      const now = new Date().toISOString();
      const updated = await repo.updateEvent(req.params.id, {
        status: 'REJECTED',
        reviewedBy: req.user!.id,
        reviewedAt: now,
        rejectionReason: parsed.reason,
        publishedAt: null,
        updatedBy: req.user!.id,
        updatedAt: now,
      });

      await recordAudit({
        actorUserId: req.user!.id,
        actorRole: 'ADMIN',
        action: 'EVENT_REJECTED',
        targetType: 'EVENT',
        targetId: req.params.id,
        summary: `Event rejected by Admin. Reason: ${parsed.reason}`,
        requestId: req.requestId,
      });

      sendSuccess(res, { event: updated }, 'Event rejected');
    } catch (err) {
      next(err);
    }
  },
);

eventsRouter.patch(
  '/:id',
  sensitiveActionLimiter,
  requireRole('TEACHER', 'ADMIN'),
  async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      const parsed = updateEventSchema.parse(req.body);
      const repo = getRepository();
      const existing = await repo.findEventById(req.params.id);
      if (!existing) {
        sendError(res, 404, 'NOT_FOUND', 'Event not found.');
        return;
      }

      const role = req.user!.role;
      if (role === 'TEACHER') {
        if (existing.createdBy !== req.user!.id) {
          sendError(res, 403, 'FORBIDDEN', "You cannot modify another Teacher's event.");
          return;
        }
        if (parsed.status === 'APPROVED') {
          sendError(res, 403, 'FORBIDDEN', 'Teachers cannot approve or publish events.');
          return;
        }
      }

      const startDate = parsed.startDate ?? existing.startDate;
      const endDate = parsed.endDate ?? existing.endDate;
      if (endDate < startDate) {
        sendError(res, 400, 'VALIDATION_ERROR', 'Event end date cannot be before start date.');
        return;
      }

      const now = new Date().toISOString();
      const patch: Partial<EventEntity> = {
        ...parsed,
        updatedBy: req.user!.id,
        updatedAt: now,
      };

      // Editing an approved event must remove its published status and require Admin review again
      if (role === 'TEACHER' && existing.status === 'APPROVED') {
        patch.status = 'PENDING_APPROVAL';
        patch.publishedAt = null;
        patch.reviewedBy = null;
        patch.reviewedAt = null;
        patch.submittedAt = now;
      } else if (role === 'ADMIN') {
        if (parsed.status === 'APPROVED') {
          patch.publishedAt = now;
          patch.reviewedBy = req.user!.id;
          patch.reviewedAt = now;
          patch.rejectionReason = null;
        } else if (parsed.status && (parsed.status as string) !== 'APPROVED') {
          patch.publishedAt = null;
        }
      }

      const updated = await repo.updateEvent(req.params.id, patch);
      await recordAudit({
        actorUserId: req.user!.id,
        actorRole: req.user!.role,
        action: 'EVENT_UPDATED',
        targetType: 'EVENT',
        targetId: req.params.id,
        summary: `Event updated (status: ${updated?.status ?? existing.status}).`,
        requestId: req.requestId,
      });

      sendSuccess(res, { event: updated }, 'Event updated');
    } catch (err) {
      next(err);
    }
  },
);

eventsRouter.delete(
  '/:id',
  sensitiveActionLimiter,
  requireRole('TEACHER', 'ADMIN'),
  async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      const repo = getRepository();
      const existing = await repo.findEventById(req.params.id);
      if (!existing) {
        sendError(res, 404, 'NOT_FOUND', 'Event not found.');
        return;
      }
      if (req.user!.role === 'TEACHER' && existing.createdBy !== req.user!.id) {
        sendError(res, 403, 'FORBIDDEN', "You cannot delete another Teacher's event.");
        return;
      }

      await repo.deleteEvent(req.params.id);
      await recordAudit({
        actorUserId: req.user!.id,
        actorRole: req.user!.role,
        action: 'EVENT_DELETED',
        targetType: 'EVENT',
        targetId: req.params.id,
        summary: 'Event deleted.',
        requestId: req.requestId,
      });

      sendSuccess(res, { deleted: true }, 'Event deleted');
    } catch (err) {
      next(err);
    }
  },
);
