import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import { createApp } from '../../server';
import { env } from '../config/env';
import { configureStorageForTest } from '../repositories';
import { MemoryRepository } from '../repositories/memoryRepository';
import { COLLEGE_ID, type UserEntity, type UserRole } from '../types/domain';
import { signAccessToken } from '../utils/security';

async function request(baseUrl: string, path: string, token?: string, method = 'GET') {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    ...(method === 'POST' ? { body: JSON.stringify({ email: 'blocked-invite@example.com' }) } : {}),
  });
  return response;
}

async function main() {
  const repo = new MemoryRepository();
  configureStorageForTest('memory', repo);

  const makeUser = async (role: UserRole, id: string): Promise<UserEntity> => {
    const now = new Date().toISOString();
    const user: UserEntity = {
      id,
      collegeId: COLLEGE_ID,
      name: `Test ${role}`,
      email: `${role.toLowerCase()}-rbac@example.com`,
      passwordHash: 'not-used-by-this-authz-test',
      role,
      accountStatus: 'ACTIVE',
      tokenVersion: 1,
      createdAt: now,
      updatedAt: now,
      lastLoginAt: null,
    };
    await repo.createUser(user);
    return user;
  };

  const student = await makeUser('STUDENT', 'rbac-student');
  const teacher = await makeUser('TEACHER', 'rbac-teacher');
  const admin = await makeUser('ADMIN', 'rbac-admin');
  const studentToken = signAccessToken(student).token;
  const teacherToken = signAccessToken(teacher).token;
  const adminToken = signAccessToken(admin).token;

  const app = createApp();
  const server: Server = await new Promise((resolve) => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
  });

  try {
    const address = server.address();
    assert(address && typeof address === 'object');
    const baseUrl = `http://127.0.0.1:${address.port}/api/v1`;

    const protectedRoutes = [
      { path: '/admin/users', method: 'GET' },
      { path: '/admin/admins/invite', method: 'POST' },
      { path: '/admin/student-roster/import', method: 'PUT' },
      { path: '/admin/documents/pending', method: 'GET' },
    ];

    for (const roleCase of [
      { role: 'STUDENT', token: studentToken },
      { role: 'TEACHER', token: teacherToken },
    ]) {
      for (const route of protectedRoutes) {
        const response = await request(baseUrl, route.path, roleCase.token, route.method);
        assert.equal(
          response.status,
          403,
          `${roleCase.role} must be denied ${route.method} ${route.path}; received ${response.status}`,
        );
      }
    }

    for (const route of protectedRoutes) {
      const response = await request(baseUrl, route.path, undefined, route.method);
      assert.equal(response.status, 401, `Unauthenticated request must be denied: ${route.path}`);
    }

    const adminRead = await request(baseUrl, '/admin/users', adminToken);
    assert.equal(adminRead.status, 200, 'An authenticated Admin should be allowed to read Admin user management data');

    console.log('PASS: Student denied all tested Admin endpoints.');
    console.log('PASS: Teacher denied all tested Admin endpoints.');
    console.log('PASS: Unauthenticated requests denied all tested Admin endpoints.');
    console.log('PASS: Admin allowed to access Admin user management.');
    console.log('ALL ADMIN RBAC TESTS PASSED.');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  // Restore the configured storage mode used by the test process.
  void env;
}

main().catch((error) => {
  console.error('Admin RBAC tests failed:', error);
  process.exitCode = 1;
});
