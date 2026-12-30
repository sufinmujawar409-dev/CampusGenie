import crypto from 'crypto';
import { Router, Response } from 'express';
import { env } from '../config/env';
import { AuthenticatedRequest, requireAuth, requireRole } from '../middleware/auth';
import { sensitiveActionLimiter } from '../middleware/rateLimit';
import { getRepository } from '../repositories';
import { DuplicateResourceError } from '../repositories/interfaces';
import { malwareScanner } from '../security/clamavScanner';
import { validatePdfBuffer } from '../security/pdfValidator';
import { getObjectStorage } from '../storage';
import { COLLEGE_ID, UserEntity } from '../types/domain';
import { AppError, sendError, sendSuccess } from '../utils/apiResponse';
import { recordAudit } from '../utils/helpers';
import { processApprovedDocument } from '../rag/ragPipeline';
import {
  generateUniqueAdminPasscode,
  issueAdminSetupToken,
} from '../security/adminPasscodeService';
import { isEmailDeliveryConfiguredAsync } from '../services/emailService';
import {
  generateOpaqueToken,
  hashPassword,
  normalizeEmail,
  requirePasscodePepper,
  setSessionCookie,
  signAccessToken,
  toPublicDocument,
  toPublicUser,
  verifyAdminPasscode,
  verifyPassword,
} from '../utils/security';
import {
  adminChangePasscodeSchema,
  adminCreateUserSchema,
  adminInviteCreateSchema,
  adminUpdateRoleSchema,
  adminUpdateUserSchema,
  modelConfigSchema,
  rejectDocumentSchema,
  usageLimitsSchema,
} from '../utils/validation';

export const adminRouter = Router();

async function readBoundedStream(
  stream: NodeJS.ReadableStream,
  maxBytes: number,
): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of stream) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > maxBytes) {
      throw new AppError(
        400,
        'FILE_NOT_ALLOWED',
        `PDF exceeds the maximum allowed size of ${Math.floor(maxBytes / (1024 * 1024))} MB.`,
      );
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks);
}

// Strictly Admin-only routes — never expose private student notes or conversations.
adminRouter.use(requireAuth, requireRole('ADMIN'));

// Users management
adminRouter.get('/users', async (_req: AuthenticatedRequest, res: Response, next) => {
  try {
    const users = (await getRepository().listUsers()).map(toPublicUser);
    sendSuccess(res, { users }, 'Users retrieved');
  } catch (err) {
    next(err);
  }
});

adminRouter.post(
  '/users',
  sensitiveActionLimiter,
  async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      const parsed = adminCreateUserSchema.parse(req.body);
      if (parsed.role === 'ADMIN') {
        sendError(
          res,
          400,
          'VALIDATION_ERROR',
          'Admin accounts cannot be created directly with a static password. Use POST /api/v1/admin/admins/invite so the new Admin sets their own password and receives a unique one-time 10-digit passcode.',
        );
        return;
      }
      const email = normalizeEmail(parsed.email);
      const now = new Date().toISOString();
      const user: UserEntity = {
        id: `usr-${crypto.randomUUID()}`,
        collegeId: COLLEGE_ID,
        name: parsed.name,
        email,
        passwordHash: await hashPassword(parsed.password),
        role: parsed.role,
        accountStatus: 'ACTIVE',
        tokenVersion: 1,
        createdAt: now,
        updatedAt: now,
        lastLoginAt: null,
      };
      try {
        await getRepository().createUser(user);
      } catch (err) {
        if (err instanceof DuplicateResourceError) {
          sendError(res, 400, 'VALIDATION_ERROR', 'An account with this email already exists.');
          return;
        }
        throw err;
      }

      await recordAudit({
        actorUserId: req.user!.id,
        actorRole: 'ADMIN',
        action: 'USER_PROVISIONED',
        targetType: 'USER',
        targetId: user.id,
        summary: `Admin provisioned ${user.role} account.`,
        requestId: req.requestId,
      });

      sendSuccess(res, { user: toPublicUser(user) }, 'User created', 201);
    } catch (err) {
      next(err);
    }
  },
);

