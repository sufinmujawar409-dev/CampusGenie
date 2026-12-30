import crypto from 'crypto';
import { env } from '../config/env';
import { getRepository } from '../repositories';
import { decryptOAuthToken, encryptOAuthToken } from '../security/tokenEncryption';
import { COLLEGE_ID, ErrorCode, GoogleOAuthCredentialEntity } from '../types/domain';
import { AppError } from '../utils/apiResponse';
import { parseStrictOrigin } from '../utils/origin';

export const GOOGLE_AUTHORIZE_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
export const GOOGLE_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
export const GOOGLE_REVOKE_ENDPOINT = 'https://oauth2.googleapis.com/revoke';
export const GMAIL_SEND_SCOPE = 'https://www.googleapis.com/auth/gmail.send';
export const GOOGLE_CALLBACK_PATH = '/api/v1/email/google/callback';
export const GOOGLE_OAUTH_STATE_COOKIE_NAME = 'cg_google_oauth_state';
export const GMAIL_BOOTSTRAP_OPERATOR_COOKIE_NAME = 'cg_gmail_bootstrap_op';

const OAUTH_STATE_TTL_MS = 10 * 60 * 1000;
const MAX_PENDING_OAUTH_STATES = 500;
const TOKEN_EXPIRY_SKEW_MS = 60 * 1000;

export type GoogleOAuthInitiator = 'ADMIN_SESSION' | 'BOOTSTRAP_OPERATOR';

export interface PendingGoogleOAuthState {
  nonceHash: string;
  codeVerifier: string;
  initiatedBy: GoogleOAuthInitiator;
  actorId: string;
  expectedRedirectUri: string;
  expiresAtMs: number;
}

export interface GoogleOAuthConnectionStatus {
  oauthConfigured: boolean;
  connected: boolean;
  senderEmail: string | null;
  scopes: string[];
  connectedVia: GoogleOAuthInitiator | null;
  connectedAt: string | null;
  lastRefreshedAt: string | null;
  lastUsedAt: string | null;
  accessTokenExpiresAt: string | null;
  bootstrapConnectDisabled: boolean;
}

export class GoogleOAuthError extends AppError {
  constructor(statusCode: number, code: ErrorCode, message: string) {
    super(statusCode, code, message);
    this.name = 'GoogleOAuthError';
  }
}

type FetchLike = typeof fetch;

const globalStore = globalThis as typeof globalThis & {
  __cgGoogleOAuthPendingStates?: Map<string, PendingGoogleOAuthState>;
};

const pendingStates = (globalStore.__cgGoogleOAuthPendingStates ??= new Map());

let customOAuthFetchForTest: FetchLike | null = null;
let inFlightRefreshPromise: Promise<{
  accessToken: string;
  expiresAt: string | null;
  lastRefreshedAt: string;
}> | null = null;

export function setGoogleOAuthFetchForTest(fn: FetchLike | null): void {
  customOAuthFetchForTest = fn;
  inFlightRefreshPromise = null;
}

export function clearPendingGoogleOAuthStatesForTest(): void {
  pendingStates.clear();
  inFlightRefreshPromise = null;
}

