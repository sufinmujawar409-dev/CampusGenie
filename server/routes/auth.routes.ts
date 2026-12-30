import crypto from 'crypto';
import { Router, Response } from 'express';
import { env } from '../config/env';
import { AuthenticatedRequest, requireAuth } from '../middleware/auth';
import { authRateLimiter, sensitiveActionLimiter } from '../middleware/rateLimit';
import { getRepository } from '../repositories';
import { DuplicateResourceError } from '../repositories/interfaces';
import {
  generateUniqueAdminPasscode,
  issueAdminSetupToken,
} from '../security/adminPasscodeService';
import { COLLEGE_ID, UserEntity } from '../types/domain';
import {
  EmailDeliveryError,
  emailService,
  getActiveEmailProviderAsync,
  isEmailDeliveryConfiguredAsync,
} from '../services/emailService';
import {
  hasActiveGmailOAuthConnection,
  isGmailBootstrapConnectDisabled,
  isGoogleOAuthConfigured,
} from '../services/googleOAuthService';
import { sendError, sendSuccess } from '../utils/apiResponse';
import { recordAudit } from '../utils/helpers';
import {
  clearSessionCookie,
  constantTimeEquals,
  generateOpaqueToken,
  hashOpaqueToken,
  hashPassword,
  isPasscodePepperConfigured,
  isValidAdminPasscodeFormat,
  normalizeEmail,
  requirePasscodePepper,
  setSessionCookie,
  signAccessToken,
  toPublicUser,
  verifyAdminPasscode,
  verifyPassword,
} from '../utils/security';
import {
  adminAcceptInviteSchema,
  adminCompletePasscodeResetSchema,
  bootstrapAdminSchema,
  bootstrapRequestSchema,
  bootstrapVerifyEmailSchema,
  forgotPasswordSchema,
  loginSchema,
  registerSchema,
  resendStudentEmailOtpSchema,
  resetPasswordSchema,
  verifyStudentEmailOtpSchema,
} from '../utils/validation';

export const authRouter = Router();

authRouter.use(authRateLimiter);

function maskEmailHint(rawEmail: string): string | null {
  const email = rawEmail.trim().toLowerCase();
  const atIdx = email.indexOf('@');
  if (atIdx <= 0 || atIdx === email.length - 1) return null;
  const local = email.slice(0, atIdx);
  const domain = email.slice(atIdx + 1);
  if (local.length <= 2) {
    return `${local[0]}***@${domain}`;
  }
  if (local.length <= 5) {
    return `${local.slice(0, 2)}***@${domain}`;
  }
  return `${local.slice(0, 2)}***${local.slice(-2)}@${domain}`;
}

function formatBootstrapAuthFailure(secretOk: boolean, emailOk: boolean): {
  reason: string;
  message: string;
} {
  if (!secretOk && !emailOk) {
    return {
      reason: 'secret_and_email_mismatch',
      message:
        'Bootstrap authorization failed: both the Admin email and server bootstrap key (ADMIN_BOOTSTRAP_SECRET) do not match server configuration.',
    };
  }
  if (!secretOk) {
    return {
      reason: 'secret_mismatch',
      message:
        'Bootstrap authorization failed: the server bootstrap key (ADMIN_BOOTSTRAP_SECRET) is incorrect.',
    };
  }
  return {
    reason: 'email_mismatch',
    message:
      'Bootstrap authorization failed: the entered email does not match the server-configured INITIAL_ADMIN_EMAIL. Note that the Gmail sender email and authorized Admin email are different.',
  };
}

async function getBootstrapState() {
  const repo = getRepository();
  const [
    adminCount,
    lockHeld,
    permanentlyDisabled,
    emailDeliveryConfigured,
    activeEmailProvider,
    gmailOAuthConnected,
    gmailBootstrapDisabled,
  ] = await Promise.all([
    repo.countAdmins(),
    repo.hasAdminBootstrapLock(),
    repo.isAdminBootstrapPermanentlyDisabled(),
    isEmailDeliveryConfiguredAsync(),
    getActiveEmailProviderAsync(),
    hasActiveGmailOAuthConnection(),
    isGmailBootstrapConnectDisabled(),
  ]);
  const adminExists = adminCount > 0 || lockHeld || permanentlyDisabled;
  const passcodePepperConfigured = isPasscodePepperConfigured();
  const configured =
    env.adminSecurity.bootstrapSecretConfigured &&
    env.adminSecurity.initialAdminEmailConfigured &&
    passcodePepperConfigured;
  const allowed = configured && !adminExists && !permanentlyDisabled;
  return {
    allowed,
    configured,
    emailConfigured: env.adminSecurity.initialAdminEmailConfigured,
    bootstrapSecretConfigured: env.adminSecurity.bootstrapSecretConfigured,
    passcodePepperConfigured,
    authorizedAdminEmailHint: allowed ? maskEmailHint(env.adminSecurity.initialAdminEmail) : null,
    gmailSenderEmailHint: allowed ? maskEmailHint(env.googleOAuth.senderEmail) : null,
    emailDeliveryConfigured,
    emailVerificationReady: allowed && emailDeliveryConfigured,
    emailDeliveryProvider: activeEmailProvider,
    gmailOAuthConfigured: isGoogleOAuthConfigured(),
    gmailOAuthConnected,
    gmailBootstrapDisabled,
    adminExists,
    permanentlyDisabled: permanentlyDisabled || adminCount > 0,
  };
}

// Public status endpoint — never reveals INITIAL_ADMIN_EMAIL or ADMIN_BOOTSTRAP_SECRET.
authRouter.get('/bootstrap-status', async (_req, res: Response, next) => {
  try {
    const state = await getBootstrapState();
    sendSuccess(res, state, 'Bootstrap status retrieved');
  } catch (err) {
    next(err);
  }
});

