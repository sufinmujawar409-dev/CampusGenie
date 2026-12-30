import { Request, Response, Router } from 'express';
import { env } from '../config/env';
import { AuthenticatedRequest, requireAuth, requireRole } from '../middleware/auth';
import { authRateLimiter, sensitiveActionLimiter } from '../middleware/rateLimit';
import { getRepository } from '../repositories';
import { issueAdminSetupToken } from '../security/adminPasscodeService';
import { getActiveEmailProviderAsync } from '../services/emailService';
import {
  GMAIL_BOOTSTRAP_OPERATOR_COOKIE_NAME,
  GOOGLE_CALLBACK_PATH,
  GOOGLE_OAUTH_STATE_COOKIE_NAME,
  GoogleOAuthInitiator,
  completeGoogleOAuthCallback,
  consumeAndValidateGoogleOAuthState,
  createGoogleOAuthAuthorizationRequest,
  getGoogleOAuthConnectionStatus,
  getGoogleOAuthRedirectUri,
  isGmailBootstrapConnectDisabled,
  isGoogleOAuthConfigured,
  refreshStoredGoogleAccessToken,
  requireGoogleOAuthConfigured,
  revokeGoogleOAuthConnection,
} from '../services/googleOAuthService';
import { sendError, sendSuccess } from '../utils/apiResponse';
import { recordAudit } from '../utils/helpers';
import {
  constantTimeEquals,
  hashOpaqueToken,
  isPasscodePepperConfigured,
  normalizeEmail,
  parseCookieHeader,
  SESSION_COOKIE_NAME,
  verifyAccessToken,
} from '../utils/security';
import { bootstrapRequestSchema } from '../utils/validation';

export const emailRouter = Router();

emailRouter.use(authRateLimiter);

function isRequestHttps(req: Request): boolean {
  if (req.secure) return true;
  const proto = req.headers['x-forwarded-proto'];
  if (typeof proto === 'string') {
    return proto.split(',')[0].trim().toLowerCase() === 'https';
  }
  return false;
}

function formatOAuthCookie(
  name: string,
  value: string,
  req: Request,
  options: { path: string; maxAgeSeconds: number },
): string {
  const useCrossSiteSecure = env.isProduction || isRequestHttps(req);
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    `Path=${options.path}`,
    `Max-Age=${options.maxAgeSeconds}`,
    'HttpOnly',
    useCrossSiteSecure ? 'SameSite=None' : 'SameSite=Lax',
  ];
  if (useCrossSiteSecure) {
    // Do NOT set Partitioned on OAuth state/operator cookies so top-level OAuth popups
    // and callbacks share the same unpartitioned cookie jar cleanly.
    parts.push('Secure');
  }
  return parts.join('; ');
}

function setOAuthStateCookie(req: Request, res: Response, nonce: string, ttlMs: number): void {
  res.append(
    'Set-Cookie',
    formatOAuthCookie(GOOGLE_OAUTH_STATE_COOKIE_NAME, nonce, req, {
      path: GOOGLE_CALLBACK_PATH,
      maxAgeSeconds: Math.max(60, Math.floor(ttlMs / 1000)),
    }),
  );
}

function clearOAuthStateCookie(req: Request, res: Response): void {
  res.append(
    'Set-Cookie',
    formatOAuthCookie(GOOGLE_OAUTH_STATE_COOKIE_NAME, '', req, {
      path: GOOGLE_CALLBACK_PATH,
      maxAgeSeconds: 0,
    }),
  );
}

function setBootstrapOperatorCookie(req: Request, res: Response, token: string, ttlMs: number): void {
  res.append(
    'Set-Cookie',
    formatOAuthCookie(GMAIL_BOOTSTRAP_OPERATOR_COOKIE_NAME, token, req, {
      path: '/api/v1/email/google/connect',
      maxAgeSeconds: Math.max(60, Math.floor(ttlMs / 1000)),
    }),
  );
}