function getOAuthFetch(): FetchLike {
  return customOAuthFetchForTest ?? fetch;
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

function pruneAndBoundPendingStates(now: number): void {
  for (const [key, entry] of pendingStates.entries()) {
    if (entry.expiresAtMs <= now) {
      pendingStates.delete(key);
    }
  }
  while (pendingStates.size >= MAX_PENDING_OAUTH_STATES) {
    const oldestKey = pendingStates.keys().next().value;
    if (!oldestKey) break;
    pendingStates.delete(oldestKey);
  }
}

/**
 * Computes the exact Google Cloud OAuth Web Application authorized redirect URI
 * strictly from server-side APP_URL. Never trusts Host or X-Forwarded-Host headers.
 */
export function getGoogleOAuthRedirectUri(): string {
  const origin = parseStrictOrigin(env.appUrl);
  if (!origin) {
    throw new GoogleOAuthError(
      503,
      'SERVER_ERROR',
      'APP_URL must be configured on the server before initiating Google OAuth.',
    );
  }
  return `${origin}${GOOGLE_CALLBACK_PATH}`;
}

export function isGoogleOAuthConfigured(): boolean {
  return Boolean(
    env.googleOAuth.configured &&
      env.googleOAuth.clientId &&
      env.googleOAuth.clientSecret &&
      env.googleOAuth.tokenEncryptionKeyConfigured &&
      parseStrictOrigin(env.appUrl),
  );
}

export function requireGoogleOAuthConfigured(): void {
  if (!parseStrictOrigin(env.appUrl)) {
    throw new GoogleOAuthError(
      503,
      'SERVER_ERROR',
      'APP_URL must be configured on the server before using Google OAuth.',
    );
  }
  if (!env.googleOAuth.clientId || !env.googleOAuth.clientSecret) {
    throw new GoogleOAuthError(
      503,
      'SERVER_ERROR',
      'Google OAuth client credentials (GOOGLE_OAUTH_CLIENT_ID and GOOGLE_OAUTH_CLIENT_SECRET) are not configured on the server.',
    );
  }
  if (!env.googleOAuth.tokenEncryptionKeyConfigured || !env.googleOAuth.tokenEncryptionKey) {
    throw new GoogleOAuthError(
      503,
      'SERVER_ERROR',
      'GOOGLE_TOKEN_ENCRYPTION_KEY (minimum 32 characters, separate from JWT_SECRET and PASSCODE_PEPPER) is not configured on the server.',
    );
  }
}

/**
 * Starts a server-side Google OAuth 2.0 Web Application authorization request with:
 * - Minimum Gmail permission: https://www.googleapis.com/auth/gmail.send
 * - Offline access + forced consent
 * - CSPRNG state + browser-bound CSRF nonce hash + PKCE S256
 * - Exact APP_URL-derived redirect_uri
 */
export function createGoogleOAuthAuthorizationRequest(params: {
  initiatedBy: GoogleOAuthInitiator;
  actorId: string;
}): {
  authorizationUrl: string;
  redirectUri: string;
  state: string;
  nonce: string;
  ttlMs: number;
} {
  requireGoogleOAuthConfigured();
  const redirectUri = getGoogleOAuthRedirectUri();

  const now = Date.now();
  pruneAndBoundPendingStates(now);

  const state = crypto.randomBytes(32).toString('hex');
  const nonce = crypto.randomBytes(32).toString('hex');
  const codeVerifier = crypto.randomBytes(48).toString('base64url');
  const codeChallenge = crypto.createHash('sha256').update(codeVerifier, 'utf8').digest('base64url');

  pendingStates.set(state, {
    nonceHash: sha256Hex(nonce),
    codeVerifier,
    initiatedBy: params.initiatedBy,
    actorId: params.actorId,
    expectedRedirectUri: redirectUri,
    expiresAtMs: now + OAUTH_STATE_TTL_MS,
  });

  const query = new URLSearchParams({
    client_id: env.googleOAuth.clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: GMAIL_SEND_SCOPE,
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: 'false',
    state,
    code_challenge: codeChallenge,
    code_challenge_method: 'S256',
  });

  return {
    authorizationUrl: `${GOOGLE_AUTHORIZE_ENDPOINT}?${query.toString()}`,
    redirectUri,
    state,
    nonce,
    ttlMs: OAUTH_STATE_TTL_MS,
  };
}

/**
 * Validates and atomically consumes a single-use OAuth state against the browser-bound
 * CSRF cookie nonce and APP_URL callback URI. Fails closed on any mismatch.
 */
export function consumeAndValidateGoogleOAuthState(params: {
  incomingState: unknown;
  nonceCookie: unknown;
  callbackPath: string;
}): PendingGoogleOAuthState | null {
  if (typeof params.incomingState !== 'string' || typeof params.nonceCookie !== 'string') {
    return null;
  }
  const state = params.incomingState.trim();
  const nonceCookie = params.nonceCookie.trim();
  if (!state || !nonceCookie || state.length > 256 || nonceCookie.length > 256) {
    return null;
  }

  const entry = pendingStates.get(state);
  // Single-use: always delete immediately regardless of validation outcome
  pendingStates.delete(state);
  if (!entry) {
    return null;
  }

  if (entry.expiresAtMs <= Date.now()) {
    return null;
  }

  const expectedRedirectUri = getGoogleOAuthRedirectUri();
  const expectedPath = new URL(expectedRedirectUri).pathname;
  const normalizedIncomingPath =
    params.callbackPath.length > 1 && params.callbackPath.endsWith('/')
      ? params.callbackPath.slice(0, -1)
      : params.callbackPath;

  if (
    entry.expectedRedirectUri !== expectedRedirectUri ||
    normalizedIncomingPath !== expectedPath
  ) {
    return null;
  }

  const expectedBuf = Buffer.from(entry.nonceHash, 'utf8');
  const actualBuf = Buffer.from(sha256Hex(nonceCookie), 'utf8');
  if (
    expectedBuf.length !== actualBuf.length ||
    !crypto.timingSafeEqual(expectedBuf, actualBuf)
  ) {
    return null;
  }

  return entry;
}

interface GoogleTokenEndpointResponse {
  access_token?: unknown;
  refresh_token?: unknown;
  expires_in?: unknown;
  scope?: unknown;
  token_type?: unknown;
  error?: unknown;
}

function parseTokenExpiryIso(expiresIn: unknown): string | null {
  if (typeof expiresIn !== 'number' || !Number.isFinite(expiresIn) || expiresIn <= 0) {
    return null;
  }
  return new Date(Date.now() + Math.trunc(expiresIn) * 1000).toISOString();
}

function parseGrantedScopes(rawScope: unknown): string[] {
  if (typeof rawScope !== 'string' || !rawScope.trim()) {
    return [GMAIL_SEND_SCOPE];
  }
  return rawScope
    .split(/\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * Exchanges the single-use Google authorization code + PKCE verifier at Google's token endpoint,
 * verifies gmail.send scope, and persists tokens encrypted with AES-256-GCM.
 */
export async function completeGoogleOAuthCallback(params: {
  code: string;
  validatedState: PendingGoogleOAuthState;
}): Promise<{
  senderEmail: string;
  scopes: string[];
  connectedVia: GoogleOAuthInitiator;
  connectedAt: string;
  accessTokenExpiresAt: string | null;
}> {
  requireGoogleOAuthConfigured();

  const trimmedCode = params.code.trim();
  if (!trimmedCode || trimmedCode.length > 2048 || /[\r\n\0]/.test(trimmedCode)) {
    throw new GoogleOAuthError(400, 'VALIDATION_ERROR', 'Invalid OAuth authorization code.');
  }

  const repo = getRepository();
  if (params.validatedState.initiatedBy === 'BOOTSTRAP_OPERATOR') {
    const [adminCount, lockHeld, bootstrapPermanentlyDisabled, gmailBootstrapDone, existingCred] =
      await Promise.all([
        repo.countAdmins(),
        repo.hasAdminBootstrapLock(),
        repo.isAdminBootstrapPermanentlyDisabled(),
        repo.isGmailBootstrapCompleted(),
        repo.getGoogleOAuthCredential(),
      ]);
    if (
      adminCount > 0 ||
      lockHeld ||
      bootstrapPermanentlyDisabled ||
      gmailBootstrapDone ||
      existingCred !== null
    ) {
      throw new GoogleOAuthError(
        403,
        'FORBIDDEN',
        'One-time Gmail bootstrap setup is permanently disabled.',
      );
    }
  }

  const oauthFetch = getOAuthFetch();
  let tokenResp: Response;
  try {
    tokenResp = await oauthFetch(GOOGLE_TOKEN_ENDPOINT, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code: trimmedCode,
        client_id: env.googleOAuth.clientId,
        client_secret: env.googleOAuth.clientSecret,
        redirect_uri: params.validatedState.expectedRedirectUri,
        code_verifier: params.validatedState.codeVerifier,
      }).toString(),
    });
  } catch {
    throw new GoogleOAuthError(
      500,
      'SERVER_ERROR',
      'Unable to reach Google OAuth token endpoint.',
    );
  }

  let tokenData: GoogleTokenEndpointResponse;
  try {
    tokenData = (await tokenResp.json()) as GoogleTokenEndpointResponse;
  } catch {
    throw new GoogleOAuthError(
      500,
      'SERVER_ERROR',
      'Invalid response received from Google OAuth token endpoint.',
    );
  }

  if (
    !tokenResp.ok ||
    typeof tokenData.access_token !== 'string' ||
    !tokenData.access_token.trim()
  ) {
    throw new GoogleOAuthError(
      400,
      'VALIDATION_ERROR',
      'Google OAuth authorization code exchange failed.',
    );
  }

  const grantedScopes = parseGrantedScopes(tokenData.scope);
  if (typeof tokenData.scope === 'string' && !grantedScopes.includes(GMAIL_SEND_SCOPE)) {
    throw new GoogleOAuthError(
      403,
      'FORBIDDEN',
      'Required Gmail send permission (gmail.send) was not granted.',
    );
  }

  const existingCred = await repo.getGoogleOAuthCredential();
  let refreshTokenPlain =
    typeof tokenData.refresh_token === 'string' ? tokenData.refresh_token.trim() : '';

  if (!refreshTokenPlain && existingCred) {
    refreshTokenPlain = decryptOAuthToken(
      existingCred.encryptedRefreshToken,
      env.googleOAuth.tokenEncryptionKey,
    );
  }

  if (!refreshTokenPlain) {
    throw new GoogleOAuthError(
      400,
      'VALIDATION_ERROR',
      'Google did not return an offline refresh token. Ensure consent is granted and try again.',
    );
  }

  const now = new Date().toISOString();
  const accessTokenExpiresAt = parseTokenExpiryIso(tokenData.expires_in);
  const encryptedRefreshToken = encryptOAuthToken(
    refreshTokenPlain,
    env.googleOAuth.tokenEncryptionKey,
  );
  const encryptedAccessToken = encryptOAuthToken(
    tokenData.access_token,
    env.googleOAuth.tokenEncryptionKey,
  );

  const entity: GoogleOAuthCredentialEntity = {
    id: 'gmail-primary',
    collegeId: COLLEGE_ID,
    provider: 'google',
    senderEmail: env.googleOAuth.senderEmail,
    scopes: grantedScopes,
    encryptedRefreshToken,
    encryptedAccessToken,
    accessTokenExpiresAt,
    connectedByUserId: params.validatedState.actorId,
    connectedVia: params.validatedState.initiatedBy,
    connectedAt: now,
    lastRefreshedAt: now,
    lastUsedAt: existingCred?.lastUsedAt ?? null,
    createdAt: existingCred?.createdAt ?? now,
    updatedAt: now,
  };

  await repo.saveGoogleOAuthCredential(entity);

  if (params.validatedState.initiatedBy === 'BOOTSTRAP_OPERATOR') {
    await repo.markGmailBootstrapCompleted(now, params.validatedState.actorId);
  }

  return {
    senderEmail: entity.senderEmail,
    scopes: entity.scopes,
    connectedVia: entity.connectedVia,
    connectedAt: entity.connectedAt,
    accessTokenExpiresAt: entity.accessTokenExpiresAt,
  };
}