// Step 1 of one-time bootstrap: verify server-configured bootstrap secret + authorized email,
// and issue a hashed single-use email-verification token. Never returns the raw token over HTTP.
authRouter.post(
  '/bootstrap/request',
  sensitiveActionLimiter,
  async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      const state = await getBootstrapState();
      if (state.permanentlyDisabled || state.adminExists) {
        sendError(res, 403, 'FORBIDDEN', 'Initial Admin bootstrap has been permanently disabled.');
        return;
      }
      if (!state.configured) {
        sendError(
          res,
          503,
          'SERVER_ERROR',
          'Initial Admin bootstrap is not configured on the server. Set ADMIN_BOOTSTRAP_SECRET, INITIAL_ADMIN_EMAIL, and PASSCODE_PEPPER (minimum 32 characters, separate from JWT_SECRET).',
        );
        return;
      }

      const parsed = bootstrapRequestSchema.parse(req.body);
      const email = normalizeEmail(parsed.email);

      const secretOk = constantTimeEquals(parsed.bootstrapSecret, env.adminSecurity.bootstrapSecret);
      const emailOk = constantTimeEquals(email, env.adminSecurity.initialAdminEmail);

      if (!secretOk || !emailOk) {
        const failure = formatBootstrapAuthFailure(secretOk, emailOk);
        await recordAudit({
          actorUserId: 'anonymous',
          actorRole: 'SYSTEM',
          action: 'ADMIN_BOOTSTRAP_DENIED',
          targetType: 'SECURITY',
          targetId: null,
          summary: `Initial Admin bootstrap verification request rejected (${failure.reason}).`,
          requestId: req.requestId,
        });
        sendError(res, 403, 'FORBIDDEN', failure.message);
        return;
      }

      if (!(await emailService.isConfiguredAsync())) {
        await recordAudit({
          actorUserId: 'system',
          actorRole: 'SYSTEM',
          action: 'ADMIN_BOOTSTRAP_EMAIL_BLOCKED',
          targetType: 'SECURITY',
          targetId: null,
          summary: 'Bootstrap email verification requested but no email delivery provider is configured/connected.',
          requestId: req.requestId,
        });
        sendError(
          res,
          503,
          'SERVER_ERROR',
          'Email delivery is not configured. Connect Google Gmail OAuth or configure SMTP on the server.',
        );
        return;
      }

      const appBaseUrl = env.appUrl || (!env.isProduction ? `http://localhost:${env.port}` : '');
      if (!appBaseUrl) {
        await recordAudit({
          actorUserId: 'system',
          actorRole: 'SYSTEM',
          action: 'ADMIN_BOOTSTRAP_EMAIL_BLOCKED',
          targetType: 'SECURITY',
          targetId: null,
          summary: 'Bootstrap email verification blocked because APP_URL is not configured.',
          requestId: req.requestId,
        });
        sendError(
          res,
          503,
          'SERVER_ERROR',
          'APP_URL must be configured on the server before sending verification links.',
        );
        return;
      }

      const repo = getRepository();
      const { rawToken, tokenHash, expiresAt } = await issueAdminSetupToken(repo, {
        purpose: 'INITIAL_BOOTSTRAP',
        email,
        userId: null,
        invitedBy: 'SYSTEM_BOOTSTRAP',
        preVerified: false,
      });

      const verificationUrl = `${appBaseUrl}/admin-setup?mode=bootstrap&verifyToken=${encodeURIComponent(rawToken)}`;

      const sendResult = await (async () => {
        try {
          return await emailService.sendAdminBootstrapVerificationEmail({
            to: email,
            verificationUrl,
            expiresAt,
          });
        } catch (err) {
          // Fail closed: immediately invalidate undelivered token so it can never be reused.
          await repo
            .consumeAdminSetupToken(tokenHash, new Date().toISOString(), 'INITIAL_BOOTSTRAP')
            .catch(() => undefined);
          await recordAudit({
            actorUserId: 'system',
            actorRole: 'SYSTEM',
            action: 'ADMIN_BOOTSTRAP_EMAIL_FAILED',
            targetType: 'SECURITY',
            targetId: null,
            summary: 'Failed to send initial Admin bootstrap verification email; token invalidated.',
            requestId: req.requestId,
          });
          if (err instanceof EmailDeliveryError) {
            sendError(res, err.statusCode, 'SERVER_ERROR', err.message);
            return null;
          }
          sendError(
            res,
            502,
            'SERVER_ERROR',
            'Failed to deliver verification email. Check email delivery configuration and try again.',
          );
          return null;
        }
      })();
      if (!sendResult) {
        return;
      }

      await recordAudit({
        actorUserId: 'system',
        actorRole: 'SYSTEM',
        action: 'ADMIN_BOOTSTRAP_VERIFICATION_ISSUED',
        targetType: 'SECURITY',
        targetId: null,
        summary: `Single-use initial Admin email-verification link emailed via ${sendResult.provider ?? 'email'}.`,
        requestId: req.requestId,
      });

      sendSuccess(
        res,
        {
          verificationRequested: true,
          emailDeliveryConfigured: true,
          expiresAt,
        },
        'Verification link sent to the authorized initial Admin email.',
      );
    } catch (err) {
      next(err);
    }
  },
);