function clearBootstrapOperatorCookie(req: Request, res: Response): void {
  res.append(
    'Set-Cookie',
    formatOAuthCookie(GMAIL_BOOTSTRAP_OPERATOR_COOKIE_NAME, '', req, {
      path: '/api/v1/email/google/connect',
      maxAgeSeconds: 0,
    }),
  );
}

function wantsJsonCallbackResponse(req: Request): boolean {
  if (req.query.format === 'json') return true;
  const accept = (req.headers.accept || '').toLowerCase();
  return accept.includes('application/json') && !accept.includes('text/html');
}

function renderGoogleCallbackHtml(success: boolean, message: string, senderEmail?: string): string {
  const payload = success
    ? { type: 'CAMPUSGENIE_GMAIL_OAUTH_SUCCESS', senderEmail: senderEmail ?? null }
    : { type: 'CAMPUSGENIE_GMAIL_OAUTH_ERROR', error: message };
  const safeJson = JSON.stringify(payload).replace(/</g, '\\u003c');
  const escapedHeading = success ? 'Gmail Connected' : 'Gmail Connection Failed';
  const escapedMessage = message
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>CampusGenie — ${escapedHeading}</title>
    <style>
      body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; background: #07090f; color: #f3f6fc; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; padding: 24px; }
      .card { max-width: 440px; width: 100%; background: #0f1420; border: 1px solid rgba(255,255,255,0.16); border-radius: 12px; padding: 24px; text-align: center; }
      h1 { font-size: 18px; margin: 0 0 8px 0; color: ${success ? '#3ad1bc' : '#f87171'}; }
      p { font-size: 13px; color: #cbd5e1; line-height: 1.5; margin: 0 0 16px 0; }
      a { display: inline-block; padding: 9px 16px; border-radius: 8px; background: #ffffff; color: #0b0e15; font-size: 13px; font-weight: 600; text-decoration: none; }
    </style>
  </head>
  <body>
    <div class="card">
      <h1>${escapedHeading}</h1>
      <p>${escapedMessage}</p>
      <a href="/admin-setup">Return to CampusGenie</a>
    </div>
    <script>
      (function () {
        var msg = ${safeJson};
        if (window.opener) {
          try {
            window.opener.postMessage(msg, window.location.origin);
          } catch (e) {}
          window.close();
        }
      })();
    </script>
  </body>
</html>`;
}

async function resolveConnectAuthorization(
  req: AuthenticatedRequest,
  res: Response,
): Promise<{ ok: true; initiatedBy: GoogleOAuthInitiator; actorId: string } | { ok: false }> {
  const repo = getRepository();
  const cookies = parseCookieHeader(req.headers.cookie);
  const authHeader = req.headers.authorization;
  const bearerToken =
    authHeader && authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';

  // 1. Check authenticated JWT session (Bearer JWT or cg_session HttpOnly cookie)
  const jwtCandidate =
    bearerToken && bearerToken.split('.').length === 3
      ? bearerToken
      : cookies[SESSION_COOKIE_NAME] || '';

  if (jwtCandidate) {
    let payload;
    try {
      payload = verifyAccessToken(jwtCandidate);
    } catch {
      sendError(res, 401, 'AUTH_REQUIRED', 'Invalid or expired authentication token.');
      return { ok: false };
    }

    if (await repo.isJtiRevoked(payload.jti)) {
      sendError(res, 401, 'AUTH_REQUIRED', 'Session has been revoked.');
      return { ok: false };
    }

    const user = await repo.findUserById(payload.sub);
    if (!user || user.accountStatus !== 'ACTIVE' || user.tokenVersion !== payload.tv) {
      sendError(res, 401, 'AUTH_REQUIRED', 'Account is inactive or session expired.');
      return { ok: false };
    }

    if (user.role !== 'ADMIN') {
      await recordAudit({
        actorUserId: user.id,
        actorRole: user.role,
        action: 'ACCESS_DENIED',
        targetType: 'SECURITY',
        targetId: null,
        summary: `Denied non-Admin user access to Google OAuth connect endpoint.`,
        requestId: req.requestId,
      });
      sendError(res, 403, 'FORBIDDEN', 'Only Administrators can connect Gmail OAuth.');
      return { ok: false };
    }

    return { ok: true, initiatedBy: 'ADMIN_SESSION', actorId: user.id };
  }

  // 2. Check one-time bootstrap operator authorization token (header or HttpOnly cookie, never URL query)
  const headerOperatorToken =
    typeof req.headers['x-gmail-bootstrap-token'] === 'string'
      ? req.headers['x-gmail-bootstrap-token'].trim()
      : '';
  const bearerOperatorToken =
    bearerToken && bearerToken.split('.').length !== 3 ? bearerToken : '';
  const cookieOperatorToken = cookies[GMAIL_BOOTSTRAP_OPERATOR_COOKIE_NAME] || '';
  const operatorToken = headerOperatorToken || bearerOperatorToken || cookieOperatorToken;

  if (!operatorToken) {
    sendError(res, 401, 'AUTH_REQUIRED', 'Administrator session or one-time bootstrap authorization is required.');
    return { ok: false };
  }

  // Always check whether bootstrap Gmail setup route has been permanently disabled
  if (await isGmailBootstrapConnectDisabled()) {
    clearBootstrapOperatorCookie(req, res);
    sendError(
      res,
      403,
      'FORBIDDEN',
      'One-time Gmail bootstrap setup route is permanently disabled. Sign in as Admin to manage Gmail delivery.',
    );
    return { ok: false };
  }

  if (
    !env.adminSecurity.bootstrapSecretConfigured ||
    !env.adminSecurity.initialAdminEmailConfigured ||
    !isPasscodePepperConfigured()
  ) {
    sendError(
      res,
      503,
      'SERVER_ERROR',
      'Initial Admin bootstrap security prerequisites are not configured on the server.',
    );
    return { ok: false };
  }

  const tokenHash = hashOpaqueToken(operatorToken);
  const existingToken = await repo.findAdminSetupTokenByHash(tokenHash);
  if (
    !existingToken ||
    existingToken.purpose !== 'GMAIL_BOOTSTRAP_CONNECT' ||
    existingToken.email !== env.adminSecurity.initialAdminEmail ||
    existingToken.usedAt !== null ||
    new Date(existingToken.expiresAt).getTime() <= Date.now()
  ) {
    clearBootstrapOperatorCookie(req, res);
    sendError(res, 401, 'AUTH_REQUIRED', 'Invalid or expired one-time Gmail bootstrap authorization token.');
    return { ok: false };
  }

  const consumed = await repo.consumeAdminSetupToken(
    tokenHash,
    new Date().toISOString(),
    'GMAIL_BOOTSTRAP_CONNECT',
  );
  clearBootstrapOperatorCookie(req, res);
  if (!consumed) {
    sendError(res, 401, 'AUTH_REQUIRED', 'One-time Gmail bootstrap authorization token has already been used.');
    return { ok: false };
  }

  return {
    ok: true,
    initiatedBy: 'BOOTSTRAP_OPERATOR',
    actorId: consumed.invitedBy ?? 'BOOTSTRAP_OPERATOR',
  };
}

/**
 * One-time bootstrap operator authorization for connecting Gmail before an Admin exists.
 * Requires configured ADMIN_BOOTSTRAP_SECRET + INITIAL_ADMIN_EMAIL + PASSCODE_PEPPER.
 * Permanently disabled once Gmail connects or once an Admin exists / bootstrap is sealed.
 */
emailRouter.post(
  '/google/bootstrap-authorize',
  sensitiveActionLimiter,
  async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      if (await isGmailBootstrapConnectDisabled()) {
        sendError(
          res,
          403,
          'FORBIDDEN',
          'One-time Gmail bootstrap setup route is permanently disabled. Sign in as Admin to manage Gmail integration.',
        );
        return;
      }

      if (
        !env.adminSecurity.bootstrapSecretConfigured ||
        !env.adminSecurity.initialAdminEmailConfigured ||
        !isPasscodePepperConfigured()
      ) {
        sendError(
          res,
          503,
          'SERVER_ERROR',
          'Initial Admin bootstrap is not configured on the server. Set ADMIN_BOOTSTRAP_SECRET, INITIAL_ADMIN_EMAIL, and PASSCODE_PEPPER.',
        );
        return;
      }

      requireGoogleOAuthConfigured();

      const parsed = bootstrapRequestSchema.parse(req.body);
      const email = normalizeEmail(parsed.email);
      const secretOk = constantTimeEquals(parsed.bootstrapSecret, env.adminSecurity.bootstrapSecret);
      const emailOk = constantTimeEquals(email, env.adminSecurity.initialAdminEmail);

      if (!secretOk || !emailOk) {
        const failureReason =
          !secretOk && !emailOk
            ? 'secret_and_email_mismatch'
            : !secretOk
              ? 'secret_mismatch'
              : 'email_mismatch';
        const errorMessage =
          !secretOk && !emailOk
            ? 'Bootstrap authorization failed: both the Admin email and server bootstrap key (ADMIN_BOOTSTRAP_SECRET) do not match server configuration.'
            : !secretOk
              ? 'Bootstrap authorization failed: the server bootstrap key (ADMIN_BOOTSTRAP_SECRET) is incorrect.'
              : 'Bootstrap authorization failed: the entered email does not match the server-configured INITIAL_ADMIN_EMAIL. Note that the Gmail sender email and authorized Admin email are different.';
        await recordAudit({
          actorUserId: 'anonymous',
          actorRole: 'SYSTEM',
          action: 'GMAIL_BOOTSTRAP_CONNECT_DENIED',
          targetType: 'SECURITY',
          targetId: null,
          summary: `Bootstrap Gmail operator authorization rejected (${failureReason}).`,
          requestId: req.requestId,
        });
        sendError(res, 403, 'FORBIDDEN', errorMessage);
        return;
      }

      const repo = getRepository();
      const ttlMs = 15 * 60 * 1000;
      const { rawToken, expiresAt } = await issueAdminSetupToken(repo, {
        purpose: 'GMAIL_BOOTSTRAP_CONNECT',
        email,
        userId: null,
        invitedBy: 'BOOTSTRAP_HTTP_OPERATOR',
        preVerified: true,
        ttlMs,
      });

      setBootstrapOperatorCookie(req, res, rawToken, ttlMs);

      await recordAudit({
        actorUserId: 'system',
        actorRole: 'SYSTEM',
        action: 'GMAIL_BOOTSTRAP_OPERATOR_AUTHORIZED',
        targetType: 'SECURITY',
        targetId: null,
        summary: 'Issued single-use bootstrap operator grant for Gmail OAuth connection.',
        requestId: req.requestId,
      });

      res.setHeader('Cache-Control', 'no-store');
      sendSuccess(
        res,
        {
          authorized: true,
          operatorToken: rawToken,
          expiresAt,
          connectPath: '/api/v1/email/google/connect',
        },
        'One-time Gmail bootstrap connection authorized.',
      );
    } catch (err) {
      next(err);
    }
  },
);

/**
 * Initiates the server-side Google OAuth 2.0 Web Application flow for Gmail send access.
 * Protected: requires authenticated ADMIN session or valid one-time bootstrap operator token.
 */
emailRouter.get(
  '/google/connect',
  sensitiveActionLimiter,
  async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      requireGoogleOAuthConfigured();

      const authResult = await resolveConnectAuthorization(req, res);
      if (!authResult.ok) return;

      const authReq = createGoogleOAuthAuthorizationRequest({
        initiatedBy: authResult.initiatedBy,
        actorId: authResult.actorId,
      });

      setOAuthStateCookie(req, res, authReq.nonce, authReq.ttlMs);
      res.setHeader('Cache-Control', 'no-store');

      await recordAudit({
        actorUserId: authResult.actorId,
        actorRole: authResult.initiatedBy === 'ADMIN_SESSION' ? 'ADMIN' : 'SYSTEM',
        action: 'GOOGLE_GMAIL_OAUTH_INITIATED',
        targetType: 'SECURITY',
        targetId: null,
        summary: `Initiated Google Gmail OAuth connection via ${authResult.initiatedBy}.`,
        requestId: req.requestId,
      });

      if (req.query.mode === 'json') {
        sendSuccess(
          res,
          {
            authorizationUrl: authReq.authorizationUrl,
            redirectUri: authReq.redirectUri,
          },
          'Google OAuth authorization URL created.',
        );
        return;
      }

      res.redirect(302, authReq.authorizationUrl);
    } catch (err) {
      next(err);
    }
  },
);

/**
 * Handles the Google OAuth 2.0 Web Application callback strictly validated against APP_URL.
 */
emailRouter.get(
  ['/google/callback', '/google/callback/'],
  sensitiveActionLimiter,
  async (req: AuthenticatedRequest, res: Response) => {
    const cookies = parseCookieHeader(req.headers.cookie);
    const nonceCookie = cookies[GOOGLE_OAUTH_STATE_COOKIE_NAME];
    clearOAuthStateCookie(req, res);
    res.setHeader('Cache-Control', 'no-store');

    const jsonMode = wantsJsonCallbackResponse(req);
    const sendCallbackFailure = (status: number, code: 'VALIDATION_ERROR' | 'FORBIDDEN' | 'SERVER_ERROR', msg: string) => {
      if (jsonMode) {
        sendError(res, status, code, msg);
        return;
      }
      // Avoid 502/503/504 in callback HTML responses
      const safeHtmlStatus = status >= 500 ? 500 : status;
      res.status(safeHtmlStatus).type('html').send(renderGoogleCallbackHtml(false, msg));
    };

    try {
      // Ensure APP_URL is configured (never derive redirect URI from Host headers)
      getGoogleOAuthRedirectUri();
      requireGoogleOAuthConfigured();
    } catch {
      sendCallbackFailure(500, 'SERVER_ERROR', 'Google OAuth callback configuration is incomplete on the server.');
      return;
    }

    if (req.query.error !== undefined) {
      // Still consume matching state if present so replay fails cleanly
      consumeAndValidateGoogleOAuthState({
        incomingState: req.query.state,
        nonceCookie,
        callbackPath: req.baseUrl + req.path,
      });
      sendCallbackFailure(400, 'VALIDATION_ERROR', 'Google OAuth authorization was denied or cancelled.');
      return;
    }

    if (typeof req.query.code !== 'string' || typeof req.query.state !== 'string') {
      consumeAndValidateGoogleOAuthState({
        incomingState: req.query.state,
        nonceCookie,
        callbackPath: req.baseUrl + req.path,
      });
      sendCallbackFailure(400, 'VALIDATION_ERROR', 'Missing authorization code or state parameter.');
      return;
    }

    const validatedState = consumeAndValidateGoogleOAuthState({
      incomingState: req.query.state,
      nonceCookie,
      callbackPath: req.baseUrl + req.path,
    });

    if (!validatedState) {
      await recordAudit({
        actorUserId: 'anonymous',
        actorRole: 'SYSTEM',
        action: 'GOOGLE_GMAIL_OAUTH_CALLBACK_REJECTED',
        targetType: 'SECURITY',
        targetId: null,
        summary: 'Rejected Google OAuth callback due to invalid, expired, or missing state/CSRF cookie.',
        requestId: req.requestId,
      });
      sendCallbackFailure(400, 'VALIDATION_ERROR', 'Invalid, expired, or mismatched OAuth state.');
      return;
    }

    try {
      const connected = await completeGoogleOAuthCallback({
        code: req.query.code,
        validatedState,
      });

      await recordAudit({
        actorUserId: validatedState.actorId,
        actorRole: validatedState.initiatedBy === 'ADMIN_SESSION' ? 'ADMIN' : 'SYSTEM',
        action: 'GOOGLE_GMAIL_OAUTH_CONNECTED',
        targetType: 'SECURITY',
        targetId: 'gmail-primary',
        summary: `Connected Gmail API OAuth delivery via ${validatedState.initiatedBy}.`,
        requestId: req.requestId,
      });

      if (jsonMode) {
        sendSuccess(res, connected, 'Google Gmail OAuth connected successfully.');
        return;
      }

      res
        .status(200)
        .type('html')
        .send(
          renderGoogleCallbackHtml(
            true,
            `Gmail delivery authorized for ${connected.senderEmail}. You can return to CampusGenie.`,
            connected.senderEmail,
          ),
        );
    } catch (err) {
      const status =
        typeof (err as { statusCode?: unknown })?.statusCode === 'number'
          ? (err as { statusCode: number }).statusCode
          : 500;
      const msg =
        err instanceof Error && err.message
          ? err.message
          : 'Failed to complete Google Gmail OAuth connection.';
      sendCallbackFailure(
        status >= 500 ? 500 : status,
        status === 403 ? 'FORBIDDEN' : status >= 500 ? 'SERVER_ERROR' : 'VALIDATION_ERROR',
        msg,
      );
    }
  },
);

/**
 * Authenticated Admin inspection of Gmail OAuth connection status (no tokens or secrets exposed).
 */
emailRouter.get(
  '/google/status',
  requireAuth,
  requireRole('ADMIN'),
  async (_req: AuthenticatedRequest, res: Response, next) => {
    try {
      const [status, activeEmailProvider] = await Promise.all([
        getGoogleOAuthConnectionStatus(),
        getActiveEmailProviderAsync(),
      ]);
      sendSuccess(
        res,
        {
          ...status,
          activeEmailProvider,
          oauthConfigured: isGoogleOAuthConfigured(),
        },
        'Google Gmail OAuth status retrieved',
      );
    } catch (err) {
      next(err);
    }
  },
);

/**
 * Authenticated Admin endpoint to manually refresh the stored Gmail OAuth access token.
 * Never returns plaintext access or refresh tokens.
 */
emailRouter.post(
  '/google/refresh',
  requireAuth,
  requireRole('ADMIN'),
  sensitiveActionLimiter,
  async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      const refreshed = await refreshStoredGoogleAccessToken();
      await recordAudit({
        actorUserId: req.user!.id,
        actorRole: 'ADMIN',
        action: 'GOOGLE_GMAIL_OAUTH_REFRESHED',
        targetType: 'SECURITY',
        targetId: 'gmail-primary',
        summary: 'Refreshed Gmail OAuth access token using encrypted stored refresh token.',
        requestId: req.requestId,
      });
      sendSuccess(
        res,
        {
          refreshed: true,
          expiresAt: refreshed.expiresAt,
          lastRefreshedAt: refreshed.lastRefreshedAt,
        },
        'Gmail OAuth access token refreshed.',
      );
    } catch (err) {
      next(err);
    }
  },
);

/**
 * Authenticated Admin endpoint to revoke Google Gmail OAuth access and wipe encrypted tokens.
 */
emailRouter.post(
  '/google/revoke',
  requireAuth,
  requireRole('ADMIN'),
  sensitiveActionLimiter,
  async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      const result = await revokeGoogleOAuthConnection();
      await recordAudit({
        actorUserId: req.user!.id,
        actorRole: 'ADMIN',
        action: 'GOOGLE_GMAIL_OAUTH_REVOKED',
        targetType: 'SECURITY',
        targetId: 'gmail-primary',
        summary: 'Revoked Gmail OAuth connection and wiped stored encrypted tokens.',
        requestId: req.requestId,
      });
      sendSuccess(res, result, 'Gmail OAuth connection revoked.');
    } catch (err) {
      next(err);
    }
  },
);
