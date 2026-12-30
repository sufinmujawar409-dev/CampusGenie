import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import type { Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { env } from '../config/env';
import { AppError } from './apiResponse';
import {
  DocumentChunkEntity,
  DocumentEntity,
  PublicDocument,
  PublicDocumentChunk,
  PublicUser,
  UserEntity,
  UserRole,
} from '../types/domain';

export const SESSION_COOKIE_NAME = 'cg_session';

export interface AccessTokenPayload {
  sub: string;
  role: UserRole;
  collegeId: string;
  tv: number;
  jti: string;
  exp?: number;
}

export function toPublicUser(user: UserEntity): PublicUser {
  const {
    passwordHash: _ph,
    collegeStudentId: _studentId,
    tokenVersion: _tv,
    adminPasscodeHash: _aph,
    adminPasscodeFingerprint: _apf,
    adminFailedAttempts: _afa,
    adminLockedUntil: _alu,
    ...rest
  } = user;
  return rest;
}

export function toPublicDocument(doc: DocumentEntity): PublicDocument {
  return {
    ...doc,
    versions: doc.versions.map(({ storageKey: _sk, ...rest }) => rest),
  };
}

export function toPublicDocumentChunk(chunk: DocumentChunkEntity): PublicDocumentChunk {
  const { embedding: _emb, ...rest } = chunk;
  return rest;
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export async function hashPassword(plain: string): Promise<string> {
  return bcrypt.hash(plain, env.bcryptRounds);
}

export async function verifyPassword(plain: string, hash: string): Promise<boolean> {
  return bcrypt.compare(plain, hash);
}

/**
 * Generates an exact 10-digit numeric Admin passcode string using CSPRNG (`crypto.randomInt`),
 * preserving leading zeroes. Never uses Math.random().
 */
export function generateNumericAdminPasscode(): string {
  let passcode = '';
  for (let i = 0; i < 10; i++) {
    passcode += String(crypto.randomInt(0, 10));
  }
  return passcode;
}

export function isValidAdminPasscodeFormat(value: unknown): value is string {
  return typeof value === 'string' && /^\d{10}$/.test(value);
}

/**
 * Returns true only when PASSCODE_PEPPER is explicitly configured, at least 32 characters,
 * and strictly distinct from JWT_SECRET. Never falls back to JWT_SECRET.
 */
export function isPasscodePepperConfigured(): boolean {
  const pepper = env.adminSecurity.passcodePepper;
  return (
    env.adminSecurity.passcodePepperConfigured &&
    typeof pepper === 'string' &&
    pepper.length >= 32 &&
    !constantTimeEquals(pepper, env.jwtSecret)
  );
}

/**
 * Fails closed with HTTP 503 if PASSCODE_PEPPER is missing, too short (< 32 chars),
 * or matches JWT_SECRET.
 */
export function requirePasscodePepper(): string {
  if (!isPasscodePepperConfigured()) {
    throw new AppError(
      503,
      'SERVER_ERROR',
      'PASSCODE_PEPPER is not properly configured on the server. Configure a dedicated secret (minimum 32 characters, separate from JWT_SECRET).',
    );
  }
  return env.adminSecurity.passcodePepper;
}

/**
 * Computes a domain-separated HMAC-SHA256 keyed pre-hash (64 hex chars, safely within bcrypt's
 * 72-byte limit) so bcrypt always receives a server-peppered digest and preserves its unique salt.
 */
function computePasscodePrehash(passcode: string, pepper: string): string {
  return crypto
    .createHmac('sha256', pepper)
    .update(`cg-admin-passcode-hash-v2:${passcode}`)
    .digest('hex');
}

/**
 * Computes a domain-separated HMAC-SHA256 fingerprint using the mandatory server-side
 * PASSCODE_PEPPER to enforce global passcode uniqueness without storing plaintext passcodes.
 */
export function computePasscodeFingerprint(passcode: string): string {
  if (!isValidAdminPasscodeFormat(passcode)) {
    throw new Error('Admin passcode must be exactly 10 numeric digits.');
  }
  const pepper = requirePasscodePepper();
  return crypto
    .createHmac('sha256', pepper)
    .update(`cg-admin-passcode-fingerprint-v2:${passcode}`)
    .digest('hex');
}

/**
 * Hashes an exact 10-digit Admin passcode string using a keyed HMAC-SHA256 pre-hash
 * (mandatory PASSCODE_PEPPER) followed by salted bcrypt.
 */
export async function hashAdminPasscode(passcode: string): Promise<string> {
  if (!isValidAdminPasscodeFormat(passcode)) {
    throw new Error('Admin passcode must be exactly 10 numeric digits.');
  }
  const pepper = requirePasscodePepper();
  const prehash = computePasscodePrehash(passcode, pepper);
  return bcrypt.hash(prehash, env.bcryptRounds);
}

/**
 * Verifies an exact 10-digit Admin passcode string against its peppered bcrypt hash.
 * Fails closed with HTTP 503 if PASSCODE_PEPPER is missing or invalid.
 */
export async function verifyAdminPasscode(passcode: string, hash: string): Promise<boolean> {
  const pepper = requirePasscodePepper();
  if (!isValidAdminPasscodeFormat(passcode) || typeof hash !== 'string' || !hash) {
    return false;
  }
  const prehash = computePasscodePrehash(passcode, pepper);
  return bcrypt.compare(prehash, hash);
}

/**
 * Constant-time string comparison over equal-length SHA-256 digests so
 * secret length and prefix mismatches cannot leak timing information.
 */
export function constantTimeEquals(a: string, b: string): boolean {
  const digestA = crypto.createHash('sha256').update(a).digest();
  const digestB = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(digestA, digestB);
}

export function parseCookieHeader(header: string | undefined): Record<string, string> {
  const cookies: Record<string, string> = {};
  if (!header) return cookies;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (!key) continue;
    try {
      cookies[key] = decodeURIComponent(val);
    } catch {
      cookies[key] = val;
    }
  }
  return cookies;
}

function isRequestHttps(req: Request): boolean {
  if (req.secure) return true;
  const proto = req.headers['x-forwarded-proto'];
  if (typeof proto === 'string') {
    return proto.split(',')[0].trim().toLowerCase() === 'https';
  }
  return false;
}

export function setSessionCookie(req: Request, res: Response, token: string): void {
  const maxAgeSec = Math.floor(env.jwtAccessTtlMs / 1000);
  const useCrossSiteSecure = env.isProduction || isRequestHttps(req);
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/api/v1',
    `Max-Age=${maxAgeSec}`,
    'HttpOnly',
    useCrossSiteSecure ? 'SameSite=None' : 'SameSite=Lax',
  ];
  if (useCrossSiteSecure) {
    parts.push('Secure', 'Partitioned');
  }
  res.append('Set-Cookie', parts.join('; '));
}

