import { env } from '../config/env';
import type { CampusGenieRepository } from '../repositories/interfaces';
import type { AdminSetupTokenEntity, AdminSetupTokenPurpose } from '../types/domain';
import {
  computePasscodeFingerprint,
  generateNumericAdminPasscode,
  generateOpaqueToken,
  hashAdminPasscode,
} from '../utils/security';

export interface GeneratedPasscodeBundle {
  /** Plaintext 10-digit numeric passcode string. Reveal ONCE to the Admin, never persist or log. */
  passcode: string;
  /** Salted bcrypt hash suitable for storage on UserEntity.adminPasscodeHash. */
  passcodeHash: string;
  /** Server-peppered HMAC-SHA256 fingerprint for global uniqueness enforcement. */
  passcodeFingerprint: string;
}

/**
 * Generates a globally unique, cryptographically secure 10-digit numeric Admin passcode string
 * (preserving leading zeroes) along with its salted bcrypt hash and HMAC uniqueness fingerprint.
 */
export async function generateUniqueAdminPasscode(
  repo: CampusGenieRepository,
  maxAttempts = 10,
): Promise<GeneratedPasscodeBundle> {
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const passcode = generateNumericAdminPasscode();
    const passcodeFingerprint = computePasscodeFingerprint(passcode);
    const existing = await repo.findAdminByPasscodeFingerprint(passcodeFingerprint);
    if (!existing) {
      const passcodeHash = await hashAdminPasscode(passcode);
      return { passcode, passcodeHash, passcodeFingerprint };
    }
  }
  throw new Error('Unable to generate a unique Admin passcode after repeated attempts.');
}

/**
 * Generates and stores a single-use SHA-256-hashed Admin setup/verification/invite/reset token.
 * Raw token is returned only to the caller for out-of-band delivery and is NEVER persisted or logged.
 */
export async function issueAdminSetupToken(
  repo: CampusGenieRepository,
  params: {
    purpose: AdminSetupTokenPurpose;
    email: string;
    userId: string | null;
    invitedBy: string | null;
    preVerified?: boolean;
    ttlMs?: number;
  },
): Promise<{ rawToken: string; tokenHash: string; expiresAt: string }> {
  const { rawToken, tokenHash } = generateOpaqueToken();
  const now = new Date();
  const expiresAt = new Date(
    now.getTime() + (params.ttlMs ?? env.adminSecurity.setupTokenTtlMs),
  ).toISOString();
  const record: AdminSetupTokenEntity = {
    tokenHash,
    purpose: params.purpose,
    email: params.email.trim().toLowerCase(),
    userId: params.userId,
    invitedBy: params.invitedBy,
    createdAt: now.toISOString(),
    expiresAt,
    verifiedAt: params.preVerified ? now.toISOString() : null,
    usedAt: null,
  };
  await repo.saveAdminSetupToken(record);
  return { rawToken, tokenHash, expiresAt };
}