// CG-ADMIN-1: Only an existing authorized Admin can invite another Admin via one-time setup token.
// The invited Admin chooses their own password and views their unique 10-digit passcode exactly once.
adminRouter.post(
  '/admins/invite',
  sensitiveActionLimiter,
  async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      const parsed = adminInviteCreateSchema.parse(req.body);
      const email = normalizeEmail(parsed.email);
      const repo = getRepository();
      const existing = await repo.findUserByEmail(email);
      if (existing) {
        sendError(res, 400, 'VALIDATION_ERROR', 'An account with this email already exists.');
        return;
      }

      const { rawToken, expiresAt } = await issueAdminSetupToken(repo, {
        purpose: 'ADMIN_INVITE',
        email,
        userId: null,
        invitedBy: req.user!.id,
        preVerified: false,
      });

      await recordAudit({
        actorUserId: req.user!.id,
        actorRole: 'ADMIN',
        action: 'ADMIN_INVITE_CREATED',
        targetType: 'SECURITY',
        targetId: null,
        summary: 'One-time Admin invitation token created.',
        requestId: req.requestId,
      });

      const deliveryReady = await isEmailDeliveryConfiguredAsync();
      sendSuccess(
        res,
        {
          email,
          expiresAt,
          emailDeliveryConfigured: deliveryReady,
          setupPath: '/admin-setup?mode=invite',
          inviteToken: rawToken,
        },
        deliveryReady
          ? 'Admin invitation created.'
          : 'Admin invitation created. Email delivery is not configured yet — share the one-time token securely out of band.',
        201,
      );
    } catch (err) {
      next(err);
    }
  },
);

// CG-ADMIN-1: Rotate the currently authenticated Admin's 10-digit numeric passcode.
// Requires current password + current 10-digit passcode, revokes all prior sessions, and reveals the new passcode ONCE.
adminRouter.post(
  '/me/passcode/rotate',
  sensitiveActionLimiter,
  async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      const parsed = adminChangePasscodeSchema.parse(req.body);
      requirePasscodePepper();
      const repo = getRepository();
      const user = await repo.findUserById(req.user!.id);
      if (!user || user.role !== 'ADMIN' || user.accountStatus !== 'ACTIVE') {
        sendError(res, 403, 'FORBIDDEN', 'Admin account unavailable.');
        return;
      }

      const passwordOk = await verifyPassword(parsed.currentPassword, user.passwordHash);
      if (!passwordOk) {
        await recordAudit({
          actorUserId: user.id,
          actorRole: 'ADMIN',
          action: 'ADMIN_PASSCODE_ROTATE_FAILED',
          targetType: 'SECURITY',
          targetId: user.id,
          summary: 'Admin passcode rotation rejected: invalid current password.',
          requestId: req.requestId,
        });
        sendError(res, 401, 'AUTH_REQUIRED', 'Current password is incorrect.');
        return;
      }

      if (
        !user.adminPasscodeHash ||
        !(await verifyAdminPasscode(parsed.currentPasscode, user.adminPasscodeHash))
      ) {
        await recordAudit({
          actorUserId: user.id,
          actorRole: 'ADMIN',
          action: 'ADMIN_PASSCODE_ROTATE_FAILED',
          targetType: 'SECURITY',
          targetId: user.id,
          summary: 'Admin passcode rotation rejected: invalid current passcode.',
          requestId: req.requestId,
        });
        sendError(res, 401, 'AUTH_REQUIRED', 'Current 10-digit passcode is incorrect.');
        return;
      }

      const now = new Date().toISOString();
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
        sendError(res, 404, 'NOT_FOUND', 'Admin account not found.');
        return;
      }

      if (req.authJti) {
        const expiresAt =
          req.authExpIso ?? new Date(Date.now() + env.jwtAccessTtlMs).toISOString();
        await repo.revokeJti(req.authJti, updated.id, expiresAt);
      }

      const { token } = signAccessToken(updated);
      setSessionCookie(req, res, token);

      await recordAudit({
        actorUserId: updated.id,
        actorRole: 'ADMIN',
        action: 'ADMIN_PASSCODE_ROTATED',
        targetType: 'SECURITY',
        targetId: updated.id,
        summary: 'Admin rotated individual 10-digit passcode and revoked prior sessions.',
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

// CG-ADMIN-1: Secure passcode recovery/reset initiated by an existing Admin.
// Immediately revokes target Admin sessions, clears lockout, and issues a one-time reset token.
adminRouter.post(
  '/admins/:id/passcode-reset',
  sensitiveActionLimiter,
  async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      const repo = getRepository();
      const target = await repo.findUserById(req.params.id);
      if (!target || target.role !== 'ADMIN') {
        sendError(res, 404, 'NOT_FOUND', 'Admin account not found.');
        return;
      }

      const now = new Date().toISOString();
      await repo.updateUser(
        target.id,
        {
          adminFailedAttempts: 0,
          adminLockedUntil: null,
          updatedAt: now,
        },
        { incrementTokenVersion: true },
      );

      const { rawToken, expiresAt } = await issueAdminSetupToken(repo, {
        purpose: 'PASSCODE_RESET',
        email: target.email,
        userId: target.id,
        invitedBy: req.user!.id,
        preVerified: false,
      });

      await recordAudit({
        actorUserId: req.user!.id,
        actorRole: 'ADMIN',
        action: 'ADMIN_PASSCODE_RESET_INITIATED',
        targetType: 'SECURITY',
        targetId: target.id,
        summary: 'Admin initiated passcode reset and revoked target Admin active sessions.',
        requestId: req.requestId,
      });

      const deliveryReady = await isEmailDeliveryConfiguredAsync();
      sendSuccess(
        res,
        {
          targetAdminId: target.id,
          expiresAt,
          emailDeliveryConfigured: deliveryReady,
          setupPath: '/admin-setup?mode=reset',
          resetToken: rawToken,
        },
        deliveryReady
          ? 'Passcode reset initiated and prior sessions revoked.'
          : 'Passcode reset initiated and prior sessions revoked. Email delivery is not configured yet — deliver the one-time token securely out of band.',
      );
    } catch (err) {
      next(err);
    }
  },
);

