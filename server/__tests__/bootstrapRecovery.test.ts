import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type { Server } from 'node:http';
import { createApp } from '../../server';
import { env } from '../config/env';
import { configureStorageForTest } from '../repositories';
import { MemoryRepository } from '../repositories/memoryRepository';
import { issueAdminSetupToken } from '../security/adminPasscodeService';
import { encryptOAuthToken } from '../security/tokenEncryption';
import { setGmailApiSenderForTest } from '../services/emailService';
import { COLLEGE_ID } from '../types/domain';
import { hashPassword } from '../utils/security';
import {
  StorageLike,
  clearVerifiedBootstrapSession,
  extractVerifyTokenFromSearch,
  loadVerifiedBootstrapSession,
  normalizeBootstrapEmail,
  normalizeBootstrapSecret,
  verifyBootstrapUrlTokenSafely,
} from '../../src/components/auth/bootstrapRecovery';

interface JsonResp<T = Record<string, unknown>> {
  status: number;
  body: {
    success: boolean;
    data?: T;
    error?: { code: string; message: string };
    message?: string;
  };
}

function createMemoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, val) => {
      map.set(key, val);
    },
    removeItem: (key) => {
      map.delete(key);
    },
  };
}

async function reqJson<T = Record<string, unknown>>(
  baseUrl: string,
  path: string,
  init: RequestInit = {},
  clientIp = '10.60.0.1',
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
  return { status: res.status, body };
}

