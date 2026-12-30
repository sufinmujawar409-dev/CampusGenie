import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type { Server } from 'node:http';
import { createApp } from '../../server';
import { env } from '../config/env';
import { configureStorageForTest } from '../repositories';
import { MemoryRepository } from '../repositories/memoryRepository';
import {
  decryptOAuthToken,
  deriveAes256TokenKey,
  encryptOAuthToken,
} from '../security/tokenEncryption';
import {
  buildBase64UrlMimeMessage,
  setEmailTransportFactoryForTest,
  setGmailApiSenderForTest,
} from '../services/emailService';
import {
  GMAIL_SEND_SCOPE,
  GOOGLE_CALLBACK_PATH,
  GOOGLE_OAUTH_STATE_COOKIE_NAME,
  GOOGLE_REVOKE_ENDPOINT,
  GOOGLE_TOKEN_ENDPOINT,
  clearPendingGoogleOAuthStatesForTest,
  setGoogleOAuthFetchForTest,
} from '../services/googleOAuthService';
import { COLLEGE_ID } from '../types/domain';
import { hashOpaqueToken, hashPassword, signAccessToken } from '../utils/security';

interface HttpJsonResp<T = Record<string, unknown>> {
  status: number;
  headers: Headers;
  setCookies: string[];
  body: {
    success: boolean;
    data?: T;
    error?: { code: string; message: string };
    message?: string;
  };
}

function getSetCookies(headers: Headers): string[] {
  const withGetSetCookie = headers as Headers & { getSetCookie?: () => string[] };
  if (typeof withGetSetCookie.getSetCookie === 'function') {
    return withGetSetCookie.getSetCookie();
  }
  const single = headers.get('set-cookie');
  return single ? [single] : [];
}

function extractCookieValue(setCookies: string[], cookieName: string): string | null {
  for (const header of setCookies) {
    const firstPart = header.split(';')[0] ?? '';
    const eqIdx = firstPart.indexOf('=');
    if (eqIdx === -1) continue;
    const name = firstPart.slice(0, eqIdx).trim();
    if (name === cookieName) {
      return decodeURIComponent(firstPart.slice(eqIdx + 1));
    }
  }
  return null;
}

async function reqJson<T = Record<string, unknown>>(
  baseUrl: string,
  path: string,
  init: RequestInit = {},
  clientIp = '10.40.0.1',
): Promise<HttpJsonResp<T>> {
  const res = await fetch(`${baseUrl}${path}`, {
    ...init,
    redirect: 'manual',
    headers: {
      'Content-Type': 'application/json',
      'X-Forwarded-For': clientIp,
      ...(init.headers ?? {}),
    },
  });
  const text = await res.text();
  let body: HttpJsonResp<T>['body'];
  try {
    body = JSON.parse(text) as HttpJsonResp<T>['body'];
  } catch {
    body = { success: false, message: text };
  }
  return {
    status: res.status,
    headers: res.headers,
    setCookies: getSetCookies(res.headers),
    body,
  };
}

