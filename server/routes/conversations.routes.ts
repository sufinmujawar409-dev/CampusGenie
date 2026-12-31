import crypto from 'crypto';
import { Router, Response } from 'express';
import {
  generateChatReply,
  registerActiveStream,
  stopActiveStreamForUser,
  streamChatReply,
  unregisterActiveStream,
} from '../ai/chatService';
import { isClearlyOutOfScope } from '../ai/scopeGuard';
import { AuthenticatedRequest, requireAuth } from '../middleware/auth';
import { sensitiveActionLimiter } from '../middleware/rateLimit';
import { getRepository } from '../repositories';
import { COLLEGE_ID } from '../types/domain';
import {
  AppError,
  MISSING_DOC_MESSAGE,
  REFUSAL_MESSAGE,
  sendError,
  sendSuccess,
} from '../utils/apiResponse';
import { todayPeriod } from '../utils/helpers';
import { createMessageSchema, renameConversationSchema } from '../utils/validation';

export const chatRouter = Router();
export const conversationsRouter = Router();

chatRouter.use(requireAuth);
conversationsRouter.use(requireAuth);

function writeSseEvent(res: Response, event: string, payload: unknown): void {
  if (res.writableEnded || res.destroyed) return;
  res.write(`event: ${event}\n`);
  res.write(`data: ${JSON.stringify(payload)}\n\n`);
}

function wantsSseStream(req: AuthenticatedRequest, bodyStream?: boolean): boolean {
  if (bodyStream === true) return true;
  const accept = req.headers.accept ?? '';
  return accept.includes('text/event-stream');
}