export function clearSessionCookie(req: Request, res: Response): void {
  const useCrossSiteSecure = env.isProduction || isRequestHttps(req);
  const parts = [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/api/v1',
    'Max-Age=0',
    'HttpOnly',
    useCrossSiteSecure ? 'SameSite=None' : 'SameSite=Lax',
  ];
  if (useCrossSiteSecure) {
    parts.push('Secure', 'Partitioned');
  }
  res.append('Set-Cookie', parts.join('; '));
}

export function signAccessToken(user: UserEntity): {
  token: string;
  jti: string;
  expiresAt: string;
} {
  const jti = crypto.randomUUID();
  const expiresAt = new Date(Date.now() + env.jwtAccessTtlMs).toISOString();
  const payload: Omit<AccessTokenPayload, 'exp'> = {
    sub: user.id,
    role: user.role,
    collegeId: user.collegeId,
    tv: user.tokenVersion,
    jti,
  };
  const token = jwt.sign(payload, env.jwtSecret, {
    expiresIn: env.jwtAccessTtl as jwt.SignOptions['expiresIn'],
    issuer: env.jwtIssuer,
    audience: env.jwtAudience,
    algorithm: 'HS256',
  });
  return { token, jti, expiresAt };
}

export function verifyAccessToken(token: string): AccessTokenPayload {
  return jwt.verify(token, env.jwtSecret, {
    issuer: env.jwtIssuer,
    audience: env.jwtAudience,
    algorithms: ['HS256'],
  }) as AccessTokenPayload;
}

export function generateOpaqueToken(): { rawToken: string; tokenHash: string } {
  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashOpaqueToken(rawToken);
  return { rawToken, tokenHash };
}

export function hashOpaqueToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

/**
 * Escapes regex metacharacters so user search terms cannot trigger ReDoS or pattern injection.
 */
export function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Recursively detects keys starting with '$' or containing '.' to block NoSQL operator injection.
 */
export function containsUnsafeMongoKeys(value: unknown, depth = 0): boolean {
  if (depth > 10 || value === null || typeof value !== 'object') return false;
  if (Array.isArray(value)) {
    return value.some((item) => containsUnsafeMongoKeys(item, depth + 1));
  }
  for (const key of Object.keys(value as Record<string, unknown>)) {
    if (key.startsWith('$') || key.includes('.') || key === '__proto__' || key === 'constructor') {
      return true;
    }
    if (containsUnsafeMongoKeys((value as Record<string, unknown>)[key], depth + 1)) {
      return true;
    }
  }
  return false;
}