export async function refreshStoredGoogleAccessToken(): Promise<{
  accessToken: string;
  expiresAt: string | null;
  lastRefreshedAt: string;
}> {
  requireGoogleOAuthConfigured();

  if (inFlightRefreshPromise) {
    return inFlightRefreshPromise;
  }

  inFlightRefreshPromise = (async () => {
    const repo = getRepository();
    const cred = await repo.getGoogleOAuthCredential();
    if (!cred) {
      throw new GoogleOAuthError(
        503,
        'SERVER_ERROR',
        'Google Gmail OAuth is not connected on the server.',
      );
    }

    let refreshToken: string;
    try {
      refreshToken = decryptOAuthToken(
        cred.encryptedRefreshToken,
        env.googleOAuth.tokenEncryptionKey,
      );
    } catch {
      throw new GoogleOAuthError(
        503,
        'SERVER_ERROR',
        'Stored Gmail OAuth credentials could not be decrypted. Reconnect Gmail OAuth.',
      );
    }

    const oauthFetch = getOAuthFetch();
    let resp: Response;
    try {
      resp = await oauthFetch(GOOGLE_TOKEN_ENDPOINT, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({
          grant_type: 'refresh_token',
          client_id: env.googleOAuth.clientId,
          client_secret: env.googleOAuth.clientSecret,
          refresh_token: refreshToken,
        }).toString(),
      });
    } catch {
      throw new GoogleOAuthError(
        502,
        'SERVER_ERROR',
        'Unable to reach Google OAuth endpoint to refresh Gmail access token.',
      );
    }

    let data: GoogleTokenEndpointResponse;
    try {
      data = (await resp.json()) as GoogleTokenEndpointResponse;
    } catch {
      throw new GoogleOAuthError(
        502,
        'SERVER_ERROR',
        'Invalid response from Google OAuth token refresh endpoint.',
      );
    }

    if (!resp.ok || typeof data.access_token !== 'string' || !data.access_token.trim()) {
      throw new GoogleOAuthError(
        502,
        'SERVER_ERROR',
        'Failed to refresh Google Gmail OAuth access token. Reconnect Gmail OAuth.',
      );
    }

    const now = new Date().toISOString();
    const expiresAt = parseTokenExpiryIso(data.expires_in);
    const nextEncryptedAccess = encryptOAuthToken(
      data.access_token,
      env.googleOAuth.tokenEncryptionKey,
    );
    const rotatedRefresh =
      typeof data.refresh_token === 'string' && data.refresh_token.trim()
        ? encryptOAuthToken(data.refresh_token.trim(), env.googleOAuth.tokenEncryptionKey)
        : cred.encryptedRefreshToken;

    await repo.saveGoogleOAuthCredential({
      ...cred,
      encryptedRefreshToken: rotatedRefresh,
      encryptedAccessToken: nextEncryptedAccess,
      accessTokenExpiresAt: expiresAt,
      lastRefreshedAt: now,
      updatedAt: now,
    });

    return {
      accessToken: data.access_token,
      expiresAt,
      lastRefreshedAt: now,
    };
  })();

  try {
    return await inFlightRefreshPromise;
  } finally {
    inFlightRefreshPromise = null;
  }
}

