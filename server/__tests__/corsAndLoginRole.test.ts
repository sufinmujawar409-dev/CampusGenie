import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import type { Server } from 'node:http';
import { createApp } from '../../server';
import { env } from '../config/env';
import { configureStorageForTest } from '../repositories';
import { MemoryRepository } from '../repositories/memoryRepository';
import { COLLEGE_ID } from '../types/domain';
import { derivePairedPreviewOrigin, parseStrictOrigin } from '../utils/origin';
import {
  SESSION_COOKIE_NAME,
  computePasscodeFingerprint,
  hashAdminPasscode,
  hashPassword,
} from '../utils/security';

interface RawHttpResult {
  status: number;
  headers: http.IncomingHttpHeaders;
  bodyText: string;
  json: {
    success?: boolean;
    data?: Record<string, unknown>;
    error?: { code?: string; message?: string };
    message?: string;
  } | null;
}

function rawHttpRequest(
  port: number,
  path: string,
  options: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
  } = {},
): Promise<RawHttpResult> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        path: `/api/v1${path}`,
        method: options.method ?? 'GET',
        headers: options.headers ?? {},
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
        res.on('end', () => {
          const bodyText = Buffer.concat(chunks).toString('utf8');
          let json: RawHttpResult['json'] = null;
          try {
            json = bodyText ? (JSON.parse(bodyText) as RawHttpResult['json']) : null;
          } catch {
            json = null;
          }
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            bodyText,
            json,
          });
        });
      },
    );
    req.on('error', reject);
    if (options.body !== undefined) {
      req.write(options.body);
    }
    req.end();
  });
}

function extractCookiePair(setCookie: string[] | string | undefined): string | null {
  const list = Array.isArray(setCookie) ? setCookie : setCookie ? [setCookie] : [];
  for (const item of list) {
    if (item.startsWith(`${SESSION_COOKIE_NAME}=`)) {
      return item.split(';')[0];
    }
  }
  return null;
}