// Step 2: confirm ownership of the authorized initial Admin email using the single-use token.
authRouter.post(
  '/bootstrap/verify-email',
  sensitiveActionLimiter,
  async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      const state = await getBootstrapState();
      if (state.permanentlyDisabled || state.adminExists) {
        sendError(res, 403, 'FORBIDDEN', 'Initial Admin bootstrap has been permanently disabled.');
        return;
      }
      const parsed = bootstrapVerifyEmailSchema.parse(req.body);
      const tokenHash = hashOpaqueToken(parsed.verificationToken);
      const repo = getRepository();
      const existing = await repo.findAdminSetupTokenByHash(tokenHash);
      if (!existing || existing.purpose !== 'INITIAL_BOOTSTRAP') {
        sendError(
          res,
          400,
          'RESET_TOKEN_INVALID',
          'Verification token is invalid or not recognized. Request a fresh verification email using your authorized Admin email and bootstrap key.',
        );
        return;
      }
      if (existing.usedAt !== null) {
        sendError(
          res,
          400,
          'RESET_TOKEN_INVALID',
          'This verification link has already been used or superseded. Request a fresh verification email to continue.',
        );
        return;
      }
      if (new Date(existing.expiresAt).getTime() <= Date.now()) {
        sendError(
          res,
          400,
          'RESET_TOKEN_INVALID',
          'This verification link has expired. Request a fresh verification email to receive a new link.',
        );
        return;
      }

      const verifiedAt = existing.verifiedAt ?? new Date().toISOString();
      const updated = existing.verifiedAt
        ? existing
        : await repo.markAdminSetupTokenVerified(tokenHash, verifiedAt);
      if (!updated || updated.usedAt !== null || new Date(updated.expiresAt).getTime() <= Date.now()) {
        sendError(
          res,
          400,
          'RESET_TOKEN_INVALID',
          'Verification token is expired or no longer usable. Request a fresh verification email.',
        );
        return;
      }

      await recordAudit({
        actorUserId: 'system',
        actorRole: 'SYSTEM',
        action: 'ADMIN_BOOTSTRAP_EMAIL_VERIFIED',
        targetType: 'SECURITY',
        targetId: null,
        summary: 'Initial Admin email address ownership verified.',
        requestId: req.requestId,
      });

      sendSuccess(
        res,
        {
          emailVerified: true,
          verifiedAt: updated.verifiedAt ?? verifiedAt,
          expiresAt: updated.expiresAt,
          verifiedEmailHint: maskEmailHint(updated.email),
        },
        'Email verified. Complete Admin setup.',
      );
    } catch (err) {
      next(err);
    }
  },
);

// Step 3: atomic one-time initial Admin creation. Permanently disables bootstrap afterward.
// Generates a unique 10-digit CSPRNG numeric passcode, stores ONLY salted hash + HMAC fingerprint,
// and reveals the passcode ONCE in the response.
async function handleBootstrapComplete(
  req: AuthenticatedRequest,
  res: Response,
  next: (err?: unknown) => void,
) {
  try {
    const repo = getRepository();
    const state = await getBootstrapState();
    if (state.permanentlyDisabled || state.adminExists) {
      sendError(res, 403, 'FORBIDDEN', 'Initial Admin bootstrap has been permanently disabled.');
      return;
    }
    if (!state.configured) {
      sendError(
        res,
        503,
        'SERVER_ERROR',
        'Initial Admin bootstrap is not configured on the server. Set ADMIN_BOOTSTRAP_SECRET, INITIAL_ADMIN_EMAIL, and PASSCODE_PEPPER (minimum 32 characters, separate from JWT_SECRET).',
      );
      return;
    }

    const parsed = bootstrapAdminSchema.parse(req.body);
    const email = normalizeEmail(parsed.email);

    const secretOk = constantTimeEquals(parsed.bootstrapSecret, env.adminSecurity.bootstrapSecret);
    const emailOk = constantTimeEquals(email, env.adminSecurity.initialAdminEmail);
    if (!secretOk || !emailOk) {
      const failure = formatBootstrapAuthFailure(secretOk, emailOk);
      await recordAudit({
        actorUserId: 'anonymous',
        actorRole: 'SYSTEM',
        action: 'ADMIN_BOOTSTRAP_DENIED',
        targetType: 'SECURITY',
        targetId: null,
        summary: `Initial Admin bootstrap completion rejected (${failure.reason}).`,
        requestId: req.requestId,
      });
      sendError(res, 403, 'FORBIDDEN', failure.message);
      return;
    }

    const tokenHash = hashOpaqueToken(parsed.verificationToken);
    const tokenRecord = await repo.findAdminSetupTokenByHash(tokenHash);
    if (!tokenRecord || tokenRecord.purpose !== 'INITIAL_BOOTSTRAP' || tokenRecord.email !== email) {
      sendError(
        res,
        400,
        'RESET_TOKEN_INVALID',
        'A verified, unexpired initial Admin email-verification token is required. Request a fresh verification email and open the link sent to your authorized Admin email.',
      );
      return;
    }
    if (tokenRecord.usedAt !== null) {
      sendError(
        res,
        400,
        'RESET_TOKEN_INVALID',
        'This verification token has already been used or invalidated. Request a fresh verification email.',
      );
      return;
    }
    if (new Date(tokenRecord.expiresAt).getTime() <= Date.now()) {
      sendError(
        res,
        400,
        'RESET_TOKEN_INVALID',
        'This verification token has expired. Request a fresh verification email.',
      );
      return;
    }
    if (!tokenRecord.verifiedAt) {
      sendError(
        res,
        400,
        'RESET_TOKEN_INVALID',
        'Email ownership has not been verified yet. Open the verification link sent to your authorized Admin email before submitting setup.',
      );
      return;
    }

    const userId = `usr-${crypto.randomUUID()}`;
    const lockAcquired = await repo.claimAdminBootstrapLock(userId);
    if (!lockAcquired) {
      sendError(res, 403, 'FORBIDDEN', 'Initial Admin bootstrap has already been claimed.');
      return;
    }

    const now = new Date().toISOString();
    const consumed = await repo.consumeAdminSetupToken(tokenHash, now, 'INITIAL_BOOTSTRAP');
    if (!consumed) {
      await repo.releaseAdminBootstrapLock(userId);
      sendError(res, 400, 'RESET_TOKEN_INVALID', 'Verification token has already been used.');
      return;
    }

    let passcodeBundle;
    let user: UserEntity;
    try {
      passcodeBundle = await generateUniqueAdminPasscode(repo);
      user = {
        id: userId,
        collegeId: COLLEGE_ID,
        name: parsed.name,
        email,
        passwordHash: await hashPassword(parsed.password),
        role: 'ADMIN',
        accountStatus: 'ACTIVE',
        tokenVersion: 1,
        createdAt: now,
        updatedAt: now,
        lastLoginAt: now,
        emailVerifiedAt: tokenRecord.verifiedAt,
        adminPasscodeHash: passcodeBundle.passcodeHash,
        adminPasscodeFingerprint: passcodeBundle.passcodeFingerprint,
        adminPasscodeSetAt: now,
        adminPasscodeRevealedAt: now,
        adminFailedAttempts: 0,
        adminLockedUntil: null,
      };
      await repo.createUser(user);
      await repo.permanentlySealAdminBootstrap(userId, now);
    } catch (err) {
      await repo.releaseAdminBootstrapLock(userId);
      if (err instanceof DuplicateResourceError) {
        sendError(res, 400, 'VALIDATION_ERROR', 'Unable to initialize Admin with this email.');
        return;
      }
      throw err;
    }

    const { token } = signAccessToken(user);
    setSessionCookie(req, res, token);

    await recordAudit({
      actorUserId: user.id,
      actorRole: 'ADMIN',
      action: 'ADMIN_BOOTSTRAP_COMPLETED',
      targetType: 'SECURITY',
      targetId: user.id,
      summary: 'Initial Admin account created, passcode issued once, and bootstrap permanently disabled.',
      requestId: req.requestId,
    });

    sendSuccess(
      res,
      {
        user: toPublicUser(user),
        token,
        initialPasscode: passcodeBundle.passcode,
        revealOnce: true,
      },
      'Initial Admin account created. Save your 10-digit passcode immediately; it will not be shown again.',
      201,
    );
  } catch (err) {
    next(err);
  }
}