async function runTests() {
  const repo = new MemoryRepository();
  configureStorageForTest('memory', repo);

  const origAdminSecurity = { ...env.adminSecurity };
  const origGoogleOAuth = { ...env.googleOAuth };
  const origAppUrl = env.appUrl;
  const origProvider = env.emailDeliveryProvider;

  const testBootstrapSecret = crypto.randomBytes(32).toString('hex');
  const testPasscodePepper = crypto.randomBytes(32).toString('hex');
  const testTokenEncKey = crypto.randomBytes(32).toString('hex');
  const testInitialAdminEmail = 'sufinmujawar17@gmail.com';
  const testSenderEmail = 'sufinmujawar409@gmail.com';
  const testAppUrl = 'https://ais-dev-jbdgpasnxz6aiv66xivuon-37859939778.asia-northeast1.run.app';

  // Seed existing Student & Teacher accounts + active Gmail OAuth connection to verify preservation
  await repo.createUser({
    id: `usr-stu-${crypto.randomUUID()}`,
    collegeId: COLLEGE_ID,
    name: 'Existing Student',
    email: 'student.preserve@klebcagokak.edu.in',
    passwordHash: await hashPassword('StudentPass#123'),
    role: 'STUDENT',
    accountStatus: 'ACTIVE',
    tokenVersion: 1,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    lastLoginAt: null,
  });

  await repo.createUser({
    id: `usr-tea-${crypto.randomUUID()}`,
    collegeId: COLLEGE_ID,
    name: 'Existing Teacher',
    email: 'teacher.preserve@klebcagokak.edu.in',
    passwordHash: await hashPassword('TeacherPass#123'),
    role: 'TEACHER',
    accountStatus: 'ACTIVE',
    tokenVersion: 1,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    lastLoginAt: null,
  });

  const nowIso = new Date().toISOString();
  await repo.saveGoogleOAuthCredential({
    id: 'gmail-primary',
    collegeId: COLLEGE_ID,
    provider: 'google',
    senderEmail: testSenderEmail,
    scopes: ['https://www.googleapis.com/auth/gmail.send'],
    encryptedRefreshToken: encryptOAuthToken('1//mock-refresh-token', testTokenEncKey),
    encryptedAccessToken: encryptOAuthToken('ya29.mock-access-token', testTokenEncKey),
    accessTokenExpiresAt: new Date(Date.now() + 3600_000).toISOString(),
    connectedByUserId: 'BOOTSTRAP_HTTP_OPERATOR',
    connectedVia: 'BOOTSTRAP_OPERATOR',
    connectedAt: nowIso,
    lastRefreshedAt: nowIso,
    lastUsedAt: null,
    createdAt: nowIso,
    updatedAt: nowIso,
  });
  await repo.markGmailBootstrapCompleted(nowIso, 'BOOTSTRAP_HTTP_OPERATOR');

  env.appUrl = testAppUrl;
  env.emailDeliveryProvider = 'gmail';
  env.adminSecurity.bootstrapSecret = testBootstrapSecret;
  env.adminSecurity.bootstrapSecretConfigured = true;
  env.adminSecurity.initialAdminEmail = testInitialAdminEmail;
  env.adminSecurity.initialAdminEmailConfigured = true;
  env.adminSecurity.passcodePepper = testPasscodePepper;
  env.adminSecurity.passcodePepperConfigured = true;

  env.googleOAuth.clientId = 'test-client-id-bootstrap-recovery.apps.googleusercontent.com';
  env.googleOAuth.clientSecret = 'GOCSPX-test-secret-bootstrap-recovery';
  env.googleOAuth.tokenEncryptionKey = testTokenEncKey;
  env.googleOAuth.tokenEncryptionKeyConfigured = true;
  env.googleOAuth.senderEmail = testSenderEmail;
  env.googleOAuth.from = `CampusGenie <${testSenderEmail}>`;
  env.googleOAuth.configured = true;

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

  try {
    await test('1. Status hints mask raw email, and distinct errors distinguish incorrect secret vs incorrect email', async () => {
      const status = await reqJson<Record<string, unknown>>(baseUrl, '/auth/bootstrap-status');
      assert.equal(status.status, 200);
      assert.equal(status.body.data?.authorizedAdminEmailHint, 'su***17@gmail.com');
      assert.equal(status.body.data?.gmailSenderEmailHint, 'su***09@gmail.com');
      assert.equal(JSON.stringify(status.body).includes(testInitialAdminEmail), false);
      assert.equal(JSON.stringify(status.body).includes(testSenderEmail), false);
      assert.equal(JSON.stringify(status.body).includes(testBootstrapSecret), false);

      // Incorrect secret with valid Admin email
      const wrongSecret = await reqJson(
        baseUrl,
        '/auth/bootstrap/request',
        {
          method: 'POST',
          body: JSON.stringify({
            email: testInitialAdminEmail,
            bootstrapSecret: 'wrong-secret-0123456789abcdef0123456789',
          }),
        },
        '10.60.0.2',
      );
      assert.equal(wrongSecret.status, 403);
      assert.match(wrongSecret.body.error?.message ?? '', /ADMIN_BOOTSTRAP_SECRET/);
      assert.equal(JSON.stringify(wrongSecret.body).includes(testBootstrapSecret), false);

      // Incorrect Admin email (e.g. Gmail sender email) with valid secret
      const wrongEmail = await reqJson(
        baseUrl,
        '/auth/bootstrap/request',
        {
          method: 'POST',
          body: JSON.stringify({
            email: testSenderEmail,
            bootstrapSecret: testBootstrapSecret,
          }),
        },
        '10.60.0.2',
      );
      assert.equal(wrongEmail.status, 403);
      assert.match(wrongEmail.body.error?.message ?? '', /INITIAL_ADMIN_EMAIL/);
      assert.match(wrongEmail.body.error?.message ?? '', /Gmail sender email/i);
      assert.equal(JSON.stringify(wrongEmail.body).includes(testInitialAdminEmail), false);
      assert.equal(JSON.stringify(wrongEmail.body).includes(testBootstrapSecret), false);
    });

    await test('2. Frontend & backend bootstrapSecret whitespace normalization preserves constant-time comparison', async () => {
      assert.equal(normalizeBootstrapSecret('  abc  \n'), 'abc');
      assert.equal(normalizeBootstrapEmail('  SufinMujawar17@GMAIL.COM '), testInitialAdminEmail);

      let capturedMime = '';
      setGmailApiSenderForTest(async (params) => {
        capturedMime = Buffer.from(params.rawBase64Url, 'base64url').toString('utf8');
        return { status: 200, messageId: 'msg-whitespace-ok' };
      });

      const reqWithWhitespace = await reqJson<{ verificationRequested: boolean }>(
        baseUrl,
        '/auth/bootstrap/request',
        {
          method: 'POST',
          body: JSON.stringify({
            email: `  ${testInitialAdminEmail.toUpperCase()}  `,
            bootstrapSecret: ` \n ${testBootstrapSecret} \t `,
          }),
        },
        '10.60.0.3',
      );
      assert.equal(reqWithWhitespace.status, 200);
      assert.equal(reqWithWhitespace.body.data?.verificationRequested, true);
      assert(capturedMime.includes(`To: ${testInitialAdminEmail}`));

      setGmailApiSenderForTest(null);
    });

    await test('3. Invalid, unverified, expired, and reused tokens return clear descriptive errors', async () => {
      // Invalid unknown token
      const invalidVerify = await reqJson(
        baseUrl,
        '/auth/bootstrap/verify-email',
        {
          method: 'POST',
          body: JSON.stringify({ verificationToken: 'f'.repeat(64) }),
        },
        '10.60.0.4',
      );
      assert.equal(invalidVerify.status, 400);
      assert.match(invalidVerify.body.error?.message ?? '', /invalid or not recognized/i);

      // Expired token
      const { rawToken: expiredToken } = await issueAdminSetupToken(repo, {
        purpose: 'INITIAL_BOOTSTRAP',
        email: testInitialAdminEmail,
        userId: null,
        invitedBy: 'TEST',
        preVerified: false,
        ttlMs: -5_000,
      });
      const expiredVerify = await reqJson(
        baseUrl,
        '/auth/bootstrap/verify-email',
        {
          method: 'POST',
          body: JSON.stringify({ verificationToken: expiredToken }),
        },
        '10.60.0.4',
      );
      assert.equal(expiredVerify.status, 400);
      assert.match(expiredVerify.body.error?.message ?? '', /expired/i);

      const expiredComplete = await reqJson(
        baseUrl,
        '/auth/bootstrap/complete',
        {
          method: 'POST',
          body: JSON.stringify({
            name: 'Chief Admin',
            email: testInitialAdminEmail,
            password: 'AdminPassword#1234',
            bootstrapSecret: testBootstrapSecret,
            verificationToken: expiredToken,
          }),
        },
        '10.60.0.4',
      );
      assert.equal(expiredComplete.status, 400);
      assert.match(expiredComplete.body.error?.message ?? '', /expired/i);

      // Consumed / already-used token
      const { rawToken: usedToken, tokenHash: usedHash } = await issueAdminSetupToken(repo, {
        purpose: 'INITIAL_BOOTSTRAP',
        email: testInitialAdminEmail,
        userId: null,
        invitedBy: 'TEST',
        preVerified: true,
      });
      await repo.consumeAdminSetupToken(usedHash, new Date().toISOString(), 'INITIAL_BOOTSTRAP');

      const reusedVerify = await reqJson(
        baseUrl,
        '/auth/bootstrap/verify-email',
        {
          method: 'POST',
          body: JSON.stringify({ verificationToken: usedToken }),
        },
        '10.60.0.5',
      );
      assert.equal(reusedVerify.status, 400);
      assert.match(reusedVerify.body.error?.message ?? '', /already been used/i);

      const reusedComplete = await reqJson(
        baseUrl,
        '/auth/bootstrap/complete',
        {
          method: 'POST',
          body: JSON.stringify({
            name: 'Chief Admin',
            email: testInitialAdminEmail,
            password: 'AdminPassword#1234',
            bootstrapSecret: testBootstrapSecret,
            verificationToken: usedToken,
          }),
        },
        '10.60.0.5',
      );
      assert.equal(reusedComplete.status, 400);
      assert.match(reusedComplete.body.error?.message ?? '', /already been used/i);

      // Unverified token submitted directly to /complete
      const { rawToken: unverifiedToken } = await issueAdminSetupToken(repo, {
        purpose: 'INITIAL_BOOTSTRAP',
        email: testInitialAdminEmail,
        userId: null,
        invitedBy: 'TEST',
        preVerified: false,
      });
      const unverifiedComplete = await reqJson(
        baseUrl,
        '/auth/bootstrap/complete',
        {
          method: 'POST',
          body: JSON.stringify({
            name: 'Chief Admin',
            email: testInitialAdminEmail,
            password: 'AdminPassword#1234',
            bootstrapSecret: testBootstrapSecret,
            verificationToken: unverifiedToken,
          }),
        },
        '10.60.0.5',
      );
      assert.equal(unverifiedComplete.status, 400);
      assert.match(unverifiedComplete.body.error?.message ?? '', /has not been verified yet/i);
    });

    await test('4. Verification URL cleanup runs ONLY on backend confirmation, deduplicates requests, and recovers on refresh', async () => {
      const storage = createMemoryStorage();
      const attempted = new Set<string>();
      const invalidTok = 'a'.repeat(64);
      let cleanedUrls: string[] = [];
      let verifyCalls = 0;

      // Failure case: URL must NOT be stripped, storage must stay empty
      const failedOutcome = await verifyBootstrapUrlTokenSafely({
        verifyToken: invalidTok,
        pathname: '/admin-setup',
        search: `?mode=bootstrap&verifyToken=${invalidTok}`,
        attemptedTokens: attempted,
        storage,
        verifyRequest: async () => {
          verifyCalls++;
          throw new Error('Verification token is invalid or not recognized.');
        },
        onUrlCleanup: (u) => cleanedUrls.push(u),
      });
      assert.equal(failedOutcome.status, 'failed');
      assert.equal(cleanedUrls.length, 0);
      assert.equal(loadVerifiedBootstrapSession(storage), null);
      assert.equal(verifyCalls, 1);

      // Duplicate call for same token is ignored cleanly
      const dupOutcome = await verifyBootstrapUrlTokenSafely({
        verifyToken: invalidTok,
        pathname: '/admin-setup',
        search: `?mode=bootstrap&verifyToken=${invalidTok}`,
        attemptedTokens: attempted,
        storage,
        verifyRequest: async () => {
          verifyCalls++;
          return { emailVerified: true, verifiedAt: new Date().toISOString() };
        },
        onUrlCleanup: (u) => cleanedUrls.push(u),
      });
      assert.equal(dupOutcome.status, 'duplicate');
      assert.equal(verifyCalls, 1);

      // Success case: extracts token, confirms with backend, strips verifyToken, recovers across refresh
      const validTok = 'b'.repeat(64);
      const search = `?mode=bootstrap&verifyToken=${validTok}`;
      assert.equal(extractVerifyTokenFromSearch(search), validTok);

      const futureIso = new Date(Date.now() + 20 * 60_000).toISOString();
      const verifiedAtIso = new Date().toISOString();
      const okOutcome = await verifyBootstrapUrlTokenSafely({
        verifyToken: validTok,
        pathname: '/admin-setup',
        search,
        attemptedTokens: attempted,
        storage,
        verifyRequest: async () => ({
          emailVerified: true,
          verifiedAt: verifiedAtIso,
          expiresAt: futureIso,
          verifiedEmailHint: 'su***17@gmail.com',
        }),
        onUrlCleanup: (u) => cleanedUrls.push(u),
      });
      assert.equal(okOutcome.status, 'verified');
      assert.deepEqual(cleanedUrls, ['/admin-setup?mode=bootstrap']);
      assert.equal(extractVerifyTokenFromSearch('?mode=bootstrap'), null);

      // Simulated browser refresh after URL cleanup recovers verified session
      const recovered = loadVerifiedBootstrapSession(storage);
      assert(recovered);
      assert.equal(recovered.token, validTok);
      assert.equal(recovered.verifiedEmailHint, 'su***17@gmail.com');

      // Expired session auto-clears on recovery load
      const expiredCheck = loadVerifiedBootstrapSession(storage, new Date(futureIso).getTime() + 1000);
      assert.equal(expiredCheck, null);
      clearVerifiedBootstrapSession(storage);
    });

    await test('5. Full end-to-end Initial Admin Setup succeeds with whitespace-trimmed secret, preserves Student/Teacher & Gmail OAuth, and permanently seals bootstrap', async () => {
      let deliveredMime = '';
      setGmailApiSenderForTest(async (params) => {
        deliveredMime = Buffer.from(params.rawBase64Url, 'base64url').toString('utf8');
        return { status: 200, messageId: 'msg-full-bootstrap-001' };
      });

      const reqRes = await reqJson<{ verificationRequested: boolean }>(
        baseUrl,
        '/auth/bootstrap/request',
        {
          method: 'POST',
          body: JSON.stringify({
            email: testInitialAdminEmail,
            bootstrapSecret: `  ${testBootstrapSecret}  `,
          }),
        },
        '10.60.0.6',
      );
      assert.equal(reqRes.status, 200);

      const decodedParts = deliveredMime
        .split('\r\n\r\n')
        .map((c) => {
          try {
            return Buffer.from(c.trim(), 'base64').toString('utf8');
          } catch {
            return c;
          }
        })
        .join('\n');
      const tokenMatch = decodedParts.match(/verifyToken=([0-9a-f]{64})/);
      assert(tokenMatch && tokenMatch[1], 'Expected 64-hex verification token in Gmail API MIME');
      const liveToken = tokenMatch[1];

      // Step 2: verify-email confirms ownership (and second call stays idempotent)
      const v1 = await reqJson<{ emailVerified: boolean; verifiedEmailHint: string }>(
        baseUrl,
        '/auth/bootstrap/verify-email',
        {
          method: 'POST',
          body: JSON.stringify({ verificationToken: liveToken }),
        },
        '10.60.0.6',
      );
      assert.equal(v1.status, 200);
      assert.equal(v1.body.data?.emailVerified, true);
      assert.equal(v1.body.data?.verifiedEmailHint, 'su***17@gmail.com');

      const v2 = await reqJson<{ emailVerified: boolean }>(
        baseUrl,
        '/auth/bootstrap/verify-email',
        {
          method: 'POST',
          body: JSON.stringify({ verificationToken: liveToken }),
        },
        '10.60.0.6',
      );
      assert.equal(v2.status, 200);
      assert.equal(v2.body.data?.emailVerified, true);

      // Step 3: complete setup with whitespace around bootstrapSecret & token
      const completeRes = await reqJson<{
        user: { email: string; role: string };
        initialPasscode: string;
        revealOnce: boolean;
      }>(
        baseUrl,
        '/auth/bootstrap/complete',
        {
          method: 'POST',
          body: JSON.stringify({
            name: 'Chief Administrator',
            email: testInitialAdminEmail,
            password: 'StrongAdminPassword#2026',
            bootstrapSecret: ` \t ${testBootstrapSecret} \n`,
            verificationToken: ` ${liveToken} `,
          }),
        },
        '10.60.0.7',
      );
      assert.equal(completeRes.status, 201);
      assert.equal(completeRes.body.data?.user.role, 'ADMIN');
      assert.equal(completeRes.body.data?.user.email, testInitialAdminEmail);
      assert.equal(completeRes.body.data?.revealOnce, true);
      assert.match(completeRes.body.data?.initialPasscode ?? '', /^\d{10}$/);

      // Bootstrap is now permanently sealed and hint removed
      const statusAfter = await reqJson<Record<string, unknown>>(baseUrl, '/auth/bootstrap-status');
      assert.equal(statusAfter.status, 200);
      assert.equal(statusAfter.body.data?.adminExists, true);
      assert.equal(statusAfter.body.data?.permanentlyDisabled, true);
      assert.equal(statusAfter.body.data?.allowed, false);
      assert.equal(statusAfter.body.data?.authorizedAdminEmailHint, null);

      // Reusing token after Admin creation is permanently rejected (403)
      const reuseAfter = await reqJson(
        baseUrl,
        '/auth/bootstrap/complete',
        {
          method: 'POST',
          body: JSON.stringify({
            name: 'Second Attempt',
            email: testInitialAdminEmail,
            password: 'StrongAdminPassword#2026',
            bootstrapSecret: testBootstrapSecret,
            verificationToken: liveToken,
          }),
        },
        '10.60.0.7',
      );
      assert.equal(reuseAfter.status, 403);

      // Gmail OAuth credential & Student/Teacher logins remain intact
      const cred = await repo.getGoogleOAuthCredential();
      assert(cred && cred.senderEmail === testSenderEmail);

      const stuLogin = await reqJson(
        baseUrl,
        '/auth/login',
        {
          method: 'POST',
          body: JSON.stringify({
            email: 'student.preserve@klebcagokak.edu.in',
            password: 'StudentPass#123',
            expectedRole: 'STUDENT',
          }),
        },
        '10.60.0.8',
      );
      assert.equal(stuLogin.status, 200);

      const teaLogin = await reqJson(
        baseUrl,
        '/auth/login',
        {
          method: 'POST',
          body: JSON.stringify({
            email: 'teacher.preserve@klebcagokak.edu.in',
            password: 'TeacherPass#123',
            expectedRole: 'TEACHER',
          }),
        },
        '10.60.0.8',
      );
      assert.equal(teaLogin.status, 200);

      setGmailApiSenderForTest(null);
    });

    console.log(`\nALL ${passed}/${passed} BOOTSTRAP RECOVERY TESTS PASSED.`);
  } finally {
    setGmailApiSenderForTest(null);
    Object.assign(env.adminSecurity, origAdminSecurity);
    Object.assign(env.googleOAuth, origGoogleOAuth);
    env.appUrl = origAppUrl;
    env.emailDeliveryProvider = origProvider;
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

runTests().catch((err) => {
  console.error('Bootstrap recovery tests failed:', err);
  process.exit(1);
});
