import crypto from 'crypto';
import { NextFunction, Request, Response } from 'express';
import { ZodError } from 'zod';
import { AuthenticatedRequest } from './auth';
import { AppError, sendError } from '../utils/apiResponse';
import { containsUnsafeMongoKeys } from '../utils/security';

export function attachRequestId(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const id = crypto.randomUUID();
  req.requestId = id;
  res.setHeader('X-Request-Id', id);
  next();
}

export function blockUnsafeKeys(req: Request, res: Response, next: NextFunction): void {
  if (
    containsUnsafeMongoKeys(req.body) ||
    containsUnsafeMongoKeys(req.query) ||
    containsUnsafeMongoKeys(req.params)
  ) {
    sendError(res, 400, 'VALIDATION_ERROR', 'Request contains disallowed input keys.');
    return;
  }
  next();
}

export function errorHandler(
  err: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction,
): void {
  if (err instanceof AppError) {
    sendError(res, err.statusCode, err.code, err.message);
    return;
  }

  if (err instanceof ZodError) {
    const first = err.issues[0];
    const message = first
      ? `${first.path.join('.') || 'input'}: ${first.message}`
      : 'Please check your input and try again.';
    sendError(res, 400, 'VALIDATION_ERROR', message);
    return;
  }

  if (err instanceof SyntaxError && 'body' in err) {
    sendError(res, 400, 'VALIDATION_ERROR', 'Malformed JSON request body.');
    return;
  }

  // Never leak stack traces, env values, or internal details
  sendError(res, 500, 'SERVER_ERROR', 'An unexpected server error occurred.');
}
