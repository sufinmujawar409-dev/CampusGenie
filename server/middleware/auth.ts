import { NextFunction, Request, Response } from 'express';
import { env } from '../config/env';
import { getRepository, isStorageAvailable, waitForInitialStorageReady } from '../repositories';
import { PublicUser, UserRole } from '../types/domain';
import { sendError } from '../utils/apiResponse';
import { evaluateCorsOrigin } from '../utils/origin';
import {
  SESSION_COOKIE_NAME,
  parseCookieHeader,
  toPublicUser,
  verifyAccessToken,
} from '../utils/security';

const STATE_CHANGING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function hasValidCsrfContext(req: Request): boolean {
  const customHeader = req.headers['x-requested-with'];
  if (typeof customHeader === 'string' && customHeader.trim().length > 0) {
    if (req.headers.origin === undefined) {
      return true;
    }
    const decision = evaluateCorsOrigin(req, {
      allowedOrigins: env.corsAllowedOrigins,
      serverPort: env.port,
      isProduction: env.isProduction,
    });
    return decision.allowed;
  }

  if (req.headers.origin === undefined) {
    return false;
  }

  const decision = evaluateCorsOrigin(req, {
    allowedOrigins: env.corsAllowedOrigins,
    serverPort: env.port,
    isProduction: env.isProduction,
  });
  return decision.allowed && decision.echoOrigin !== null;
}

export interface AuthenticatedRequest extends Request {
  user?: PublicUser;
  authJti?: string;
  authExpIso?: string;
  authViaCookie?: boolean;
  requestId?: string;
}

/**
 * Ensures database-backed routes fail closed with HTTP 503 when STORAGE_MODE=mongo
 * and Atlas is unavailable. Never silently falls back to memory.
 */
export async function requireStorageAvailable(
  _req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  await waitForInitialStorageReady(5000);
  if (!isStorageAvailable()) {
    sendError(res, 503, 'SERVER_ERROR', 'Database service is temporarily unavailable.');
    return;
  }
  next();
}

export async function requireAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  if (!isStorageAvailable()) {
    sendError(res, 503, 'SERVER_ERROR', 'Database service is temporarily unavailable.');
    return;
  }

  let token = '';
  let usedCookie = false;
  const header = req.headers.authorization;
  if (header && header.startsWith('Bearer ')) {
    token = header.slice(7).trim();
  } else {
    const cookies = parseCookieHeader(req.headers.cookie);
    if (cookies[SESSION_COOKIE_NAME]) {
      token = cookies[SESSION_COOKIE_NAME];
      usedCookie = true;
    }
  }

  if (!token) {
    sendError(res, 401, 'AUTH_REQUIRED', 'Authentication is required.');
    return;
  }

  if (usedCookie && STATE_CHANGING_METHODS.has(req.method.toUpperCase())) {
    if (!hasValidCsrfContext(req)) {
      sendError(res, 403, 'FORBIDDEN', 'Cross-site request rejected.');
      return;
    }
  }

  let payload;
  try {
    payload = verifyAccessToken(token);
  } catch {
    sendError(res, 401, 'AUTH_REQUIRED', 'Invalid or expired authentication token.');
    return;
  }

  try {
    const repo = getRepository();
    if (await repo.isJtiRevoked(payload.jti)) {
      sendError(res, 401, 'AUTH_REQUIRED', 'Session has been revoked.');
      return;
    }

    const user = await repo.findUserById(payload.sub);
    if (!user || user.accountStatus !== 'ACTIVE') {
      sendError(res, 401, 'AUTH_REQUIRED', 'Account is inactive or unavailable.');
      return;
    }

    if (user.tokenVersion !== payload.tv) {
      sendError(res, 401, 'AUTH_REQUIRED', 'Session expired. Please sign in again.');
      return;
    }

    req.user = toPublicUser(user);
    req.authJti = payload.jti;
    req.authExpIso = payload.exp
      ? new Date(payload.exp * 1000).toISOString()
      : new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();
    next();
  } catch (err) {
    next(err);
  }
}

export function requireRole(...allowedRoles: UserRole[]) {
  return async (req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> => {
    if (!req.user) {
      sendError(res, 401, 'AUTH_REQUIRED', 'Authentication is required.');
      return;
    }
    if (!allowedRoles.includes(req.user.role)) {
      try {
        await getRepository().addAuditLog({
          id: `audit-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          actorUserId: req.user.id,
          actorRole: req.user.role,
          action: 'ACCESS_DENIED',
          targetType: 'SECURITY',
          targetId: null,
          summary: `Denied access to ${req.method} ${req.baseUrl}${req.path}.`,
          requestId: req.requestId ?? null,
          timestamp: new Date().toISOString(),
        });
      } catch {
        // Never allow audit write failure to turn a 403 into an allow
      }
      sendError(res, 403, 'FORBIDDEN', 'You do not have permission to perform this action.');
      return;
    }
    next();
  };
}