chatRouter.post(
  '/messages',
  sensitiveActionLimiter,
  async (req: AuthenticatedRequest, res: Response, next) => {
    const repo = getRepository();
    let quotaReserved = false;
    let quotaUserId = '';
    let quotaPeriod = '';
    let streamStarted = false;

    try {
      const parsed = createMessageSchema.parse(req.body);
      const userId = req.user!.id;
      const userRole = req.user!.role;
      const useSse = wantsSseStream(req, parsed.stream);
      const limits = await repo.getUsageLimits();
      const period = todayPeriod(limits.resetTimezone);

      // Resolve the requested conversation within the authenticated user's account.
      // A stale/deleted conversation ID must not block a new message: if it cannot
      // be found for this user, start a fresh conversation below. This never attaches
      // messages to another user's conversation and does not reveal whether a foreign
      // conversation ID exists.
      let conversation = parsed.conversationId
        ? await repo.findConversationByIdForUser(parsed.conversationId, userId)
        : null;

      // Atomic daily quota reservation protects against concurrent quota bypass.
      const quota = await repo.tryConsumeUsage(userId, 'chat', period, limits.chatDailyLimit);
      if (!quota.allowed) {
        sendError(
          res,
          429,
          'QUOTA_EXCEEDED',
          'Daily chat limit reached. Please try again tomorrow.',
        );
        return;
      }
      quotaReserved = true;
      quotaUserId = userId;
      quotaPeriod = period;

      const now = new Date().toISOString();
      const priorMessages = conversation
        ? await repo.listMessagesForConversation(conversation.id, userId)
        : [];

      if (!conversation) {
        const title =
          parsed.content.length > 48 ? `${parsed.content.slice(0, 45).trim()}...` : parsed.content;
        conversation = await repo.createConversation({
          id: `conv-${crypto.randomUUID()}`,
          collegeId: COLLEGE_ID,
          userId,
          title,
          createdAt: now,
          updatedAt: now,
        });
      } else {
        await repo.updateConversationForUser(conversation.id, userId, { updatedAt: now });
      }

      const userMessage = await repo.createMessage({
        id: `msg-${crypto.randomUUID()}`,
        collegeId: COLLEGE_ID,
        conversationId: conversation.id,
        userId,
        role: 'user',
        content: parsed.content,
        citations: [],
        createdAt: now,
      });

      // Layer 1: Deterministic exact refusal for clearly unrelated queries.
      if (isClearlyOutOfScope(parsed.content)) {
        const assistantMessage = await repo.createMessage({
          id: `msg-${crypto.randomUUID()}`,
          collegeId: COLLEGE_ID,
          conversationId: conversation.id,
          userId,
          role: 'assistant',
          content: REFUSAL_MESSAGE,
          citations: [],
          createdAt: new Date(Date.now() + 1).toISOString(),
        });
        quotaReserved = false;

        if (useSse) {
          streamStarted = true;
          res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
          res.setHeader('Cache-Control', 'no-cache, no-transform');
          res.setHeader('Connection', 'keep-alive');
          res.setHeader('X-Accel-Buffering', 'no');
          writeSseEvent(res, 'message_start', { conversation, userMessage });
          writeSseEvent(res, 'token', { delta: REFUSAL_MESSAGE });
          writeSseEvent(res, 'message_complete', {
            conversation,
            userMessage,
            assistantMessage,
            citations: [],
            refused: true,
            missingDoc: false,
            usedEventsTool: false,
            quotaUsed: quota.count,
            quotaLimit: limits.chatDailyLimit,
          });
          res.end();
          return;
        }

        sendSuccess(
          res,
          {
            conversation,
            userMessage,
            assistantMessage,
            citations: [],
            refused: true,
            missingDoc: false,
            quotaUsed: quota.count,
            quotaLimit: limits.chatDailyLimit,
          },
          'Out-of-scope query refused',
        );
        return;
      }

      // SSE Streaming path
      if (useSse) {
        streamStarted = true;
        res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache, no-transform');
        res.setHeader('Connection', 'keep-alive');
        res.setHeader('X-Accel-Buffering', 'no');
        res.flushHeaders?.();

        const abortController = new AbortController();
        registerActiveStream(conversation.id, userId, abortController);
        req.on('close', () => {
          if (!res.writableEnded) {
            abortController.abort();
          }
        });

        writeSseEvent(res, 'message_start', { conversation, userMessage });

        let emittedAnyToken = false;
        try {
          const result = await streamChatReply({
            role: userRole,
            priorMessages,
            userContent: parsed.content,
            courseId: req.user!.registeredCourseId,
            assignedCourseIds: req.user!.assignedCourseIds,
            signal: abortController.signal,
            onToken: (delta) => {
              emittedAnyToken = true;
              writeSseEvent(res, 'token', { delta });
            },
          });

          if (result.aborted) {
            if (!emittedAnyToken && quotaReserved) {
              await repo.releaseUsage(quotaUserId, 'chat', quotaPeriod);
            }
            quotaReserved = false;
            let partialMessage = null;
            if (result.text.trim()) {
              partialMessage = await repo.createMessage({
                id: `msg-${crypto.randomUUID()}`,
                collegeId: COLLEGE_ID,
                conversationId: conversation.id,
                userId,
                role: 'assistant',
                content: result.text.trim(),
                citations: [],
                createdAt: new Date(Date.now() + 1).toISOString(),
              });
            }
            writeSseEvent(res, 'message_complete', {
              conversation,
              userMessage,
              assistantMessage: partialMessage,
              citations: [],
              aborted: true,
              model: result.model,
              quotaUsed: quota.count,
              quotaLimit: limits.chatDailyLimit,
            });
            res.end();
            return;
          }

          const assistantMessage = await repo.createMessage({
            id: `msg-${crypto.randomUUID()}`,
            collegeId: COLLEGE_ID,
            conversationId: conversation.id,
            userId,
            role: 'assistant',
            content: result.text,
            citations: result.citations,
            createdAt: new Date(Date.now() + 1).toISOString(),
          });
          quotaReserved = false;

          writeSseEvent(res, 'message_complete', {
            conversation,
            userMessage,
            assistantMessage,
            citations: result.citations,
            refused: result.refused,
            missingDoc: result.missingDoc,
            usedEventsTool: result.usedEventsTool,
            model: result.model,
            aborted: false,
            quotaUsed: quota.count,
            quotaLimit: limits.chatDailyLimit,
          });
          res.end();
        } catch (streamErr) {
          if (!emittedAnyToken && quotaReserved) {
            await repo.releaseUsage(quotaUserId, 'chat', quotaPeriod);
            quotaReserved = false;
          }
          const appErr =
            streamErr instanceof AppError
              ? streamErr
              : new AppError(503, 'AI_UNAVAILABLE', 'Gemini AI is temporarily unavailable.');
          writeSseEvent(res, 'error', {
            code: appErr.code,
            message: appErr.message,
          });
          res.end();
        } finally {
          unregisterActiveStream(conversation.id, abortController);
        }
        return;
      }

      // Standard JSON response path
      const result = await generateChatReply({
        role: userRole,
        priorMessages,
        userContent: parsed.content,
        courseId: req.user!.registeredCourseId,
        assignedCourseIds: req.user!.assignedCourseIds,
      });

      const assistantMessage = await repo.createMessage({
        id: `msg-${crypto.randomUUID()}`,
        collegeId: COLLEGE_ID,
        conversationId: conversation.id,
        userId,
        role: 'assistant',
        content: result.text,
        citations: result.citations,
        createdAt: new Date(Date.now() + 1).toISOString(),
      });
      quotaReserved = false;

      sendSuccess(
        res,
        {
          conversation,
          userMessage,
          assistantMessage,
          citations: result.citations,
          refused: result.refused,
          missingDoc: result.missingDoc,
          usedEventsTool: result.usedEventsTool,
          model: result.model,
          quotaUsed: quota.count,
          quotaLimit: limits.chatDailyLimit,
        },
        result.refused
          ? 'Out-of-scope query refused'
          : result.missingDoc
            ? 'No verified official college document passages are available yet.'
            : 'Reply generated',
      );
    } catch (err) {
      if (quotaReserved) {
        await repo.releaseUsage(quotaUserId, 'chat', quotaPeriod);
      }
      if (streamStarted && !res.writableEnded) {
        const appErr =
          err instanceof AppError
            ? err
            : new AppError(503, 'AI_UNAVAILABLE', 'Gemini AI is temporarily unavailable.');
        writeSseEvent(res, 'error', { code: appErr.code, message: appErr.message });
        res.end();
        return;
      }
      next(err);
    }
  },
);