export async function getValidGmailAccessToken(options?: {
  forceRefresh?: boolean;
}): Promise<{ accessToken: string; senderEmail: string }> {
  requireGoogleOAuthConfigured();
  const repo = getRepository();
  const cred = await repo.getGoogleOAuthCredential();
  if (!cred) {
    throw new GoogleOAuthError(
      503,
      'SERVER_ERROR',
      'Google Gmail OAuth is not connected on the server.',
    );
  }

  if (!options?.forceRefresh && cred.encryptedAccessToken && cred.accessTokenExpiresAt) {
    const expiresMs = new Date(cred.accessTokenExpiresAt).getTime();
    if (Number.isFinite(expiresMs) && expiresMs - Date.now() > TOKEN_EXPIRY_SKEW_MS) {
      try {
        const accessToken = decryptOAuthToken(
          cred.encryptedAccessToken,
          env.googleOAuth.tokenEncryptionKey,
        );
        return { accessToken, senderEmail: cred.senderEmail };
      } catch {
        // Fall through to refresh using encrypted refresh token
      }
    }
  }

  const refreshed = await refreshStoredGoogleAccessToken();
  return { accessToken: refreshed.accessToken, senderEmail: cred.senderEmail };
}

export async function revokeGoogleOAuthConnection(): Promise<{
  revoked: boolean;
  alreadyDisconnected: boolean;
  remoteRevoked: boolean;
}> {
  const repo = getRepository();
  const cred = await repo.getGoogleOAuthCredential();
  if (!cred) {
    return { revoked: false, alreadyDisconnected: true, remoteRevoked: false };
  }

  let remoteRevoked = false;
  if (env.googleOAuth.tokenEncryptionKeyConfigured && env.googleOAuth.tokenEncryptionKey) {
    let tokenToRevoke = '';
    try {
      tokenToRevoke = decryptOAuthToken(
        cred.encryptedRefreshToken,
        env.googleOAuth.tokenEncryptionKey,
      );
    } catch {
      if (cred.encryptedAccessToken) {
        try {
          tokenToRevoke = decryptOAuthToken(
            cred.encryptedAccessToken,
            env.googleOAuth.tokenEncryptionKey,
          );
        } catch {
          tokenToRevoke = '';
        }
      }
    }

    if (tokenToRevoke) {
      try {
        const resp = await getOAuthFetch()(GOOGLE_REVOKE_ENDPOINT, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ token: tokenToRevoke }).toString(),
        });
        remoteRevoked = resp.ok || resp.status === 400;
      } catch {
        remoteRevoked = false;
      }
    }
  }

  await repo.deleteGoogleOAuthCredential();
  inFlightRefreshPromise = null;
  return { revoked: true, alreadyDisconnected: false, remoteRevoked };
}