adminRouter.get('/users/:id', async (req: AuthenticatedRequest, res: Response, next) => {
  try {
    const user = await getRepository().findUserById(req.params.id);
    if (!user) {
      sendError(res, 404, 'NOT_FOUND', 'User not found.');
      return;
    }
    sendSuccess(res, { user: toPublicUser(user) }, 'User retrieved');
  } catch (err) {
    next(err);
  }
});

adminRouter.patch('/users/:id', async (req: AuthenticatedRequest, res: Response, next) => {
  try {
    const parsed = adminUpdateUserSchema.parse(req.body);
    const repo = getRepository();
    const existing = await repo.findUserById(req.params.id);
    if (!existing) {
      sendError(res, 404, 'NOT_FOUND', 'User not found.');
      return;
    }

    const patch: Partial<UserEntity> = { updatedAt: new Date().toISOString() };
    if (parsed.name !== undefined) patch.name = parsed.name;
    if (parsed.accountStatus !== undefined) patch.accountStatus = parsed.accountStatus;

    const updated = await repo.updateUser(existing.id, patch, {
      incrementTokenVersion: parsed.accountStatus === 'DEACTIVATED',
    });
    if (!updated) {
      sendError(res, 404, 'NOT_FOUND', 'User not found.');
      return;
    }

    await recordAudit({
      actorUserId: req.user!.id,
      actorRole: 'ADMIN',
      action: 'USER_UPDATED',
      targetType: 'USER',
      targetId: existing.id,
      summary: `Admin updated user status to ${updated.accountStatus}.`,
      requestId: req.requestId,
    });
    sendSuccess(res, { user: toPublicUser(updated) }, 'User updated');
  } catch (err) {
    next(err);
  }
});

adminRouter.patch(
  '/users/:id/role',
  sensitiveActionLimiter,
  async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      const parsed = adminUpdateRoleSchema.parse(req.body);
      const repo = getRepository();
      const existing = await repo.findUserById(req.params.id);
      if (!existing) {
        sendError(res, 404, 'NOT_FOUND', 'User not found.');
        return;
      }
      if (parsed.role === 'ADMIN' && existing.role !== 'ADMIN') {
        sendError(
          res,
          400,
          'VALIDATION_ERROR',
          'Existing accounts cannot be elevated directly to ADMIN without individual 10-digit passcode setup. Use POST /api/v1/admin/admins/invite.',
        );
        return;
      }
      const updated = await repo.updateUser(
        existing.id,
        { role: parsed.role, updatedAt: new Date().toISOString() },
        { incrementTokenVersion: true },
      );
      if (!updated) {
        sendError(res, 404, 'NOT_FOUND', 'User not found.');
        return;
      }
      await recordAudit({
        actorUserId: req.user!.id,
        actorRole: 'ADMIN',
        action: 'USER_ROLE_CHANGED',
        targetType: 'USER',
        targetId: existing.id,
        summary: `Role changed from ${existing.role} to ${parsed.role}; existing sessions invalidated.`,
        requestId: req.requestId,
      });
      sendSuccess(res, { user: toPublicUser(updated) }, 'User role updated');
    } catch (err) {
      next(err);
    }
  },
);