conversationsRouter.get('/', async (req: AuthenticatedRequest, res: Response, next) => {
  try {
    const items = await getRepository().listConversationsByUser(req.user!.id);
    sendSuccess(res, { conversations: items }, 'Conversations retrieved');
  } catch (err) {
    next(err);
  }
});

conversationsRouter.get('/:id', async (req: AuthenticatedRequest, res: Response, next) => {
  try {
    const repo = getRepository();
    const conv = await repo.findConversationByIdForUser(req.params.id, req.user!.id);
    if (!conv) {
      sendError(res, 404, 'NOT_FOUND', 'Conversation not found.');
      return;
    }
    const messages = await repo.listMessagesForConversation(conv.id, req.user!.id);
    sendSuccess(res, { conversation: conv, messages }, 'Conversation retrieved');
  } catch (err) {
    next(err);
  }
});

conversationsRouter.patch('/:id', async (req: AuthenticatedRequest, res: Response, next) => {
  try {
    const parsed = renameConversationSchema.parse(req.body);
    const updated = await getRepository().updateConversationForUser(req.params.id, req.user!.id, {
      title: parsed.title,
      updatedAt: new Date().toISOString(),
    });
    if (!updated) {
      sendError(res, 404, 'NOT_FOUND', 'Conversation not found.');
      return;
    }
    sendSuccess(res, { conversation: updated }, 'Conversation renamed');
  } catch (err) {
    next(err);
  }
});

conversationsRouter.delete('/:id', async (req: AuthenticatedRequest, res: Response, next) => {
  try {
    const deleted = await getRepository().deleteConversationForUser(req.params.id, req.user!.id);
    if (!deleted) {
      sendError(res, 404, 'NOT_FOUND', 'Conversation not found.');
      return;
    }
    sendSuccess(res, { deleted: true }, 'Conversation deleted');
  } catch (err) {
    next(err);
  }
});

conversationsRouter.delete('/', async (req: AuthenticatedRequest, res: Response, next) => {
  try {
    const count = await getRepository().deleteAllConversationsForUser(req.user!.id);
    sendSuccess(res, { deletedCount: count }, 'Conversation history cleared');
  } catch (err) {
    next(err);
  }
});

