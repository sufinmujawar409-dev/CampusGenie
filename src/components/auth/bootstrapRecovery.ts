export type TokenVerificationState = 'unverified' | 'verifying' | 'verified' | 'failed';

export interface VerifiedBootstrapSession {
  token: string;
  verifiedAt: string;
  expiresAt: string;
  verifiedEmailHint: string | null;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export const VERIFIED_BOOTSTRAP_STORAGE_KEY = 'cg_admin_bootstrap_verified_v1';

export function normalizeBootstrapSecret(raw: string): string {
  return raw.trim();
}

export function normalizeBootstrapEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

export function extractVerifyTokenFromSearch(search: string): string | null {
  if (!search) return null;
  const params = new URLSearchParams(search);
  const raw = params.get('verifyToken');
  if (!raw) return null;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function buildCleanUrlWithoutVerifyToken(pathname: string, search: string): string {
  const params = new URLSearchParams(search);
  params.delete('verifyToken');
  const remaining = params.toString();
  return `${pathname}${remaining ? `?${remaining}` : ''}`;
}

export function saveVerifiedBootstrapSession(
  storage: StorageLike | null | undefined,
  session: VerifiedBootstrapSession,
): void {
  if (!storage) return;
  const token = session.token.trim();
  if (!token || !session.verifiedAt || !session.expiresAt) return;
  if (new Date(session.expiresAt).getTime() <= Date.now()) return;
  try {
    storage.setItem(
      VERIFIED_BOOTSTRAP_STORAGE_KEY,
      JSON.stringify({
        token,
        verifiedAt: session.verifiedAt,
        expiresAt: session.expiresAt,
        verifiedEmailHint: session.verifiedEmailHint ?? null,
      }),
    );
  } catch {
    // Ignore storage quota / privacy mode errors cleanly
  }
}

export function clearVerifiedBootstrapSession(storage: StorageLike | null | undefined): void {
  if (!storage) return;
  try {
    storage.removeItem(VERIFIED_BOOTSTRAP_STORAGE_KEY);
  } catch {
    // Ignore storage access errors
  }
}

export function loadVerifiedBootstrapSession(
  storage: StorageLike | null | undefined,
  nowMs: number = Date.now(),
): VerifiedBootstrapSession | null {
  if (!storage) return null;
  let raw: string | null = null;
  try {
    raw = storage.getItem(VERIFIED_BOOTSTRAP_STORAGE_KEY);
  } catch {
    return null;
  }
  if (!raw) return null;

  try {
    const parsed = JSON.parse(raw) as Partial<VerifiedBootstrapSession> | null;
    if (
      !parsed ||
      typeof parsed.token !== 'string' ||
      parsed.token.trim().length < 32 ||
      typeof parsed.verifiedAt !== 'string' ||
      !parsed.verifiedAt ||
      typeof parsed.expiresAt !== 'string'
    ) {
      clearVerifiedBootstrapSession(storage);
      return null;
    }
    const expiresMs = new Date(parsed.expiresAt).getTime();
    if (!Number.isFinite(expiresMs) || expiresMs <= nowMs) {
      clearVerifiedBootstrapSession(storage);
      return null;
    }
    return {
      token: parsed.token.trim(),
      verifiedAt: parsed.verifiedAt,
      expiresAt: parsed.expiresAt,
      verifiedEmailHint:
        typeof parsed.verifiedEmailHint === 'string' ? parsed.verifiedEmailHint : null,
    };
  } catch {
    clearVerifiedBootstrapSession(storage);
    return null;
  }
}

export interface VerifyEmailApiResult {
  emailVerified: boolean;
  verifiedAt: string;
  expiresAt?: string;
  verifiedEmailHint?: string | null;
}

/**
 * Safely verifies a single-use verifyToken against the backend:
 * - Prevents duplicate requests for the same token via the caller-supplied tracker Set.
 * - Leaves the browser URL untouched if verification fails.
 * - Strips verifyToken from the URL and persists tab recovery ONLY after backend confirmation.
 */
export async function verifyBootstrapUrlTokenSafely(params: {
  verifyToken: string;
  pathname: string;
  search: string;
  attemptedTokens: Set<string>;
  verifyRequest: (token: string) => Promise<VerifyEmailApiResult>;
  onUrlCleanup: (cleanUrl: string) => void;
  storage?: StorageLike | null;
}): Promise<
  | { status: 'duplicate' }
  | { status: 'verified'; session: VerifiedBootstrapSession }
  | { status: 'failed'; errorMessage: string }
> {
  const normalizedToken = params.verifyToken.trim();
  if (!normalizedToken || params.attemptedTokens.has(normalizedToken)) {
    return { status: 'duplicate' };
  }
  params.attemptedTokens.add(normalizedToken);

  try {
    const res = await params.verifyRequest(normalizedToken);
    if (!res.emailVerified) {
      clearVerifiedBootstrapSession(params.storage);
      return {
        status: 'failed',
        errorMessage:
          'Email verification could not be confirmed. Request a fresh verification email below and open the new link.',
      };
    }

    const expiresAt =
      typeof res.expiresAt === 'string' && res.expiresAt
        ? res.expiresAt
        : new Date(Date.now() + 30 * 60 * 1000).toISOString();
    const session: VerifiedBootstrapSession = {
      token: normalizedToken,
      verifiedAt: res.verifiedAt,
      expiresAt,
      verifiedEmailHint: res.verifiedEmailHint ?? null,
    };

    saveVerifiedBootstrapSession(params.storage, session);
    params.onUrlCleanup(buildCleanUrlWithoutVerifyToken(params.pathname, params.search));

    return { status: 'verified', session };
  } catch (err) {
    clearVerifiedBootstrapSession(params.storage);
    const message =
      err instanceof Error && err.message.trim()
        ? err.message
        : 'Verification failed or the link has expired.';
    return { status: 'failed', errorMessage: message };
  }
}
