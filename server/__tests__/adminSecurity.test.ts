import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type { Server } from 'node:http';
import { createApp } from '../../server';
import { env } from '../config/env';
import { configureStorageForTest } from '../repositories';
import { MemoryRepository } from '../repositories/memoryRepository';
import { issueAdminSetupToken } from '../security/adminPasscodeService';
import { setEmailTransportFactoryForTest } from '../services/emailService';
import {
  SESSION_COOKIE_NAME,
  computePasscodeFingerprint,
  generateNumericAdminPasscode,
  hashAdminPasscode,
  hashPassword,
  isPasscodePepperConfigured,
  isValidAdminPasscodeFormat,
  verifyAdminPasscode,
} from '../utils/security';
import { COLLEGE_ID } from '../types/domain';

interface JsonResp<T = Record<string, unknown>> {
  status: number;
  headers: Headers;
  body: { success: boolean; data?: T; error?: { code: string; message: string }; message?: string };
}

async function reqJson<T = Record<string, unknown>>(
  baseUrl: string,
  path: string,
  init: RequestInit = {},
  clientIp = '10.10.0.1',
): Promise<JsonResp<T>> {
  const res = await fetch(`${baseUrl}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      'X-Forwarded-For': clientIp,
      ...(init.headers ?? {}),
    },
  });
  const body = (await res.json()) as JsonResp<T>['body'];
  return { status: res.status, headers: res.headers, body };
}

function extractSessionCookie(headers: Headers): string | null {
  const raw = headers.getSetCookie ? headers.getSetCookie() : [headers.get('set-cookie') || ''];
  for (const entry of raw) {
    if (!entry) continue;
    if (entry.startsWith(`${SESSION_COOKIE_NAME}=`)) {
      return entry;
    }
  }
  return null;
}

async function runTests() {
  const repo = new MemoryRepository();
  configureStorageForTest('memory', repo);

  // Configure ephemeral test-only bootstrap settings on env in memory (never real secrets)
  const testBootstrapSecret = crypto.randomBytes(32).toString('hex');
  const testPasscodePepper = crypto.randomBytes(32).toString('hex');
  const testInitialAdminEmail = 'chief.admin@klebcagokak.edu.in';
  const origAdminSecurity = { ...env.adminSecurity };

  const app = createApp();
  const server: Server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const address = server.address();
  assert(address && typeof address === 'object');
  const baseUrl = `http://127.0.0.1:${address.port}/api/v1`;

  let passed = 0;
  const test = async (name: string, fn: () => Promise<void> | void) => {
    await fn();
    passed++;
    console.log(`  PASS: ${name}`);
  };

  let initialAdminPasscode = '';
  let initialAdminToken = '';
  let initialAdminCookiePair = '';
  let initialAdminId = '';
  let secondAdminPasscode = '';
  let secondAdminId = '';
  // Student token is issued only after roster match and OTP verification.
  let verifiedStudentEmail = '';
  let teacherToken = '';

  try {
    await test('Student email OTP attempt tracking locks after five incorrect attempts', async () => {
      const createdAt = new Date().toISOString();
      const tokenHash = crypto.randomBytes(32).toString('hex');
      await repo.saveAdminSetupToken({
        tokenHash, purpose: 'STUDENT_EMAIL_VERIFY', email: 'otp.test@example.com',
        userId: 'otp-test-user', invitedBy: null, createdAt,
        expiresAt: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
        verifiedAt: null, usedAt: null, failedAttempts: 0, resendCount: 0, lastSentAt: createdAt,
      });
      const latest = await repo.findLatestStudentEmailOtp('otp.test@example.com');
      assert.equal(latest?.tokenHash, tokenHash);
      for (let attempt = 1; attempt <= 5; attempt++) {
        assert.equal(await repo.incrementStudentEmailOtpAttempts(tokenHash, 5), attempt);
      }
      assert.equal(await repo.incrementStudentEmailOtpAttempts(tokenHash, 5), null);
      assert.equal((await repo.findLatestStudentEmailOtp('otp.test@example.com'))?.failedAttempts, 5);
    });

    await test('A replacement student OTP makes the previous token unusable', async () => {
      const email = 'otp.resend@example.com';
      const oldHash = crypto.randomBytes(32).toString('hex');
      const newHash = crypto.randomBytes(32).toString('hex');
      const lastSentAt = new Date(Date.now() - 61_000).toISOString();
      const now = new Date().toISOString();
      const expiry = new Date(Date.now() + 10 * 60 * 1000).toISOString();
      await repo.saveAdminSetupToken({
        tokenHash: oldHash, purpose: 'STUDENT_EMAIL_VERIFY', email, userId: 'otp-resend-user',
        invitedBy: null, createdAt: lastSentAt, expiresAt: expiry, verifiedAt: null, usedAt: null,
        failedAttempts: 0, resendCount: 0, lastSentAt,
      });
      assert.equal(await repo.claimStudentEmailOtpResend(oldHash, now, 60_000, 3), true);
      await repo.saveAdminSetupToken({
        tokenHash: newHash, purpose: 'STUDENT_EMAIL_VERIFY', email, userId: 'otp-resend-user',
        invitedBy: null, createdAt: new Date(Date.now() + 2).toISOString(), expiresAt: expiry,
        verifiedAt: null, usedAt: null, resendCount: 1, lastSentAt: now,
      });
      assert.equal(await repo.consumeAdminSetupToken(oldHash, new Date().toISOString(), 'STUDENT_EMAIL_VERIFY'), null,
        'The replaced OTP must already be consumed');
      assert.equal((await repo.findLatestStudentEmailOtp(email))?.tokenHash, newHash);
      assert.notEqual(await repo.consumeAdminSetupToken(newHash, new Date().toISOString(), 'STUDENT_EMAIL_VERIFY'), null,
        'The replacement OTP should remain usable');
    });

    await test('Concurrent OTP resend claims allow only one request', async () => {
      const email = 'otp.concurrent@example.com';
      const tokenHash = crypto.randomBytes(32).toString('hex');
      const lastSentAt = new Date(Date.now() - 61_000).toISOString();
      await repo.saveAdminSetupToken({
        tokenHash, purpose: 'STUDENT_EMAIL_VERIFY', email, userId: 'otp-concurrent-user',
        invitedBy: null, createdAt: lastSentAt, expiresAt: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
        verifiedAt: null, usedAt: null, failedAttempts: 0, resendCount: 0, lastSentAt,
      });
      const claims = await Promise.all([
        repo.claimStudentEmailOtpResend(tokenHash, new Date().toISOString(), 60_000, 3),
        repo.claimStudentEmailOtpResend(tokenHash, new Date().toISOString(), 60_000, 3),
      ]);
      assert.equal(claims.filter(Boolean).length, 1, 'Only one concurrent resend may claim the current OTP');
      assert.equal((await repo.findAdminSetupTokenByHash(tokenHash))?.resendCount, 1);
    });

    await test('OTP resend cooldown and maximum resend count are enforced by the repository', async () => {
      const now = new Date().toISOString();
      const freshHash = crypto.randomBytes(32).toString('hex');
      await repo.saveAdminSetupToken({
        tokenHash: freshHash, purpose: 'STUDENT_EMAIL_VERIFY', email: 'otp.cooldown@example.com',
        userId: 'otp-cooldown-user', invitedBy: null, createdAt: now,
        expiresAt: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
        verifiedAt: null, usedAt: null, failedAttempts: 0, resendCount: 0, lastSentAt: now,
      });
      assert.equal(await repo.claimStudentEmailOtpResend(freshHash, now, 60_000, 3), false,
        'A resend inside the 60-second cooldown must be rejected');

      const cappedHash = crypto.randomBytes(32).toString('hex');
      const oldSentAt = new Date(Date.now() - 61_000).toISOString();
      await repo.saveAdminSetupToken({
        tokenHash: cappedHash, purpose: 'STUDENT_EMAIL_VERIFY', email: 'otp.capped@example.com',
        userId: 'otp-capped-user', invitedBy: null, createdAt: oldSentAt,
        expiresAt: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
        verifiedAt: null, usedAt: null, failedAttempts: 0, resendCount: 3, lastSentAt: oldSentAt,
      });
      assert.equal(await repo.claimStudentEmailOtpResend(cappedHash, now, 60_000, 3), false,
        'A fourth resend must be rejected');
    });

    await test('Failed OTP replacement storage restores the previous code and resend allowance', async () => {
      const email = 'otp.rollback@example.com';
      const tokenHash = crypto.randomBytes(32).toString('hex');
      const lastSentAt = new Date(Date.now() - 61_000).toISOString();
      const claimedAt = new Date().toISOString();
      await repo.saveAdminSetupToken({
        tokenHash, purpose: 'STUDENT_EMAIL_VERIFY', email, userId: 'otp-rollback-user',
        invitedBy: null, createdAt: lastSentAt, expiresAt: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
        verifiedAt: null, usedAt: null, failedAttempts: 0, resendCount: 1, lastSentAt,
      });
      assert.equal(await repo.claimStudentEmailOtpResend(tokenHash, claimedAt, 60_000, 3), true);
      assert.equal(await repo.rollbackStudentEmailOtpResend(tokenHash, claimedAt, lastSentAt, 1), true);
      const restored = await repo.findLatestStudentEmailOtp(email);
      assert.equal(restored?.tokenHash, tokenHash);
      assert.equal(restored?.usedAt, null);
      assert.equal(restored?.lastSentAt, lastSentAt);
      assert.equal(restored?.resendCount, 1);
    });

    await test('Expired student email OTP cannot accumulate attempts', async () => {
      const tokenHash = crypto.randomBytes(32).toString('hex');
      await repo.saveAdminSetupToken({
        tokenHash, purpose: 'STUDENT_EMAIL_VERIFY', email: 'otp.expired@example.com',
        userId: 'otp-expired-user', invitedBy: null,
        createdAt: new Date(Date.now() - 20 * 60 * 1000).toISOString(),
        expiresAt: new Date(Date.now() - 10 * 60 * 1000).toISOString(),
        verifiedAt: null, usedAt: null, failedAttempts: 0,
      });
      assert.equal(await repo.incrementStudentEmailOtpAttempts(tokenHash, 5), null);
    });

    await test('1. CSPRNG 10-digit passcode format, leading-zero support, and uniqueness', async () => {
      const sample = new Set<string>();
      let sawLeadingZero = false;
      for (let i = 0; i < 400; i++) {
        const code = generateNumericAdminPasscode();
        assert.equal(typeof code, 'string');
        assert.match(code, /^\d{10}$/, `Expected 10 digits, got ${code}`);
        assert.equal(isValidAdminPasscodeFormat(code), true);
        if (code.startsWith('0')) sawLeadingZero = true;
        sample.add(code);
      }
      assert.equal(sample.size, 400, 'Expected unique passcodes across 400 generations');
      assert.equal(sawLeadingZero, true, 'Expected leading zeroes to be preserved naturally');
      assert.equal(isValidAdminPasscodeFormat('0000123456'), true);
      assert.equal(isValidAdminPasscodeFormat('123456789'), false); // 9 digits
      assert.equal(isValidAdminPasscodeFormat('123456789a'), false); // non-numeric
      assert.equal(isValidAdminPasscodeFormat('12345678901'), false); // 11 digits
      assert.equal(isValidAdminPasscodeFormat('123456789012'), false); // legacy 12 digits rejected
      assert.equal(isValidAdminPasscodeFormat(1234567890), false); // number type rejected
    });

    await test('2. Bootstrap is disabled and safe when server secrets are unconfigured', async () => {
      env.adminSecurity.bootstrapSecret = '';
      env.adminSecurity.bootstrapSecretConfigured = false;
      env.adminSecurity.initialAdminEmail = '';
      env.adminSecurity.initialAdminEmailConfigured = false;
      env.adminSecurity.passcodePepper = '';
      env.adminSecurity.passcodePepperConfigured = false;

      const statusRes = await reqJson<Record<string, unknown>>(baseUrl, '/auth/bootstrap-status');
      assert.equal(statusRes.status, 200);
      assert.equal(statusRes.body.data?.configured, false);
      assert.equal(statusRes.body.data?.passcodePepperConfigured, false);
      assert.equal(statusRes.body.data?.allowed, false);
      assert.equal(statusRes.body.data?.adminExists, false);
      assert.equal(JSON.stringify(statusRes.body).includes(testInitialAdminEmail), false);
      assert.equal(JSON.stringify(statusRes.body).includes(testBootstrapSecret), false);
      assert.equal(JSON.stringify(statusRes.body).includes(testPasscodePepper), false);

      const attempt = await reqJson(baseUrl, '/auth/bootstrap/complete', {
        method: 'POST',
        body: JSON.stringify({
          name: 'Blocked Admin',
          email: testInitialAdminEmail,
          password: 'VeryStrongPassword#123',
          bootstrapSecret: testBootstrapSecret,
          verificationToken: crypto.randomBytes(32).toString('hex'),
        }),
      });
      assert.equal(attempt.status, 503);
    });

    // Enable configured test bootstrap settings with dedicated 64-char PASSCODE_PEPPER
    env.adminSecurity.bootstrapSecret = testBootstrapSecret;
    env.adminSecurity.bootstrapSecretConfigured = true;
    env.adminSecurity.initialAdminEmail = testInitialAdminEmail;
    env.adminSecurity.initialAdminEmailConfigured = true;
    env.adminSecurity.passcodePepper = testPasscodePepper;
    env.adminSecurity.passcodePepperConfigured = true;
    env.adminSecurity.lockoutMaxAttempts = 4;

    await test('3. Bootstrap rejects wrong secret, wrong email, and unverified token', async () => {
      const { rawToken } = await issueAdminSetupToken(repo, {
        purpose: 'INITIAL_BOOTSTRAP',
        email: testInitialAdminEmail,
        userId: null,
        invitedBy: 'TEST',
        preVerified: false,
      });

      const wrongSecret = await reqJson(baseUrl, '/auth/bootstrap/complete', {
        method: 'POST',
        body: JSON.stringify({
          name: 'Chief Admin',
          email: testInitialAdminEmail,
          password: 'VeryStrongPassword#123',
          bootstrapSecret: crypto.randomBytes(24).toString('hex'),
          verificationToken: rawToken,
        }),
      });
      assert.equal(wrongSecret.status, 403);

      const wrongEmail = await reqJson(baseUrl, '/auth/bootstrap/complete', {
        method: 'POST',
        body: JSON.stringify({
          name: 'Chief Admin',
          email: 'attacker@klebcagokak.edu.in',
          password: 'VeryStrongPassword#123',
          bootstrapSecret: testBootstrapSecret,
          verificationToken: rawToken,
        }),
      });
      assert.equal(wrongEmail.status, 403);

      const unverified = await reqJson(baseUrl, '/auth/bootstrap/complete', {
        method: 'POST',
        body: JSON.stringify({
          name: 'Chief Admin',
          email: testInitialAdminEmail,
          password: 'VeryStrongPassword#123',
          bootstrapSecret: testBootstrapSecret,
          verificationToken: rawToken,
        }),
      });
      assert.equal(unverified.status, 400);

      // Verify email ownership
      const verified = await reqJson(baseUrl, '/auth/bootstrap/verify-email', {
        method: 'POST',
        body: JSON.stringify({ verificationToken: rawToken }),
      });
      assert.equal(verified.status, 200);
      assert.equal(verified.body.data?.emailVerified, true);

      // Save token for concurrency test next
      (globalThis as Record<string, unknown>).__cgTestBootstrapToken = rawToken;
    });

    await test('4. Concurrent bootstrap attempts allow strictly ONE winner and permanently disable bootstrap', async () => {
      const rawToken = String((globalThis as Record<string, unknown>).__cgTestBootstrapToken);
      const makeAttempt = (suffix: number) =>
        reqJson<{
          user: { id: string; role: string; adminPasscodeHash?: string; adminPasscodeFingerprint?: string };
          token: string;
          initialPasscode: string;
          revealOnce: boolean;
        }>(baseUrl, '/auth/bootstrap/complete', {
          method: 'POST',
          body: JSON.stringify({
            name: `Chief Admin ${suffix}`,
            email: testInitialAdminEmail,
            password: 'VeryStrongPassword#123',
            bootstrapSecret: testBootstrapSecret,
            verificationToken: rawToken,
          }),
        });

      const results = await Promise.all([makeAttempt(1), makeAttempt(2), makeAttempt(3), makeAttempt(4)]);
      const winners = results.filter((r) => r.status === 201);
      const losers = results.filter((r) => r.status !== 201);
      assert.equal(winners.length, 1, `Expected strictly 1 winner, got ${winners.length}`);
      assert.equal(losers.length, 3);

      const winner = winners[0];
      const setCookie = extractSessionCookie(winner.headers);
      assert(setCookie && /HttpOnly/i.test(setCookie), 'Expected HttpOnly session cookie');
      initialAdminCookiePair = setCookie.split(';')[0];

      initialAdminId = winner.body.data!.user.id;
      initialAdminToken = winner.body.data!.token;
      initialAdminPasscode = winner.body.data!.initialPasscode;
      assert.equal(winner.body.data!.revealOnce, true);
      assert.match(initialAdminPasscode, /^\d{10}$/);
      assert.equal(winner.body.data!.user.adminPasscodeHash, undefined);
      assert.equal(winner.body.data!.user.adminPasscodeFingerprint, undefined);

      // Verify stored hash is NOT plaintext and fingerprint matches HMAC
      const stored = await repo.findUserById(initialAdminId);
      assert(stored && stored.adminPasscodeHash && stored.adminPasscodeFingerprint);
      assert.notEqual(stored.adminPasscodeHash, initialAdminPasscode);
      assert.equal(stored.adminPasscodeHash.startsWith('$2'), true);
      assert.equal(stored.adminPasscodeFingerprint, computePasscodeFingerprint(initialAdminPasscode));

      // Repeat bootstrap is permanently rejected even with a brand new verified token
      const { rawToken: secondToken } = await issueAdminSetupToken(repo, {
        purpose: 'INITIAL_BOOTSTRAP',
        email: testInitialAdminEmail,
        userId: null,
        invitedBy: 'TEST',
        preVerified: true,
      });
      const repeat = await reqJson(baseUrl, '/auth/bootstrap/complete', {
        method: 'POST',
        body: JSON.stringify({
          name: 'Second Attempt',
          email: testInitialAdminEmail,
          password: 'VeryStrongPassword#123',
          bootstrapSecret: testBootstrapSecret,
          verificationToken: secondToken,
        }),
      });
      assert.equal(repeat.status, 403);

      const statusAfter = await reqJson<Record<string, unknown>>(baseUrl, '/auth/bootstrap-status');
      assert.equal(statusAfter.body.data?.passcodePepperConfigured, true);
      assert.equal(statusAfter.body.data?.permanentlyDisabled, true);
      assert.equal(statusAfter.body.data?.allowed, false);
      assert.equal(JSON.stringify(statusAfter.body).includes(testInitialAdminEmail), false);
      assert.equal(JSON.stringify(statusAfter.body).includes(testPasscodePepper), false);
    });

    await test('5. HttpOnly cookie auth works without Bearer header and blocks cross-site CSRF', async () => {
      const meWithCookie = await reqJson<{ user: Record<string, unknown> }>(baseUrl, '/users/me', {
        headers: { Cookie: initialAdminCookiePair },
      });
      assert.equal(meWithCookie.status, 200);
      assert.equal(meWithCookie.body.data?.user.adminPasscodeHash, undefined);
      assert.equal(meWithCookie.body.data?.user.adminPasscodeFingerprint, undefined);
      assert.equal(meWithCookie.body.data?.user.adminFailedAttempts, undefined);
      assert.equal(meWithCookie.body.data?.user.adminLockedUntil, undefined);

      // Cookie-authenticated mutation without Origin or X-Requested-With is blocked
      const csrfBlocked = await reqJson(baseUrl, '/users/me', {
        method: 'PATCH',
        headers: { Cookie: initialAdminCookiePair },
        body: JSON.stringify({ name: 'Should Be Blocked' }),
      });
      assert.equal(csrfBlocked.status, 403);

      // Cookie-authenticated mutation with X-Requested-With succeeds
      const csrfAllowed = await reqJson<{ user: { name: string } }>(baseUrl, '/users/me', {
        method: 'PATCH',
        headers: { Cookie: initialAdminCookiePair, 'X-Requested-With': 'CampusGenie-Web' },
        body: JSON.stringify({ name: 'Chief Admin Updated' }),
      });
      assert.equal(csrfAllowed.status, 200);
      assert.equal(csrfAllowed.body.data?.user.name, 'Chief Admin Updated');
    });

    await test('6. Admin login requires password + exact 10-digit passcode and distinguishes errors safely', async () => {
      const unknownEmail = await reqJson(baseUrl, '/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email: 'nobody@klebcagokak.edu.in', password: 'Password123!' }),
      });
      assert.equal(unknownEmail.status, 401);
      assert.equal(unknownEmail.body.error?.message, 'Invalid credentials.');

      const missingPasscode = await reqJson(baseUrl, '/auth/login', {
        method: 'POST',
        body: JSON.stringify({
          email: testInitialAdminEmail,
          password: 'VeryStrongPassword#123',
        }),
      });
      assert.equal(missingPasscode.status, 401);
      assert.match(missingPasscode.body.error?.message ?? '', /10-digit/i);

      const legacyTwelveDigit = await reqJson(baseUrl, '/auth/login', {
        method: 'POST',
        body: JSON.stringify({
          email: testInitialAdminEmail,
          password: 'VeryStrongPassword#123',
          adminPasscode: '012345678912',
        }),
      });
      assert.equal(legacyTwelveDigit.status, 401);
      assert.match(legacyTwelveDigit.body.error?.message ?? '', /10-digit/i);

      const badPassword = await reqJson(baseUrl, '/auth/login', {
        method: 'POST',
        body: JSON.stringify({
          email: testInitialAdminEmail,
          password: 'WrongPassword#999',
          adminPasscode: initialAdminPasscode,
        }),
      });
      assert.equal(badPassword.status, 401);
      assert.match(badPassword.body.error?.message ?? '', /password/i);

      const badPasscode = await reqJson(baseUrl, '/auth/login', {
        method: 'POST',
        body: JSON.stringify({
          email: testInitialAdminEmail,
          password: 'VeryStrongPassword#123',
          adminPasscode: '0000000000' === initialAdminPasscode ? '1111111111' : '0000000000',
        }),
      });
      assert.equal(badPasscode.status, 401);
      assert.match(badPasscode.body.error?.message ?? '', /passcode/i);

      const success = await reqJson<{ token: string }>(baseUrl, '/auth/login', {
        method: 'POST',
        body: JSON.stringify({
          email: testInitialAdminEmail,
          password: 'VeryStrongPassword#123',
          adminPasscode: initialAdminPasscode,
        }),
      });
      assert.equal(success.status, 200);
      initialAdminToken = success.body.data!.token;
    });

    await test('7. Lockout triggers after max failed Admin attempts and resets after recovery', async () => {
      const wrongCode = '0000000000' === initialAdminPasscode ? '9999999999' : '0000000000';
      let lastStatus = 0;
      for (let i = 0; i < 4; i++) {
        const res = await reqJson(baseUrl, '/auth/login', {
          method: 'POST',
          body: JSON.stringify({
            email: testInitialAdminEmail,
            password: 'VeryStrongPassword#123',
            adminPasscode: wrongCode,
          }),
        });
        lastStatus = res.status;
      }
      assert.equal(lastStatus, 429, 'Expected lockout (429) on reaching max failed attempts');

      // Even correct credentials fail while locked
      const whileLocked = await reqJson(baseUrl, '/auth/login', {
        method: 'POST',
        body: JSON.stringify({
          email: testInitialAdminEmail,
          password: 'VeryStrongPassword#123',
          adminPasscode: initialAdminPasscode,
        }),
      });
      assert.equal(whileLocked.status, 429);

      // Clear lockout in repo to proceed testing other flows
      await repo.updateUser(initialAdminId, { adminFailedAttempts: 0, adminLockedUntil: null });
    });

    await test('8. Student signup requires roster details and Teacher remains isolated from Admin privileges', async () => {
      // Role injection rejected on public registration
      const roleInjection = await reqJson(baseUrl, '/auth/register', {
        method: 'POST',
        body: JSON.stringify({
          name: 'Sneaky User',
          email: 'sneaky@klebcagokak.edu.in',
          password: 'Password#1234',
          role: 'ADMIN',
        }),
      });
      assert.equal(roleInjection.status, 400);

      // Student signup now requires an Admin-approved roster match and email OTP.
      // Requests missing the roster identity and course must not create an active account.
      const stuReg = await reqJson(
        baseUrl,
        '/auth/register',
        {
          method: 'POST',
          body: JSON.stringify({
            name: 'Asha Student',
            email: 'asha.student@gmail.com',
            password: 'StudentPassword#1',
          }),
        },
        '10.10.0.8',
      );
      assert.equal(stuReg.status, 400);
      assert.equal(await repo.findUserByEmail('asha.student@gmail.com'), null);

      const stuLogin = await reqJson(
        baseUrl,
        '/auth/login',
        {
          method: 'POST',
          body: JSON.stringify({
            email: 'asha.student@gmail.com',
            password: 'StudentPassword#1',
          }),
        },
        '10.10.0.8',
      );
      assert.equal(stuLogin.status, 401);

      // Exercise the complete student signup + email OTP flow using a fake SMTP
      // transport. No real email is sent and no real SMTP credentials are used.
      const existingBca = (await repo.listAcademicCourses()).find((course) => course.codeNormalized === 'BCA');
      const courseId = existingBca?.id ?? 'test-course-bca';
      if (!existingBca) {
        const now = new Date().toISOString();
        await repo.createAcademicCourse({
          id: courseId,
          collegeId: COLLEGE_ID,
          code: 'BCA',
          codeNormalized: 'BCA',
          name: 'Bachelor of Computer Applications',
          degreeLevel: 'UG',
          durationYears: null,
          expectedSemesters: null,
          description: 'Test course for student OTP registration.',
          universityAffiliation: 'Test',
          status: 'ACTIVE',
          verificationStatus: 'NOT_YET_VERIFIED',
          sourceInfo: null,
          createdBy: initialAdminId,
          updatedBy: initialAdminId,
          createdAt: now,
          updatedAt: now,
        });
      } else if (existingBca.status !== 'ACTIVE') {
        await repo.updateAcademicCourse(existingBca.id, { status: 'ACTIVE' });
      }

      const studentEmail = 'otp.flow.student@gmail.com';
      const studentId = 'CG-OTP-001';
      const rosterNow = new Date().toISOString();
      const existingSemester = (await repo.listAcademicSemestersByCourse(courseId))
        .find((semester) => semester.semesterNumber === 1 && semester.academicYear === '2026-27');
      const registeredSemester = existingSemester ?? await repo.createAcademicSemester({
        id: 'sem-otp-flow-test',
        collegeId: COLLEGE_ID,
        courseId,
        semesterNumber: 1,
        name: 'Semester 1',
        academicYear: '2026-27',
        syllabusScheme: 'TEST-ROSTER-OTP',
        publicationStatus: 'APPROVED',
        verificationStatus: 'VERIFIED_OFFICIAL',
        sourceInfo: null,
        submittedBy: initialAdminId,
        reviewedBy: initialAdminId,
        reviewedAt: rosterNow,
        rejectionReason: null,
        createdAt: rosterNow,
        updatedAt: rosterNow,
      });
      await repo.saveStudentRosterRecords([{
        id: studentId,
        collegeId: COLLEGE_ID,
        fullName: 'Asha OTP Student',
        courseId,
        semesterId: registeredSemester.id,
        semesterNumber: registeredSemester.semesterNumber,
        email: 'official-roster@example.test',
        academicYear: registeredSemester.academicYear,
        isEligible: true,
        createdAt: rosterNow,
        updatedAt: rosterNow,
      }]);

      const originalEmailProvider = env.emailDeliveryProvider;
      const originalSmtp = { ...env.smtp };
      let capturedOtp = '';
      let verifiedStudentToken = '';
      try {
        env.emailDeliveryProvider = 'smtp';
        env.smtp.host = 'smtp.test.invalid';
        env.smtp.port = 587;
        env.smtp.user = 'sender@example.com';
        env.smtp.appPassword = 'test-only-password';
        env.smtp.from = 'CampusGenie <sender@example.com>';
        env.smtp.configured = true;
        setEmailTransportFactoryForTest(() => ({
          sendMail: async (message) => {
            const text = String(message.text ?? '');
            const match = text.match(/verification code is (\d{6})/i);
            capturedOtp = match?.[1] ?? '';
            return { messageId: 'campusgenie-test-email', envelope: { from: 'sender@example.com', to: ['recipient@example.com'] } };
          },
        }));

        const wrongCaseRegistration = await reqJson(
          baseUrl,
          '/auth/register',
          {
            method: 'POST',
            body: JSON.stringify({
              email: studentEmail,
              password: 'StudentPassword#1',
              collegeStudentId: studentId.toLowerCase(),
            }),
          },
          '10.10.0.18',
        );
        assert.equal(wrongCaseRegistration.status, 400, 'Registration Number lookup must be exact and case-sensitive');

        const validRegistration = await reqJson(
          baseUrl,
          '/auth/register',
          {
            method: 'POST',
            body: JSON.stringify({
              email: studentEmail,
              password: 'StudentPassword#1',
              collegeStudentId: studentId,
            }),
          },
          '10.10.0.18',
        );
        assert.equal(validRegistration.status, 202);
        assert.equal(validRegistration.body.data?.verificationRequired, true);
        assert.match(capturedOtp, /^\d{6}$/);

        const pendingStudent = await repo.findUserByEmail(studentEmail);
        assert(pendingStudent);
        assert.equal(pendingStudent.accountStatus, 'DEACTIVATED');
        assert.equal(pendingStudent.emailVerifiedAt, null);
        assert.equal(pendingStudent.name, 'Asha OTP Student', 'Official roster name must override signup name');
        assert.equal(pendingStudent.registeredCourseId, courseId);
        assert.equal(pendingStudent.registeredSemesterId, registeredSemester.id);
        assert.equal(pendingStudent.registeredAcademicYear, registeredSemester.academicYear);

        const wrongOtp = await reqJson(
          baseUrl,
          '/auth/verify-student-email',
          {
            method: 'POST',
            body: JSON.stringify({ email: studentEmail, otp: '000000' === capturedOtp ? '111111' : '000000' }),
          },
          '10.10.0.18',
        );
        assert.equal(wrongOtp.status, 400);
        assert.equal((await repo.findUserByEmail(studentEmail))?.accountStatus, 'DEACTIVATED');

        const verifiedStudent = await reqJson<{ token: string; user: { id: string; role: string; accountStatus: string } }>(
          baseUrl,
          '/auth/verify-student-email',
          {
            method: 'POST',
            body: JSON.stringify({ email: studentEmail, otp: capturedOtp }),
          },
          '10.10.0.18',
        );
        assert.equal(verifiedStudent.status, 200);
        assert.equal(verifiedStudent.body.data?.user.role, 'STUDENT');
        assert.equal(verifiedStudent.body.data?.user.accountStatus, 'ACTIVE');
        verifiedStudentToken = verifiedStudent.body.data!.token;
        const activatedStudent = await repo.findUserByEmail(studentEmail);
        assert(activatedStudent?.emailVerifiedAt);
        assert.equal(activatedStudent?.accountStatus, 'ACTIVE');
        verifiedStudentEmail = studentEmail;

        const replayedOtp = await reqJson(
          baseUrl,
          '/auth/verify-student-email',
          {
            method: 'POST',
            body: JSON.stringify({ email: studentEmail, otp: capturedOtp }),
          },
          '10.10.0.18',
        );
        assert.equal(replayedOtp.status, 400);
      } finally {
        setEmailTransportFactoryForTest(null);
        env.emailDeliveryProvider = originalEmailProvider;
        Object.assign(env.smtp, originalSmtp);
      }

      // Create Teacher directly as Admin (allowed; ADMIN is blocked there)
      const blockedAdminDirect = await reqJson(
        baseUrl,
        '/admin/users',
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${initialAdminToken}` },
          body: JSON.stringify({
            name: 'Direct Admin',
            email: 'direct.admin@klebcagokak.edu.in',
            password: 'Password#1234',
            role: 'ADMIN',
          }),
        },
        '10.10.0.8',
      );
      assert.equal(blockedAdminDirect.status, 400);

      const teacherCreate = await reqJson<{ user: { id: string; role: string } }>(
        baseUrl,
        '/admin/users',
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${initialAdminToken}` },
          body: JSON.stringify({
            name: 'Prof. Kulkarni',
            email: 'kulkarni.teacher@klebcagokak.edu.in',
            password: 'TeacherPassword#1',
            role: 'TEACHER',
          }),
        },
        '10.10.0.8',
      );
      assert.equal(teacherCreate.status, 201);

      const teaLogin = await reqJson<{ token: string }>(
        baseUrl,
        '/auth/login',
        {
          method: 'POST',
          body: JSON.stringify({
            email: 'kulkarni.teacher@klebcagokak.edu.in',
            password: 'TeacherPassword#1',
          }),
        },
        '10.10.0.8',
      );
      assert.equal(teaLogin.status, 200);
      teacherToken = teaLogin.body.data!.token;

      // Student & Teacher must not read Admin roster/account governance data.
      for (const tok of [teacherToken, verifiedStudentToken]) {
        const usersBlocked = await reqJson(
          baseUrl,
          '/admin/users',
          { headers: { Authorization: `Bearer ${tok}` } },
          '10.10.0.8',
        );
        assert.equal(usersBlocked.status, 403);

        const rosterBlocked = await reqJson(
          baseUrl,
          '/admin/student-roster',
          { headers: { Authorization: `Bearer ${tok}` } },
          '10.10.0.8',
        );
        assert.equal(rosterBlocked.status, 403);

        const inviteBlocked = await reqJson(
          baseUrl,
          '/admin/admins/invite',
          {
            method: 'POST',
            headers: { Authorization: `Bearer ${tok}` },
            body: JSON.stringify({ email: 'evil@klebcagokak.edu.in' }),
          },
          '10.10.0.8',
        );
        assert.equal(inviteBlocked.status, 403);
      }

      // Direct elevation of Teacher to ADMIN is blocked
      const elevateBlocked = await reqJson(
        baseUrl,
        `/admin/users/${teacherCreate.body.data!.user.id}/role`,
        {
          method: 'PATCH',
          headers: { Authorization: `Bearer ${initialAdminToken}` },
          body: JSON.stringify({ role: 'ADMIN' }),
        },
        '10.10.0.8',
      );
      assert.equal(elevateBlocked.status, 400);
    });

    await test('9. Invite-only second Admin gets a distinct 10-digit passcode once; token replay fails', async () => {
      const inviteRes = await reqJson<{ inviteToken: string }>(
        baseUrl,
        '/admin/admins/invite',
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${initialAdminToken}` },
          body: JSON.stringify({ email: 'vice.admin@klebcagokak.edu.in' }),
        },
        '10.10.0.9',
      );
      assert.equal(inviteRes.status, 201);
      const inviteToken = inviteRes.body.data!.inviteToken;

      const acceptRes = await reqJson<{
        user: { id: string; role: string };
        initialPasscode: string;
        revealOnce: boolean;
      }>(
        baseUrl,
        '/auth/admin-invite/accept',
        {
          method: 'POST',
          body: JSON.stringify({
            token: inviteToken,
            name: 'Vice Admin',
            password: 'ViceAdminPassword#123',
          }),
        },
        '10.10.0.9',
      );
      assert.equal(acceptRes.status, 201);
      assert.equal(acceptRes.body.data!.user.role, 'ADMIN');
      assert.equal(acceptRes.body.data!.revealOnce, true);
      secondAdminId = acceptRes.body.data!.user.id;
      secondAdminPasscode = acceptRes.body.data!.initialPasscode;
      assert.match(secondAdminPasscode, /^\d{10}$/);
      assert.notEqual(secondAdminPasscode, initialAdminPasscode);

      // Replay fails
      const replay = await reqJson(
        baseUrl,
        '/auth/admin-invite/accept',
        {
          method: 'POST',
          body: JSON.stringify({
            token: inviteToken,
            name: 'Replay Admin',
            password: 'ViceAdminPassword#123',
          }),
        },
        '10.10.0.9',
      );
      assert.equal(replay.status, 400);
    });

    await test('10. Passcode rotation revokes old session & passcode; reset revokes target Admin sessions', async () => {
      const oldToken = initialAdminToken;
      const oldPasscode = initialAdminPasscode;

      const rotateRes = await reqJson<{
        token: string;
        initialPasscode: string;
        revealOnce: boolean;
      }>(
        baseUrl,
        '/admin/me/passcode/rotate',
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${oldToken}` },
          body: JSON.stringify({
            currentPassword: 'VeryStrongPassword#123',
            currentPasscode: oldPasscode,
          }),
        },
        '10.10.0.10',
      );
      assert.equal(rotateRes.status, 200);
      assert.equal(rotateRes.body.data!.revealOnce, true);
      const newPasscode = rotateRes.body.data!.initialPasscode;
      assert.match(newPasscode, /^\d{10}$/);
      assert.notEqual(newPasscode, oldPasscode);
      initialAdminToken = rotateRes.body.data!.token;
      initialAdminPasscode = newPasscode;

      // Old session revoked
      const oldMe = await reqJson(
        baseUrl,
        '/users/me',
        { headers: { Authorization: `Bearer ${oldToken}` } },
        '10.10.0.10',
      );
      assert.equal(oldMe.status, 401);

      // Old passcode rejected
      const oldLogin = await reqJson(
        baseUrl,
        '/auth/login',
        {
          method: 'POST',
          body: JSON.stringify({
            email: testInitialAdminEmail,
            password: 'VeryStrongPassword#123',
            adminPasscode: oldPasscode,
          }),
        },
        '10.10.0.10',
      );
      assert.equal(oldLogin.status, 401);

      // Admin initiates passcode reset for second Admin
      const resetInit = await reqJson<{ resetToken: string }>(
        baseUrl,
        `/admin/admins/${secondAdminId}/passcode-reset`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${initialAdminToken}` },
        },
        '10.10.0.10',
      );
      assert.equal(resetInit.status, 200);

      const resetDone = await reqJson<{ initialPasscode: string; revealOnce: boolean }>(
        baseUrl,
        '/auth/admin-passcode-reset/complete',
        {
          method: 'POST',
          body: JSON.stringify({
            token: resetInit.body.data!.resetToken,
            password: 'ViceAdminPassword#123',
          }),
        },
        '10.10.0.10',
      );
      assert.equal(resetDone.status, 200);
      assert.match(resetDone.body.data!.initialPasscode, /^\d{10}$/);
      assert.notEqual(resetDone.body.data!.initialPasscode, secondAdminPasscode);

      // Verify inactive Admin is rejected safely
      await repo.updateUser(secondAdminId, { accountStatus: 'DEACTIVATED' });
      const inactiveLogin = await reqJson(
        baseUrl,
        '/auth/login',
        {
          method: 'POST',
          body: JSON.stringify({
            email: 'vice.admin@klebcagokak.edu.in',
            password: 'ViceAdminPassword#123',
            adminPasscode: resetDone.body.data!.initialPasscode,
          }),
        },
        '10.10.0.10',
      );
      assert.equal(inactiveLogin.status, 403);
      assert.match(inactiveLogin.body.error?.message ?? '', /inactive/i);
    });

    await test('11. Audit logs record security events with ZERO leaked passcodes, secrets, or hashes', async () => {
      const logs = await repo.listAuditLogs();
      const actions = new Set(logs.map((l) => l.action));
      assert(actions.has('ADMIN_BOOTSTRAP_COMPLETED'));
      assert(actions.has('ADMIN_INVITE_CREATED'));
      assert(actions.has('ADMIN_INVITE_ACCEPTED'));
      assert(actions.has('ADMIN_PASSCODE_ROTATED'));
      assert(actions.has('ADMIN_PASSCODE_RESET_INITIATED'));
      assert(actions.has('ADMIN_PASSCODE_RESET_COMPLETED'));
      assert(actions.has('ADMIN_LOGIN_FAILED'));
      assert(actions.has('ADMIN_ACCOUNT_LOCKED'));

      const serialized = JSON.stringify(logs);
      assert.equal(serialized.includes(testBootstrapSecret), false);
      assert.equal(serialized.includes(initialAdminPasscode), false);
      assert.equal(serialized.includes(secondAdminPasscode), false);
      assert.equal(serialized.includes('VeryStrongPassword#123'), false);
      assert.equal(serialized.includes('$2a$'), false);
      assert.equal(serialized.includes('$2b$'), false);

      // Seed a roster-linked student account and verify Admin-only roster metadata.
      const studentEmail = 'roster.student@example.test';
      const studentId = 'U15EW25S0001';
      const courseId = 'course-bca-test';
      const registeredSemester = { id: 'semester-bca-1-test', academicYear: '2026-27' };
      const now = new Date().toISOString();
      await repo.createUser({
        id: 'usr-roster-metadata-test',
        collegeId: COLLEGE_ID,
        name: 'Roster Student',
        email: studentEmail,
        passwordHash: await hashPassword('StudentPassword#123'),
        role: 'STUDENT',
        accountStatus: 'ACTIVE',
        tokenVersion: 1,
        createdAt: now,
        updatedAt: now,
        lastLoginAt: now,
        collegeStudentId: studentId,
        registeredCourseId: courseId,
        registeredSemesterId: registeredSemester.id,
        registeredAcademicYear: registeredSemester.academicYear,
      });

      // Verify /admin/users never leaks sensitive admin fields
      const usersRes = await reqJson<{ users: Array<Record<string, unknown>> }>(
        baseUrl,
        '/admin/users',
        { headers: { Authorization: `Bearer ${initialAdminToken}` } },
        '10.10.0.11',
      );
      assert.equal(usersRes.status, 200);
      const rosterAccount = usersRes.body.data!.users.find((u) => u.email === studentEmail);
      assert.equal(rosterAccount?.collegeStudentId, studentId, 'Admin can see exact Registration Number in roster account management');
      assert.equal(rosterAccount?.registeredCourseId, courseId);
      assert.equal(rosterAccount?.registeredSemesterId, registeredSemester.id);
      assert.equal(rosterAccount?.registeredAcademicYear, registeredSemester.academicYear);
      assert.equal(rosterAccount?.lastLoginAt, now);
      assert.equal(rosterAccount?.accountStatus, 'ACTIVE');
      for (const u of usersRes.body.data!.users) {
        assert.equal(u.passwordHash, undefined);
        assert.equal(u.adminPasscodeHash, undefined);
        assert.equal(u.adminPasscodeFingerprint, undefined);
        assert.equal(u.adminFailedAttempts, undefined);
        assert.equal(u.adminLockedUntil, undefined);
        assert.equal(u.collegeId, COLLEGE_ID);
      }
    });

    await test('12. Leading-zero 10-digit passcode round-trip login works accurately', async () => {
      const leadingZeroCode = '0042009107';
      const lzUser = await repo.createUser({
        id: `usr-${crypto.randomUUID()}`,
        collegeId: COLLEGE_ID,
        name: 'LZ Admin',
        email: 'lz.admin@klebcagokak.edu.in',
        passwordHash: await hashPassword('LeadingZeroPass#9'),
        role: 'ADMIN',
        accountStatus: 'ACTIVE',
        tokenVersion: 1,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        lastLoginAt: null,
        adminPasscodeHash: await hashAdminPasscode(leadingZeroCode),
        adminPasscodeFingerprint: computePasscodeFingerprint(leadingZeroCode),
        adminFailedAttempts: 0,
        adminLockedUntil: null,
      });
      assert(lzUser.id);
      const loginOk = await reqJson(
        baseUrl,
        '/auth/login',
        {
          method: 'POST',
          body: JSON.stringify({
            email: 'lz.admin@klebcagokak.edu.in',
            password: 'LeadingZeroPass#9',
            adminPasscode: leadingZeroCode,
          }),
        },
        '10.10.0.12',
      );
      assert.equal(loginOk.status, 200);

      // Stripped leading zeroes fail
      const loginStripped = await reqJson(
        baseUrl,
        '/auth/login',
        {
          method: 'POST',
          body: JSON.stringify({
            email: 'lz.admin@klebcagokak.edu.in',
            password: 'LeadingZeroPass#9',
            adminPasscode: '42009107',
          }),
        },
        '10.10.0.12',
      );
      assert.equal(loginStripped.status, 401);
    });

    await test('13. Auth rate limiter enforces HTTP 429 on excessive attempts from one IP', async () => {
      let hit429 = false;
      for (let i = 0; i < 28; i++) {
        const res = await reqJson(
          baseUrl,
          '/auth/login',
          {
            method: 'POST',
            body: JSON.stringify({ email: 'nobody@klebcagokak.edu.in', password: 'wrong' }),
          },
          '10.10.0.99',
        );
        if (res.status === 429) {
          hit429 = true;
          break;
        }
      }
      assert.equal(hit429, true, 'Expected authRateLimiter to enforce 429 on excessive requests');
    });

    await test('14. Mandatory PASSCODE_PEPPER enforces no JWT fallback, keyed pre-hash + salt, and fail-closed behavior', async () => {
      const bcryptMod = (await import('bcryptjs')).default;
      const sampleCode = '0042991834';

      // Keyed pre-hash + bcrypt preserves unique salt and never matches unpeppered bcrypt
      const hashA = await hashAdminPasscode(sampleCode);
      const hashB = await hashAdminPasscode(sampleCode);
      assert.notEqual(hashA, hashB, 'bcrypt must use a unique salt per hash');
      assert.notEqual(hashA, sampleCode);
      assert.equal(hashA.startsWith('$2'), true);
      assert.equal(await verifyAdminPasscode(sampleCode, hashA), true);
      assert.equal(await verifyAdminPasscode(sampleCode, hashB), true);
      assert.equal(await verifyAdminPasscode('0042991835', hashA), false);
      assert.equal(await verifyAdminPasscode('42991834', hashA), false); // stripped leading zeroes
      assert.equal(await bcryptMod.compare(sampleCode, hashA), false, 'Plain unpeppered bcrypt must NOT match');

      // Fingerprint uniqueness and determinism
      const fp1 = computePasscodeFingerprint(sampleCode);
      const fp2 = computePasscodeFingerprint(sampleCode);
      const fpOther = computePasscodeFingerprint('0042991835');
      assert.equal(fp1, fp2);
      assert.notEqual(fp1, fpOther);
      assert.notEqual(fp1, sampleCode);

      // Save originals for restoration
      const savedPepper = env.adminSecurity.passcodePepper;
      const savedPepperFlag = env.adminSecurity.passcodePepperConfigured;

      // Wrong pepper fails verification and changes fingerprint completely
      const wrongPepper = crypto.randomBytes(32).toString('hex');
      env.adminSecurity.passcodePepper = wrongPepper;
      env.adminSecurity.passcodePepperConfigured = true;
      assert.equal(await verifyAdminPasscode(sampleCode, hashA), false);
      assert.notEqual(computePasscodeFingerprint(sampleCode), fp1);

      const wrongPepperLogin = await reqJson(
        baseUrl,
        '/auth/login',
        {
          method: 'POST',
          body: JSON.stringify({
            email: 'lz.admin@klebcagokak.edu.in',
            password: 'LeadingZeroPass#9',
            adminPasscode: '0042009107',
          }),
        },
        '10.10.0.14',
      );
      assert.equal(wrongPepperLogin.status, 401);

      // Missing, short (<32), and JWT_SECRET-identical peppers all fail closed
      const badPeppers = ['', 'short-pepper-31-characters-only', env.jwtSecret];
      for (const bad of badPeppers) {
        env.adminSecurity.passcodePepper = bad;
        env.adminSecurity.passcodePepperConfigured = true; // even if flag were forced true, runtime guard blocks it
        assert.equal(isPasscodePepperConfigured(), false);
        assert.throws(() => computePasscodeFingerprint(sampleCode));
        await assert.rejects(() => hashAdminPasscode(sampleCode));
        await assert.rejects(() => verifyAdminPasscode(sampleCode, hashA));

        const statusRes = await reqJson<Record<string, unknown>>(baseUrl, '/auth/bootstrap-status', {}, '10.10.0.15');
        assert.equal(statusRes.status, 200);
        assert.equal(statusRes.body.data?.passcodePepperConfigured, false);
        assert.equal(statusRes.body.data?.configured, false);
        assert.equal(statusRes.body.data?.allowed, false);
        assert.equal(JSON.stringify(statusRes.body).includes(env.jwtSecret), false);

        const adminLoginBlocked = await reqJson(
          baseUrl,
          '/auth/login',
          {
            method: 'POST',
            body: JSON.stringify({
              email: 'lz.admin@klebcagokak.edu.in',
              password: 'LeadingZeroPass#9',
              adminPasscode: '0042009107',
            }),
          },
          '10.10.0.15',
        );
        assert.equal(adminLoginBlocked.status, 503);
      }

      // Invite accept, passcode reset complete, and passcode rotate fail closed without consuming tokens
      env.adminSecurity.passcodePepper = '';
      env.adminSecurity.passcodePepperConfigured = false;
      const { rawToken: inviteTok } = await issueAdminSetupToken(repo, {
        purpose: 'ADMIN_INVITE',
        email: 'pepper.check@klebcagokak.edu.in',
        userId: null,
        invitedBy: initialAdminId,
      });
      const inviteBlocked = await reqJson(
        baseUrl,
        '/auth/admin-invite/accept',
        {
          method: 'POST',
          body: JSON.stringify({
            token: inviteTok,
            name: 'Blocked Invite',
            password: 'StrongPassword#123',
          }),
        },
        '10.10.0.16',
      );
      assert.equal(inviteBlocked.status, 503);

      const { rawToken: resetTok } = await issueAdminSetupToken(repo, {
        purpose: 'PASSCODE_RESET',
        email: testInitialAdminEmail,
        userId: initialAdminId,
        invitedBy: initialAdminId,
      });
      const resetBlocked = await reqJson(
        baseUrl,
        '/auth/admin-passcode-reset/complete',
        {
          method: 'POST',
          body: JSON.stringify({
            token: resetTok,
            password: 'VeryStrongPassword#123',
          }),
        },
        '10.10.0.16',
      );
      assert.equal(resetBlocked.status, 503);

      const rotateBlocked = await reqJson(
        baseUrl,
        '/admin/me/passcode/rotate',
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${initialAdminToken}` },
          body: JSON.stringify({
            currentPassword: 'VeryStrongPassword#123',
            currentPasscode: initialAdminPasscode,
          }),
        },
        '10.10.0.16',
      );
      assert.equal(rotateBlocked.status, 503);

      // Student & Teacher logins still succeed even with PASSCODE_PEPPER missing
      const stuStillOk = await reqJson(
        baseUrl,
        '/auth/login',
        {
          method: 'POST',
          body: JSON.stringify({
            email: verifiedStudentEmail,
            password: 'StudentPassword#1',
          }),
        },
        '10.10.0.17',
      );
      assert.equal(stuStillOk.status, 200);

      const teaStillOk = await reqJson(
        baseUrl,
        '/auth/login',
        {
          method: 'POST',
          body: JSON.stringify({
            email: 'kulkarni.teacher@klebcagokak.edu.in',
            password: 'TeacherPassword#1',
          }),
        },
        '10.10.0.17',
      );
      assert.equal(teaStillOk.status, 200);

      // Restore pepper and confirm valid verification works again
      env.adminSecurity.passcodePepper = savedPepper;
      env.adminSecurity.passcodePepperConfigured = savedPepperFlag;
      assert.equal(isPasscodePepperConfigured(), true);
      assert.equal(await verifyAdminPasscode(sampleCode, hashA), true);
    });

    console.log(`\nALL ${passed}/${passed} CG-ADMIN-1 SECURITY TESTS PASSED.`);
  } finally {
    Object.assign(env.adminSecurity, origAdminSecurity);
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

runTests().catch((err) => {
  console.error('CG-ADMIN-1 security tests failed:', err);
  process.exit(1);
});