conversationsRouter.post('/:id/stop', async (req: AuthenticatedRequest, res: Response, next) => {
  try {
    const conv = await getRepository().findConversationByIdForUser(req.params.id, req.user!.id);
    if (!conv) {
      sendError(res, 404, 'NOT_FOUND', 'Conversation not found.');
      return;
    }
    const stopped = stopActiveStreamForUser(conv.id, req.user!.id);
    sendSuccess(res, { stopped }, stopped ? 'Stream stopped' : 'No active stream found');
  } catch (err) {
    next(err);
  }
});

conversationsRouter.post(
  '/:id/regenerate',
  sensitiveActionLimiter,
  async (req: AuthenticatedRequest, res: Response, next) => {
    const repo = getRepository();
    let quotaReserved = false;
    let quotaUserId = '';
    let quotaPeriod = '';

    try {
      const userId = req.user!.id;
      const conv = await repo.findConversationByIdForUser(req.params.id, userId);
      if (!conv) {
        sendError(res, 404, 'NOT_FOUND', 'Conversation not found.');
        return;
      }

      const messages = await repo.listMessagesForConversation(conv.id, userId);
      let lastUserIndex = -1;
      for (let i = messages.length - 1; i >= 0; i--) {
        if (messages[i].role === 'user') {
          lastUserIndex = i;
          break;
        }
      }

      if (lastUserIndex === -1) {
        sendError(res, 400, 'VALIDATION_ERROR', 'No user message found to regenerate.');
        return;
      }

      const targetUserMsg = messages[lastUserIndex];
      const priorMessages = messages.slice(0, lastUserIndex);
      const trailingAssistantMessages = messages
        .slice(lastUserIndex + 1)
        .filter((m) => m.role === 'assistant');

      const limits = await repo.getUsageLimits();
      const period = todayPeriod(limits.resetTimezone);
      const quota = await repo.tryConsumeUsage(userId, 'chat', period, limits.chatDailyLimit);
      if (!quota.allowed) {
        sendError(
          res,
          429,
          'QUOTA_EXCEEDED',
          'Daily chat limit reached. Please try again tomorrow.',
        );
        return;
      }
      quotaReserved = true;
      quotaUserId = userId;
      quotaPeriod = period;

      let content: string;
      let refused = false;
      let missingDoc = false;
      let usedEventsTool = false;
      let model: string | undefined;
      let citations: any[] = [];

      if (isClearlyOutOfScope(targetUserMsg.content)) {
        content = REFUSAL_MESSAGE;
        refused = true;
      } else {
        const result = await generateChatReply({
          role: req.user!.role,
          priorMessages,
          userContent: targetUserMsg.content,
          courseId: req.user!.registeredCourseId,
          assignedCourseIds: req.user!.assignedCourseIds,
        });
        content = result.text;
        refused = result.refused;
        missingDoc = result.missingDoc;
        usedEventsTool = result.usedEventsTool;
        model = result.model;
        citations = result.citations;
      }

      // Create replacement first so upstream errors never lose prior messages.
      const assistantMessage = await repo.createMessage({
        id: `msg-${crypto.randomUUID()}`,
        collegeId: COLLEGE_ID,
        conversationId: conv.id,
        userId,
        role: 'assistant',
        content,
        citations,
        createdAt: new Date().toISOString(),
      });

      for (const old of trailingAssistantMessages) {
        await repo.deleteMessageForUser(conv.id, old.id, userId);
      }

      await repo.updateConversationForUser(conv.id, userId, {
        updatedAt: new Date().toISOString(),
      });
      quotaReserved = false;

      sendSuccess(
        res,
        {
          conversation: conv,
          userMessage: targetUserMsg,
          assistantMessage,
          citations,
          refused,
          missingDoc,
          usedEventsTool,
          ...(model ? { model } : {}),
          quotaUsed: quota.count,
          quotaLimit: limits.chatDailyLimit,
        },
        'Reply regenerated',
      );
    } catch (err) {
      if (quotaReserved) {
        await repo.releaseUsage(quotaUserId, 'chat', quotaPeriod);
      }
      next(err);
    }
  },
);