authRouter.post('/bootstrap/complete', sensitiveActionLimiter, handleBootstrapComplete);
authRouter.post('/bootstrap-admin', sensitiveActionLimiter, handleBootstrapComplete);

// Public signup always assigns STUDENT role; Zod .strict() rejects injected role fields.
authRouter.post('/register', sensitiveActionLimiter, async (req: AuthenticatedRequest, res: Response, next) => {
  try {
    const parsed = registerSchema.parse(req.body);
    const email = normalizeEmail(parsed.email);
    const collegeStudentId = parsed.collegeStudentId.trim();
    const repo = getRepository();
    const roster = await repo.findStudentRosterRecord(collegeStudentId);
    if (!roster || !roster.isEligible) {
      sendError(res, 400, 'VALIDATION_ERROR', 'This exact Registration Number was not found in the Admin-approved student roster, or the record is inactive.');
      return;
    }
    const course = await repo.findAcademicCourseById(roster.courseId);
    if (!course || course.status !== 'ACTIVE') {
      sendError(res, 400, 'VALIDATION_ERROR', 'The course assigned to this roster record is not currently active.');
      return;
    }
    const existingUsers = await repo.listUsers();
    if (await repo.findUserByEmail(email) || existingUsers.some((candidate) =>
      candidate.role === 'STUDENT' &&
      candidate.collegeStudentId?.trim().toLowerCase() === collegeStudentId.toLowerCase(),
    )) {
      sendError(res, 400, 'VALIDATION_ERROR', 'Unable to register with this email address.');
      return;
    }
    const now = new Date().toISOString();
    const user: UserEntity = {
      id: `usr-${crypto.randomUUID()}`, collegeId: COLLEGE_ID, name: roster.fullName, email,
      passwordHash: await hashPassword(parsed.password), role: 'STUDENT', accountStatus: 'DEACTIVATED',
      tokenVersion: 1, createdAt: now, updatedAt: now, lastLoginAt: null,
      collegeStudentId, registeredCourseId: roster.courseId,
      registeredSemesterId: roster.semesterId ?? null,
      registeredAcademicYear: roster.academicYear ?? null,
      emailVerifiedAt: null,
    };
    const otp = String(crypto.randomInt(100000, 1000000));
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();
    const tokenHash = crypto.createHmac('sha256', env.jwtSecret).update(`student-email-otp:${email}:${otp}`).digest('hex');

    // Persist the verification token before the inactive account. If token storage fails,
    // no unusable student account is left behind. If account creation fails, invalidate
    // the token so it cannot shadow a later registration attempt.
    await repo.saveAdminSetupToken({
      tokenHash, purpose: 'STUDENT_EMAIL_VERIFY',
      email, userId: user.id, invitedBy: null, createdAt: now, expiresAt, verifiedAt: null, usedAt: null,
      failedAttempts: 0, resendCount: 0, lastSentAt: now,
    });
    try {
      await repo.createUser(user);
    } catch (createError) {
      await repo.consumeAdminSetupToken(tokenHash, new Date().toISOString(), 'STUDENT_EMAIL_VERIFY').catch(() => null);
      throw createError;
    }

    try {
      await emailService.sendStudentEmailOtp({ to: email, otp, expiresAt });
    } catch (deliveryError) {
      await recordAudit({
        actorUserId: user.id, actorRole: 'STUDENT', action: 'STUDENT_REGISTRATION_EMAIL_FAILED',
        targetType: 'USER', targetId: user.id,
        summary: 'Student registration email delivery failed; account remains inactive and can request a replacement OTP after the cooldown.',
        requestId: req.requestId,
      });
      if (deliveryError instanceof EmailDeliveryError) {
        sendError(res, deliveryError.statusCode, 'SERVER_ERROR', 'Your account is saved but not activated. Email delivery failed; request a new verification code after 60 seconds.');
      } else {
        sendError(res, 502, 'SERVER_ERROR', 'Your account is saved but not activated. Email delivery failed; request a new verification code after 60 seconds.');
      }
      return;
    }
    await recordAudit({
      actorUserId: user.id, actorRole: 'STUDENT', action: 'STUDENT_REGISTRATION_PENDING_EMAIL_VERIFICATION',
      targetType: 'USER', targetId: user.id, summary: 'Roster-matched student registration awaiting email OTP verification.',
      requestId: req.requestId,
    });
    sendSuccess(res, { verificationRequired: true, emailHint: maskEmailHint(email) }, 'Verification code sent to your email.', 202);
  } catch (err) {
    if (err instanceof DuplicateResourceError) {
      sendError(res, 400, 'VALIDATION_ERROR', 'Unable to register with these details.');
      return;
    }
    next(err);
  }
});


