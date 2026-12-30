import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type { Server } from 'node:http';
import { createApp } from '../../server';
import { env } from '../config/env';
import { configureStorageForTest } from '../repositories';
import { MemoryRepository } from '../repositories/memoryRepository';
import { hashPassword } from '../utils/security';
import { issueAdminSetupToken } from '../security/adminPasscodeService';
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
  cookieHeader?: string,
): Promise<JsonResp<T>> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Forwarded-For': clientIp,
    'X-Requested-With': 'CampusGenie-Web',
    ...(init.headers as Record<string, string> ?? {}),
  };
  if (cookieHeader) {
    headers['Cookie'] = cookieHeader;
  }
  const res = await fetch(`${baseUrl}${path}`, {
    ...init,
    headers,
  });
  const body = (await res.json().catch(() => ({}))) as JsonResp<T>['body'];
  return { status: res.status, headers: res.headers, body };
}

function extractSessionCookie(headers: Headers): string | null {
  const raw = headers.getSetCookie ? headers.getSetCookie() : [headers.get('set-cookie') || ''];
  for (const entry of raw) {
    if (!entry) continue;
    if (entry.includes('connect.sid=') || entry.includes('session=')) {
      return entry.split(';')[0];
    }
  }
  return null;
}

async function runTests() {
  const testBootstrapSecret = crypto.randomBytes(32).toString('hex');
  const testPasscodePepper = crypto.randomBytes(32).toString('hex');
  const testInitialAdminEmail = 'admin.eventtest@klebcagokak.edu.in';

  env.adminSecurity.bootstrapSecret = testBootstrapSecret;
  env.adminSecurity.bootstrapSecretConfigured = true;
  env.adminSecurity.initialAdminEmail = testInitialAdminEmail;
  env.adminSecurity.initialAdminEmailConfigured = true;
  env.adminSecurity.passcodePepper = testPasscodePepper;
  env.adminSecurity.passcodePepperConfigured = true;

  const repo = new MemoryRepository();
  configureStorageForTest('memory', repo);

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
    const now = new Date().toISOString();
    // Bootstrap Admin via official flow
    const { rawToken } = await issueAdminSetupToken(repo, {
      purpose: 'INITIAL_BOOTSTRAP',
      email: testInitialAdminEmail,
      userId: null,
      invitedBy: 'TEST',
      preVerified: true,
    });

    const bootstrapRes = await reqJson(baseUrl, '/auth/bootstrap/complete', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Event Admin',
        email: testInitialAdminEmail,
        password: 'AdminPass123!',
        bootstrapSecret: testBootstrapSecret,
        verificationToken: rawToken,
      }),
    });
    assert.equal(bootstrapRes.status, 201);
    const adminCookie = extractSessionCookie(bootstrapRes.headers);
    assert(adminCookie);

    // Seed teachers and student with complete UserEntity fields
    const teacher1 = await repo.createUser({
      id: 'usr-teacher-1',
      collegeId: COLLEGE_ID,
      email: 'teacher1@klebcagokak.edu.in',
      name: 'Teacher One',
      passwordHash: await hashPassword('TeacherPass123!'),
      role: 'TEACHER',
      accountStatus: 'ACTIVE',
      tokenVersion: 1,
      createdAt: now,
      updatedAt: now,
      lastLoginAt: null,
    });

    const teacher2 = await repo.createUser({
      id: 'usr-teacher-2',
      collegeId: COLLEGE_ID,
      email: 'teacher2@klebcagokak.edu.in',
      name: 'Teacher Two',
      passwordHash: await hashPassword('TeacherPass234!'),
      role: 'TEACHER',
      accountStatus: 'ACTIVE',
      tokenVersion: 1,
      createdAt: now,
      updatedAt: now,
      lastLoginAt: null,
    });

    const studentUser = await repo.createUser({
      id: 'usr-student-1',
      collegeId: COLLEGE_ID,
      email: 'student@klebcagokak.edu.in',
      name: 'Student User',
      passwordHash: await hashPassword('StudentPass123!'),
      role: 'STUDENT',
      accountStatus: 'ACTIVE',
      tokenVersion: 1,
      createdAt: now,
      updatedAt: now,
      lastLoginAt: null,
    });

    // Login Teacher 1
    const t1Login = await reqJson(baseUrl, '/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: teacher1.email, password: 'TeacherPass123!', expectedRole: 'TEACHER' }),
    });
    assert.equal(t1Login.status, 200);
    const t1Cookie = extractSessionCookie(t1Login.headers);
    assert(t1Cookie);

    // Login Teacher 2
    const t2Login = await reqJson(baseUrl, '/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: teacher2.email, password: 'TeacherPass234!', expectedRole: 'TEACHER' }),
    });
    assert.equal(t2Login.status, 200);
    const t2Cookie = extractSessionCookie(t2Login.headers);
    assert(t2Cookie);

    // Login Student
    const sLogin = await reqJson(baseUrl, '/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: studentUser.email, password: 'StudentPass123!', expectedRole: 'STUDENT' }),
    });
    assert.equal(sLogin.status, 200);
    const sCookie = extractSessionCookie(sLogin.headers);
    assert(sCookie);

    let createdEventId = '';

    await test('1. Teacher can create event in DRAFT or PENDING_APPROVAL', async () => {
      const res = await reqJson(baseUrl, '/events', {
        method: 'POST',
        body: JSON.stringify({
          title: 'AI Symposium 2026',
          description: 'Advanced Artificial Intelligence workshop.',
          startDate: '2026-06-01',
          endDate: '2026-06-01',
          startTime: '10:00',
          endTime: '13:00',
          venue: 'Auditorium A',
          organizer: 'Computer Science Dept',
          status: 'DRAFT',
        }),
      }, '10.10.0.1', t1Cookie!);
      assert.equal(res.status, 201);
      assert(res.body.data);
      const data = res.body.data as any;
      const ev = data.event ?? data;
      assert.equal(ev.status, 'DRAFT');
      assert.equal(ev.createdBy, teacher1.id);
      createdEventId = ev.id;
    });

    await test('2. Teacher cannot create APPROVED event directly (HTTP 403)', async () => {
      const res = await reqJson(baseUrl, '/events', {
        method: 'POST',
        body: JSON.stringify({
          title: 'Unauthorized Self-Approved Event',
          description: 'Should be blocked.',
          startDate: '2026-06-02',
          endDate: '2026-06-02',
          startTime: '10:00',
          endTime: '13:00',
          venue: 'Hall B',
          organizer: 'Computer Science Dept',
          status: 'APPROVED',
        }),
      }, '10.10.0.1', t1Cookie!);
      assert.equal(res.status, 403);
    });

    await test('3. Teacher can submit event for admin approval', async () => {
      const res = await reqJson(baseUrl, `/events/${createdEventId}/submit`, {
        method: 'POST',
      }, '10.10.0.1', t1Cookie!);
      assert.equal(res.status, 200);
      const data = res.body.data as any;
      const ev = data.event ?? data;
      assert.equal(ev.status, 'PENDING_APPROVAL');
      assert(ev.submittedAt);
    });

    await test('4. Teacher cannot edit or delete another teachers event (HTTP 403)', async () => {
      // Teacher 2 tries to update Teacher 1's event
      const updateRes = await reqJson(baseUrl, `/events/${createdEventId}`, {
        method: 'PATCH',
        body: JSON.stringify({ title: 'Hacked Title' }),
      }, '10.10.0.1', t2Cookie!);
      assert.equal(updateRes.status, 403);

      // Teacher 2 tries to delete Teacher 1's event
      const delRes = await reqJson(baseUrl, `/events/${createdEventId}`, {
        method: 'DELETE',
      }, '10.10.0.1', t2Cookie!);
      assert.equal(delRes.status, 403);
    });

    await test('5. Teacher cannot use all=true to view another teacher unapproved events', async () => {
      const otherEventRes = await reqJson(baseUrl, '/events', {
        method: 'POST',
        body: JSON.stringify({
          title: 'Teacher Two Private Draft',
          description: 'Must not be visible to another teacher.',
          startDate: '2026-06-03',
          endDate: '2026-06-03',
          startTime: '10:00',
          endTime: '11:00',
          venue: 'Room C',
          organizer: 'Computer Science Dept',
          status: 'PENDING_APPROVAL',
        }),
      }, '10.10.0.1', t2Cookie!);
      assert.equal(otherEventRes.status, 201);
      const otherEventData = otherEventRes.body.data as any;
      const otherEvent = otherEventData.event ?? otherEventData;

      const listRes = await reqJson(baseUrl, '/events?all=true', {
        method: 'GET',
      }, '10.10.0.1', t1Cookie!);
      assert.equal(listRes.status, 200);
      const listData = listRes.body.data as any;
      const visibleEvents = listData.events ?? listData;
      assert(Array.isArray(visibleEvents));
      assert.equal(visibleEvents.some((event: any) => event.id === otherEvent.id), false);
    });

    await test('6. Admin can approve event', async () => {
      const res = await reqJson(baseUrl, `/events/${createdEventId}/approve`, {
        method: 'POST',
      }, '10.10.0.1', adminCookie!);
      assert.equal(res.status, 200);
      const data = res.body.data as any;
      const ev = data.event ?? data;
      assert.equal(ev.status, 'APPROVED');
      assert(ev.reviewedBy);
      assert(ev.publishedAt);
    });

    await test('7. Students only see APPROVED events', async () => {
      const res = await reqJson(baseUrl, '/events', {
        method: 'GET',
      }, '10.10.0.1', sCookie!);
      assert.equal(res.status, 200);
      const data = res.body.data as any;
      const list = data.events ?? (res.body.data as unknown as Array<{ id: string; status: string }>);
      assert(Array.isArray(list));
      const found = list.find((e: any) => e.id === createdEventId);
      assert(found);
      assert.equal(found.status, 'APPROVED');
    });

    await test('8. Editing an approved event revokes published status and requires re-approval', async () => {
      const res = await reqJson(baseUrl, `/events/${createdEventId}`, {
        method: 'PATCH',
        body: JSON.stringify({ description: 'Updated description requiring re-review.' }),
      }, '10.10.0.1', t1Cookie!);
      assert.equal(res.status, 200);
      const data = res.body.data as any;
      const ev = data.event ?? data;
      assert.equal(ev.status, 'PENDING_APPROVAL');
      assert.equal(ev.publishedAt, null);
    });

    await test('9. Admin rejection requires mandatory reason', async () => {
      // First submit again or reject pending event
      const rejectWithoutReason = await reqJson(baseUrl, `/events/${createdEventId}/reject`, {
        method: 'POST',
        body: JSON.stringify({}),
      }, '10.10.0.1', adminCookie!);
      assert.equal(rejectWithoutReason.status, 400);

      const rejectWithReason = await reqJson(baseUrl, `/events/${createdEventId}/reject`, {
        method: 'POST',
        body: JSON.stringify({ reason: 'Insufficient event details provided.' }),
      }, '10.10.0.1', adminCookie!);
      assert.equal(rejectWithReason.status, 200);
      const data = rejectWithReason.body.data as any;
      const ev = data.event ?? data;
      assert.equal(ev.status, 'REJECTED');
      assert.equal(ev.rejectionReason, 'Insufficient event details provided.');
    });

    console.log('ALL 9/9 EVENT APPROVAL SECURITY TESTS PASSED.');
  } finally {
    await server.close();
  }
}

runTests().catch((err) => {
  console.error('Test failed:', err);
  process.exit(1);
},);
