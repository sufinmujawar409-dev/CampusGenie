import { AppError } from '../utils/apiResponse';

interface UpstreamErrorLike {
  status?: number;
  statusCode?: number;
  code?: string | number;
  name?: string;
  message?: string;
}

function getHttpStatus(err: unknown): number | null {
  if (!err || typeof err !== 'object') return null;
  const e = err as UpstreamErrorLike;
  if (typeof e.status === 'number') return e.status;
  if (typeof e.statusCode === 'number') return e.statusCode;
  if (typeof e.message === 'string') {
    const match = /\b(400|401|403|404|408|429|500|502|503|504)\b/.exec(e.message);
    if (match) return Number(match[1]);
  }
  return null;
}

export function isAbortError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as UpstreamErrorLike;
  return e.name === 'AbortError' || e.code === 'ABORT_ERR';
}

/**
 * Maps raw @google/genai SDK errors to safe public AppError responses.
 * Never exposes API keys, raw provider stack traces, or internal prompts.
 */
export function mapAiError(err: unknown): AppError {
  if (err instanceof AppError) return err;

  if (isAbortError(err)) {
    return new AppError(503, 'AI_UNAVAILABLE', 'AI request was cancelled or timed out.');
  }

  const status = getHttpStatus(err);
  const rawMsg =
    err && typeof err === 'object' && typeof (err as UpstreamErrorLike).message === 'string'
      ? (err as UpstreamErrorLike).message!
      : '';

  if (
    status === 401 ||
    status === 403 ||
    (status === 400 && /api[_ ]?key|invalid[_ ]?key/i.test(rawMsg))
  ) {
    return new AppError(
      503,
      'AI_UNAVAILABLE',
      'Gemini AI authentication failed. Please check GEMINI_API_KEY in Settings > Secrets.',
    );
  }

  if (status === 429 || /resource[_ ]?exhausted|quota|rate.?limit/i.test(rawMsg)) {
    return new AppError(
      429,
      'RATE_LIMITED',
      'AI service rate limit or quota reached. Please try again shortly.',
    );
  }

  if (status === 404 || /not[_ ]?found|model.*not.*supported/i.test(rawMsg)) {
    return new AppError(
      503,
      'AI_UNAVAILABLE',
      'The configured Gemini model is currently unavailable.',
    );
  }

  if (status === 408 || status === 504 || /timeout|timed out/i.test(rawMsg)) {
    return new AppError(
      503,
      'AI_UNAVAILABLE',
      'Gemini AI took too long to respond. Please try again.',
    );
  }

  return new AppError(
    503,
    'AI_UNAVAILABLE',
    'Gemini AI is temporarily unavailable. Please try again.',
  );
}

function isRetryableStatus(status: number | null, err: unknown): boolean {
  if (isAbortError(err)) return false;
  if (status === null) {
    const rawMsg =
      err && typeof err === 'object' && typeof (err as UpstreamErrorLike).message === 'string'
        ? (err as UpstreamErrorLike).message!
        : '';
    return /network|fetch failed|econnreset|etimedout|socket|temporary/i.test(rawMsg);
  }
  return status === 500 || status === 502 || status === 503 || status === 504;
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export async function withAiRetry<T>(
  operation: () => Promise<T>,
  options: { maxRetries?: number; baseDelayMs?: number; signal?: AbortSignal } = {},
): Promise<T> {
  const maxRetries = options.maxRetries ?? 1;
  const baseDelayMs = options.baseDelayMs ?? 350;

  let attempt = 0;
  while (true) {
    try {
      return await operation();
    } catch (err) {
      if (attempt >= maxRetries || options.signal?.aborted) {
        throw mapAiError(err);
      }
      const status = getHttpStatus(err);
      if (!isRetryableStatus(status, err)) {
        throw mapAiError(err);
      }
      const delay = baseDelayMs * Math.pow(2, attempt);
      attempt += 1;
      await sleep(delay, options.signal);
    }
  }
}