async function runTests() {
  const repo = new MemoryRepository();
  configureStorageForTest('memory', repo);

  const origAdminSecurity = { ...env.adminSecurity };
  const origCorsOrigins = [...env.corsAllowedOrigins];
  const origAppUrl = env.appUrl;

  const deploymentOrigin =
    'https://ais-dev-testcampus1234567890.asia-northeast1.run.app';
  const pairedPreviewOrigin =
    'https://ais-pre-testcampus1234567890.asia-northeast1.run.app';
  const explicitCorsOrigin = 'https://portal.klebcagokak.edu.in';

  env.adminSecurity.passcodePepper = crypto.randomBytes(32).toString('hex');
  env.adminSecurity.passcodePepperConfigured = true;
  env.appUrl = deploymentOrigin;
  env.corsAllowedOrigins = [deploymentOrigin, pairedPreviewOrigin, explicitCorsOrigin];

  const now = new Date().toISOString();
  const adminPasscode = '0042918273';
  await repo.createUser({
    id: 'usr-stu-role-test',
    collegeId: COLLEGE_ID,
    name: 'Asha Student',
    email: 'asha.gmail@gmail.com',
    passwordHash: await hashPassword('StudentPass#123'),
    role: 'STUDENT',
    accountStatus: 'ACTIVE',
    tokenVersion: 1,
    createdAt: now,
    updatedAt: now,
    lastLoginAt: null,
  });
  await repo.createUser({
    id: 'usr-tch-role-test',
    collegeId: COLLEGE_ID,
    name: 'Prof Kulkarni',
    email: 'kulkarni.faculty@klebcagokak.edu.in',
    passwordHash: await hashPassword('TeacherPass#123'),
    role: 'TEACHER',
    accountStatus: 'ACTIVE',
    tokenVersion: 1,
    createdAt: now,
    updatedAt: now,
    lastLoginAt: null,
  });
  await repo.createUser({
    id: 'usr-adm-role-test',
    collegeId: COLLEGE_ID,
    name: 'Chief Admin',
    email: 'chief.admin@gmail.com',
    passwordHash: await hashPassword('AdminPass#1234'),
    role: 'ADMIN',
    accountStatus: 'ACTIVE',
    tokenVersion: 1,
    createdAt: now,
    updatedAt: now,
    lastLoginAt: null,
    adminPasscodeHash: await hashAdminPasscode(adminPasscode),
    adminPasscodeFingerprint: computePasscodeFingerprint(adminPasscode),
    adminFailedAttempts: 0,
    adminLockedUntil: null,
  });

  const app = createApp();
  const server: Server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = server.address();
  assert(addr && typeof addr === 'object');
  const port = addr.port;

  let passed = 0;
  const test = async (name: string, fn: () => Promise<void> | void) => {
    await fn();
    passed++;
    console.log(`  PASS: ${name}`);
  };

  try {
    await test('1. Strict origin parser and paired preview derivation reject wildcards and untrusted hosts', () => {
      assert.equal(parseStrictOrigin('*'), null);
      assert.equal(parseStrictOrigin('null'), null);
      assert.equal(parseStrictOrigin(''), null);
      assert.equal(parseStrictOrigin('https://ais-dev-abc.run.app/path'), null);
      assert.equal(parseStrictOrigin('https://user:pass@ais-dev-abc.run.app'), null);
      assert.equal(parseStrictOrigin('javascript:alert(1)'), null);
      assert.equal(
        derivePairedPreviewOrigin(deploymentOrigin),
        pairedPreviewOrigin,
      );
      assert.equal(
        derivePairedPreviewOrigin(pairedPreviewOrigin),
        deploymentOrigin,
      );
      assert.equal(derivePairedPreviewOrigin('https://ais-dev-short.asia-northeast1.run.app'), null);
    });

    await test('2. Approved deployment origin and explicit CORS_ORIGINS origin are allowed with credentials', async () => {
      for (const allowed of [deploymentOrigin, explicitCorsOrigin]) {
        const res = await rawHttpRequest(port, '/auth/login', {
          method: 'POST',
          headers: {
            Host: `127.0.0.1:${port}`,
            Origin: allowed,
            'Content-Type': 'application/json',
            'X-Requested-With': 'CampusGenie-Web',
          },
          body: JSON.stringify({
            email: 'asha.gmail@gmail.com',
            password: 'StudentPass#123',
            expectedRole: 'STUDENT',
          }),
        });
        assert.equal(res.status, 200);
        assert.equal(res.headers['access-control-allow-origin'], allowed);
        assert.equal(res.headers['access-control-allow-credentials'], 'true');
        assert.notEqual(res.headers['access-control-allow-origin'], '*');
      }
    });

    await test('3. Approved preview origin passes preflight and credentialed login + cookie session flow', async () => {
      const preflight = await rawHttpRequest(port, '/auth/login', {
        method: 'OPTIONS',
        headers: {
          Host: `127.0.0.1:${port}`,
          Origin: pairedPreviewOrigin,
          'Access-Control-Request-Method': 'POST',
          'Access-Control-Request-Headers': 'Content-Type, Authorization, X-Requested-With',
        },
      });
      assert.equal(preflight.status, 204);
      assert.equal(preflight.headers['access-control-allow-origin'], pairedPreviewOrigin);
      assert.equal(preflight.headers['access-control-allow-credentials'], 'true');

      const loginRes = await rawHttpRequest(port, '/auth/login', {
        method: 'POST',
        headers: {
          Host: `127.0.0.1:${port}`,
          Origin: pairedPreviewOrigin,
          'X-Forwarded-Proto': 'https',
          'X-Forwarded-Host': new URL(pairedPreviewOrigin).host,
          'Content-Type': 'application/json',
          'X-Requested-With': 'CampusGenie-Web',
        },
        body: JSON.stringify({
          email: 'asha.gmail@gmail.com',
          password: 'StudentPass#123',
          expectedRole: 'STUDENT',
        }),
      });
      assert.equal(loginRes.status, 200);
      assert.equal(loginRes.headers['access-control-allow-origin'], pairedPreviewOrigin);
      assert.equal(loginRes.headers['access-control-allow-credentials'], 'true');

      const setCookies = Array.isArray(loginRes.headers['set-cookie'])
        ? loginRes.headers['set-cookie']
        : [String(loginRes.headers['set-cookie'] ?? '')];
      const sessionCookie = setCookies.find((c) => c.startsWith(`${SESSION_COOKIE_NAME}=`)) ?? '';
      assert.match(sessionCookie, /HttpOnly/i);
      assert.match(sessionCookie, /SameSite=None/i);
      assert.match(sessionCookie, /Secure/i);

      const cookiePair = extractCookiePair(loginRes.headers['set-cookie']);
      assert(cookiePair);

      const meRes = await rawHttpRequest(port, '/users/me', {
        method: 'GET',
        headers: {
          Host: `127.0.0.1:${port}`,
          Origin: pairedPreviewOrigin,
          Cookie: cookiePair,
        },
      });
      assert.equal(meRes.status, 200);
      assert.equal(meRes.headers['access-control-allow-origin'], pairedPreviewOrigin);
      assert.equal(meRes.headers['access-control-allow-credentials'], 'true');

      // Cookie-authenticated mutation with approved preview origin + X-Requested-With succeeds
      const patchOk = await rawHttpRequest(port, '/users/me', {
        method: 'PATCH',
        headers: {
          Host: `127.0.0.1:${port}`,
          Origin: pairedPreviewOrigin,
          Cookie: cookiePair,
          'Content-Type': 'application/json',
          'X-Requested-With': 'CampusGenie-Web',
        },
        body: JSON.stringify({ name: 'Asha Updated' }),
      });
      assert.equal(patchOk.status, 200);

      // Cookie-authenticated mutation with missing Origin AND missing X-Requested-With is blocked by CSRF
      const patchMissingCsrf = await rawHttpRequest(port, '/users/me', {
        method: 'PATCH',
        headers: {
          Host: `127.0.0.1:${port}`,
          Cookie: cookiePair,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ name: 'Should Be Blocked' }),
      });
      assert.equal(patchMissingCsrf.status, 403);
    });

    await test('4. Exact same-origin request succeeds only when Origin strictly matches validated host & proxy trust', async () => {
      const sameOrigin = `http://127.0.0.1:${port}`;
      const okSameOrigin = await rawHttpRequest(port, '/health', {
        method: 'GET',
        headers: {
          Host: `127.0.0.1:${port}`,
          Origin: sameOrigin,
        },
      });
      assert.equal(okSameOrigin.status, 200);
      assert.equal(okSameOrigin.headers['access-control-allow-origin'], sameOrigin);
      assert.equal(okSameOrigin.headers['access-control-allow-credentials'], 'true');

      // Scheme mismatch against listening HTTP socket without proxy trust must fail
      app.set('trust proxy', false);
      const schemeMismatch = await rawHttpRequest(port, '/health', {
        method: 'GET',
        headers: {
          Host: `127.0.0.1:${port}`,
          Origin: `https://127.0.0.1:${port}`,
          'X-Forwarded-Proto': 'https',
          'X-Forwarded-Host': `127.0.0.1:${port}`,
        },
      });
      assert.equal(schemeMismatch.status, 403);
      assert.equal(schemeMismatch.headers['access-control-allow-origin'], undefined);
      app.set('trust proxy', 1);

      // Spoofed arbitrary Host + matching Origin must fail
      const spoofedHost = await rawHttpRequest(port, '/health', {
        method: 'GET',
        headers: {
          Host: 'evil-spoofed-host.example',
          Origin: 'http://evil-spoofed-host.example',
        },
      });
      assert.equal(spoofedHost.status, 403);
      assert.equal(spoofedHost.headers['access-control-allow-origin'], undefined);
    });

    await test('5. Unknown malicious origins and unrelated preview domains are rejected with HTTP 403', async () => {
      const maliciousOrigins = [
        'https://evil.example',
        'https://ais-pre-attacker9999999999.asia-northeast1.run.app',
        'https://ais-dev-otherproject123456.asia-northeast1.run.app',
        `${deploymentOrigin}.evil.example`,
        'http://localhost:9999',
      ];

      for (const badOrigin of maliciousOrigins) {
        const res = await rawHttpRequest(port, '/auth/login', {
          method: 'POST',
          headers: {
            Host: `127.0.0.1:${port}`,
            Origin: badOrigin,
            'Content-Type': 'application/json',
            'X-Requested-With': 'CampusGenie-Web',
          },
          body: JSON.stringify({
            email: 'asha.gmail@gmail.com',
            password: 'StudentPass#123',
            expectedRole: 'STUDENT',
          }),
        });
        assert.equal(res.status, 403, `Expected 403 for ${badOrigin}, got ${res.status}`);
        assert.equal(res.headers['access-control-allow-origin'], undefined);
        assert.equal(res.json?.error?.code, 'FORBIDDEN');
      }
    });

    await test('6. Missing Origin emits no ACAO header; malformed/empty/null Origin headers are rejected with HTTP 403', async () => {
      const missingOriginHealth = await rawHttpRequest(port, '/health', {
        method: 'GET',
        headers: { Host: `127.0.0.1:${port}` },
      });
      assert.equal(missingOriginHealth.status, 200);
      assert.equal(missingOriginHealth.headers['access-control-allow-origin'], undefined);

      const malformedOrigins = [
        '',
        'null',
        '*',
        'not-a-url',
        `${deploymentOrigin}/extra-path`,
        'javascript:alert(1)',
        'https://user:pass@localhost:3000',
      ];

      for (const bad of malformedOrigins) {
        const res = await rawHttpRequest(port, '/health', {
          method: 'GET',
          headers: {
            Host: `127.0.0.1:${port}`,
            Origin: bad,
          },
        });
        assert.equal(res.status, 403, `Expected 403 for malformed Origin "${bad}", got ${res.status}`);
        assert.equal(res.headers['access-control-allow-origin'], undefined);
      }
    });

    await test('7. Selected-role tab consistency enforces exact role match with generic non-enumerating errors', async () => {
      // Student on Student tab -> 200
      const stuOk = await rawHttpRequest(port, '/auth/login', {
        method: 'POST',
        headers: {
          Host: `127.0.0.1:${port}`,
          Origin: pairedPreviewOrigin,
          'Content-Type': 'application/json',
          'X-Requested-With': 'CampusGenie-Web',
        },
        body: JSON.stringify({
          email: 'asha.gmail@gmail.com',
          password: 'StudentPass#123',
          expectedRole: 'STUDENT',
        }),
      });
      assert.equal(stuOk.status, 200);

      // Teacher on Teacher tab -> 200
      const tchOk = await rawHttpRequest(port, '/auth/login', {
        method: 'POST',
        headers: {
          Host: `127.0.0.1:${port}`,
          Origin: pairedPreviewOrigin,
          'Content-Type': 'application/json',
          'X-Requested-With': 'CampusGenie-Web',
        },
        body: JSON.stringify({
          email: 'kulkarni.faculty@klebcagokak.edu.in',
          password: 'TeacherPass#123',
          expectedRole: 'TEACHER',
        }),
      });
      assert.equal(tchOk.status, 200);

      // Admin on Admin tab with 10-digit passcode -> 200
      const admOk = await rawHttpRequest(port, '/auth/login', {
        method: 'POST',
        headers: {
          Host: `127.0.0.1:${port}`,
          Origin: pairedPreviewOrigin,
          'Content-Type': 'application/json',
          'X-Requested-With': 'CampusGenie-Web',
        },
        body: JSON.stringify({
          email: 'chief.admin@gmail.com',
          password: 'AdminPass#1234',
          adminPasscode,
          expectedRole: 'ADMIN',
        }),
      });
      assert.equal(admOk.status, 200);

      // All cross-tab combinations MUST fail with generic 401 "Invalid credentials."
      const mismatches: Array<Record<string, unknown>> = [
        { email: 'asha.gmail@gmail.com', password: 'StudentPass#123', expectedRole: 'TEACHER' },
        { email: 'asha.gmail@gmail.com', password: 'StudentPass#123', adminPasscode, expectedRole: 'ADMIN' },
        { email: 'kulkarni.faculty@klebcagokak.edu.in', password: 'TeacherPass#123', expectedRole: 'STUDENT' },
        { email: 'kulkarni.faculty@klebcagokak.edu.in', password: 'TeacherPass#123', adminPasscode, expectedRole: 'ADMIN' },
        { email: 'chief.admin@gmail.com', password: 'AdminPass#1234', expectedRole: 'STUDENT' },
        { email: 'chief.admin@gmail.com', password: 'AdminPass#1234', expectedRole: 'TEACHER' },
      ];

      for (const payload of mismatches) {
        const res = await rawHttpRequest(port, '/auth/login', {
          method: 'POST',
          headers: {
            Host: `127.0.0.1:${port}`,
            Origin: pairedPreviewOrigin,
            'Content-Type': 'application/json',
            'X-Requested-With': 'CampusGenie-Web',
          },
          body: JSON.stringify(payload),
        });
        assert.equal(res.status, 401, `Expected 401 for role mismatch ${String(payload.expectedRole)}`);
        assert.equal(res.json?.error?.code, 'AUTH_REQUIRED');
        assert.equal(res.json?.error?.message, 'Invalid credentials.');
      }
    });

    console.log(`\nALL ${passed}/${passed} CORS & ROLE-CONSISTENCY AUTH TESTS PASSED.`);
  } finally {
    Object.assign(env.adminSecurity, origAdminSecurity);
    env.corsAllowedOrigins = origCorsOrigins;
    env.appUrl = origAppUrl;
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

runTests().catch((err) => {
  console.error('CORS and role-consistency tests failed:', err);
  process.exit(1);
});