async function runTests() {
  const repo = new MemoryRepository();
  configureStorageForTest('memory', repo);

  const origAdminSecurity = { ...env.adminSecurity };
  const origGoogleOAuth = { ...env.googleOAuth };
  const origSmtp = { ...env.smtp };
  const origAppUrl = env.appUrl;
  const origProvider = env.emailDeliveryProvider;
  const origJwtSecret = env.jwtSecret;

  const testBootstrapSecret = crypto.randomBytes(32).toString('hex');
  const testPasscodePepper = crypto.randomBytes(32).toString('hex');
  const testJwtSecret = crypto.randomBytes(32).toString('hex');
  const testTokenEncKey = crypto.randomBytes(32).toString('hex');
  const testClientId = 'test-client-id-12345.apps.googleusercontent.com';
  const testClientSecret = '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1';
  const testAdminEmail = 'sufinmujawar17@gmail.com';
  const testSenderEmail = 'sufinmujawar409@gmail.com';
  const testAppUrl = 'https://ais-dev-jbdgpasnxz6aiv66xivuon-37859939778.asia-northeast1.run.app';

  // Seed a Student and a Teacher in memory to ensure existing non-Admin roles work
  // and cannot access Gmail OAuth management routes.
  const studentUser = await repo.createUser({
    id: `usr-stu-${crypto.randomUUID()}`,
    collegeId: COLLEGE_ID,
    name: 'OAuth Test Student',
    email: 'student.oauth@klebcagokak.edu.in',
    passwordHash: await hashPassword('StudentPass#123'),
    role: 'STUDENT',
    accountStatus: 'ACTIVE',
    tokenVersion: 1,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    lastLoginAt: null,
  });

  const teacherUser = await repo.createUser({
    id: `usr-tea-${crypto.randomUUID()}`,
    collegeId: COLLEGE_ID,
    name: 'OAuth Test Teacher',
    email: 'teacher.oauth@klebcagokak.edu.in',
    passwordHash: await hashPassword('TeacherPass#123'),
    role: 'TEACHER',
    accountStatus: 'ACTIVE',
    tokenVersion: 1,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    lastLoginAt: null,
  });

  env.jwtSecret = testJwtSecret;
  env.appUrl = testAppUrl;
  env.emailDeliveryProvider = 'auto';
  env.smtp.host = '';
  env.smtp.port = 587;
  env.smtp.user = '';
  env.smtp.appPassword = '';
  env.smtp.from = '';
  env.smtp.configured = false;

  env.adminSecurity.bootstrapSecret = testBootstrapSecret;
  env.adminSecurity.bootstrapSecretConfigured = true;
  env.adminSecurity.initialAdminEmail = testAdminEmail;
  env.adminSecurity.initialAdminEmailConfigured = true;
  env.adminSecurity.passcodePepper = testPasscodePepper;
  env.adminSecurity.passcodePepperConfigured = true;

  env.googleOAuth.clientId = testClientId;
  env.googleOAuth.clientSecret = testClientSecret;
  env.googleOAuth.tokenEncryptionKey = testTokenEncKey;
  env.googleOAuth.tokenEncryptionKeyConfigured = true;
  env.googleOAuth.senderEmail = testSenderEmail;
  env.googleOAuth.from = `CampusGenie <${testSenderEmail}>`;
  env.googleOAuth.configured = true;

  const studentJwt = signAccessToken(studentUser).token;
  const teacherJwt = signAccessToken(teacherUser).token;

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
    await test('1. AES-256-GCM token encryption roundtrips, detects tampering/wrong key, and rejects weak keys', () => {
      const plainToken = '1//0g-refresh-token-secret-xyz-987654';
      const hexKey = crypto.randomBytes(32).toString('hex');
      const b64Key = crypto.randomBytes(32).toString('base64');
      const passphraseKey = 'campusgenie-high-entropy-passphrase-at-least-32-chars';

      for (const k of [hexKey, b64Key, passphraseKey]) {
        const blob = encryptOAuthToken(plainToken, k);
        assert.equal(blob.algorithm, 'aes-256-gcm');
        assert.notEqual(blob.ciphertext, plainToken);
        assert.equal(decryptOAuthToken(blob, k), plainToken);
      }

      const blob = encryptOAuthToken(plainToken, hexKey);
      const wrongKey = crypto.randomBytes(32).toString('hex');
      assert.throws(() => decryptOAuthToken(blob, wrongKey));

      // Tamper ciphertext
      const flippedChar = blob.ciphertext[0] === 'A' ? 'B' : 'A';
      assert.throws(() =>
        decryptOAuthToken({ ...blob, ciphertext: flippedChar + blob.ciphertext.slice(1) }, hexKey),
      );

      // Tamper auth tag
      const flippedTagChar = blob.authTag[0] === 'A' ? 'B' : 'A';
      assert.throws(() =>
        decryptOAuthToken({ ...blob, authTag: flippedTagChar + blob.authTag.slice(1) }, hexKey),
      );

      // Tamper AAD context
      assert.throws(() =>
        decryptOAuthToken(blob, hexKey, Buffer.from('wrong-aad-context', 'utf8')),
      );

      // Reject missing/short keys
      assert.throws(() => deriveAes256TokenKey(''));
      assert.throws(() => deriveAes256TokenKey('too-short-key'));
      assert.throws(() => encryptOAuthToken('', hexKey));
    });

    await test('2. Unauthorized callers (anonymous, Student, Teacher, wrong bootstrap secret) are rejected', async () => {
      for (const route of [
        { method: 'GET', path: '/email/google/connect?mode=json' },
        { method: 'GET', path: '/email/google/status' },
        { method: 'POST', path: '/email/google/refresh' },
        { method: 'POST', path: '/email/google/revoke' },
      ]) {
        const anon = await reqJson(baseUrl, route.path, { method: route.method }, '10.40.0.2');
        assert.equal(anon.status, 401, `Anonymous ${route.method} ${route.path} should be 401`);

        const stu = await reqJson(
          baseUrl,
          route.path,
          { method: route.method, headers: { Authorization: `Bearer ${studentJwt}` } },
          '10.40.0.3',
        );
        assert.equal(stu.status, 403, `Student ${route.method} ${route.path} should be 403`);

        const tea = await reqJson(
          baseUrl,
          route.path,
          { method: route.method, headers: { Authorization: `Bearer ${teacherJwt}` } },
          '10.40.0.4',
        );
        assert.equal(tea.status, 403, `Teacher ${route.method} ${route.path} should be 403`);
      }

      const badSecret = await reqJson(
        baseUrl,
        '/email/google/bootstrap-authorize',
        {
          method: 'POST',
          body: JSON.stringify({
            email: testAdminEmail,
            bootstrapSecret: 'wrong-secret-0123456789abcdef0123456789',
          }),
        },
        '10.40.0.5',
      );
      assert.equal(badSecret.status, 403);

      const badEmail = await reqJson(
        baseUrl,
        '/email/google/bootstrap-authorize',
        {
          method: 'POST',
          body: JSON.stringify({
            email: 'attacker@gmail.com',
            bootstrapSecret: testBootstrapSecret,
          }),
        },
        '10.40.0.5',
      );
      assert.equal(badEmail.status, 403);

      const badOperator = await reqJson(
        baseUrl,
        '/email/google/connect?mode=json',
        {
          method: 'GET',
          headers: { 'X-Gmail-Bootstrap-Token': 'forged-operator-token-xyz' },
        },
        '10.40.0.5',
      );
      assert.equal(badOperator.status, 401);
    });

    await test('3. Bootstrap OAuth authorization fails closed if APP_URL is missing and ignores spoofed Host headers', async () => {
      const authGrant = await reqJson<{ operatorToken: string }>(
        baseUrl,
        '/email/google/bootstrap-authorize',
        {
          method: 'POST',
          body: JSON.stringify({
            email: testAdminEmail,
            bootstrapSecret: testBootstrapSecret,
          }),
        },
        '10.40.0.6',
      );
      assert.equal(authGrant.status, 200);
      const operatorToken = authGrant.body.data?.operatorToken;
      assert(typeof operatorToken === 'string' && operatorToken.length >= 32);

      // Missing APP_URL must fail closed (503) without consuming the operator token
      env.appUrl = '';
      const noAppUrlRes = await reqJson(
        baseUrl,
        '/email/google/connect?mode=json',
        {
          method: 'GET',
          headers: { 'X-Gmail-Bootstrap-Token': operatorToken },
        },
        '10.40.0.6',
      );
      assert.equal(noAppUrlRes.status, 503);
      env.appUrl = testAppUrl;

      // Spoofed Host / X-Forwarded-Host must NOT change redirect_uri
      const connectRes = await reqJson<{ authorizationUrl: string; redirectUri: string }>(
        baseUrl,
        '/email/google/connect?mode=json',
        {
          method: 'GET',
          headers: {
            'X-Gmail-Bootstrap-Token': operatorToken,
            Host: 'evil.attacker.com',
            'X-Forwarded-Host': 'evil.attacker.com',
          },
        },
        '10.40.0.6',
      );
      assert.equal(connectRes.status, 200);
      const expectedRedirectUri = `${testAppUrl}${GOOGLE_CALLBACK_PATH}`;
      assert.equal(connectRes.body.data?.redirectUri, expectedRedirectUri);

      const authUrl = new URL(connectRes.body.data!.authorizationUrl);
      assert.equal(authUrl.origin + authUrl.pathname, 'https://accounts.google.com/o/oauth2/v2/auth');
      assert.equal(authUrl.searchParams.get('client_id'), testClientId);
      assert.equal(authUrl.searchParams.get('redirect_uri'), expectedRedirectUri);
      assert.equal(authUrl.searchParams.get('scope'), GMAIL_SEND_SCOPE);
      assert.equal(authUrl.searchParams.get('access_type'), 'offline');
      assert.equal(authUrl.searchParams.get('prompt'), 'consent');
      assert.equal(authUrl.searchParams.get('code_challenge_method'), 'S256');
      assert(Boolean(authUrl.searchParams.get('code_challenge')));
      assert(Boolean(authUrl.searchParams.get('state')));

      // State cookie must be HttpOnly and MUST NOT have Partitioned attribute
      const stateCookieHeader = connectRes.setCookies.find((c) =>
        c.startsWith(`${GOOGLE_OAUTH_STATE_COOKIE_NAME}=`),
      );
      assert(stateCookieHeader, 'Expected cg_google_oauth_state Set-Cookie header');
      assert(stateCookieHeader.includes('HttpOnly'));
      assert.equal(stateCookieHeader.includes('Partitioned'), false);

      // Single-use operatorToken cannot be replayed
      const replayOperator = await reqJson(
        baseUrl,
        '/email/google/connect?mode=json',
        {
          method: 'GET',
          headers: { 'X-Gmail-Bootstrap-Token': operatorToken },
        },
        '10.40.0.6',
      );
      assert.equal(replayOperator.status, 401);

      clearPendingGoogleOAuthStatesForTest();
    });

    await test('4. Callback rejects missing params, denied access, missing/mismatched CSRF cookie, and replayed state', async () => {
      // Authorize a fresh OAuth attempt
      const grant = await reqJson<{ operatorToken: string }>(
        baseUrl,
        '/email/google/bootstrap-authorize',
        {
          method: 'POST',
          body: JSON.stringify({ email: testAdminEmail, bootstrapSecret: testBootstrapSecret }),
        },
        '10.40.0.7',
      );
      assert.equal(grant.status, 200);

      const conn = await reqJson<{ authorizationUrl: string }>(
        baseUrl,
        '/email/google/connect?mode=json',
        {
          method: 'GET',
          headers: { 'X-Gmail-Bootstrap-Token': grant.body.data!.operatorToken },
        },
        '10.40.0.7',
      );
      assert.equal(conn.status, 200);
      const state = new URL(conn.body.data!.authorizationUrl).searchParams.get('state')!;
      const nonceCookie = extractCookieValue(conn.setCookies, GOOGLE_OAUTH_STATE_COOKIE_NAME)!;
      assert(nonceCookie);

      // Missing state/code
      const missingParams = await reqJson(
        baseUrl,
        '/email/google/callback?format=json',
        {
          method: 'GET',
          headers: { Cookie: `${GOOGLE_OAUTH_STATE_COOKIE_NAME}=${encodeURIComponent(nonceCookie)}` },
        },
        '10.40.0.7',
      );
      assert.equal(missingParams.status, 400);

      // Denied consent
      const denied = await reqJson(
        baseUrl,
        `/email/google/callback?format=json&error=access_denied&state=${encodeURIComponent(state)}`,
        {
          method: 'GET',
          headers: { Cookie: `${GOOGLE_OAUTH_STATE_COOKIE_NAME}=${encodeURIComponent(nonceCookie)}` },
        },
        '10.40.0.7',
      );
      assert.equal(denied.status, 400);

      // Re-issue to test missing/mismatched CSRF cookie
      const grant2 = await reqJson<{ operatorToken: string }>(
        baseUrl,
        '/email/google/bootstrap-authorize',
        {
          method: 'POST',
          body: JSON.stringify({ email: testAdminEmail, bootstrapSecret: testBootstrapSecret }),
        },
        '10.40.0.8',
      );
      const conn2 = await reqJson<{ authorizationUrl: string }>(
        baseUrl,
        '/email/google/connect?mode=json',
        {
          method: 'GET',
          headers: { 'X-Gmail-Bootstrap-Token': grant2.body.data!.operatorToken },
        },
        '10.40.0.8',
      );
      const state2 = new URL(conn2.body.data!.authorizationUrl).searchParams.get('state')!;
      const nonce2 = extractCookieValue(conn2.setCookies, GOOGLE_OAUTH_STATE_COOKIE_NAME)!;

      // Missing cookie fails (and consumes state2 so it cannot be retried)
      const noCookie = await reqJson(
        baseUrl,
        `/email/google/callback?format=json&code=abc123&state=${encodeURIComponent(state2)}`,
        { method: 'GET' },
        '10.40.0.8',
      );
      assert.equal(noCookie.status, 400);

      // Retrying state2 even with valid cookie now fails (single-use state)
      const replayState = await reqJson(
        baseUrl,
        `/email/google/callback?format=json&code=abc123&state=${encodeURIComponent(state2)}`,
        {
          method: 'GET',
          headers: { Cookie: `${GOOGLE_OAUTH_STATE_COOKIE_NAME}=${encodeURIComponent(nonce2)}` },
        },
        '10.40.0.8',
      );
      assert.equal(replayState.status, 400);

      // Wrong scope granted by Google token endpoint -> rejected (403)
      const grant3 = await reqJson<{ operatorToken: string }>(
        baseUrl,
        '/email/google/bootstrap-authorize',
        {
          method: 'POST',
          body: JSON.stringify({ email: testAdminEmail, bootstrapSecret: testBootstrapSecret }),
        },
        '10.40.0.9',
      );
      const conn3 = await reqJson<{ authorizationUrl: string }>(
        baseUrl,
        '/email/google/connect?mode=json',
        {
          method: 'GET',
          headers: { 'X-Gmail-Bootstrap-Token': grant3.body.data!.operatorToken },
        },
        '10.40.0.9',
      );
      const state3 = new URL(conn3.body.data!.authorizationUrl).searchParams.get('state')!;
      const nonce3 = extractCookieValue(conn3.setCookies, GOOGLE_OAUTH_STATE_COOKIE_NAME)!;

      setGoogleOAuthFetchForTest(async () =>
        new Response(
          JSON.stringify({
            access_token: 'ya29.wrong-scope-token',
            refresh_token: '1//wrong-scope-refresh',
            expires_in: 3600,
            scope: 'https://www.googleapis.com/auth/userinfo.email',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );
      const wrongScopeRes = await reqJson(
        baseUrl,
        `/email/google/callback?format=json&code=code-wrong-scope&state=${encodeURIComponent(state3)}`,
        {
          method: 'GET',
          headers: { Cookie: `${GOOGLE_OAUTH_STATE_COOKIE_NAME}=${encodeURIComponent(nonce3)}` },
        },
        '10.40.0.9',
      );
      assert.equal(wrongScopeRes.status, 403);
      assert.equal(await repo.getGoogleOAuthCredential(), null);
      setGoogleOAuthFetchForTest(null);
    });

    const initialRefreshToken = '1//0g-test-refresh-token-confidential-111';
    const initialAccessToken = 'ya29.test-access-token-confidential-111';
    const rotatedAccessToken = 'ya29.test-access-token-refreshed-222';
    const rotatedRefreshToken = '1//0g-test-refresh-token-rotated-222';

    await test('5. Full bootstrap Gmail OAuth connect encrypts tokens, seals bootstrap connect route, and hides secrets', async () => {
      const grant = await reqJson<{ operatorToken: string }>(
        baseUrl,
        '/email/google/bootstrap-authorize',
        {
          method: 'POST',
          body: JSON.stringify({ email: testAdminEmail, bootstrapSecret: testBootstrapSecret }),
        },
        '10.40.0.10',
      );
      assert.equal(grant.status, 200);

      const conn = await reqJson<{ authorizationUrl: string }>(
        baseUrl,
        '/email/google/connect?mode=json',
        {
          method: 'GET',
          headers: { 'X-Gmail-Bootstrap-Token': grant.body.data!.operatorToken },
        },
        '10.40.0.10',
      );
      assert.equal(conn.status, 200);
      const state = new URL(conn.body.data!.authorizationUrl).searchParams.get('state')!;
      const nonce = extractCookieValue(conn.setCookies, GOOGLE_OAUTH_STATE_COOKIE_NAME)!;

      let capturedTokenExchangeBody = '';
      setGoogleOAuthFetchForTest(async (url, init) => {
        assert.equal(String(url), GOOGLE_TOKEN_ENDPOINT);
        capturedTokenExchangeBody = String(init?.body ?? '');
        return new Response(
          JSON.stringify({
            access_token: initialAccessToken,
            refresh_token: initialRefreshToken,
            expires_in: 3600,
            scope: GMAIL_SEND_SCOPE,
            token_type: 'Bearer',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      });

      const callbackRes = await reqJson<{
        senderEmail: string;
        scopes: string[];
        connectedVia: string;
      }>(
        baseUrl,
        `/email/google/callback?format=json&code=valid-auth-code-001&state=${encodeURIComponent(state)}`,
        {
          method: 'GET',
          headers: { Cookie: `${GOOGLE_OAUTH_STATE_COOKIE_NAME}=${encodeURIComponent(nonce)}` },
        },
        '10.40.0.10',
      );
      assert.equal(callbackRes.status, 200);
      assert.equal(callbackRes.body.data?.senderEmail, testSenderEmail);
      assert.deepEqual(callbackRes.body.data?.scopes, [GMAIL_SEND_SCOPE]);
      assert.equal(callbackRes.body.data?.connectedVia, 'BOOTSTRAP_OPERATOR');

      // PKCE code_verifier & exact APP_URL redirect_uri sent to Google token endpoint
      const exchangeParams = new URLSearchParams(capturedTokenExchangeBody);
      assert.equal(exchangeParams.get('grant_type'), 'authorization_code');
      assert.equal(exchangeParams.get('code'), 'valid-auth-code-001');
      assert.equal(exchangeParams.get('client_id'), testClientId);
      assert.equal(exchangeParams.get('client_secret'), testClientSecret);
      assert.equal(exchangeParams.get('redirect_uri'), `${testAppUrl}${GOOGLE_CALLBACK_PATH}`);
      assert(Boolean(exchangeParams.get('code_verifier')));

      // HTTP response & audit logs must NEVER contain raw tokens or client secret
      const respStr = JSON.stringify(callbackRes.body);
      assert.equal(respStr.includes(initialAccessToken), false);
      assert.equal(respStr.includes(initialRefreshToken), false);
      assert.equal(respStr.includes(testClientSecret), false);

      // Database holds ONLY AES-256-GCM encrypted blobs, no plaintext tokens
      const storedCred = await repo.getGoogleOAuthCredential();
      assert(storedCred, 'Expected stored GoogleOAuthCredentialEntity');
      const storedJson = JSON.stringify(storedCred);
      assert.equal(storedJson.includes(initialRefreshToken), false);
      assert.equal(storedJson.includes(initialAccessToken), false);
      assert.equal(storedCred.encryptedRefreshToken.algorithm, 'aes-256-gcm');
      assert.equal(
        decryptOAuthToken(storedCred.encryptedRefreshToken, testTokenEncKey),
        initialRefreshToken,
      );

      // bootstrap-status reflects Gmail OAuth active & bootstrap connect route disabled
      const statusRes = await reqJson<Record<string, unknown>>(baseUrl, '/auth/bootstrap-status');
      assert.equal(statusRes.status, 200);
      assert.equal(statusRes.body.data?.emailDeliveryConfigured, true);
      assert.equal(statusRes.body.data?.emailVerificationReady, true);
      assert.equal(statusRes.body.data?.emailDeliveryProvider, 'gmail-oauth');
      assert.equal(statusRes.body.data?.gmailOAuthConnected, true);
      assert.equal(statusRes.body.data?.gmailBootstrapDisabled, true);

      // Re-invoking bootstrap-authorize after Gmail is connected fails closed (403)
      const secondGrant = await reqJson(
        baseUrl,
        '/email/google/bootstrap-authorize',
        {
          method: 'POST',
          body: JSON.stringify({ email: testAdminEmail, bootstrapSecret: testBootstrapSecret }),
        },
        '10.40.0.11',
      );
      assert.equal(secondGrant.status, 403);
      setGoogleOAuthFetchForTest(null);
    });

    await test('6. Bootstrap email sends via Gmail API, auto-refreshes on 401, and fails closed on Gmail API error', async () => {
      // RFC 2822 MIME builder blocks CRLF header injection
      assert.throws(() =>
        buildBase64UrlMimeMessage({
          from: `CampusGenie <${testSenderEmail}>`,
          to: 'admin@klebcagokak.edu.in\r\nBcc: evil@attacker.com',
          subject: 'Test',
          text: 'Hello',
          html: '<p>Hello</p>',
        }),
      );

      let gmailCallCount = 0;
      const sentMessages: Array<{ accessToken: string; from: string; to: string; rawBase64Url: string }> = [];

      // Simulate first Gmail API call returning 401 -> automatic refresh -> retry 200
      setGoogleOAuthFetchForTest(async (url, init) => {
        assert.equal(String(url), GOOGLE_TOKEN_ENDPOINT);
        const bodyParams = new URLSearchParams(String(init?.body ?? ''));
        assert.equal(bodyParams.get('grant_type'), 'refresh_token');
        assert.equal(bodyParams.get('refresh_token'), initialRefreshToken);
        return new Response(
          JSON.stringify({
            access_token: rotatedAccessToken,
            expires_in: 3600,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      });

      setGmailApiSenderForTest(async (params) => {
        gmailCallCount++;
        sentMessages.push({
          accessToken: params.accessToken,
          from: params.from,
          to: params.to,
          rawBase64Url: params.rawBase64Url,
        });
        if (gmailCallCount === 1) {
          return { status: 401 };
        }
        return { status: 200, messageId: 'gmail-msg-001' };
      });

      const sendReq = await reqJson<{ verificationRequested: boolean }>(
        baseUrl,
        '/auth/bootstrap/request',
        {
          method: 'POST',
          body: JSON.stringify({ email: testAdminEmail, bootstrapSecret: testBootstrapSecret }),
        },
        '10.40.0.12',
      );
      assert.equal(sendReq.status, 200);
      assert.equal(sendReq.body.data?.verificationRequested, true);
      assert.equal(gmailCallCount, 2);
      assert.equal(sentMessages[0].accessToken, initialAccessToken);
      assert.equal(sentMessages[1].accessToken, rotatedAccessToken);
      assert.equal(sentMessages[1].from, `CampusGenie <${testSenderEmail}>`);
      assert.equal(sentMessages[1].to, testAdminEmail);

      // Verify raw MIME decodes properly and contains the single-use verifyToken link
      const decodedMime = Buffer.from(sentMessages[1].rawBase64Url, 'base64url').toString('utf8');
      assert(decodedMime.includes(`From: CampusGenie <${testSenderEmail}>`));
      assert(decodedMime.includes(`To: ${testAdminEmail}`));
      const b64Parts = decodedMime.split('\r\n\r\n');
      const combinedText = b64Parts
        .map((chunk) => {
          try {
            return Buffer.from(chunk.trim(), 'base64').toString('utf8');
          } catch {
            return chunk;
          }
        })
        .join('\n');
      const tokenMatch = combinedText.match(/verifyToken=([0-9a-f]{64})/);
      assert(tokenMatch && tokenMatch[1], 'Expected emailed single-use verification token');
      const deliveredToken = tokenMatch[1];

      // Raw verification token never leaked in response or audit logs
      assert.equal(JSON.stringify(sendReq.body).includes(deliveredToken), false);
      assert.equal(JSON.stringify(await repo.listAuditLogs()).includes(deliveredToken), false);

      // Test Gmail API failure -> fails closed (502) and immediately invalidates undelivered token
      let failedRawMime = '';
      setGmailApiSenderForTest(async (params) => {
        failedRawMime = Buffer.from(params.rawBase64Url, 'base64url').toString('utf8');
        return { status: 500 };
      });

      const failReq = await reqJson(
        baseUrl,
        '/auth/bootstrap/request',
        {
          method: 'POST',
          body: JSON.stringify({ email: testAdminEmail, bootstrapSecret: testBootstrapSecret }),
        },
        '10.40.0.13',
      );
      assert.equal(failReq.status, 502);
      assert.equal(JSON.stringify(failReq.body).includes(rotatedAccessToken), false);
      assert.equal(JSON.stringify(failReq.body).includes(initialRefreshToken), false);

      const failedDecoded = failedRawMime
        .split('\r\n\r\n')
        .map((chunk) => Buffer.from(chunk.trim(), 'base64').toString('utf8'))
        .join('\n');
      const failedMatch = failedDecoded.match(/verifyToken=([0-9a-f]{64})/);
      assert(failedMatch && failedMatch[1]);
      const undeliveredRecord = await repo.findAdminSetupTokenByHash(hashOpaqueToken(failedMatch[1]));
      assert(undeliveredRecord && undeliveredRecord.usedAt !== null, 'Undelivered token must be invalidated');

      setGmailApiSenderForTest(null);
      setGoogleOAuthFetchForTest(null);
    });

    await test('7. Authenticated Admin can inspect status, refresh (with refresh_token rotation), handle refresh failure, and revoke', async () => {
      const adminUser = await repo.createUser({
        id: `usr-adm-${crypto.randomUUID()}`,
        collegeId: COLLEGE_ID,
        name: 'Test Admin',
        email: testAdminEmail,
        passwordHash: await hashPassword('AdminPassword#123'),
        role: 'ADMIN',
        accountStatus: 'ACTIVE',
        tokenVersion: 1,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        lastLoginAt: null,
      });
      const adminJwt = signAccessToken(adminUser).token;

      const statusRes = await reqJson<Record<string, unknown>>(
        baseUrl,
        '/email/google/status',
        {
          method: 'GET',
          headers: { Authorization: `Bearer ${adminJwt}` },
        },
        '10.40.0.14',
      );
      assert.equal(statusRes.status, 200);
      assert.equal(statusRes.body.data?.connected, true);
      assert.equal(statusRes.body.data?.activeEmailProvider, 'gmail-oauth');
      assert.equal(statusRes.body.data?.senderEmail, testSenderEmail);
      const statusDump = JSON.stringify(statusRes.body);
      assert.equal(statusDump.includes(initialRefreshToken), false);
      assert.equal(statusDump.includes(rotatedAccessToken), false);
      assert.equal(statusDump.includes(testClientSecret), false);

      // Admin refresh with rotated refresh_token
      setGoogleOAuthFetchForTest(async () =>
        new Response(
          JSON.stringify({
            access_token: 'ya29.rotated-access-333',
            refresh_token: rotatedRefreshToken,
            expires_in: 3600,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );
      const refreshOk = await reqJson<{ refreshed: boolean }>(
        baseUrl,
        '/email/google/refresh',
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${adminJwt}` },
        },
        '10.40.0.14',
      );
      assert.equal(refreshOk.status, 200);
      assert.equal(refreshOk.body.data?.refreshed, true);
      assert.equal(JSON.stringify(refreshOk.body).includes(rotatedRefreshToken), false);

      const updatedCred = await repo.getGoogleOAuthCredential();
      assert(updatedCred);
      assert.equal(
        decryptOAuthToken(updatedCred.encryptedRefreshToken, testTokenEncKey),
        rotatedRefreshToken,
      );

      // Refresh failure returns sanitized 502 with zero credential leakage
      setGoogleOAuthFetchForTest(async () =>
        new Response(
          JSON.stringify({
            error: 'invalid_grant',
            error_description: `Bad refresh token ${rotatedRefreshToken} / ${testClientSecret}`,
          }),
          { status: 400, headers: { 'Content-Type': 'application/json' } },
        ),
      );
      const refreshFail = await reqJson(
        baseUrl,
        '/email/google/refresh',
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${adminJwt}` },
        },
        '10.40.0.14',
      );
      assert.equal(refreshFail.status, 502);
      assert.equal(JSON.stringify(refreshFail.body).includes(rotatedRefreshToken), false);
      assert.equal(JSON.stringify(refreshFail.body).includes(testClientSecret), false);

      // Revoke calls Google revoke endpoint with decrypted rotated refresh token and wipes DB record
      let revokedUrl = '';
      let revokedTokenSent = '';
      setGoogleOAuthFetchForTest(async (url, init) => {
        revokedUrl = String(url);
        revokedTokenSent = new URLSearchParams(String(init?.body ?? '')).get('token') ?? '';
        return new Response('', { status: 200 });
      });

      const revokeRes = await reqJson<{ revoked: boolean; remoteRevoked: boolean }>(
        baseUrl,
        '/email/google/revoke',
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${adminJwt}` },
        },
        '10.40.0.15',
      );
      assert.equal(revokeRes.status, 200);
      assert.equal(revokeRes.body.data?.revoked, true);
      assert.equal(revokeRes.body.data?.remoteRevoked, true);
      assert.equal(revokedUrl, GOOGLE_REVOKE_ENDPOINT);
      assert.equal(revokedTokenSent, rotatedRefreshToken);
      assert.equal(await repo.getGoogleOAuthCredential(), null);

      // Bootstrap authorize remains permanently disabled even after revocation
      const blockedBootstrap = await reqJson(
        baseUrl,
        '/email/google/bootstrap-authorize',
        {
          method: 'POST',
          body: JSON.stringify({ email: testAdminEmail, bootstrapSecret: testBootstrapSecret }),
        },
        '10.40.0.15',
      );
      assert.equal(blockedBootstrap.status, 403);

      // Authenticated Admin can reconnect Gmail via /google/connect
      const adminConnect = await reqJson<{ authorizationUrl: string }>(
        baseUrl,
        '/email/google/connect?mode=json',
        {
          method: 'GET',
          headers: { Authorization: `Bearer ${adminJwt}` },
        },
        '10.40.0.15',
      );
      assert.equal(adminConnect.status, 200);
      assert(adminConnect.body.data?.authorizationUrl.includes('accounts.google.com'));

      setGoogleOAuthFetchForTest(null);
      clearPendingGoogleOAuthStatesForTest();
    });

    await test('8. SMTP provider fallback and Student/Teacher authentication remain intact', async () => {
      env.smtp.host = 'smtp.gmail.com';
      env.smtp.port = 587;
      env.smtp.user = 'campusgenie@gmail.com';
      env.smtp.appPassword = 'fake-smtp-app-password';
      env.smtp.from = 'CampusGenie <campusgenie@gmail.com>';
      env.smtp.configured = true;
      env.emailDeliveryProvider = 'smtp';

      let smtpSent = 0;
      setEmailTransportFactoryForTest(() => ({
        async sendMail() {
          smtpSent++;
          return { messageId: 'smtp-fallback-msg-1' } as never;
        },
      }));

      // Verify Student and Teacher login still succeed with HttpOnly cookie & role check
      const stuLogin = await reqJson(
        baseUrl,
        '/auth/login',
        {
          method: 'POST',
          body: JSON.stringify({
            email: 'student.oauth@klebcagokak.edu.in',
            password: 'StudentPass#123',
            expectedRole: 'STUDENT',
          }),
        },
        '10.40.0.16',
      );
      assert.equal(stuLogin.status, 200);

      const teaLogin = await reqJson(
        baseUrl,
        '/auth/login',
        {
          method: 'POST',
          body: JSON.stringify({
            email: 'teacher.oauth@klebcagokak.edu.in',
            password: 'TeacherPass#123',
            expectedRole: 'TEACHER',
          }),
        },
        '10.40.0.16',
      );
      assert.equal(teaLogin.status, 200);

      const statusRes = await reqJson<Record<string, unknown>>(baseUrl, '/auth/bootstrap-status');
      assert.equal(statusRes.status, 200);
      assert.equal(statusRes.body.data?.emailDeliveryProvider, 'smtp');
      assert.equal(statusRes.body.data?.emailDeliveryConfigured, true);
      assert.equal(smtpSent, 0);
    });

    console.log(`\nALL ${passed}/${passed} GOOGLE GMAIL OAUTH TESTS PASSED.`);
  } finally {
    setGoogleOAuthFetchForTest(null);
    setGmailApiSenderForTest(null);
    setEmailTransportFactoryForTest(null);
    clearPendingGoogleOAuthStatesForTest();
    Object.assign(env.adminSecurity, origAdminSecurity);
    Object.assign(env.googleOAuth, origGoogleOAuth);
    Object.assign(env.smtp, origSmtp);
    env.appUrl = origAppUrl;
    env.emailDeliveryProvider = origProvider;
    env.jwtSecret = origJwtSecret;
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

runTests().catch((err) => {
  console.error('Google Gmail OAuth tests failed:', err);
  process.exit(1);
});