authRouter.post('/resend-student-email-otp', sensitiveActionLimiter, async (req: AuthenticatedRequest, res: Response, next) => {
  try {
    const parsed = resendStudentEmailOtpSchema.parse(req.body);
    const email = normalizeEmail(parsed.email);
    const repo = getRepository();
    const user = await repo.findUserByEmail(email);
    const latest = await repo.findLatestStudentEmailOtp(email);
    if (!user || user.role !== 'STUDENT' || user.accountStatus !== 'DEACTIVATED' || user.emailVerifiedAt || !latest || latest.userId !== user.id) {
      sendError(res, 400, 'VALIDATION_ERROR', 'Unable to resend verification code.');
      return;
    }
    if ((latest.resendCount ?? 0) >= 3) {
      sendError(res, 429, 'RATE_LIMITED', 'Maximum resend limit reached. Please contact college support.');
      return;
    }
    const now = new Date().toISOString();
    const claimed = await repo.claimStudentEmailOtpResend(latest.tokenHash, now, 60_000, 3);
    if (!claimed) {
      sendError(res, 429, 'RATE_LIMITED', 'Please wait 60 seconds or try again after the current verification request finishes.');
      return;
    }
    const otp = String(crypto.randomInt(100000, 1000000));
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();
    const tokenHash = crypto.createHmac('sha256', env.jwtSecret).update(`student-email-otp:${email}:${otp}`).digest('hex');
    try {
      await repo.saveAdminSetupToken({
        tokenHash, purpose: 'STUDENT_EMAIL_VERIFY', email, userId: user.id, invitedBy: null,
        createdAt: now, expiresAt, verifiedAt: null, usedAt: null,
        failedAttempts: 0, resendCount: (latest.resendCount ?? 0) + 1, lastSentAt: now,
      });
    } catch (saveError) {
      await repo.rollbackStudentEmailOtpResend(latest.tokenHash, now, latest.lastSentAt ?? latest.createdAt, latest.resendCount ?? 0).catch(() => false);
      throw saveError;
    }
    try {
      await emailService.sendStudentEmailOtp({ to: email, otp, expiresAt });
    } catch (deliveryError) {
      await recordAudit({
        actorUserId: user.id, actorRole: 'STUDENT', action: 'STUDENT_OTP_RESEND_EMAIL_FAILED',
        targetType: 'USER', targetId: user.id,
        summary: 'Replacement student OTP was stored but email delivery failed; another resend is available after the cooldown.',
        requestId: req.requestId,
      });
      sendError(
        res,
        deliveryError instanceof EmailDeliveryError ? deliveryError.statusCode : 502,
        'SERVER_ERROR',
        'The replacement code could not be delivered. Your account remains inactive; try resending after 60 seconds.',
      );
      return;
    }
    sendSuccess(res, { verificationRequired: true, emailHint: maskEmailHint(email) }, 'A new verification code has been sent.', 202);
  } catch (err) { next(err); }
});

authRouter.post('/verify-student-email', sensitiveActionLimiter, async (req: AuthenticatedRequest, res: Response, next) => {
  try {
    const parsed = verifyStudentEmailOtpSchema.parse(req.body);
    const email = normalizeEmail(parsed.email);
    const repo = getRepository();
    const tokenHash = crypto.createHmac('sha256', env.jwtSecret).update(`student-email-otp:${email}:${parsed.otp}`).digest('hex');
    const latest = await repo.findLatestStudentEmailOtp(email);
    if (!latest || latest.expiresAt <= new Date().toISOString() || (latest.failedAttempts ?? 0) >= 5) {
      sendError(res, 400, 'VALIDATION_ERROR', 'Verification code is invalid, expired, or locked. Request a new code.');
      return;
    }
    if (latest.tokenHash !== tokenHash) {
      await repo.incrementStudentEmailOtpAttempts(latest.tokenHash, 5);
      sendError(res, 400, 'VALIDATION_ERROR', 'Verification code is invalid or expired.');
      return;
    }
    const token = await repo.consumeAdminSetupToken(tokenHash, new Date().toISOString(), 'STUDENT_EMAIL_VERIFY');
    if (!token?.userId || token.email !== email) {
      sendError(res, 400, 'VALIDATION_ERROR', 'Verification code is invalid or expired.');
      return;
    }
    const user = await repo.findUserById(token.userId);
    if (!user || user.email !== email || user.role !== 'STUDENT') {
      sendError(res, 400, 'VALIDATION_ERROR', 'Verification code is invalid or expired.');
      return;
    }
    const activated = await repo.updateUser(user.id, {
      accountStatus: 'ACTIVE', emailVerifiedAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    });
    if (!activated) {
      sendError(res, 400, 'VALIDATION_ERROR', 'Unable to activate this student account.');
      return;
    }
    const { token: accessToken } = signAccessToken(activated);
    setSessionCookie(req, res, accessToken);
    await recordAudit({
      actorUserId: activated.id, actorRole: 'STUDENT', action: 'STUDENT_EMAIL_VERIFIED',
      targetType: 'USER', targetId: activated.id, summary: 'Student email verified and account activated.',
      requestId: req.requestId,
    });
    sendSuccess(res, { user: toPublicUser(activated), token: accessToken }, 'Email verified. Student account activated.', 200);
  } catch (err) { next(err); }
});