adminRouter.post(
  '/users/:id/password-reset',
  sensitiveActionLimiter,
  async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      const repo = getRepository();
      const existing = await repo.findUserById(req.params.id);
      if (!existing) {
        sendError(res, 404, 'NOT_FOUND', 'User not found.');
        return;
      }
      const { tokenHash } = generateOpaqueToken();
      const now = new Date();
      await repo.saveResetToken({
        tokenHash,
        userId: existing.id,
        createdAt: now.toISOString(),
        expiresAt: new Date(now.getTime() + env.resetTokenTtlMs).toISOString(),
        usedAt: null,
      });
      await recordAudit({
        actorUserId: req.user!.id,
        actorRole: 'ADMIN',
        action: 'ADMIN_PASSWORD_RESET_TRIGGERED',
        targetType: 'USER',
        targetId: existing.id,
        summary:
          'Admin generated hashed single-use password reset token (email delivery not configured in Stage 5).',
        requestId: req.requestId,
      });
      sendSuccess(
        res,
        { triggered: true, emailDeliveryConfigured: await isEmailDeliveryConfiguredAsync() },
        'Single-use password reset recorded without setting or exposing a password.',
      );
    } catch (err) {
      next(err);
    }
  },
);

// Document approval queue & versions (storageKey strictly stripped via toPublicDocument)
adminRouter.get('/documents/pending', async (_req: AuthenticatedRequest, res: Response, next) => {
  try {
    const documents = await getRepository().listPendingDocuments();
    sendSuccess(
      res,
      { documents: documents.map(toPublicDocument) },
      'Pending documents retrieved',
    );
  } catch (err) {
    next(err);
  }
});

