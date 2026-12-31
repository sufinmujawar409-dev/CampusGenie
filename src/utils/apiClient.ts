
import { UserRole } from '../types/campusgenie';

export type ApiErrorCode =
  | 'VALIDATION_ERROR'
  | 'AUTH_REQUIRED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'RATE_LIMITED'
  | 'AI_UNAVAILABLE'
  | 'NO_VERIFIED_SOURCE'
  | 'INVALID_AI_OUTPUT'
  | 'FILE_NOT_ALLOWED'
  | 'FILE_SCAN_FAILED'
  | 'QUOTA_EXCEEDED'
  | 'RESET_TOKEN_INVALID'
  | 'SERVER_ERROR'
  | 'NETWORK_ERROR'
  | 'ABORTED';

export interface PublicUser {
  id: string;
  collegeId: 'kle-bca-gokak';
  name: string;
  email: string;
  role: UserRole;
  accountStatus: 'ACTIVE' | 'DEACTIVATED';
  createdAt: string;
  updatedAt: string;
  lastLoginAt: string | null;
  collegeStudentId?: string | null;
  registeredCourseId?: string | null;
  registeredSemesterId?: string | null;
  registeredAcademicYear?: string | null;
  assignedCourseIds?: string[];
}

export interface ApiSuccessEnvelope<T> {
  success: true;
  data: T;
  message: string;
}

export interface ApiErrorEnvelope {
  success: false;
  error: {
    code: ApiErrorCode;
    message: string;
  };
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: ApiErrorCode;

  constructor(status: number, code: ApiErrorCode, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }

  get isUnauthorized(): boolean {
    return this.status === 401;
  }

  get isForbidden(): boolean {
    return this.status === 403;
  }

  get isServiceUnavailable(): boolean {
    return this.status === 503;
  }
}

export interface RequestOptions {
  skipAuth?: boolean;
  suppressUnauthorizedCallback?: boolean;
  signal?: AbortSignal;
  headers?: Record<string, string>;
  bearerToken?: string;
}

export interface BinaryUploadOptions extends Omit<RequestOptions, 'headers'> {
  headers: {
    'X-Doc-Title': string;
    'X-Doc-Description'?: string;
    'X-Doc-Type': string;
    'X-Doc-File-Name': string;
    [key: string]: string | undefined;
  };
}

export interface SseRequestOptions extends RequestOptions {
  method?: 'GET' | 'POST';
  body?: unknown;
}

export interface ApiClientHooks {
  getToken: () => string | null;
  getSessionSignal?: () => AbortSignal | undefined;
  onUnauthorized?: (error: ApiError) => void;
}

export interface AuthTokenPayload {
  user: PublicUser;
  token: string;
}

export interface ApiClientConfig {
  baseUrl?: string;
  fetchImpl?: typeof fetch;
}

/**
 * Reads the backend URL from the Vercel environment variable.
 * Falls back to the relative API path during local development.
 */
function normalizeBaseUrl(raw?: string): string {
  const value = (raw ?? '/api/v1').trim();
  return value.replace(/\/+$/, '');
}

function combineSignals(a?: AbortSignal, b?: AbortSignal): AbortSignal | undefined {
  if (!a) return b;
  if (!b) return a;

  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.any === 'function') {
    return AbortSignal.any([a, b]);
  }

  const controller = new AbortController();
  const abort = () => controller.abort();

  if (a.aborted || b.aborted) {
    controller.abort();
    return controller.signal;
  }

  a.addEventListener('abort', abort, { once: true });
  b.addEventListener('abort', abort, { once: true });

  return controller.signal;
}

function extractErrorDetails(
  status: number,
  parsed: unknown,
): { code: ApiErrorCode; message: string } {
  if (
    parsed &&
    typeof parsed === 'object' &&
    'error' in parsed &&
    parsed.error &&
    typeof parsed.error === 'object'
  ) {
    const errObj = parsed.error as { code?: unknown; message?: unknown };

    const code =
      typeof errObj.code === 'string'
        ? (errObj.code as ApiErrorCode)
        : status === 401
          ? 'AUTH_REQUIRED'
          : status === 403
            ? 'FORBIDDEN'
            : 'SERVER_ERROR';

    const message =
      typeof errObj.message === 'string' && errObj.message.trim()
        ? errObj.message
        : defaultMessageForStatus(status);

    return { code, message };
  }

  return {
    code:
      status === 401
        ? 'AUTH_REQUIRED'
        : status === 403
          ? 'FORBIDDEN'
          : status === 404
            ? 'NOT_FOUND'
            : status === 429
              ? 'RATE_LIMITED'
              : 'SERVER_ERROR',
    message: defaultMessageForStatus(status),
  };
}

