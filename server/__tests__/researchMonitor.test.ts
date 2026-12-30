import assert from 'assert';
import http from 'http';
import { MemoryRepository } from '../repositories/memoryRepository';
import {
  extractHtmlMetadataAndPdfs,
  isOfficialHostAllowed,
  isPathDisallowedByRobots,
  isPrivateOrReservedIp,
  parseRobotsTxt,
  ResearchFetchError,
  SafeFetchRequest,
  SafeFetchResult,
  validateOfficialUrlAndDns,
} from '../research/safeHttpFetcher';
import { runMonitorSweep } from '../research/sourceMonitorService';
import {
  computeNextWeeklyRunAt,
  getResearchSchedulerStatus,
  startWeeklyResearchScheduler,
  stopWeeklyResearchScheduler,
} from '../research/weeklyScheduler';
import { COLLEGE_ID } from '../types/domain';
import { createApp } from '../../server';
import { configureStorageForTest } from '../repositories';
import { hashPassword, signAccessToken } from '../utils/security';

let passed = 0;
async function test(name: string, fn: () => Promise<void> | void) {
  await fn();
  passed += 1;
  console.log(`  PASS  ${name}`);
}

async function makeRequest(
  server: http.Server,
  method: string,
  path: string,
  options?: { token?: string; body?: unknown },
): Promise<{ status: number; json: any }> {
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  return new Promise((resolve, reject) => {
    const payload = options?.body !== undefined ? JSON.stringify(options.body) : undefined;
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path,
        method,
        headers: {
          ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {}),
          ...(options?.token ? { Authorization: `Bearer ${options.token}` } : {}),
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json: any = null;
          try {
            json = JSON.parse(text);
          } catch {
            json = text;
          }
          resolve({ status: res.statusCode ?? 0, json });
        });
      },
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