adminRouter.post(
  '/documents/:id/approve',
  async (req: AuthenticatedRequest, res: Response, next) => {
    const repo = getRepository();
    let claimedDocId: string | null = null;
    let claimedVersionId: string | null = null;
    let lockToken: string | null = null;

    try {
      const doc = await repo.findDocumentById(req.params.id);
      if (!doc) {
        sendError(res, 404, 'NOT_FOUND', 'Document not found.');
        return;
      }

      const currentVersion = doc.versions.find((v) => v.versionId === doc.currentVersionId);
      if (!currentVersion) {
        sendError(res, 404, 'NOT_FOUND', 'Current document version not found.');
        return;
      }

      if (
        doc.processingState === 'BLOCKED' ||
        doc.processingState === 'RETIRED' ||
        currentVersion.processingState === 'BLOCKED' ||
        currentVersion.processingState === 'RETIRED' ||
        currentVersion.scanStatus === 'INFECTED' ||
        currentVersion.scanStatus === 'BLOCKED'
      ) {
        sendError(
          res,
          409,
          'FILE_NOT_ALLOWED',
          'Blocked or retired document versions cannot be approved.',
        );
        return;
      }

      if (currentVersion.approvalStatus === 'APPROVED' && currentVersion.isCurrentApproved) {
        sendError(res, 409, 'VALIDATION_ERROR', 'Current document version is already approved.');
        return;
      }

      if (currentVersion.approvalStatus !== 'PENDING') {
        sendError(
          res,
          409,
          'VALIDATION_ERROR',
          'Only PENDING document versions can be approved.',
        );
        return;
      }

      // ClamAV is required for uploaded PDF files. Manual entries contain
      // text and source evidence only, so they use the separate manual-verification
      // approval path below and must not be blocked by a file-scanner status.
      if (doc.sourceType === 'PDF' && currentVersion.scanStatus !== 'CLEAN') {
        sendError(
          res,
          409,
          'FILE_SCAN_FAILED',
          'PDF document version cannot be approved until ClamAV scanStatus is CLEAN.',
        );
        return;
      }

      if (
        currentVersion.processingState &&
        currentVersion.processingState !== 'PENDING_APPROVAL'
      ) {
        sendError(
          res,
          409,
          'VALIDATION_ERROR',
          'Document version must be in PENDING_APPROVAL state before approval.',
        );
        return;
      }

      if (doc.sourceType === 'MANUAL') {
        const now = new Date().toISOString();
        const candidateLock = crypto.randomUUID();
        const claimed = await repo.claimDocumentApproval(
          doc.id,
          currentVersion.versionId,
          candidateLock,
          now,
        );
        if (!claimed) {
          sendError(res, 409, 'VALIDATION_ERROR', 'Approval is already in progress.');
          return;
        }
        const reviewedAt = new Date().toISOString();
        const updated = await repo.finalizeDocumentApproval(
          doc.id,
          currentVersion.versionId,
          candidateLock,
          {
            reviewedBy: req.user!.id,
            reviewedAt,
            promotedStorageKey: `manual-approved/${COLLEGE_ID}/${doc.id}/${currentVersion.versionId}`,
            secondScannedAt: reviewedAt,
            scanEngine: 'Manual Verification',
          },
        );
        if (!updated) {
          sendError(res, 409, 'VALIDATION_ERROR', 'Document state changed during approval.');
          return;
        }

        let ragResult: Awaited<ReturnType<typeof processApprovedDocument>> | null = null;
        let ragErrorMsg: string | null = null;
        try {
          ragResult = await processApprovedDocument(doc.id, currentVersion.versionId);
        } catch (ragErr) {
          ragErrorMsg = ragErr instanceof Error ? ragErr.message : String(ragErr);
          console.error(`[RAG Pipeline] Failed processing manual entry ${doc.id}:`, ragErrorMsg);
        }

        const freshDoc = (await repo.findDocumentById(doc.id)) || updated;
        const freshVer = freshDoc.versions.find((v) => v.versionId === currentVersion.versionId);
        const indexedOk = freshVer?.processingState === 'INDEXED';

        await recordAudit({
          actorUserId: req.user!.id,
          actorRole: 'ADMIN',
          action: indexedOk ? 'KNOWLEDGE_MANUAL_APPROVED' : 'KNOWLEDGE_MANUAL_INDEX_FAILED',
          targetType: 'DOCUMENT',
          targetId: updated.id,
          summary: indexedOk
            ? `Approved manual knowledge entry version #${currentVersion.versionNumber} and indexed ${ragResult?.chunkCount ?? 0} chunks for RAG.`
            : `Approved manual knowledge entry version #${currentVersion.versionNumber}, but RAG indexing failed.`,
          requestId: req.requestId,
        });
        sendSuccess(
          res,
          {
            document: toPublicDocument(freshDoc),
            indexing: {
              state: freshVer?.processingState ?? 'INDEXING_FAILED',
              chunkCount: ragResult?.chunkCount ?? 0,
              error: ragErrorMsg,
            },
          },
          indexedOk
            ? `Manual knowledge entry approved and indexed (${ragResult?.chunkCount ?? 0} chunks).`
            : `Manual knowledge entry approved, but RAG indexing failed: ${ragErrorMsg ?? 'Unknown error'}. Use Re-index to retry.`,
        );
        return;
      }

      if (!currentVersion.storageKey.startsWith('quarantine/')) {
        sendError(
          res,
          409,
          'VALIDATION_ERROR',
          'Document version does not have a quarantined PDF ready for verification.',
        );
        return;
      }

      const now = new Date().toISOString();
      const candidateLock = crypto.randomUUID();
      const claimed = await repo.claimDocumentApproval(
        doc.id,
        currentVersion.versionId,
        candidateLock,
        now,
      );
      if (!claimed) {
        sendError(
          res,
          409,
          'VALIDATION_ERROR',
          'Approval is already in progress or the document version is no longer eligible.',
        );
        return;
      }

      claimedDocId = doc.id;
      claimedVersionId = currentVersion.versionId;
      lockToken = candidateLock;

      const storage = getObjectStorage();
      if (!storage.isConfigured()) {
        sendError(
          res,
          503,
          'SERVER_ERROR',
          'Private object storage is not configured; document cannot be promoted.',
        );
        return;
      }

      if (!malwareScanner.isConfigured()) {
        sendError(
          res,
          503,
          'FILE_SCAN_FAILED',
          'ClamAV malware scanner is not configured; fresh pre-approval verification is required.',
        );
        return;
      }

      const quarantineStream = await storage.getObjectStream(currentVersion.storageKey);
      const pdfBuffer = await readBoundedStream(quarantineStream, env.maxPdfBytes);

      validatePdfBuffer({
        body: pdfBuffer,
        contentType: 'application/pdf',
        expectedChecksumSha256: currentVersion.checksumSha256 ?? undefined,
      });

      // Mandatory fresh pre-promotion ClamAV scan
      const freshScan = await malwareScanner.scanBuffer(pdfBuffer, {
        fileLabel: currentVersion.fileName,
      });

      if (freshScan.status === 'INFECTED') {
        await storage.deleteObject(currentVersion.storageKey).catch(() => undefined);
        await repo.updateDocumentProcessingState(doc.id, currentVersion.versionId, {
          processingState: 'BLOCKED',
          scanStatus: 'INFECTED',
          scanEngine: freshScan.engine,
          secondScannedAt: freshScan.checkedAt,
          lastErrorCode: 'FILE_NOT_ALLOWED',
          updatedAt: freshScan.checkedAt,
        });
        await repo.reviewDocumentCurrentVersion(doc.id, {
          approvalStatus: 'REJECTED',
          reviewedBy: req.user!.id,
          reviewedAt: freshScan.checkedAt,
          rejectionReason: 'Blocked by pre-approval malware scan.',
          isCurrentApproved: false,
        });
        await recordAudit({
          actorUserId: req.user!.id,
          actorRole: 'ADMIN',
          action: 'DOCUMENT_BLOCKED_INFECTED',
          targetType: 'DOCUMENT',
          targetId: doc.id,
          summary:
            'Pre-approval ClamAV scan detected unsafe content; quarantined file deleted and version marked BLOCKED.',
          requestId: req.requestId,
        });
        sendError(
          res,
          422,
          'FILE_NOT_ALLOWED',
          'Pre-approval malware scan detected unsafe content; document blocked.',
        );
        return;
      }

      if (freshScan.status !== 'CLEAN') {
        await repo.updateDocumentProcessingState(doc.id, currentVersion.versionId, {
          scanStatus: 'SCAN_FAILED',
          scanEngine: freshScan.engine,
          secondScannedAt: freshScan.checkedAt,
          lastErrorCode: 'FILE_SCAN_FAILED',
          updatedAt: freshScan.checkedAt,
        });
        await recordAudit({
          actorUserId: req.user!.id,
          actorRole: 'ADMIN',
          action: 'DOCUMENT_APPROVAL_SCAN_FAILED',
          targetType: 'DOCUMENT',
          targetId: doc.id,
          summary: 'Fresh pre-approval ClamAV scan failed; approval rejected fail-closed.',
          requestId: req.requestId,
        });
        sendError(
          res,
          503,
          'FILE_SCAN_FAILED',
          'Fresh pre-approval malware scan failed; approval rejected fail-closed.',
        );
        return;
      }

      const promoted = await storage.promoteToApproved({
        quarantineKey: currentVersion.storageKey,
        collegeId: COLLEGE_ID,
        documentId: doc.id,
        versionId: currentVersion.versionId,
      });

      const reviewedAt = new Date().toISOString();
      const updated = await repo.finalizeDocumentApproval(
        doc.id,
        currentVersion.versionId,
        lockToken,
        {
          reviewedBy: req.user!.id,
          reviewedAt,
          promotedStorageKey: promoted.storageKey,
          secondScannedAt: freshScan.checkedAt,
          scanEngine: freshScan.engine,
        },
      );

      if (!updated) {
        sendError(
          res,
          409,
          'VALIDATION_ERROR',
          'Document state changed during approval; please retry after inspecting version status.',
        );
        return;
      }

      // Claim already cleared atomically inside finalizeDocumentApproval
      lockToken = null;

      let ragResult: Awaited<ReturnType<typeof processApprovedDocument>> | null = null;
      let ragErrorMsg: string | null = null;
      try {
        ragResult = await processApprovedDocument(doc.id, currentVersion.versionId);
      } catch (ragErr) {
        ragErrorMsg = ragErr instanceof Error ? ragErr.message : String(ragErr);
        console.error(`[RAG Pipeline] Failed processing PDF document ${doc.id}:`, ragErrorMsg);
      }

      const freshDoc = (await repo.findDocumentById(doc.id)) || updated;
      const freshVer = freshDoc.versions.find((v) => v.versionId === currentVersion.versionId);
      const indexedOk = freshVer?.processingState === 'INDEXED';

      await recordAudit({
        actorUserId: req.user!.id,
        actorRole: 'ADMIN',
        action: indexedOk ? 'DOCUMENT_APPROVED' : 'DOCUMENT_INDEX_FAILED',
        targetType: 'DOCUMENT',
        targetId: updated.id,
        summary: indexedOk
          ? `Document version #${currentVersion.versionNumber} verified CLEAN, promoted, and indexed (${ragResult?.chunkCount ?? 0} chunks across ${ragResult?.pageCount ?? 0} pages).`
          : `Document version #${currentVersion.versionNumber} approved, but RAG indexing failed.`,
        requestId: req.requestId,
      });

      sendSuccess(
        res,
        {
          document: toPublicDocument(freshDoc),
          indexing: {
            state: freshVer?.processingState ?? 'INDEXING_FAILED',
            chunkCount: ragResult?.chunkCount ?? 0,
            pageCount: ragResult?.pageCount ?? 0,
            error: ragErrorMsg,
          },
        },
        indexedOk
          ? `Document approved and indexed for RAG (${ragResult?.chunkCount ?? 0} chunks).`
          : `Document approved, but text extraction/indexing failed: ${ragErrorMsg ?? 'Unknown error'}.`,
      );
    } catch (err) {
      next(err);
    } finally {
      if (claimedDocId && claimedVersionId && lockToken) {
        await repo
          .releaseDocumentApprovalClaim(claimedDocId, claimedVersionId, lockToken)
          .catch(() => undefined);
      }
    }
  },
);

