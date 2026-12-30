import {
  createContext,
  ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  apiClient,
  ApiError,
  AuthTokenPayload,
  CampusGenieApiClient,
  PublicUser,
} from '../utils/apiClient';

export type AuthStatus = 'unauthenticated' | 'verifying' | 'authenticated';

export interface AuthContextValue {
  status: AuthStatus;
  user: PublicUser | null;
  isAuthenticated: boolean;
  isVerifying: boolean;
  sessionError: string | null;
  clearSessionError: () => void;
  login: (
    email: string,
    password: string,
    adminPasscode?: string,
    expectedRole?: 'STUDENT' | 'TEACHER' | 'ADMIN',
  ) => Promise<PublicUser>;
  acceptSession: (token: string) => Promise<PublicUser>;
  register: (name: string, email: string, password: string) => Promise<PublicUser>;
  logout: () => Promise<void>;
  refresh: () => Promise<PublicUser | null>;
  verifyMe: () => Promise<PublicUser | null>;
  updateUser: (name: string) => Promise<PublicUser>;
  forgotPassword: (email: string) => Promise<{ emailDeliveryConfigured: boolean }>;
  resetPassword: (token: string, newPassword: string) => Promise<{ reset: boolean }>;
}

/**
 * Tab-scoped sessionStorage persistence key for the short-lived bearer token only.
 * Security note: sessionStorage reduces persistence to the active browser tab across reloads
 * but does NOT protect against XSS; passwords, reset tokens, and authoritative user roles are
 * never stored in browser storage, and user identity is always re-verified via GET /api/v1/users/me.
 */
export const AUTH_SESSION_STORAGE_KEY = 'campusgenie_auth_token_v1';

const REFRESH_LEAD_MS = 5 * 60 * 1000; // Refresh ~5 min before 2-hour JWT expiry
const JWT_PATTERN = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
const VALID_ROLES = new Set(['STUDENT', 'TEACHER', 'ADMIN']);

function isCompactJwt(value: unknown): value is string {
  return typeof value === 'string' && JWT_PATTERN.test(value.trim());
}

function decodeBase64Url(segment: string): string | null {
  try {
    const normalized = segment.replace(/-/g, '+').replace(/_/g, '/');
    const padLength = (4 - (normalized.length % 4)) % 4;
    const padded = normalized + '='.repeat(padLength);
    if (typeof atob === 'function') {
      return atob(padded);
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Reads only the numeric `exp` claim strictly for local expiry pre-checks and refresh timing.
 * Role, sub, and profile data are NEVER read or trusted from JWT claims in browser code.
 */
export function readTokenExpiryMs(token: string): number | null {
  if (!isCompactJwt(token)) return null;
  const parts = token.split('.');
  const decoded = decodeBase64Url(parts[1]);
  if (!decoded) return null;
  try {
    const payload = JSON.parse(decoded) as { exp?: unknown };
    if (typeof payload.exp === 'number' && Number.isFinite(payload.exp)) {
      return payload.exp * 1000;
    }
    return null;
  } catch {
    return null;
  }
}

export function isTokenLocallyExpired(token: string, now = Date.now()): boolean {
  const expMs = readTokenExpiryMs(token);
  return expMs !== null && expMs <= now;
}

function readStoredSessionToken(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage?.getItem(AUTH_SESSION_STORAGE_KEY);
    if (!raw || !isCompactJwt(raw)) {
      if (raw) window.sessionStorage?.removeItem(AUTH_SESSION_STORAGE_KEY);
      return null;
    }
    if (isTokenLocallyExpired(raw)) {
      window.sessionStorage?.removeItem(AUTH_SESSION_STORAGE_KEY);
      return null;
    }
    return raw;
  } catch {
    return null;
  }
}

function writeStoredSessionToken(token: string): void {
  if (typeof window === 'undefined' || !isCompactJwt(token)) return;
  try {
    window.sessionStorage?.setItem(AUTH_SESSION_STORAGE_KEY, token);
  } catch {
    // In-memory token remains active even if sessionStorage is restricted
  }
}

function clearStoredSessionToken(): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage?.removeItem(AUTH_SESSION_STORAGE_KEY);
  } catch {
    // Ignore storage cleanup errors
  }
}