export async function isGmailBootstrapConnectDisabled(): Promise<boolean> {
  const repo = getRepository();
  const [adminCount, lockHeld, bootstrapPermanentlyDisabled, gmailBootstrapDone, existingCred] =
    await Promise.all([
      repo.countAdmins(),
      repo.hasAdminBootstrapLock(),
      repo.isAdminBootstrapPermanentlyDisabled(),
      repo.isGmailBootstrapCompleted(),
      repo.getGoogleOAuthCredential(),
    ]);
  return Boolean(
    adminCount > 0 ||
      lockHeld ||
      bootstrapPermanentlyDisabled ||
      gmailBootstrapDone ||
      existingCred !== null,
  );
}

export async function hasActiveGmailOAuthConnection(): Promise<boolean> {
  if (!isGoogleOAuthConfigured()) return false;
  const cred = await getRepository().getGoogleOAuthCredential();
  return cred !== null;
}

export async function getGoogleOAuthConnectionStatus(): Promise<GoogleOAuthConnectionStatus> {
  const repo = getRepository();
  const [cred, bootstrapDisabled] = await Promise.all([
    repo.getGoogleOAuthCredential(),
    isGmailBootstrapConnectDisabled(),
  ]);

  return {
    oauthConfigured: isGoogleOAuthConfigured(),
    connected: cred !== null,
    senderEmail: cred ? cred.senderEmail : env.googleOAuth.senderEmail,
    scopes: cred ? cred.scopes : [],
    connectedVia: cred ? cred.connectedVia : null,
    connectedAt: cred ? cred.connectedAt : null,
    lastRefreshedAt: cred ? cred.lastRefreshedAt : null,
    lastUsedAt: cred ? cred.lastUsedAt : null,
    accessTokenExpiresAt: cred ? cred.accessTokenExpiresAt : null,
    bootstrapConnectDisabled: bootstrapDisabled,
  };
}