adminRouter.post(
  '/documents/:id/reindex',
  sensitiveActionLimiter,
  async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      const repo = getRepository();
      const doc = await repo.findDocumentById(req.params.id);
      if (!doc) {
        sendError(res, 404, 'NOT_FOUND', 'Document not found.');
        return;
      }
      const currentVersion = doc.versions.find((v) => v.versionId === doc.currentVersionId);
      if (!currentVersion || doc.approvalStatus !== 'APPROVED' || !currentVersion.isCurrentApproved) {
        sendError(
          res,
          409,
          'VALIDATION_ERROR',
          'Only the current APPROVED document version can be re-indexed.',
        );
        return;
      }
      const ragResult = await processApprovedDocument(doc.id, currentVersion.versionId, {
        forceReindex: true,
      });
      const freshDoc = (await repo.findDocumentById(doc.id)) || doc;
      await recordAudit({
        actorUserId: req.user!.id,
        actorRole: 'ADMIN',
        action: 'DOCUMENT_REINDEXED',
        targetType: 'DOCUMENT',
        targetId: doc.id,
        summary: `Re-indexed approved document version #${currentVersion.versionNumber} (${ragResult.chunkCount} chunks).`,
        requestId: req.requestId,
      });
      sendSuccess(
        res,
        { document: toPublicDocument(freshDoc), indexing: ragResult },
        `Document indexed (${ragResult.chunkCount} chunks).`,
      );
    } catch (err) {
      next(err);
    }
  },
);