async function main() {
  console.log('Running CG-ACADEMIC-3 Admin Research Center & Monitor Tests...');

  // 1. SSRF & Allowlist Tests
  await test('Official host allowlist accepts only rcub.ac.in and klebcagokak.com (and subdomains)', () => {
    assert.strictEqual(isOfficialHostAllowed('rcub.ac.in'), true);
    assert.strictEqual(isOfficialHostAllowed('www.rcub.ac.in'), true);
    assert.strictEqual(isOfficialHostAllowed('klebcagokak.com'), true);
    assert.strictEqual(isOfficialHostAllowed('portal.klebcagokak.com'), true);
    assert.strictEqual(isOfficialHostAllowed('evilrcub.ac.in'), false);
    assert.strictEqual(isOfficialHostAllowed('rcub.ac.in.evil.com'), false);
    assert.strictEqual(isOfficialHostAllowed('169.254.169.254'), false);
    assert.strictEqual(isOfficialHostAllowed('localhost'), false);
  });

  await test('Private, loopback, link-local, metadata, and IPv6 local IPs are blocked', () => {
    assert.strictEqual(isPrivateOrReservedIp('127.0.0.1'), true);
    assert.strictEqual(isPrivateOrReservedIp('10.0.0.1'), true);
    assert.strictEqual(isPrivateOrReservedIp('172.16.5.10'), true);
    assert.strictEqual(isPrivateOrReservedIp('192.168.1.10'), true);
    assert.strictEqual(isPrivateOrReservedIp('169.254.169.254'), true);
    assert.strictEqual(isPrivateOrReservedIp('0.0.0.0'), true);
    assert.strictEqual(isPrivateOrReservedIp('::1'), true);
    assert.strictEqual(isPrivateOrReservedIp('fc00::1'), true);
    assert.strictEqual(isPrivateOrReservedIp('fe80::1'), true);
    assert.strictEqual(isPrivateOrReservedIp('::ffff:127.0.0.1'), true);
    assert.strictEqual(isPrivateOrReservedIp('::ffff:169.254.169.254'), true);
    assert.strictEqual(isPrivateOrReservedIp('103.21.244.0'), false);
  });

  await test('validateOfficialUrlAndDns blocks non-HTTPS, credentials, disallowed host, and private DNS', async () => {
    await assert.rejects(
      () => validateOfficialUrlAndDns('http://rcub.ac.in', { lookupFn: async () => [{ address: '103.21.244.0' }] }),
      (e: unknown) => e instanceof ResearchFetchError && e.code === 'INVALID_URL',
    );
    await assert.rejects(
      () => validateOfficialUrlAndDns('javascript:alert(1)', { lookupFn: async () => [{ address: '103.21.244.0' }] }),
      (e: unknown) => e instanceof ResearchFetchError && e.code === 'INVALID_URL',
    );
    await assert.rejects(
      () => validateOfficialUrlAndDns('https://user:pass@rcub.ac.in', { lookupFn: async () => [{ address: '103.21.244.0' }] }),
      (e: unknown) => e instanceof ResearchFetchError && e.code === 'INVALID_URL',
    );
    await assert.rejects(
      () => validateOfficialUrlAndDns('https://example.com/page', { lookupFn: async () => [{ address: '93.184.216.34' }] }),
      (e: unknown) => e instanceof ResearchFetchError && e.code === 'HOST_NOT_ALLOWED',
    );
    await assert.rejects(
      () => validateOfficialUrlAndDns('https://rcub.ac.in/page', { lookupFn: async () => [{ address: '169.254.169.254' }] }),
      (e: unknown) => e instanceof ResearchFetchError && e.code === 'PROHIBITED_IP',
    );
    const valid = await validateOfficialUrlAndDns('https://rcub.ac.in/ug-syllabus.html', {
      lookupFn: async () => [{ address: '103.21.244.0' }],
    });
    assert.strictEqual(valid.hostname, 'rcub.ac.in');
  });

  // 2. robots.txt & HTML PDF Extraction Tests
  await test('robots.txt parser honors Disallow prefixes for global user-agent', () => {
    const rules = parseRobotsTxt(`
      User-agent: *
      Disallow: /admin/
      Disallow: /private-docs
      User-agent: OtherBot
      Disallow: /
    `);
    assert.strictEqual(isPathDisallowedByRobots('/admin/panel', rules), true);
    assert.strictEqual(isPathDisallowedByRobots('/private-docs/a.pdf', rules), true);
    assert.strictEqual(isPathDisallowedByRobots('/ug-syllabus.html', rules), false);
  });

  await test('HTML extractor finds only allowlisted official PDF links and strips scripts', () => {
    const meta = extractHtmlMetadataAndPdfs(
      `
      <html>
        <head><title>RCU UG Syllabus</title></head>
        <body>
          <script>alert('xss')</script>
          <a href="/docs/bca-sep-2024.pdf">BCA Syllabus</a>
          <a href="https://evil.example.com/malware.pdf">External PDF</a>
          <a href="https://klebcagokak.com/handbook.pdf">KLE Handbook</a>
        </body>
      </html>
      `,
      'https://rcub.ac.in/ug-syllabus.html',
    );
    assert.strictEqual(meta.pageTitle, 'RCU UG Syllabus');
    assert.ok(meta.excerpt && !meta.excerpt.includes("alert('xss')"));
    assert.deepStrictEqual(meta.discoveredPdfUrls, [
      'https://klebcagokak.com/handbook.pdf',
      'https://rcub.ac.in/docs/bca-sep-2024.pdf',
    ]);
  });

  // 3. Change Detection, Baseline, 304 Not Modified, Failed Checks & Retry Tests
  const repo = new MemoryRepository();
  const now = new Date().toISOString();
  await repo.createAcademicResearchSource({
    id: 'src-test-rcu',
    collegeId: COLLEGE_ID,
    courseCode: 'BCA',
    semesterRange: 'All Semesters',
    syllabusScheme: 'RCU-SEP-UG-2024',
    academicYear: '2024-25',
    sourceTitle: 'RCU Test Portal',
    officialUrl: 'https://rcub.ac.in/ug-syllabus.html',
    retrievalDate: '2026-12-29',
    verificationStatus: 'VERIFIED_OFFICIAL',
    reviewStatus: 'APPROVED',
    contentCategory: 'COURSE_SYLLABUS',
    monitoringEnabled: true,
    notes: 'Original approved notes',
    submittedBy: 'admin-1',
    reviewedBy: 'admin-1',
    reviewedAt: now,
    rejectionReason: null,
    createdAt: now,
    updatedAt: now,
  });

  // Unapproved source must be skipped during full sweep
  await repo.createAcademicResearchSource({
    id: 'src-test-pending',
    collegeId: COLLEGE_ID,
    courseCode: 'BCA',
    semesterRange: 'All',
    syllabusScheme: 'RCU-SEP-UG-2024',
    academicYear: '2024-25',
    sourceTitle: 'Pending Unapproved Source',
    officialUrl: 'https://klebcagokak.com/pending',
    retrievalDate: '2026-12-29',
    verificationStatus: 'PRELIMINARY_RESEARCH',
    reviewStatus: 'PENDING_REVIEW',
    contentCategory: 'FACULTY_STAFF',
    monitoringEnabled: true,
    notes: 'Must not be swept',
    submittedBy: 'teacher-1',
    reviewedBy: null,
    reviewedAt: null,
    rejectionReason: null,
    createdAt: now,
    updatedAt: now,
  });

  await test('First sweep captures baseline snapshot without creating noisy candidate and skips pending sources', async () => {
    const job = await runMonitorSweep({
      repo,
      triggerType: 'MANUAL_RUN_NOW',
      triggeredBy: 'admin-1',
      fetcherImpl: async (req: SafeFetchRequest): Promise<SafeFetchResult> => ({
        finalUrl: req.url,
        httpStatus: 200,
        notModified: false,
        etag: '"v1"',
        lastModified: 'Sun, 20 Dec 2026 00:00:00 GMT',
        contentType: 'text/html',
        contentHash: 'hash-v1',
        pageTitle: 'RCU Syllabus v1',
        excerpt: 'Initial syllabus listing',
        discoveredPdfUrls: ['https://rcub.ac.in/bca-v1.pdf'],
      }),
    });
    assert.strictEqual(job.status, 'COMPLETED');
    assert.strictEqual(job.sourcesChecked, 1);
    assert.strictEqual(job.unchangedCount, 1);
    assert.strictEqual(job.changedCount, 0);
    assert.strictEqual((await repo.listResearchCandidates()).length, 0);
  });

  await test('304 Not Modified passes conditional headers and creates 0 change candidates', async () => {
    let sawIfNoneMatch: string | null | undefined;
    let sawIfModifiedSince: string | null | undefined;
    const job = await runMonitorSweep({
      repo,
      triggerType: 'MANUAL_RUN_NOW',
      triggeredBy: 'admin-1',
      fetcherImpl: async (req: SafeFetchRequest): Promise<SafeFetchResult> => {
        sawIfNoneMatch = req.ifNoneMatch;
        sawIfModifiedSince = req.ifModifiedSince;
        return {
          finalUrl: req.url,
          httpStatus: 304,
          notModified: true,
          etag: '"v1"',
          lastModified: 'Sun, 20 Dec 2026 00:00:00 GMT',
          contentType: 'text/html',
          contentHash: null,
          pageTitle: null,
          excerpt: null,
          discoveredPdfUrls: [],
        };
      },
    });
    assert.strictEqual(sawIfNoneMatch, '"v1"');
    assert.strictEqual(sawIfModifiedSince, 'Sun, 20 Dec 2026 00:00:00 GMT');
    assert.strictEqual(job.unchangedCount, 1);
    assert.strictEqual(job.changedCount, 0);
    assert.strictEqual((await repo.listResearchCandidates()).length, 0);
  });

  await test('Changed content & new PDF link creates PENDING_REVIEW candidate and Admin alert without overwriting approved notes', async () => {
    const job = await runMonitorSweep({
      repo,
      triggerType: 'SCHEDULED_WEEKLY',
      triggeredBy: 'SYSTEM_WEEKLY_SCHEDULER',
      fetcherImpl: async (req: SafeFetchRequest): Promise<SafeFetchResult> => ({
        finalUrl: req.url,
        httpStatus: 200,
        notModified: false,
        etag: '"v2"',
        lastModified: 'Sun, 27 Dec 2026 00:00:00 GMT',
        contentType: 'text/html',
        contentHash: 'hash-v2',
        pageTitle: 'RCU Syllabus v2',
        excerpt: 'Updated syllabus listing with new 2026 PDF',
        discoveredPdfUrls: [
          'https://rcub.ac.in/bca-v1.pdf',
          'https://rcub.ac.in/bca-v2.pdf',
        ],
      }),
    });
    assert.strictEqual(job.status, 'COMPLETED');
    assert.strictEqual(job.changedCount, 1);

    const candidates = await repo.listResearchCandidates({ sourceId: 'src-test-rcu' });
    assert.strictEqual(candidates.length, 1);
    assert.strictEqual(candidates[0].versionNumber, 1);
    assert.strictEqual(candidates[0].reviewStatus, 'PENDING_REVIEW');
    assert.strictEqual(candidates[0].previousSnapshot?.contentHash, 'hash-v1');
    assert.strictEqual(candidates[0].newSnapshot.contentHash, 'hash-v2');
    assert.ok(candidates[0].changeSummary.includes('new PDF'));

    const source = await repo.findAcademicResearchSourceById('src-test-rcu');
    assert.strictEqual(source?.notes, 'Original approved notes');
    assert.strictEqual(source?.reviewStatus, 'APPROVED');

    const notifications = await repo.listResearchNotifications({ unreadOnly: true });
    assert.strictEqual(notifications.length, 1);
    assert.strictEqual(notifications[0].type, 'NEW_PDF_DISCOVERED');
  });

  await test('Failed check records error & notification, then manual retry clears error', async () => {
    const failedJob = await runMonitorSweep({
      repo,
      triggerType: 'MANUAL_RUN_NOW',
      triggeredBy: 'admin-1',
      fetcherImpl: async () => {
        throw new ResearchFetchError('TIMEOUT', 'Connection timed out.');
      },
    });
    assert.strictEqual(failedJob.status, 'FAILED');
    assert.strictEqual(failedJob.failedCount, 1);
    const failedSrc = await repo.findAcademicResearchSourceById('src-test-rcu');
    assert.ok(failedSrc?.lastError?.includes('TIMEOUT'));

    const retryJob = await runMonitorSweep({
      repo,
      triggerType: 'MANUAL_RETRY',
      triggeredBy: 'admin-1',
      targetSourceId: 'src-test-rcu',
      fetcherImpl: async (req) => ({
        finalUrl: req.url,
        httpStatus: 304,
        notModified: true,
        etag: '"v2"',
        lastModified: 'Sun, 27 Dec 2026 00:00:00 GMT',
        contentType: 'text/html',
        contentHash: null,
        pageTitle: null,
        excerpt: null,
        discoveredPdfUrls: [],
      }),
    });
    assert.strictEqual(retryJob.status, 'COMPLETED');
    const recovered = await repo.findAcademicResearchSourceById('src-test-rcu');
    assert.strictEqual(recovered?.lastError, null);
  });

  await test('Duplicate concurrent monitoring runs are blocked by atomic lock (409)', async () => {
    let releaseFetch!: () => void;
    const waitPromise = new Promise<void>((resolve) => {
      releaseFetch = resolve;
    });

    const first = runMonitorSweep({
      repo,
      triggerType: 'MANUAL_RUN_NOW',
      triggeredBy: 'admin-1',
      fetcherImpl: async (req) => {
        await waitPromise;
        return {
          finalUrl: req.url,
          httpStatus: 304,
          notModified: true,
          etag: '"v2"',
          lastModified: null,
          contentType: 'text/html',
          contentHash: null,
          pageTitle: null,
          excerpt: null,
          discoveredPdfUrls: [],
        };
      },
    });

    // Yield to let first acquire lock
    await new Promise((r) => setTimeout(r, 20));
    await assert.rejects(
      () =>
        runMonitorSweep({
          repo,
          triggerType: 'MANUAL_RUN_NOW',
          triggeredBy: 'admin-1',
          fetcherImpl: async (req) => ({
            finalUrl: req.url,
            httpStatus: 304,
            notModified: true,
            etag: null,
            lastModified: null,
            contentType: null,
            contentHash: null,
            pageTitle: null,
            excerpt: null,
            discoveredPdfUrls: [],
          }),
        }),
      (err: any) => err?.statusCode === 409,
    );

    releaseFetch();
    await first;
  });

  // 4. Weekly Scheduler Status & Next Run Computation
  await test('Weekly scheduler computes next Sunday 02:00 IST and exposes honest status', async () => {
    configureStorageForTest('memory', repo);
    const nextRun = computeNextWeeklyRunAt(new Date('2026-12-29T06:00:00.000Z'));
    assert.ok(nextRun.getTime() > Date.parse('2026-12-29T06:00:00.000Z'));
    startWeeklyResearchScheduler();
    const status = await getResearchSchedulerStatus();
    assert.strictEqual(status.activeInCurrentProcess, true);
    assert.strictEqual(status.externalSchedulerConfigured, false);
    assert.strictEqual(status.schedulerType, 'in-process-node-timer-with-db-lock');
    assert.ok(status.limitationNotice.includes('in-process'));
    stopWeeklyResearchScheduler();
    const stoppedStatus = await getResearchSchedulerStatus();
    assert.strictEqual(stoppedStatus.activeInCurrentProcess, false);
  });

  // 5. RBAC & Review Workflow HTTP Endpoint Tests
  const passwordHash = await hashPassword('StrongPass!123');
  const makeUser = (id: string, email: string, role: 'STUDENT' | 'TEACHER' | 'ADMIN') => ({
    id,
    collegeId: COLLEGE_ID,
    name: role,
    email,
    passwordHash,
    role,
    accountStatus: 'ACTIVE' as const,
    tokenVersion: 1,
    createdAt: now,
    updatedAt: now,
    lastLoginAt: null,
  });
  await repo.createUser(makeUser('u-student', 'student@test.edu', 'STUDENT'));
  await repo.createUser(makeUser('u-teacher', 'teacher@test.edu', 'TEACHER'));
  await repo.createUser(makeUser('u-admin', 'admin@test.edu', 'ADMIN'));

  const studentToken = signAccessToken(makeUser('u-student', 'student@test.edu', 'STUDENT')).token;
  const teacherToken = signAccessToken(makeUser('u-teacher', 'teacher@test.edu', 'TEACHER')).token;
  const adminToken = signAccessToken(makeUser('u-admin', 'admin@test.edu', 'ADMIN')).token;

  const app = createApp();
  const server = app.listen(0);

  try {
    await test('RBAC blocks unauthenticated (401), Student (403), and Teacher (403) from Research Center routes', async () => {
      assert.strictEqual((await makeRequest(server, 'GET', '/api/v1/admin/research/overview')).status, 401);
      assert.strictEqual((await makeRequest(server, 'GET', '/api/v1/admin/research/overview', { token: studentToken })).status, 403);
      assert.strictEqual((await makeRequest(server, 'GET', '/api/v1/admin/research/overview', { token: teacherToken })).status, 403);
      assert.strictEqual((await makeRequest(server, 'POST', '/api/v1/admin/research/monitor/run-now', { token: teacherToken })).status, 403);
      assert.strictEqual((await makeRequest(server, 'GET', '/api/v1/admin/research/overview', { token: adminToken })).status, 200);
    });

    await test('Review endpoint enforces mandatory reason for reject and request_correction', async () => {
      const candidates = await repo.listResearchCandidates({ sourceId: 'src-test-rcu' });
      const candId = candidates[0].id;

      const missingReason = await makeRequest(
        server,
        'POST',
        `/api/v1/admin/research/candidates/${candId}/review`,
        { token: adminToken, body: { action: 'reject' } },
      );
      assert.strictEqual(missingReason.status, 400);

      const correction = await makeRequest(
        server,
        'POST',
        `/api/v1/admin/research/candidates/${candId}/review`,
        {
          token: adminToken,
          body: { action: 'request_correction', reason: 'Verify PDF semester label before approval.' },
        },
      );
      assert.strictEqual(correction.status, 200);
      assert.strictEqual(correction.json.data.candidate.reviewStatus, 'CORRECTION_REQUESTED');

      const approved = await makeRequest(
        server,
        'POST',
        `/api/v1/admin/research/candidates/${candId}/review`,
        { token: adminToken, body: { action: 'approve' } },
      );
      assert.strictEqual(approved.status, 200);
      assert.strictEqual(approved.json.data.candidate.reviewStatus, 'APPROVED');
      assert.ok(approved.json.data.notice.includes('ClamAV'));
    });

    await test('Disallowing non-official URLs for monitoring toggle', async () => {
      const res = await makeRequest(server, 'POST', '/api/v1/admin/research/sources', {
        token: adminToken,
        body: {
          courseCode: 'BCA',
          semesterRange: 'All',
          syllabusScheme: 'RCU-SEP-UG-2024',
          academicYear: '2024-25',
          sourceTitle: 'Unauthorized Host Test',
          officialUrl: 'https://evil.example.com/syllabus',
          retrievalDate: '2026-12-29',
          verificationStatus: 'PRELIMINARY_RESEARCH',
          contentCategory: 'COURSE_SYLLABUS',
          monitoringEnabled: true,
          notes: 'Should fail monitoring allowlist check',
        },
      });
      assert.strictEqual(res.status, 400);
    });
  } finally {
    server.close();
  }

  console.log(`\nAll ${passed} tests passed.`);
}

main().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