authRouter.post('/login', async (req: AuthenticatedRequest, res: Response, next) => {
  try {
    const parsed = loginSchema.parse(req.body);
    const email = normalizeEmail(parsed.email);
    const repo = getRepository();
    const user = await repo.findUserByEmail(email);

    // Non-enumerating response for unknown accounts or selected-role mismatches (never reveal role/existence).
    if (!user || (parsed.expectedRole && user.role !== parsed.expectedRole)) {
      sendError(res, 401, 'AUTH_REQUIRED', 'Invalid credentials.');
      return;
    }

    if (parsed.expectedRole && parsed.expectedRole !== 'ADMIN' && parsed.adminPasscode) {
      sendError(res, 401, 'AUTH_REQUIRED', 'Invalid credentials.');
      return;
    }

    // Admin accounts have dedicated fail-closed pepper, lockout, passcode, and diagnostic handling.
    if (user.role === 'ADMIN') {
      requirePasscodePepper();
      const nowMs = Date.now();
      const lockedUntilMs = user.adminLockedUntil ? new Date(user.adminLockedUntil).getTime() : 0;

      if (user.accountStatus !== 'ACTIVE') {
        await recordAudit({
          actorUserId: user.id,
          actorRole: 'ADMIN',
          action: 'ADMIN_LOGIN_FAILED',
          targetType: 'SECURITY',
          targetId: user.id,
          summary: 'Admin login blocked: account is inactive.',
          requestId: req.requestId,
        });
        sendError(res, 403, 'FORBIDDEN', 'This account is inactive.');
        return;
      }

      if (lockedUntilMs > nowMs) {
        const retryMinutes = Math.max(1, Math.ceil((lockedUntilMs - nowMs) / 60_000));
        await recordAudit({
          actorUserId: user.id,
          actorRole: 'ADMIN',
          action: 'ADMIN_LOGIN_LOCKED',
          targetType: 'SECURITY',
          targetId: user.id,
          summary: 'Admin login rejected while account is temporarily locked.',
          requestId: req.requestId,
        });
        sendError(
          res,
          429,
          'RATE_LIMITED',
          `Admin account is temporarily locked. Try again in ${retryMinutes} minute(s).`,
        );
        return;
      }

      const recordAdminFailure = async (reason: string) => {
        const nextAttempts = (user.adminFailedAttempts ?? 0) + 1;
        const shouldLock = nextAttempts >= env.adminSecurity.lockoutMaxAttempts;
        const lockUntil = shouldLock
          ? new Date(Date.now() + env.adminSecurity.lockoutMs).toISOString()
          : null;
        await repo.updateUser(user.id, {
          adminFailedAttempts: shouldLock ? 0 : nextAttempts,
          adminLockedUntil: lockUntil,
          updatedAt: new Date().toISOString(),
        });
        await recordAudit({
          actorUserId: user.id,
          actorRole: 'ADMIN',
          action: shouldLock ? 'ADMIN_ACCOUNT_LOCKED' : 'ADMIN_LOGIN_FAILED',
          targetType: 'SECURITY',
          targetId: user.id,
          summary: shouldLock
            ? `Admin account temporarily locked after ${env.adminSecurity.lockoutMaxAttempts} failed attempts.`
            : reason,
          requestId: req.requestId,
        });
        return shouldLock;
      };

      const passwordOk = await verifyPassword(parsed.password, user.passwordHash);
      if (!passwordOk) {
        const locked = await recordAdminFailure('Admin login failed: invalid password.');
        if (locked) {
          sendError(
            res,
            429,
            'RATE_LIMITED',
            'Too many failed attempts. Admin account has been temporarily locked.',
          );
          return;
        }
        sendError(res, 401, 'AUTH_REQUIRED', 'Invalid Admin password.');
        return;
      }

      if (!parsed.adminPasscode || !isValidAdminPasscodeFormat(parsed.adminPasscode)) {
        sendError(
          res,
          401,
          'AUTH_REQUIRED',
          'A valid 10-digit numeric Admin passcode is required.',
        );
        return;
      }

      if (!user.adminPasscodeHash) {
        sendError(
          res,
          403,
          'FORBIDDEN',
          'Admin passcode is not initialized. Complete a secure passcode reset.',
        );
        return;
      }

      const passcodeOk = await verifyAdminPasscode(parsed.adminPasscode, user.adminPasscodeHash);
      if (!passcodeOk) {
        const locked = await recordAdminFailure('Admin login failed: invalid 10-digit passcode.');
        if (locked) {
          sendError(
            res,
            429,
            'RATE_LIMITED',
            'Too many failed attempts. Admin account has been temporarily locked.',
          );
          return;
        }
        sendError(res, 401, 'AUTH_REQUIRED', 'Invalid 10-digit Admin passcode.');
        return;
      }

      const now = new Date().toISOString();
      const updated =
        (await repo.updateUser(user.id, {
          lastLoginAt: now,
          updatedAt: now,
          adminFailedAttempts: 0,
          adminLockedUntil: null,
        })) ?? user;
      const { token } = signAccessToken(updated);
      setSessionCookie(req, res, token);

      await recordAudit({
        actorUserId: updated.id,
        actorRole: 'ADMIN',
        action: 'LOGIN_SUCCEEDED',
        targetType: 'SESSION',
        targetId: updated.id,
        summary: 'Admin signed in with password and individual 10-digit passcode.',
        requestId: req.requestId,
      });

      sendSuccess(res, { user: toPublicUser(updated), token }, 'Signed in successfully');
      return;
    }

    // Student & Teacher login remains completely unchanged (email + password only).
    if (user.accountStatus !== 'ACTIVE') {
      sendError(res, 401, 'AUTH_REQUIRED', 'Invalid email or password.');
      return;
    }

    const ok = await verifyPassword(parsed.password, user.passwordHash);
    if (!ok) {
      await recordAudit({
        actorUserId: user.id,
        actorRole: user.role,
        action: 'LOGIN_FAILED',
        targetType: 'SESSION',
        targetId: user.id,
        summary: 'Failed login attempt.',
        requestId: req.requestId,
      });
      sendError(res, 401, 'AUTH_REQUIRED', 'Invalid email or password.');
      return;
    }

    const now = new Date().toISOString();
    const updated =
      (await repo.updateUser(user.id, { lastLoginAt: now, updatedAt: now })) ?? user;
    const { token } = signAccessToken(updated);
    setSessionCookie(req, res, token);

    await recordAudit({
      actorUserId: updated.id,
      actorRole: updated.role,
      action: 'LOGIN_SUCCEEDED',
      targetType: 'SESSION',
      targetId: updated.id,
      summary: 'User signed in.',
      requestId: req.requestId,
    });

    sendSuccess(res, { user: toPublicUser(updated), token }, 'Signed in successfully');
  } catch (err) {
    next(err);
  }
});