adminRouter.post(
  '/documents/:id/reject',
  async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      const parsed = rejectDocumentSchema.parse(req.body);
      const repo = getRepository();
      const now = new Date().toISOString();
      const updated = await repo.reviewDocumentCurrentVersion(req.params.id, {
        approvalStatus: 'REJECTED',
        reviewedBy: req.user!.id,
        reviewedAt: now,
        rejectionReason: parsed.reason,
        isCurrentApproved: false,
      });
      if (!updated) {
        sendError(res, 404, 'NOT_FOUND', 'Document not found.');
        return;
      }

      await repo.deactivateDocumentChunks({
        documentId: updated.id,
        versionId: updated.currentVersionId,
        state: 'RETIRED',
        updatedAt: now,
      });

      await recordAudit({
        actorUserId: req.user!.id,
        actorRole: 'ADMIN',
        action: 'DOCUMENT_REJECTED',
        targetType: 'DOCUMENT',
        targetId: updated.id,
        summary: 'Document version rejected with feedback; any indexed chunks deactivated.',
        requestId: req.requestId,
      });

      sendSuccess(res, { document: toPublicDocument(updated) }, 'Document rejected');
    } catch (err) {
      next(err);
    }
  },
);

adminRouter.get(
  '/documents/:id/versions',
  async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      const doc = await getRepository().findDocumentById(req.params.id);
      if (!doc) {
        sendError(res, 404, 'NOT_FOUND', 'Document not found.');
        return;
      }
      sendSuccess(
        res,
        { versions: toPublicDocument(doc).versions },
        'Document versions retrieved',
      );
    } catch (err) {
      next(err);
    }
  },
);

