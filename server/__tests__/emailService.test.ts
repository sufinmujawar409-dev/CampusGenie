import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type { Server } from 'node:http';
import { createApp } from '../../server';
import { env } from '../config/env';
import { configureStorageForTest } from '../repositories';
import { MemoryRepository } from '../repositories/memoryRepository';
import {
  buildSmtpTransportOptions,
  emailService,
  setEmailTransportFactoryForTest,
  validateSmtpConfig,
} from '../services/emailService';
import { COLLEGE_ID } from '../types/domain';
import { hashOpaqueToken, hashPassword } from '../utils/security';

interface JsonResp<T = Record<string, unknown>> {
  status: number;
  body: { success: boolean; data?: T; error?: { code: string; message: string }; message?: string };
}

async function reqJson<T = Record<string, unknown>>(
  baseUrl: string,
  path: string,
  init: RequestInit = {},
  clientIp = '10.20.0.1',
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
  const origSmtp = { ...env.smtp };
  const origAppUrl = env.appUrl;

  const testBootstrapSecret = crypto.randomBytes(32).toString('hex');
  const testPasscodePepper = crypto.randomBytes(32).toString('hex');
  const testAdminEmail = 'chief.admin@klebcagokak.edu.in';
  const testSmtpPassword = 'fake-app-password-1234';
  const testSmtpUser = 'campusgenie@gmail.com';

  // Seed one Student and one Teacher to verify non-Admin auth flows stay intact
  await repo.createUser({
    id: `usr-${crypto.randomUUID()}`,
    collegeId: COLLEGE_ID,
    name: 'Test Student',
    email: 'student.smtp@klebcagokak.edu.in',
    passwordHash: await hashPassword('StudentPass#123'),
    role: 'STUDENT',
    accountStatus: 'ACTIVE',
    tokenVersion: 1,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    lastLoginAt: null,
  });
  await repo.createUser({
    id: `usr-${crypto.randomUUID()}`,
    collegeId: COLLEGE_ID,
    name: 'Test Teacher',
    email: 'teacher.smtp@klebcagokak.edu.in',
    passwordHash: await hashPassword('TeacherPass#123'),
    role: 'TEACHER',
    accountStatus: 'ACTIVE',
    tokenVersion: 1,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    lastLoginAt: null,
  });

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
    await test('1. Gmail SMTP config validation enforces valid host, port, STARTTLS TLS 1.2+, and blocks header injection', () => {
      const valid = {
        host: 'smtp.gmail.com',
        port: 587,
        user: 'campusgenie@gmail.com',
        appPassword: testSmtpPassword,
        from: 'CampusGenie <campusgenie@gmail.com>',
      };
      assert.equal(validateSmtpConfig(valid), true);

      const opts = buildSmtpTransportOptions(valid);
      assert.equal(opts.host, 'smtp.gmail.com');
      assert.equal(opts.port, 587);
      assert.equal(opts.secure, false);
      assert.equal(opts.requireTLS, true);
      assert.equal(opts.tls.minVersion, 'TLSv1.2');
      assert.equal(opts.tls.rejectUnauthorized, true);

      assert.equal(validateSmtpConfig({ ...valid, host: '' }), false);
      assert.equal(validateSmtpConfig({ ...valid, host: 'smtp.gmail.com\r\nX-Bad: 1' }), false);
      assert.equal(validateSmtpConfig({ ...valid, port: 0 }), false);
      assert.equal(validateSmtpConfig({ ...valid, port: 70000 }), false);
      assert.equal(validateSmtpConfig({ ...valid, port: 587.5 }), false);
      assert.equal(validateSmtpConfig({ ...valid, user: 'not-an-email' }), false);
      assert.equal(validateSmtpConfig({ ...valid, appPassword: '' }), false);
      assert.equal(validateSmtpConfig({ ...valid, appPassword: 'pw\r\ninject' }), false);
      assert.equal(validateSmtpConfig({ ...valid, from: 'CampusGenie <bad@addr>\r\nBcc: evil@x.com' }), false);
    });

    await test('2. Unconfigured SMTP fails closed on bootstrap/request while keeping Student & Teacher auth working', async () => {
      env.adminSecurity.bootstrapSecret = testBootstrapSecret;
      env.adminSecurity.bootstrapSecretConfigured = true;
      env.adminSecurity.initialAdminEmail = testAdminEmail;
      env.adminSecurity.initialAdminEmailConfigured = true;
      env.adminSecurity.passcodePepper = testPasscodePepper;
      env.adminSecurity.passcodePepperConfigured = true;
      env.smtp.host = '';
      env.smtp.port = 587;
      env.smtp.user = '';
      env.smtp.appPassword = '';
      env.smtp.from = '';
      env.smtp.configured = false;

      let sentCount = 0;
      setEmailTransportFactoryForTest(() => ({
        async sendMail() {
          sentCount++;
          return { messageId: 'should-not-send' } as never;
        },
      }));

      const statusRes = await reqJson<Record<string, unknown>>(baseUrl, '/auth/bootstrap-status');
      assert.equal(statusRes.status, 200);
      assert.equal(statusRes.body.data?.emailDeliveryConfigured, false);
      assert.equal(statusRes.body.data?.emailVerificationReady, false);

      const reqRes = await reqJson(
        baseUrl,
        '/auth/bootstrap/request',
        {
          method: 'POST',
          body: JSON.stringify({ email: testAdminEmail, bootstrapSecret: testBootstrapSecret }),
        },
        '10.20.0.2',
      );
      assert.equal(reqRes.status, 503);
      assert.equal(sentCount, 0);

      // Student & Teacher login and forgot-password still function cleanly
      const stu = await reqJson(
        baseUrl,
        '/auth/login',
        {
          method: 'POST',
          body: JSON.stringify({ email: 'student.smtp@klebcagokak.edu.in', password: 'StudentPass#123' }),
        },
        '10.20.0.3',
      );
      assert.equal(stu.status, 200);

      const tea = await reqJson(
        baseUrl,
        '/auth/login',
        {
          method: 'POST',
          body: JSON.stringify({ email: 'teacher.smtp@klebcagokak.edu.in', password: 'TeacherPass#123' }),
        },
        '10.20.0.3',
      );
      assert.equal(tea.status, 200);

      const forgot = await reqJson<{ emailDeliveryConfigured: boolean }>(
        baseUrl,
        '/auth/forgot-password',
        {
          method: 'POST',
          body: JSON.stringify({ email: 'student.smtp@klebcagokak.edu.in' }),
        },
        '10.20.0.3',
      );
      assert.equal(forgot.status, 200);
      assert.equal(forgot.body.data?.emailDeliveryConfigured, false);
    });

    // Enable valid mock Gmail SMTP config in memory
    env.appUrl = 'https://campusgenie.example.edu';
    env.smtp.host = 'smtp.gmail.com';
    env.smtp.port = 587;
    env.smtp.user = testSmtpUser;
    env.smtp.appPassword = testSmtpPassword;
    env.smtp.from = 'CampusGenie <campusgenie@gmail.com>';
    env.smtp.configured = true;

    await test('3. Delivery success sends single-use link, keeps token confidential, and rejects unauthorized callers', async () => {
      const captured: Array<{ to: string; from: string; subject: string; text: string; html: string }> = [];
      setEmailTransportFactoryForTest(() => ({
        async sendMail(msg) {
          captured.push({
            to: String(msg.to),
            from: String(msg.from),
            subject: String(msg.subject),
            text: String(msg.text),
            html: String(msg.html),
          });
          return { messageId: 'mock-msg-id-001' } as never;
        },
      }));

      const statusRes = await reqJson<Record<string, unknown>>(baseUrl, '/auth/bootstrap-status');
      assert.equal(statusRes.status, 200);
      assert.equal(statusRes.body.data?.emailDeliveryConfigured, true);
      assert.equal(statusRes.body.data?.emailVerificationReady, true);
      const statusText = JSON.stringify(statusRes.body);
      assert.equal(statusText.includes(testSmtpPassword), false);
      assert.equal(statusText.includes(testSmtpUser), false);

      // Wrong secret / wrong email rejected without sending any email
      const denied = await reqJson(
        baseUrl,
        '/auth/bootstrap/request',
        {
          method: 'POST',
          body: JSON.stringify({ email: 'attacker@example.com', bootstrapSecret: testBootstrapSecret }),
        },
        '10.20.0.4',
      );
      assert.equal(denied.status, 403);
      assert.equal(captured.length, 0);

      // Valid request delivers single-use verification link via Gmail SMTP
      const okRes = await reqJson<{ verificationRequested: boolean; emailDeliveryConfigured: boolean; expiresAt: string }>(
        baseUrl,
        '/auth/bootstrap/request',
        {
          method: 'POST',
          body: JSON.stringify({ email: testAdminEmail, bootstrapSecret: testBootstrapSecret }),
        },
        '10.20.0.5',
      );
      assert.equal(okRes.status, 200);
      assert.equal(okRes.body.data?.verificationRequested, true);
      assert.equal(okRes.body.data?.emailDeliveryConfigured, true);
      assert.equal(captured.length, 1);

      const mail = captured[0];
      assert.equal(mail.to, testAdminEmail);
      assert.equal(mail.from, 'CampusGenie <campusgenie@gmail.com>');
      assert.match(mail.text, /https:\/\/campusgenie\.example\.edu\/admin-setup\?mode=bootstrap&verifyToken=([0-9a-f]{64})/);
      const tokenMatch = mail.text.match(/verifyToken=([0-9a-f]{64})/);
      assert(tokenMatch && tokenMatch[1], 'Expected 64-hex single-use verification token in emailed link');
      const rawToken = tokenMatch[1];

      // Token and SMTP password never leak in API response or audit logs
      const respStr = JSON.stringify(okRes.body);
      assert.equal(respStr.includes(rawToken), false);
      assert.equal(respStr.includes('verifyToken'), false);
      assert.equal(respStr.includes(testSmtpPassword), false);

      const logsStr = JSON.stringify(await repo.listAuditLogs());
      assert.equal(logsStr.includes(rawToken), false);
      assert.equal(logsStr.includes(testSmtpPassword), false);
      assert.equal(logsStr.includes(testSmtpUser), false);

      // Database holds ONLY SHA-256 hash, never plaintext token
      const tokenRecord = await repo.findAdminSetupTokenByHash(hashOpaqueToken(rawToken));
      assert(tokenRecord && tokenRecord.purpose === 'INITIAL_BOOTSTRAP');
      assert.equal(tokenRecord.verifiedAt, null);
      assert.equal(JSON.stringify(tokenRecord).includes(rawToken), false);

      // Emailed token verifies email ownership cleanly
      const verifyRes = await reqJson<{ emailVerified: boolean }>(
        baseUrl,
        '/auth/bootstrap/verify-email',
        {
          method: 'POST',
          body: JSON.stringify({ verificationToken: rawToken }),
        },
        '10.20.0.5',
      );
      assert.equal(verifyRes.status, 200);
      assert.equal(verifyRes.body.data?.emailVerified, true);
    });

    await test('4. Delivery failure fails closed, hides raw SMTP credentials, and invalidates undelivered token', async () => {
      const capturedHashesBefore = new Set<string>();
      const capturedRawTokens: string[] = [];
      setEmailTransportFactoryForTest(() => ({
        async sendMail(msg) {
          const match = String(msg.text).match(/verifyToken=([0-9a-f]{64})/);
          if (match) capturedRawTokens.push(match[1]);
          throw new Error(`535 5.7.8 Auth failed for ${testSmtpUser} with password ${testSmtpPassword}`);
        },
      }));
      assert.equal(capturedHashesBefore.size, 0);

      const failRes = await reqJson(
        baseUrl,
        '/auth/bootstrap/request',
        {
          method: 'POST',
          body: JSON.stringify({ email: testAdminEmail, bootstrapSecret: testBootstrapSecret }),
        },
        '10.20.0.6',
      );
      assert.equal(failRes.status, 502);
      const failStr = JSON.stringify(failRes.body);
      assert.equal(failStr.includes(testSmtpPassword), false);
      assert.equal(failStr.includes(testSmtpUser), false);
      assert.equal(capturedRawTokens.length, 1);

      const undeliveredToken = capturedRawTokens[0];
      assert.equal(failStr.includes(undeliveredToken), false);

      // Undelivered token must already be invalidated so it can never be verified
      const record = await repo.findAdminSetupTokenByHash(hashOpaqueToken(undeliveredToken));
      assert(record && record.usedAt !== null, 'Undelivered token must be invalidated immediately');

      const verifyBlocked = await reqJson(
        baseUrl,
        '/auth/bootstrap/verify-email',
        {
          method: 'POST',
          body: JSON.stringify({ verificationToken: undeliveredToken }),
        },
        '10.20.0.6',
      );
      assert.equal(verifyBlocked.status, 400);

      const logs = await repo.listAuditLogs();
      assert(logs.some((l) => l.action === 'ADMIN_BOOTSTRAP_EMAIL_FAILED'));
      const logsStr = JSON.stringify(logs);
      assert.equal(logsStr.includes(testSmtpPassword), false);
      assert.equal(logsStr.includes(undeliveredToken), false);
    });

    await test('5. Unsafe verification URL schemes are rejected by emailService', async () => {
      await assert.rejects(() =>
        emailService.sendAdminBootstrapVerificationEmail({
          to: testAdminEmail,
          verificationUrl: 'javascript:alert(1)',
          expiresAt: new Date(Date.now() + 60_000).toISOString(),
        }),
      );
    });

    console.log(`\nALL ${passed}/${passed} GMAIL SMTP EMAIL SERVICE TESTS PASSED.`);
  } finally {
    setEmailTransportFactoryForTest(null);
    Object.assign(env.adminSecurity, origAdminSecurity);
    Object.assign(env.smtp, origSmtp);
    env.appUrl = origAppUrl;
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

runTests().catch((err) => {
  console.error('Email service tests failed:', err);
  process.exit(1);
});
