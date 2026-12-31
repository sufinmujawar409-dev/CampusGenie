import { Response } from 'express';
import { ErrorCode } from '../types/domain';

export function sendSuccess<T>(
  res: Response,
  data: T,
  message = 'Request completed',
  statusCode = 200,
): Response {
  return res.status(statusCode).json({
    success: true,
    data,
    message,
  });
}

export function sendError(
  res: Response,
  statusCode: number,
  code: ErrorCode,
  message: string,
): Response {
  return res.status(statusCode).json({
    success: false,
    error: {
      code,
      message,
    },
  });
}

export class AppError extends Error {
  statusCode: number;
  code: ErrorCode;

  constructor(statusCode: number, code: ErrorCode, message: string) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
  }
}

export const REFUSAL_MESSAGE =
  'Sorry, mai CampusGenie hu aur mai sirf campus se related sawalo ke jawab deta hu, jaise handbook, syllabus, exams aur events. College ke baare me kuch puchna hai?';

export const MISSING_DOC_MESSAGE = 'I could not find this specific information in the approved college documents available to me.';