adminRouter.post(
  '/documents/:id/versions/:versionId/restore',
  async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      const repo = getRepository();
      const doc = await repo.findDocumentById(req.params.id);
      if (!doc) {
        sendError(res, 404, 'NOT_FOUND', 'Document not found.');
        return;
      }
      const target = doc.versions.find((v) => v.versionId === req.params.versionId);
      if (!target) {
        sendError(res, 404, 'NOT_FOUND', 'Document version not found.');
        return;
      }
      const now = new Date().toISOString();
      const restoredVersionId = `ver-${crypto.randomUUID()}`;
      const maxVersionNum = doc.versions.reduce((max, v) => Math.max(max, v.versionNumber), 0);
      const restoredStorageKey = target.storageKey.startsWith('quarantine/')
        ? target.storageKey
        : `private-pending/${COLLEGE_ID}/${doc.id}/${restoredVersionId}.pdf`;

      const updated = await repo.restoreDocumentVersion(
        doc.id,
        {
          ...target,
          versionId: restoredVersionId,
          versionNumber: maxVersionNum + 1,
          storageKey: restoredStorageKey,
          approvalStatus: 'PENDING',
          scanStatus: 'PENDING_SCAN',
          processingState: 'PENDING_SCAN',
          scanEngine: null,
          scannedAt: null,
          secondScannedAt: null,
          embeddingModel: null,
          embeddingDimensions: null,
          pageCount: null,
          chunkCount: null,
          lastErrorCode: null,
          retentionExpiresAt: null,
          isCurrentApproved: false,
          reviewedBy: null,
          reviewedAt: null,
          rejectionReason: null,
          createdAt: now,
        },
        now,
      );
      if (!updated) {
        sendError(res, 404, 'NOT_FOUND', 'Document not found.');
        return;
      }

      await recordAudit({
        actorUserId: req.user!.id,
        actorRole: 'ADMIN',
        action: 'DOCUMENT_VERSION_RESTORED',
        targetType: 'DOCUMENT',
        targetId: doc.id,
        summary: `Restored version #${target.versionNumber} as new PENDING_SCAN version #${maxVersionNum + 1}; prior scan clearance reset so fresh scanning is required before approval.`,
        requestId: req.requestId,
      });

      sendSuccess(
        res,
        { document: toPublicDocument(updated) },
        'Version restored as pending review (fresh ClamAV scan required before approval)',
      );
    } catch (err) {
      next(err);
    }
  },
);

// Audit logs (no private chat/note content)
adminRouter.get('/audit-logs', async (req: AuthenticatedRequest, res: Response, next) => {
  try {
    const action = typeof req.query.action === 'string' ? req.query.action : undefined;
    const actorRole = typeof req.query.actorRole === 'string' ? req.query.actorRole : undefined;
    const logs = await getRepository().listAuditLogs({ action, actorRole });
    sendSuccess(res, { logs }, 'Audit logs retrieved');
  } catch (err) {
    next(err);
  }
});

// Usage limits
adminRouter.get('/usage-limits', async (_req: AuthenticatedRequest, res: Response, next) => {
  try {
    sendSuccess(res, { limits: await getRepository().getUsageLimits() }, 'Usage limits retrieved');
  } catch (err) {
    next(err);
  }
});

adminRouter.patch('/usage-limits', async (req: AuthenticatedRequest, res: Response, next) => {
  try {
    const parsed = usageLimitsSchema.parse(req.body);
    const updated = await getRepository().updateUsageLimits(parsed);
    await recordAudit({
      actorUserId: req.user!.id,
      actorRole: 'ADMIN',
      action: 'USAGE_LIMITS_UPDATED',
      targetType: 'LIMITS',
      targetId: 'global',
      summary: 'Updated daily usage quotas.',
      requestId: req.requestId,
    });
    sendSuccess(res, { limits: updated }, 'Usage limits updated');
  } catch (err) {
    next(err);
  }
});

// Model configuration
adminRouter.get('/model-config', async (_req: AuthenticatedRequest, res: Response, next) => {
  try {
    sendSuccess(
      res,
      { config: await getRepository().getModelConfig() },
      'Model configuration retrieved',
    );
  } catch (err) {
    next(err);
  }
});

adminRouter.patch('/model-config', async (req: AuthenticatedRequest, res: Response, next) => {
  try {
    const parsed = modelConfigSchema.parse(req.body);
    const updated = await getRepository().updateModelConfig(parsed);
    await recordAudit({
      actorUserId: req.user!.id,
      actorRole: 'ADMIN',
      action: 'MODEL_CONFIG_UPDATED',
      targetType: 'MODEL',
      targetId: 'global',
      summary: 'Updated allow-listed model configuration.',
      requestId: req.requestId,
    });
    sendSuccess(res, { config: updated }, 'Model configuration updated');
  } catch (err) {
    next(err);
  }
});