// One-time Admin invitation acceptance: invited Admin sets their own password and views
// their newly generated unique 10-digit numeric passcode EXACTLY ONCE.
authRouter.post(
  '/admin-invite/accept',
  sensitiveActionLimiter,
  async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      const parsed = adminAcceptInviteSchema.parse(req.body);
      requirePasscodePepper();
      const tokenHash = hashOpaqueToken(parsed.token);
      const repo = getRepository();
      const now = new Date().toISOString();

      const consumed = await repo.consumeAdminSetupToken(tokenHash, now, 'ADMIN_INVITE');
      if (!consumed) {
        sendError(res, 400, 'RESET_TOKEN_INVALID', 'Admin invitation link is invalid or expired.');
        return;
      }

      const passcodeBundle = await generateUniqueAdminPasscode(repo);
      const user: UserEntity = {
        id: `usr-${crypto.randomUUID()}`,
        collegeId: COLLEGE_ID,
        name: parsed.name,
        email: consumed.email,
        passwordHash: await hashPassword(parsed.password),
        role: 'ADMIN',
        accountStatus: 'ACTIVE',
        tokenVersion: 1,
        createdAt: now,
        updatedAt: now,
        lastLoginAt: now,
        emailVerifiedAt: now,
        adminPasscodeHash: passcodeBundle.passcodeHash,
        adminPasscodeFingerprint: passcodeBundle.passcodeFingerprint,
        adminPasscodeSetAt: now,
        adminPasscodeRevealedAt: now,
        adminFailedAttempts: 0,
        adminLockedUntil: null,
      };

      try {
        await repo.createUser(user);
      } catch (err) {
        if (err instanceof DuplicateResourceError) {
          sendError(res, 400, 'VALIDATION_ERROR', 'An account with this email already exists.');
          return;
        }
        throw err;
      }

      const { token } = signAccessToken(user);
      setSessionCookie(req, res, token);

      await recordAudit({
        actorUserId: user.id,
        actorRole: 'ADMIN',
        action: 'ADMIN_INVITE_ACCEPTED',
        targetType: 'SECURITY',
        targetId: user.id,
        summary: 'Invited Admin account activated with unique one-time 10-digit passcode.',
        requestId: req.requestId,
      });

      sendSuccess(
        res,
        {
          user: toPublicUser(user),
          token,
          initialPasscode: passcodeBundle.passcode,
          revealOnce: true,
        },
        'Admin account activated. Save your 10-digit passcode immediately; it will not be shown again.',
        201,
      );
    } catch (err) {
      next(err);
    }
  },
);

// One-time Admin passcode reset/recovery completion: requires valid reset token + existing password.
// Issues a new unique 10-digit CSPRNG passcode once and revokes all prior sessions.
authRouter.post(
  '/admin-passcode-reset/complete',
  sensitiveActionLimiter,
  async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      const parsed = adminCompletePasscodeResetSchema.parse(req.body);
      requirePasscodePepper();
      const tokenHash = hashOpaqueToken(parsed.token);
      const repo = getRepository();
      const existingToken = await repo.findAdminSetupTokenByHash(tokenHash);
      if (
        !existingToken ||
        existingToken.purpose !== 'PASSCODE_RESET' ||
        !existingToken.userId ||
        existingToken.usedAt !== null ||
        new Date(existingToken.expiresAt).getTime() <= Date.now()
      ) {
        sendError(res, 400, 'RESET_TOKEN_INVALID', 'Passcode reset token is invalid or expired.');
        return;
      }

      const user = await repo.findUserById(existingToken.userId);
      if (!user || user.role !== 'ADMIN' || user.accountStatus !== 'ACTIVE') {
        sendError(res, 400, 'RESET_TOKEN_INVALID', 'Passcode reset token is invalid or expired.');
        return;
      }

      const passwordOk = await verifyPassword(parsed.password, user.passwordHash);
      if (!passwordOk) {
        await recordAudit({
          actorUserId: user.id,
          actorRole: 'ADMIN',
          action: 'ADMIN_PASSCODE_RESET_FAILED',
          targetType: 'SECURITY',
          targetId: user.id,
          summary: 'Admin passcode reset attempt failed password verification.',
          requestId: req.requestId,
        });
        sendError(res, 401, 'AUTH_REQUIRED', 'Invalid Admin password.');
        return;
      }

      const now = new Date().toISOString();
      const consumed = await repo.consumeAdminSetupToken(tokenHash, now, 'PASSCODE_RESET');
      if (!consumed) {
        sendError(res, 400, 'RESET_TOKEN_INVALID', 'Passcode reset token has already been used.');
        return;
      }

      const passcodeBundle = await generateUniqueAdminPasscode(repo);
      const updated = await repo.updateUser(
        user.id,
        {
          adminPasscodeHash: passcodeBundle.passcodeHash,
          adminPasscodeFingerprint: passcodeBundle.passcodeFingerprint,
          adminPasscodeSetAt: now,
          adminPasscodeRevealedAt: now,
          adminFailedAttempts: 0,
          adminLockedUntil: null,
          updatedAt: now,
        },
        { incrementTokenVersion: true },
      );

      if (!updated) {
        sendError(res, 400, 'RESET_TOKEN_INVALID', 'Account unavailable.');
        return;
      }

      const { token } = signAccessToken(updated);
      setSessionCookie(req, res, token);

      await recordAudit({
        actorUserId: updated.id,
        actorRole: 'ADMIN',
        action: 'ADMIN_PASSCODE_RESET_COMPLETED',
        targetType: 'SECURITY',
        targetId: updated.id,
        summary: 'Admin passcode reset completed, lockout cleared, and prior sessions revoked.',
        requestId: req.requestId,
      });

      sendSuccess(
        res,
        {
          user: toPublicUser(updated),
          token,
          initialPasscode: passcodeBundle.passcode,
          revealOnce: true,
        },
        'New 10-digit Admin passcode generated. Save it immediately; it will not be shown again.',
      );
    } catch (err) {
      next(err);
    }
  },
);