function isValidServerUser(candidate: unknown): candidate is PublicUser {
  if (!candidate || typeof candidate !== 'object') return false;
  const u = candidate as Partial<PublicUser>;
  return (
    typeof u.id === 'string' &&
    u.id.length > 0 &&
    u.collegeId === 'kle-bca-gokak' &&
    typeof u.name === 'string' &&
    typeof u.email === 'string' &&
    typeof u.role === 'string' &&
    VALID_ROLES.has(u.role) &&
    u.accountStatus === 'ACTIVE'
  );
}

const AuthContext = createContext<AuthContextValue | null>(null);

interface AuthProviderProps {
  children: ReactNode;
  client?: CampusGenieApiClient;
}

export function AuthProvider({ children, client = apiClient }: AuthProviderProps) {
  const initialCandidate = readStoredSessionToken();

  // In-memory token is the primary runtime credential
  const tokenRef = useRef<string | null>(initialCandidate);
  const sessionAbortRef = useRef<AbortController>(new AbortController());
  const refreshTimerRef = useRef<number | null>(null);
  const authEpochRef = useRef<number>(0);

  const statusRef = useRef<AuthStatus>(initialCandidate ? 'verifying' : 'unauthenticated');
  const [status, setStatus] = useState<AuthStatus>(() =>
    initialCandidate ? 'verifying' : 'unauthenticated',
  );
  statusRef.current = status;
  const [user, setUser] = useState<PublicUser | null>(null);
  const [sessionError, setSessionError] = useState<string | null>(null);

  const clearRefreshTimer = useCallback(() => {
    if (refreshTimerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(refreshTimerRef.current);
      refreshTimerRef.current = null;
    }
  }, []);

  const abortProtectedRequests = useCallback(() => {
    sessionAbortRef.current.abort();
    sessionAbortRef.current = new AbortController();
  }, []);

  const clearSessionState = useCallback(
    (errorMessage: string | null = null, removeStoredToken = true) => {
      authEpochRef.current += 1;
      clearRefreshTimer();
      tokenRef.current = null;
      if (removeStoredToken) {
        clearStoredSessionToken();
      }
      abortProtectedRequests();
      setUser(null);
      setStatus('unauthenticated');
      setSessionError(errorMessage);
    },
    [abortProtectedRequests, clearRefreshTimer],
  );

  const handleUnauthorized = useCallback(
    (error: ApiError) => {
      // Guard against duplicate resets if session is already cleared
      if (!tokenRef.current && statusRef.current === 'unauthenticated') return;
      clearSessionState(
        error.message || 'Your session expired or was revoked. Please sign in again.',
        true,
      );
    },
    [clearSessionState],
  );

  // Register token getter, abort signal, and 401 handler on the API client
  useEffect(() => {
    client.configure({
      getToken: () => tokenRef.current,
      getSessionSignal: () => sessionAbortRef.current.signal,
      onUnauthorized: handleUnauthorized,
    });
  }, [client, handleUnauthorized]);

  const verifyWithToken = useCallback(
    async (candidateToken: string): Promise<PublicUser> => {
      const data = await client.get<{ user: PublicUser }>('/users/me', {
        bearerToken: candidateToken,
        signal: sessionAbortRef.current.signal,
      });

      if (!isValidServerUser(data?.user)) {
        throw new ApiError(401, 'AUTH_REQUIRED', 'Unable to verify an active user profile.');
      }
      return data.user;
    },
    [client],
  );

  const scheduleProactiveRefreshRef = useRef<(token: string) => void>(() => {});

  const refresh = useCallback(async (): Promise<PublicUser | null> => {
    const activeToken = tokenRef.current;
    if (!activeToken || isTokenLocallyExpired(activeToken)) {
      clearSessionState('Your session has expired. Please sign in again.', true);
      return null;
    }

    const epoch = authEpochRef.current;
    try {
      const refreshed = await client.post<AuthTokenPayload>('/auth/refresh', undefined, {
        bearerToken: activeToken,
        signal: sessionAbortRef.current.signal,
      });

      if (epoch !== authEpochRef.current) return null;
      if (!isCompactJwt(refreshed?.token)) {
        throw new ApiError(401, 'AUTH_REQUIRED', 'Session refresh failed.');
      }

      tokenRef.current = refreshed.token;
      writeStoredSessionToken(refreshed.token);

      const verifiedUser = await verifyWithToken(refreshed.token);
      if (epoch !== authEpochRef.current) return null;

      setUser(verifiedUser);
      setStatus('authenticated');
      setSessionError(null);
      scheduleProactiveRefreshRef.current(refreshed.token);
      return verifiedUser;
    } catch (err) {
      if (epoch !== authEpochRef.current) return null;
      if (err instanceof ApiError && err.isUnauthorized) {
        clearSessionState(err.message, true);
      }
      return null;
    }
  }, [clearSessionState, client, verifyWithToken]);

  scheduleProactiveRefreshRef.current = useCallback(
    (token: string) => {
      clearRefreshTimer();
      if (typeof window === 'undefined') return;
      const expMs = readTokenExpiryMs(token);
      if (!expMs) return;
      const delayMs = expMs - Date.now() - REFRESH_LEAD_MS;
      if (delayMs <= 0) return;

      // Clamp to safe 32-bit timer max
      const clampedDelay = Math.min(delayMs, 2_147_000_000);
      refreshTimerRef.current = window.setTimeout(() => {
        void refresh();
      }, clampedDelay);
    },
    [clearRefreshTimer, refresh],
  );

  const verifyMe = useCallback(async (): Promise<PublicUser | null> => {
    const candidate = tokenRef.current ?? readStoredSessionToken();
    if (!candidate) {
      clearSessionState(null, true);
      return null;
    }

    tokenRef.current = candidate;
    const epoch = ++authEpochRef.current;
    setStatus('verifying');

    try {
      const verifiedUser = await verifyWithToken(candidate);
      if (epoch !== authEpochRef.current) return null;

      setUser(verifiedUser);
      setStatus('authenticated');
      setSessionError(null);
      scheduleProactiveRefreshRef.current(candidate);
      return verifiedUser;
    } catch (err) {
      if (epoch !== authEpochRef.current) return null;

      if (err instanceof ApiError) {
        if (err.isUnauthorized || err.status === 404) {
          clearSessionState(
            err.isUnauthorized
              ? 'Your previous session expired or was revoked. Please sign in again.'
              : 'Account could not be verified. Please sign in again.',
            true,
          );
          return null;
        }
        // 503 or transient network failure: fail closed (stay unauthenticated, never invent a user)
        clearSessionState(err.message, false);
        return null;
      }

      clearSessionState('Unable to verify session.', false);
      return null;
    }
  }, [clearSessionState, verifyWithToken]);

  // Restore and verify same-tab session on mount
  useEffect(() => {
    if (sessionAbortRef.current.signal.aborted) {
      sessionAbortRef.current = new AbortController();
    }
    if (tokenRef.current) {
      void verifyMe();
    }
    return () => {
      clearRefreshTimer();
      sessionAbortRef.current.abort();
    };
  }, [clearRefreshTimer, verifyMe]);

  const acceptSession = useCallback(
    async (token: string): Promise<PublicUser> => {
      if (!isCompactJwt(token)) {
        throw new ApiError(500, 'SERVER_ERROR', 'Server did not return a valid session token.');
      }
      const epoch = ++authEpochRef.current;
      clearRefreshTimer();
      const verifiedUser = await verifyWithToken(token);
      if (epoch !== authEpochRef.current) {
        throw new ApiError(0, 'ABORTED', 'Authentication state changed.');
      }
      tokenRef.current = token;
      writeStoredSessionToken(token);
      setUser(verifiedUser);
      setStatus('authenticated');
      setSessionError(null);
      scheduleProactiveRefreshRef.current(token);
      return verifiedUser;
    },
    [clearRefreshTimer, verifyWithToken],
  );

  const login = useCallback(
    async (
      email: string,
      password: string,
      adminPasscode?: string,
      expectedRole?: 'STUDENT' | 'TEACHER' | 'ADMIN',
    ): Promise<PublicUser> => {
      const epoch = ++authEpochRef.current;
      clearRefreshTimer();
      setSessionError(null);
      setStatus('verifying');

      try {
        const body: {
          email: string;
          password: string;
          adminPasscode?: string;
          expectedRole?: 'STUDENT' | 'TEACHER' | 'ADMIN';
        } = {
          email: email.trim(),
          password,
        };
        if (adminPasscode && adminPasscode.length > 0) {
          body.adminPasscode = adminPasscode;
        }
        if (expectedRole) {
          body.expectedRole = expectedRole;
        }
        const result = await client.post<AuthTokenPayload>('/auth/login', body, {
          skipAuth: true,
        });

        if (!isCompactJwt(result?.token)) {
          throw new ApiError(500, 'SERVER_ERROR', 'Server did not return a valid session token.');
        }

        const verifiedUser = await verifyWithToken(result.token);
        if (epoch !== authEpochRef.current) {
          throw new ApiError(0, 'ABORTED', 'Authentication state changed during sign in.');
        }
        if (expectedRole && verifiedUser.role !== expectedRole) {
          throw new ApiError(401, 'AUTH_REQUIRED', 'Invalid credentials.');
        }

        tokenRef.current = result.token;
        writeStoredSessionToken(result.token);
        setUser(verifiedUser);
        setStatus('authenticated');
        setSessionError(null);
        scheduleProactiveRefreshRef.current(result.token);
        return verifiedUser;
      } catch (err) {
        if (epoch === authEpochRef.current) {
          clearSessionState(null, true);
        }
        throw err;
      }
    },
    [clearRefreshTimer, clearSessionState, client, verifyWithToken],
  );

  const register = useCallback(
    async (name: string, email: string, password: string): Promise<PublicUser> => {
      const epoch = ++authEpochRef.current;
      clearRefreshTimer();
      setSessionError(null);
      setStatus('verifying');

      try {
        // Strictly send ONLY name, email, password; server assigns STUDENT role
        const result = await client.post<AuthTokenPayload>(
          '/auth/register',
          { name: name.trim(), email: email.trim(), password },
          { skipAuth: true },
        );

        if (!isCompactJwt(result?.token)) {
          throw new ApiError(500, 'SERVER_ERROR', 'Server did not return a valid session token.');
        }

        const verifiedUser = await verifyWithToken(result.token);
        if (epoch !== authEpochRef.current) {
          throw new ApiError(0, 'ABORTED', 'Authentication state changed during registration.');
        }

        tokenRef.current = result.token;
        writeStoredSessionToken(result.token);
        setUser(verifiedUser);
        setStatus('authenticated');
        setSessionError(null);
        scheduleProactiveRefreshRef.current(result.token);
        return verifiedUser;
      } catch (err) {
        if (epoch === authEpochRef.current) {
          clearSessionState(null, true);
        }
        throw err;
      }
    },
    [clearRefreshTimer, clearSessionState, client, verifyWithToken],
  );

  const logout = useCallback(async (): Promise<void> => {
    const activeToken = tokenRef.current;
    // Clear browser credentials and abort protected calls immediately
    clearSessionState(null, true);

    if (!activeToken) return;
    try {
      await client.post<{ loggedOut: boolean }>('/auth/logout', undefined, {
        bearerToken: activeToken,
        suppressUnauthorizedCallback: true,
      });
    } catch {
      // Token may already be expired/revoked or server offline; browser session stays cleared
    }
  }, [clearSessionState, client]);

  const updateUser = useCallback(
    async (name: string): Promise<PublicUser> => {
      const activeToken = tokenRef.current;
      if (!activeToken) {
        throw new ApiError(401, 'AUTH_REQUIRED', 'Please sign in to update your profile.');
      }

      const data = await client.patch<{ user: PublicUser }>(
        '/users/me',
        { name: name.trim() },
        {
          bearerToken: activeToken,
          signal: sessionAbortRef.current.signal,
        },
      );

      if (!isValidServerUser(data?.user)) {
        throw new ApiError(500, 'SERVER_ERROR', 'Server returned an invalid profile response.');
      }
      setUser(data.user);
      return data.user;
    },
    [client],
  );

  const forgotPassword = useCallback(
    async (email: string): Promise<{ emailDeliveryConfigured: boolean }> => {
      return client.post<{ emailDeliveryConfigured: boolean }>(
        '/auth/forgot-password',
        { email: email.trim() },
        { skipAuth: true },
      );
    },
    [client],
  );

  const resetPassword = useCallback(
    async (token: string, newPassword: string): Promise<{ reset: boolean }> => {
      return client.post<{ reset: boolean }>(
        '/auth/reset-password',
        { token: token.trim(), newPassword },
        { skipAuth: true },
      );
    },
    [client],
  );

  const clearSessionError = useCallback(() => {
    setSessionError(null);
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      status,
      user,
      isAuthenticated: status === 'authenticated' && user !== null,
      isVerifying: status === 'verifying',
      sessionError,
      clearSessionError,
      login,
      acceptSession,
      register,
      logout,
      refresh,
      verifyMe,
      updateUser,
      forgotPassword,
      resetPassword,
    }),
    [
      acceptSession,
      clearSessionError,
      forgotPassword,
      login,
      logout,
      refresh,
      register,
      resetPassword,
      sessionError,
      status,
      updateUser,
      user,
      verifyMe,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside an AuthProvider.');
  }
  return ctx;
}