function defaultMessageForStatus(status: number): string {
  switch (status) {
    case 401:
      return 'Your session is invalid or has expired. Please sign in again.';
    case 403:
      return 'You do not have permission to perform this action.';
    case 404:
      return 'The requested resource was not found.';
    case 429:
      return 'Too many requests. Please wait a moment and try again.';
    case 503:
      return 'The service or database is temporarily unavailable. Please try again shortly.';
    default:
      return status >= 500
        ? 'An unexpected server error occurred.'
        : 'Request could not be completed.';
  }
}

function assertSafeRelativePath(path: string): string {
  if (!path.startsWith('/') || path.startsWith('//') || /^https?:/i.test(path)) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'API paths must be relative to /api/v1.');
  }

  return path;
}

export function createApiClient(config: ApiClientConfig = {}) {
  const baseUrl = normalizeBaseUrl(config.baseUrl);

  const fetchFn =
    config.fetchImpl ??
    ((...args: Parameters<typeof fetch>) => globalThis.fetch(...args));

  let hooks: ApiClientHooks = {
    getToken: () => null,
  };

  function configure(nextHooks: ApiClientHooks): void {
    hooks = nextHooks;
  }

  function buildAuthHeaders(options?: RequestOptions): {
    headers: Record<string, string>;
    sentAuthToken: boolean;
    signal?: AbortSignal;
  } {
    const headers: Record<string, string> = {};

    if (options?.headers) {
      for (const [k, v] of Object.entries(options.headers)) {
        if (v !== undefined) headers[k] = v;
      }
    }

    let sentAuthToken = false;

    if (!options?.skipAuth) {
      const token = options?.bearerToken ?? hooks.getToken();

      if (token) {
        headers.Authorization = `Bearer ${token}`;
        sentAuthToken = true;
      }
    }

    const signal = options?.skipAuth
      ? options?.signal
      : combineSignals(options?.signal, hooks.getSessionSignal?.());

    return { headers, sentAuthToken, signal };
  }

  async function parseResponse<T>(
    response: Response,
    sentAuthToken: boolean,
    skipAuth?: boolean,
    suppressUnauthorizedCallback?: boolean,
  ): Promise<T> {
    let parsed: unknown = null;
    const contentType = response.headers.get('content-type') ?? '';

    if (contentType.includes('application/json')) {
      try {
        parsed = await response.json();
      } catch {
        parsed = null;
      }
    }

    if (!response.ok) {
      const { code, message } = extractErrorDetails(response.status, parsed);
      const apiError = new ApiError(response.status, code, message);

      if (
        response.status === 401 &&
        !skipAuth &&
        !suppressUnauthorizedCallback &&
        sentAuthToken
      ) {
        hooks.onUnauthorized?.(apiError);
      }

      throw apiError;
    }

    if (
      parsed &&
      typeof parsed === 'object' &&
      'success' in parsed &&
      (parsed as ApiSuccessEnvelope<T>).success === true &&
      'data' in parsed
    ) {
      return (parsed as ApiSuccessEnvelope<T>).data;
    }

    return parsed as T;
  }

  async function executeRequest<T>(
    method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    path: string,
    body?: unknown,
    options?: RequestOptions,
  ): Promise<T> {
    const safePath = assertSafeRelativePath(path);
    const { headers, sentAuthToken, signal } = buildAuthHeaders(options);

    if (body !== undefined && !headers['Content-Type']) {
      headers['Content-Type'] = 'application/json';
    }

    if (!headers.Accept) {
      headers.Accept = 'application/json';
    }

    if (!headers['X-Requested-With']) {
      headers['X-Requested-With'] = 'CampusGenie-Web';
    }

    let response: Response;

    try {
      response = await fetchFn(`${baseUrl}${safePath}`, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal,
        credentials: 'omit',
      });
    } catch (err) {
      if (err && typeof err === 'object' && 'name' in err && err.name === 'AbortError') {
        throw new ApiError(0, 'ABORTED', 'Request was cancelled.');
      }

      throw new ApiError(
        0,
        'NETWORK_ERROR',
        'Unable to reach the CampusGenie server. Please check your connection.',
      );
    }

    return parseResponse<T>(
      response,
      sentAuthToken,
      options?.skipAuth,
      options?.suppressUnauthorizedCallback,
    );
  }

  async function uploadBinary<T>(
    path: string,
    payload: Blob | ArrayBuffer | Uint8Array,
    options: BinaryUploadOptions,
  ): Promise<T> {
    const safePath = assertSafeRelativePath(path);
    const cleanExtraHeaders: Record<string, string> = {};

    for (const [k, v] of Object.entries(options.headers)) {
      if (typeof v === 'string') cleanExtraHeaders[k] = v;
    }

    const { headers, sentAuthToken, signal } = buildAuthHeaders({
      ...options,
      headers: cleanExtraHeaders,
    });

    headers['Content-Type'] = 'application/pdf';

    if (!headers.Accept) {
      headers.Accept = 'application/json';
    }

    const requestBody: BodyInit =
      payload instanceof Uint8Array
        ? (payload.buffer.slice(
            payload.byteOffset,
            payload.byteOffset + payload.byteLength,
          ) as ArrayBuffer)
        : payload;

    let response: Response;

    try {
      response = await fetchFn(`${baseUrl}${safePath}`, {
        method: 'POST',
        headers,
        body: requestBody,
        signal,
        credentials: 'omit',
      });
    } catch (err) {
      if (err && typeof err === 'object' && 'name' in err && err.name === 'AbortError') {
        throw new ApiError(0, 'ABORTED', 'Upload was cancelled.');
      }

      throw new ApiError(0, 'NETWORK_ERROR', 'Upload failed due to a network error.');
    }

    return parseResponse<T>(
      response,
      sentAuthToken,
      options.skipAuth,
      options.suppressUnauthorizedCallback,
    );
  }

  async function openEventStream(
    path: string,
    options: SseRequestOptions = {},
  ): Promise<Response> {
    const safePath = assertSafeRelativePath(path);
    const { headers, sentAuthToken, signal } = buildAuthHeaders(options);

    headers.Accept = 'text/event-stream';

    if (options.body !== undefined && !headers['Content-Type']) {
      headers['Content-Type'] = 'application/json';
    }

    let response: Response;

    try {
      response = await fetchFn(`${baseUrl}${safePath}`, {
        method: options.method ?? 'POST',
        headers,
        body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
        signal,
        credentials: 'omit',
      });
    } catch (err) {
      if (err && typeof err === 'object' && 'name' in err && err.name === 'AbortError') {
        throw new ApiError(0, 'ABORTED', 'Stream was cancelled.');
      }

      throw new ApiError(0, 'NETWORK_ERROR', 'Unable to open live response stream.');
    }

    if (!response.ok) {
      await parseResponse<never>(
        response,
        sentAuthToken,
        options.skipAuth,
        options.suppressUnauthorizedCallback,
      );
    }

    return response;
  }

  return {
    configure,
    get: <T>(path: string, options?: RequestOptions) =>
      executeRequest<T>('GET', path, undefined, options),
    downloadFile: async (path: string, options?: RequestOptions): Promise<Blob> => {
      const safePath = assertSafeRelativePath(path);
      const { headers, sentAuthToken, signal } = buildAuthHeaders(options);
      headers.Accept = 'application/pdf';
      let response: Response;
      try {
        response = await fetchFn(`${baseUrl}${safePath}`, {
          method: 'GET',
          headers,
          signal,
          credentials: 'omit',
        });
      } catch (err) {
        if (err && typeof err === 'object' && 'name' in err && err.name === 'AbortError') {
          throw new ApiError(0, 'ABORTED', 'Download was cancelled.');
        }
        throw new ApiError(0, 'NETWORK_ERROR', 'Could not download the official PDF.');
      }
      if (!response.ok) {
        await parseResponse<never>(
          response,
          sentAuthToken,
          options?.skipAuth,
          options?.suppressUnauthorizedCallback,
        );
      }
      return response.blob();
    },
    post: <T>(path: string, body?: unknown, options?: RequestOptions) =>
      executeRequest<T>('POST', path, body, options),
    put: <T>(path: string, body?: unknown, options?: RequestOptions) =>
      executeRequest<T>('PUT', path, body, options),
    patch: <T>(path: string, body?: unknown, options?: RequestOptions) =>
      executeRequest<T>('PATCH', path, body, options),
    delete: <T>(path: string, body?: unknown, options?: RequestOptions) =>
      executeRequest<T>('DELETE', path, body, options),
    uploadBinary,
    openEventStream,
  };
}

export type CampusGenieApiClient = ReturnType<typeof createApiClient>;

/**
 * Connects the frontend to the Render backend.
 */
export const apiClient = createApiClient({
  baseUrl: import.meta.env.PROD ? '/api/v1' : (import.meta.env.VITE_API_BASE_URL || '/api/v1'),
});