authRouter.post('/logout', requireAuth, async (req: AuthenticatedRequest, res: Response, next) => {
  try {
    if (req.authJti && req.user) {
      const expiresAt =
        req.authExpIso ?? new Date(Date.now() + env.jwtAccessTtlMs).toISOString();
      await getRepository().revokeJti(req.authJti, req.user.id, expiresAt);
    }
    clearSessionCookie(req, res);
    if (req.user) {
      await recordAudit({
        actorUserId: req.user.id,
        actorRole: req.user.role,
        action: 'LOGOUT',
        targetType: 'SESSION',
        targetId: req.user.id,
        summary: 'User signed out and token revoked.',
        requestId: req.requestId,
      });
    }
    sendSuccess(res, { loggedOut: true }, 'Signed out successfully');
  } catch (err) {
    next(err);
  }
});

authRouter.post('/refresh', requireAuth, async (req: AuthenticatedRequest, res: Response, next) => {
  try {
    if (!req.user) {
      sendError(res, 401, 'AUTH_REQUIRED', 'Authentication is required.');
      return;
    }
    const repo = getRepository();
    const fullUser = await repo.findUserById(req.user.id);
    if (!fullUser || fullUser.accountStatus !== 'ACTIVE') {
      sendError(res, 401, 'AUTH_REQUIRED', 'Account is inactive or unavailable.');
      return;
    }
    if (req.authJti) {
      const expiresAt =
        req.authExpIso ?? new Date(Date.now() + env.jwtAccessTtlMs).toISOString();
      await repo.revokeJti(req.authJti, fullUser.id, expiresAt);
    }
    const { token } = signAccessToken(fullUser);
    setSessionCookie(req, res, token);
    sendSuccess(res, { user: toPublicUser(fullUser), token }, 'Token refreshed');
  } catch (err) {
    next(err);
  }
});

// Non-enumerating password reset request — never returns or logs raw reset tokens.
authRouter.post('/forgot-password', async (req: AuthenticatedRequest, res: Response, next) => {
  try {
    const parsed = forgotPasswordSchema.parse(req.body);
    const email = normalizeEmail(parsed.email);
    const repo = getRepository();
    const user = await repo.findUserByEmail(email);

    if (user && user.accountStatus === 'ACTIVE') {
      const { tokenHash } = generateOpaqueToken();
      const now = new Date();
      await repo.saveResetToken({
        tokenHash,
        userId: user.id,
        createdAt: now.toISOString(),
        expiresAt: new Date(now.getTime() + env.resetTokenTtlMs).toISOString(),
        usedAt: null,
      });

      await recordAudit({
        actorUserId: user.id,
        actorRole: user.role,
        action: 'PASSWORD_RESET_REQUESTED',
        targetType: 'USER',
        targetId: user.id,
        summary: 'Single-use password reset token generated (email delivery not configured).',
        requestId: req.requestId,
      });
    }

    sendSuccess(
      res,
      { emailDeliveryConfigured: await isEmailDeliveryConfiguredAsync() },
      'If an active account exists for this email, a password reset instruction will be sent once email delivery is configured.',
    );
  } catch (err) {
    next(err);
  }
});

authRouter.post('/reset-password', async (req: AuthenticatedRequest, res: Response, next) => {
  try {
    const parsed = resetPasswordSchema.parse(req.body);
    const tokenHash = hashOpaqueToken(parsed.token);
    const repo = getRepository();
    const now = new Date().toISOString();

    // Atomic single-use token consumption prevents concurrent replay.
    const consumed = await repo.consumeResetToken(tokenHash, now);
    if (!consumed) {
      sendError(res, 400, 'RESET_TOKEN_INVALID', 'Reset token is invalid or expired.');
      return;
    }

    const user = await repo.findUserById(consumed.userId);
    if (!user || user.accountStatus !== 'ACTIVE') {
      sendError(res, 400, 'RESET_TOKEN_INVALID', 'Reset token is invalid or expired.');
      return;
    }

    await repo.updateUser(
      user.id,
      { passwordHash: await hashPassword(parsed.newPassword), updatedAt: now },
      { incrementTokenVersion: true },
    );

    await recordAudit({
      actorUserId: user.id,
      actorRole: user.role,
      action: 'PASSWORD_RESET_COMPLETED',
      targetType: 'USER',
      targetId: user.id,
      summary: 'Password reset completed and prior sessions invalidated.',
      requestId: req.requestId,
    });

    sendSuccess(res, { reset: true }, 'Password updated. Please sign in again.');
  } catch (err) {
    next(err);
  }
});
