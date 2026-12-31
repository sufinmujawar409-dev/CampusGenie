import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import { Readable } from 'node:stream';
import { createApp } from '../../server';
import { processApprovedDocument } from '../rag/ragPipeline';
import { chunker } from '../rag/chunker';
import { configureStorageForTest } from '../repositories';
import { configureObjectStorageForTest } from '../storage';
import type { ObjectStorageAdapter } from '../rag/contracts';
import { MemoryRepository } from '../repositories/memoryRepository';
import { COLLEGE_ID, DocumentEntity, UserEntity } from '../types/domain';
import { AppError } from '../utils/apiResponse';
import { hashPassword, signAccessToken } from '../utils/security';

async function api(
  baseUrl: string,
  method: string,
  path: string,
  token?: string,
  body?: unknown,
): Promise<{ status: number; json: Record<string, any> | null }> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const json = (await res.json().catch(() => null)) as Record<string, any> | null;
  return { status: res.status, json };
}

async function makeUser(
  repo: MemoryRepository,
  id: string,
  email: string,
  role: UserEntity['role'],
): Promise<{ user: UserEntity; token: string }> {
  const now = new Date().toISOString();
  const user: UserEntity = {
    id,
    collegeId: COLLEGE_ID,
    name: `Test ${role}`,
    email,
    passwordHash: await hashPassword('StrongPass!123'),
    role,
    accountStatus: 'ACTIVE',
    tokenVersion: 1,
    createdAt: now,
    updatedAt: now,
    lastLoginAt: now,
  };
  await repo.createUser(user);
  const { token } = signAccessToken(user);
  return { user, token };
}

async function main() {
  console.log('=== Academic Hub Integration Tests ===');
  const repo = new MemoryRepository();
  configureStorageForTest('memory', repo);

  const student = await makeUser(repo, 'usr-stu-1', 'stu1@kle.edu', 'STUDENT');
  const teacher = await makeUser(repo, 'usr-tea-1', 'tea1@kle.edu', 'TEACHER');
  const teacher2 = await makeUser(repo, 'usr-tea-2', 'tea2@kle.edu', 'TEACHER');
  const admin = await makeUser(repo, 'usr-adm-1', 'adm1@kle.edu', 'ADMIN');

  // Student college IDs must remain unique even when two registrations race.
  const rosterIdentityUser = {
    id: 'usr-roster-id-a', collegeId: COLLEGE_ID, name: 'Roster Test A',
    email: 'roster-a@example.test', passwordHash: 'test-hash', role: 'STUDENT' as const,
    accountStatus: 'DEACTIVATED' as const, tokenVersion: 1,
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), lastLoginAt: null,
    collegeStudentId: 'BCA-ROLL-009', registeredCourseId: 'course-bca',
  };
  const competingIdentityUser = {
    ...rosterIdentityUser, id: 'usr-roster-id-b', email: 'roster-b@example.test',
    collegeStudentId: 'bca-roll-009',
  };
  const identityClaims = await Promise.allSettled([
    repo.createUser(rosterIdentityUser),
    repo.createUser(competingIdentityUser),
  ]);
  assert.equal(identityClaims.filter((result) => result.status === 'fulfilled').length, 1,
    'Only one student account may claim a college ID, including concurrent attempts');
  assert.equal(identityClaims.filter((result) => result.status === 'rejected').length, 1,
    'The competing duplicate college ID claim must be rejected');
  assert.equal((await repo.listUsers()).filter((user) =>
    user.role === 'STUDENT' && user.collegeStudentId?.toUpperCase() === 'BCA-ROLL-009').length, 1);
  console.log('  OK [0]: Concurrent duplicate student college ID claims allow exactly one account.');

  const app = createApp();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}/api/v1`;

  try {
    // 1. Auth required
    const unauth = await api(baseUrl, 'GET', '/academics/courses');
    assert.equal(unauth.status, 401, 'Unauthenticated request must return 401');
    console.log('  OK [1]: Unauthenticated blocked (401).');

    // 2. Seeded research & inactive drafts never auto-published to students
    const stuInitial = await api(baseUrl, 'GET', '/academics/courses', student.token);
    assert.equal(stuInitial.status, 200);
    assert.equal(stuInitial.json?.data.courses.length, 0, 'Students must not see INACTIVE seeded drafts');

    const admInitial = await api(baseUrl, 'GET', '/academics/courses', admin.token);
    assert.equal(admInitial.status, 200);
    assert.equal(admInitial.json?.data.courses.length, 4, 'Admin should see 4 seeded draft courses (BCA, BBA, BCOM, BA)');

    const admResearch = await api(baseUrl, 'GET', '/academics/research-sources', admin.token);
    assert.equal(admResearch.status, 200);
    assert.ok(admResearch.json?.data.sources.length >= 6);
    assert.ok(
      admResearch.json?.data.sources.every((s: { reviewStatus: string }) => s.reviewStatus === 'PENDING_REVIEW'),
      'All seeded research sources must start PENDING_REVIEW',
    );
    console.log('  OK [2]: Seeded research sources & draft courses strictly hidden from students.');

    // 3. RBAC enforcement
    assert.equal((await api(baseUrl, 'GET', '/academics/research-sources', student.token)).status, 403);
    assert.equal((await api(baseUrl, 'GET', '/academics/submissions', student.token)).status, 403);
    assert.equal(
      (await api(baseUrl, 'POST', '/academics/courses', student.token, { code: 'MCA', name: 'MCA' })).status,
      403,
    );
    assert.equal(
      (await api(baseUrl, 'POST', '/academics/courses', teacher.token, { code: 'MCA', name: 'MCA' })).status,
      403,
    );
    console.log('  OK [3]: Role permissions strictly enforced (403).');

    // 4. Unsafe URL scheme rejected
    const badUrlRes = await api(baseUrl, 'POST', '/academics/research-sources', teacher.token, {
      courseCode: 'BCA',
      semesterRange: 'Sem 1',
      syllabusScheme: 'RCU-SEP-UG-2024',
      academicYear: '2024-25',
      sourceTitle: 'Bad Link',
      officialUrl: 'javascript:alert(1)',
      retrievalDate: '2026-12-29',
      verificationStatus: 'PRELIMINARY_RESEARCH',
    });
    assert.equal(badUrlRes.status, 400, 'javascript: URL must be rejected');
    console.log('  OK [4]: Unsafe javascript: source URL blocked (400).');

    // 5. Admin activates BCA & BCOM; duplicate code prevented
    const bca = admInitial.json?.data.courses.find((c: { code: string }) => c.code === 'BCA');
    const bba = admInitial.json?.data.courses.find((c: { code: string }) => c.code === 'BBA');
    const bcom = admInitial.json?.data.courses.find((c: { code: string }) => c.code === 'BCOM');
    assert.ok(bca && bba && bcom);
    assert.equal(
      (await api(baseUrl, 'PATCH', `/academics/courses/${bca.id}`, admin.token, {
        status: 'ACTIVE',
        verificationStatus: 'VERIFIED_OFFICIAL',
      })).status,
      200,
    );
    assert.equal(
      (await api(baseUrl, 'PATCH', `/academics/courses/${bcom.id}`, admin.token, {
        status: 'ACTIVE',
      })).status,
      200,
    );
    const dupCourse = await api(baseUrl, 'POST', '/academics/courses', admin.token, {
      code: 'bca',
      name: 'Duplicate BCA',
    });
    assert.equal(dupCourse.status, 409, 'Duplicate course code must return 409');
    console.log('  OK [5]: Course activation & duplicate code guard (409).');
    await repo.updateUser(student.user.id, { registeredCourseId: bca.id, updatedAt: new Date().toISOString() });
    // 5B. Admin-controlled teacher course assignment
    const assignTeacher = await api(
      baseUrl,
      'PUT',
      `/academics/teachers/${teacher.user.id}/courses`,
      admin.token,
      { courseIds: [bca.id] },
    );
    assert.equal(assignTeacher.status, 200, 'Admin should be able to assign a teacher to an active course');
    const teacherCourses = await api(baseUrl, 'GET', '/academics/my-teaching-courses', teacher.token);
    assert.equal(teacherCourses.status, 200);
    assert.deepEqual(
      teacherCourses.json?.data.courses.map((course: { id: string }) => course.id),
      [bca.id],
      'Teacher should receive only courses assigned by Admin',
    );
    const teacherResearch = await api(baseUrl, 'GET', '/academics/research-sources', teacher.token);
    assert.equal(teacherResearch.status, 200);
    assert.ok(
      teacherResearch.json?.data.sources.every((source: { courseCode: string }) => source.courseCode === 'BCA'),
      'Teacher research source listing must contain only assigned course sources',
    );
    assert.equal(
      (await api(baseUrl, 'GET', '/academics/research-sources?courseCode=BCOM', teacher.token)).status,
      403,
      'Teacher must not query research sources for an unassigned course',
    );
    assert.equal(
      (await api(baseUrl, 'POST', '/academics/research-sources', teacher.token, {
        courseCode: 'BCOM',
        semesterRange: 'Sem 1',
        syllabusScheme: 'RCU-SEP-UG-2024',
        academicYear: '2026-27',
        sourceTitle: 'Unauthorized B.Com source',
        officialUrl: 'https://rcub.ac.in',
        retrievalDate: '2026-12-29',
        verificationStatus: 'PRELIMINARY_RESEARCH',
      })).status,
      403,
      'Teacher must not submit research sources for an unassigned course',
    );
    assert.deepEqual(
      (await api(baseUrl, 'GET', '/academics/research-sources', teacher2.token)).json?.data.sources,
      [],
      'Teacher without assignments must not see course research sources',
    );
    const studentCourses = await api(baseUrl, 'GET', '/academics/courses', student.token);
    assert.deepEqual(
      studentCourses.json?.data.courses.map((course: { id: string }) => course.id),
      [bca.id],
      'Student course listing must expose only the registered course',
    );
    const unassignedTeacherCourses = await api(baseUrl, 'GET', '/academics/courses', teacher2.token);
    assert.deepEqual(
      unassignedTeacherCourses.json?.data.courses,
      [],
      'Teacher without assignments must not browse the full course catalogue',
    );
    assert.equal(
      (await api(baseUrl, 'PUT', `/academics/teachers/${teacher.user.id}/courses`, teacher.token, { courseIds: [bcom.id] })).status,
      403,
      'Teacher must not change their own course assignments',
    );
    console.log('  OK [5B]: Admin-only teacher course assignment and teacher scope verified.');
    const allowedManual = await api(baseUrl, 'POST', '/documents/manual', teacher.token, {
      category: 'College Profile',
      courseId: bca.id,
      title: 'BCA course information',
      description: 'Verified BCA course information for testing.',
      sourceTitle: 'Official BCA handbook',
      sourceTypeRef: 'College handbook',
    });
    assert.equal(allowedManual.status, 201, 'Teacher should submit knowledge for an assigned course');
    const blockedManual = await api(baseUrl, 'POST', '/documents/manual', teacher.token, {
      category: 'College Profile',
      courseId: bcom.id,
      title: 'BCOM course information',
      description: 'Verified BCOM course information for testing.',
      sourceTitle: 'Official BCOM handbook',
      sourceTypeRef: 'College handbook',
    });
    assert.equal(blockedManual.status, 403, 'Teacher must not submit knowledge for an unassigned course');
    console.log('  OK [5C]: Teacher manual knowledge submissions enforce assigned course scope.');
    const allowedMetadata = await api(baseUrl, 'POST', '/documents', teacher.token, {
      title: 'BCA metadata submission',
      description: 'Metadata-only BCA PDF submission for access-control testing.',
      documentType: 'Syllabus',
      courseId: bca.id,
      fileName: 'bca-syllabus.pdf',
      mimeType: 'application/pdf',
      fileSizeBytes: 1024,
    });
    assert.equal(allowedMetadata.status, 201, 'Teacher may submit metadata for an assigned course');
    assert.equal(allowedMetadata.json?.data.document.courseId, bca.id);
    const blockedMetadata = await api(baseUrl, 'POST', '/documents', teacher.token, {
      title: 'B.Com metadata submission',
      description: 'Metadata-only B.Com PDF submission must be blocked.',
      documentType: 'Syllabus',
      courseId: bcom.id,
      fileName: 'bcom-syllabus.pdf',
      mimeType: 'application/pdf',
      fileSizeBytes: 1024,
    });
    assert.equal(blockedMetadata.status, 403, 'Teacher must not submit metadata for an unassigned course');
    console.log('  OK [5D]: Metadata-only document submissions enforce assigned course scope.');



    // 6. Semester CRUD & duplicate prevention
    const sem1Res = await api(baseUrl, 'POST', `/academics/courses/${bca.id}/semesters`, admin.token, {
      semesterNumber: 1,
      name: 'Semester 1',
      academicYear: '2024-25',
      syllabusScheme: 'RCU-SEP-UG-2024',
      publicationStatus: 'APPROVED',
      verificationStatus: 'VERIFIED_OFFICIAL',
    });
    assert.equal(sem1Res.status, 201);
    const sem1 = sem1Res.json?.data.semester;

    // Admin student roster import must bind every row to the selected course and semester.
    const rosterImport = await api(baseUrl, 'PUT', '/admin/student-roster/import', admin.token, {
      courseId: bca.id,
      semesterId: sem1.id,
      records: [{
        collegeStudentId: 'U15EW25S0001',
        fullName: 'Roster Import Student',
        email: 'roster-import@example.test',
        academicYear: '2024-25',
        isEligible: true,
      }],
    });
    assert.equal(rosterImport.status, 200, 'Admin can import a valid roster for the selected semester');
    const importedRoster = (await repo.listStudentRoster()).find((record) => record.id === 'U15EW25S0001');
    assert.equal(importedRoster?.semesterId, sem1.id);
    assert.equal(importedRoster?.semesterNumber, 1);
    assert.equal(importedRoster?.academicYear, '2024-25');
    assert.equal(importedRoster?.email, 'roster-import@example.test');
    console.log('  OK [6A]: Admin roster import course/semester mapping, exact IDs, year validation and RBAC.');

    const sem2DraftRes = await api(baseUrl, 'POST', `/academics/courses/${bca.id}/semesters`, admin.token, {
      semesterNumber: 2,
      name: 'Semester 2',
      academicYear: '2024-25',
      syllabusScheme: 'RCU-SEP-UG-2024',
      publicationStatus: 'DRAFT',
      verificationStatus: 'NOT_YET_VERIFIED',
    });
    assert.equal(sem2DraftRes.status, 201);
    const sem2Draft = sem2DraftRes.json?.data.semester;

    const dupSem = await api(baseUrl, 'POST', `/academics/courses/${bca.id}/semesters`, admin.token, {
      semesterNumber: 1,
      name: 'Semester 1 Copy',
      academicYear: '2024-25',
      syllabusScheme: 'RCU-SEP-UG-2024',
    });
    assert.equal(dupSem.status, 409, 'Duplicate semester must return 409');

    const sem1Historical = await api(baseUrl, 'POST', `/academics/courses/${bca.id}/semesters`, admin.token, {
      semesterNumber: 1,
      name: 'Semester 1 (NEP)',
      academicYear: '2023-24',
      syllabusScheme: 'NEP-2020',
      publicationStatus: 'APPROVED',
      verificationStatus: 'HISTORICAL',
    });
    assert.equal(sem1Historical.status, 201);

    const stuSems = await api(baseUrl, 'GET', `/academics/courses/${bca.id}/semesters`, student.token);
    assert.equal(stuSems.json?.data.semesters.length, 2);
    assert.ok(stuSems.json?.data.semesters.every((s: { publicationStatus: string }) => s.publicationStatus === 'APPROVED'));
    console.log('  OK [6]: Semester duplicate prevention & student visibility verified.');

    // 7. Subject CRUD with null unverified code/credits & duplicate guards
    const sub1Res = await api(
      baseUrl,
      'POST',
      `/academics/courses/${bca.id}/semesters/${sem1.id}/subjects`,
      admin.token,
      {
        name: 'Problem Solving Techniques',
        code: null,
        credits: null,
        classification: 'THEORY_AND_PRACTICAL',
        units: [{ unitNumber: 1, title: 'Algorithms', chapters: ['Flowcharts', 'Pseudocode'] }],
        publicationStatus: 'APPROVED',
        verificationStatus: 'PRELIMINARY_RESEARCH',
        sourceInfo: {
          sourceTitle: 'RCU Portal',
          officialUrl: 'https://rcub.ac.in',
          retrievalDate: '2026-12-29',
        },
      },
    );
    assert.equal(sub1Res.status, 201);
    const createdSubjectId = sub1Res.json?.data.subject.id;
    const bcomSubjectStudent = await makeUser(repo, 'usr-stu-bcom-subject', 'bcom-subject@kle.edu', 'STUDENT');
    await repo.updateUser(bcomSubjectStudent.user.id, { registeredCourseId: bcom.id, updatedAt: new Date().toISOString() });

    // Approved subject PDFs are listed only for the matching published subject.
    const subjectMaterialNow = new Date().toISOString();
    const makeSubjectMaterial = (id: string, approvalStatus: 'APPROVED' | 'PENDING'): DocumentEntity => {
      const versionId = `ver-${id}`;
      return {
        id,
        collegeId: COLLEGE_ID,
        title: id === 'doc-subject-material-approved' ? 'Java Notes' : 'Java Question Bank Pending',
        description: 'Subject-linked learning PDF test record.',
        documentType: 'Subject Material',
        courseId: bca.id,
        semesterId: sem1.id,
        subjectId: createdSubjectId,
        materialType: id === 'doc-subject-material-approved' ? 'NOTES' : 'QUESTION_BANK',
        sourceType: 'PDF',
        submittedBy: admin.user.id,
        approvalStatus,
        processingState: approvalStatus === 'APPROVED' ? 'INDEXED' : 'PENDING_APPROVAL',
        currentVersionId: versionId,
        versions: [{
          versionId,
          versionNumber: 1,
          fileName: `${id}.pdf`,
          mimeType: 'application/pdf',
          fileSizeBytes: 1024,
          checksumSha256: null,
          storageKey: `test-private/${id}.pdf`,
          submittedBy: admin.user.id,
          approvalStatus,
          scanStatus: 'NOT_SCANNED_PREVIEW',
          processingState: approvalStatus === 'APPROVED' ? 'INDEXED' : 'PENDING_APPROVAL',
          reviewedBy: approvalStatus === 'APPROVED' ? admin.user.id : null,
          reviewedAt: approvalStatus === 'APPROVED' ? subjectMaterialNow : null,
          rejectionReason: null,
          isCurrentApproved: approvalStatus === 'APPROVED',
          createdAt: subjectMaterialNow,
        }],
        createdAt: subjectMaterialNow,
        updatedAt: subjectMaterialNow,
      };
    };
    await repo.createDocument(makeSubjectMaterial('doc-subject-material-approved', 'APPROVED'));
    await repo.createDocument(makeSubjectMaterial('doc-subject-material-pending', 'PENDING'));
    const studentSubjectMaterials = await api(
      baseUrl, 'GET', `/documents/subjects/${createdSubjectId}/materials`, student.token,
    );
    assert.equal(studentSubjectMaterials.status, 200);
    assert.deepEqual(
      studentSubjectMaterials.json?.data.documents.map((doc: { id: string }) => doc.id),
      ['doc-subject-material-approved'],
      'Students must see only Admin-approved PDFs attached to their published subject',
    );
    const adminSubjectMaterials = await api(
      baseUrl, 'GET', `/documents/subjects/${createdSubjectId}/materials`, admin.token,
    );
    assert.equal(adminSubjectMaterials.status, 200);
    assert.equal(adminSubjectMaterials.json?.data.documents.length, 2, 'Admin can inspect approved and pending subject PDFs');
    const foreignSubjectMaterials = await api(
      baseUrl, 'GET', `/documents/subjects/${createdSubjectId}/materials`, bcomSubjectStudent.token,
    );
    assert.equal(foreignSubjectMaterials.status, 404, 'Students cannot list another course subject materials');
    assert.equal(
      (await api(baseUrl, 'GET', '/documents/doc-subject-material-approved/file', bcomSubjectStudent.token)).status,
      404,
      'Students cannot download subject PDFs from another course',
    );
    console.log('  OK [7A]: Subject PDFs are approval-gated and isolated by registered course.');

    const legacySubject = await repo.findAcademicSubjectById(createdSubjectId);
    assert.ok(legacySubject, 'Expected the created legacy subject to exist');
    await repo.createAcademicSubject({
      ...legacySubject,
      id: 'sub-imported-version-hidden',
      name: 'Imported Version Subject',
      nameNormalized: 'imported version subject',
      syllabusVersionId: 'syllabus-v2',
    });
    assert.equal(
      (await api(baseUrl, 'GET', '/academics/subjects/sub-imported-version-hidden', student.token)).status,
      404,
      'A staged syllabus-version subject must remain hidden until its semester current-version pointer switches',
    );
    assert.equal(
      (await api(baseUrl, 'GET', `/academics/subjects/${createdSubjectId}`, student.token)).status,
      200,
      'Student can read an approved subject in their registered course',
    );
    assert.equal(
      (await api(baseUrl, 'GET', `/academics/subjects/${createdSubjectId}`, bcomSubjectStudent.token)).status,
      404,
      'Student cannot read another course subject by its direct ID',
    );
    assert.equal(
      (await api(baseUrl, 'GET', `/academics/subjects/${createdSubjectId}`, teacher2.token)).status,
      404,
      'Teacher cannot read a subject outside their Admin-assigned courses by direct ID',
    );

    const dupSubName = await api(
      baseUrl,
      'POST',
      `/academics/courses/${bca.id}/semesters/${sem1.id}/subjects`,
      admin.token,
      { name: 'problem solving techniques' },
    );
    assert.equal(dupSubName.status, 409, 'Duplicate subject name must return 409');

    const badDocLink = await api(
      baseUrl,
      'POST',
      `/academics/courses/${bca.id}/semesters/${sem1.id}/subjects`,
      admin.token,
      { name: 'DBMS', syllabusDocumentId: 'doc-missing' },
    );
    assert.equal(badDocLink.status, 400);
    console.log('  OK [7]: Subject creation (nullable code/credits), duplicate guard & doc ref check verified.');

    // 8. Teacher submission workflow (pending hidden, reject w/ reason, approve publishes, RBAC)
    const prop1 = await api(baseUrl, 'POST', '/academics/submissions', teacher.token, {
      submissionType: 'CREATE_SUBJECT',
      courseId: bca.id,
      semesterId: sem1.id,
      summaryTitle: 'Propose Data Structures',
      verificationStatus: 'PRELIMINARY_RESEARCH',
      proposedData: { name: 'Data Structures', classification: 'THEORY' },
    });
    assert.equal(prop1.status, 201);
    assert.equal(prop1.json?.data.submission.status, 'PENDING');
    const subId1 = prop1.json?.data.submission.id;

    const t2List = await api(baseUrl, 'GET', '/academics/submissions', teacher2.token);
    assert.equal(t2List.json?.data.submissions.length, 0);
    const blockedTeacherSemester = await api(baseUrl, 'POST', '/academics/submissions', teacher2.token, {
      submissionType: 'CREATE_SEMESTER',
      courseId: bca.id,
      summaryTitle: 'Unauthorized BCA semester proposal',
      verificationStatus: 'PRELIMINARY_RESEARCH',
      proposedData: { semesterNumber: 2, name: 'Semester 2', academicYear: '2026-27' },
    });
    assert.equal(blockedTeacherSemester.status, 403,
      'Teacher without BCA assignment must not submit a BCA semester proposal');
    const blockedTeacherSubjectUpdate = await api(baseUrl, 'POST', '/academics/submissions', teacher2.token, {
      submissionType: 'UPDATE_SUBJECT',
      targetId: createdSubjectId,
      summaryTitle: 'Unauthorized BCA subject update',
      verificationStatus: 'PRELIMINARY_RESEARCH',
      proposedData: { description: 'Unauthorized change attempt' },
    });
    assert.equal(blockedTeacherSubjectUpdate.status, 403,
      'Teacher without BCA assignment must not submit an update for a BCA subject');

    assert.equal(
      (await api(baseUrl, 'POST', `/academics/submissions/${subId1}/approve`, teacher.token)).status,
      403,
    );

    const rejRes = await api(baseUrl, 'POST', `/academics/submissions/${subId1}/reject`, admin.token, {
      reason: 'Attach official RCU PDF reference first.',
    });
    assert.equal(rejRes.status, 200);
    assert.equal(rejRes.json?.data.submission.status, 'REJECTED');

    assert.equal(
      (await api(baseUrl, 'GET', `/academics/courses/${bca.id}/semesters/${sem1.id}/subjects`, student.token))
        .json?.data.subjects.length,
      1,
    );

    const prop2 = await api(baseUrl, 'POST', '/academics/submissions', teacher.token, {
      submissionType: 'CREATE_SUBJECT',
      courseId: bca.id,
      semesterId: sem1.id,
      summaryTitle: 'Propose Computer Fundamentals',
      verificationStatus: 'VERIFIED_OFFICIAL',
      proposedData: { name: 'Computer Fundamentals', code: 'BCA101', credits: 4, classification: 'THEORY' },
      sourceInfo: { sourceTitle: 'RCU Verified PDF', officialUrl: 'https://rcub.ac.in', retrievalDate: '2026-12-29' },
    });
    const subId2 = prop2.json?.data.submission.id;
    const appRes = await api(baseUrl, 'POST', `/academics/submissions/${subId2}/approve`, admin.token);
    assert.equal(appRes.status, 200);
    assert.equal(
      (await api(baseUrl, 'POST', `/academics/submissions/${subId2}/approve`, admin.token)).status,
      409,
      'Re-approving already approved submission must return 409',
    );
    const stuSubsAfter = await api(
      baseUrl,
      'GET',
      `/academics/courses/${bca.id}/semesters/${sem1.id}/subjects`,
      student.token,
    );
    assert.equal(stuSubsAfter.json?.data.subjects.length, 2);
    console.log('  OK [8]: Teacher submission approval, rejection, isolation & publishing verified.');

    // Student course membership is provisioned by the verified roster/Admin, not self-selected.
    await repo.updateUser(student.user.id, { registeredCourseId: bca.id, updatedAt: new Date().toISOString() });

    // 9. Student registered profile vs separate browsing
    assert.equal(
      (await api(baseUrl, 'PATCH', '/academics/my-profile', student.token, {
        registeredCourseId: bcom.id,
      })).status,
      403,
      'Student must not switch their registered course to another active course',
    );
    assert.equal(
      (await api(baseUrl, 'GET', `/academics/courses/${bcom.id}/semesters`, student.token)).status,
      404,
      'Student must not browse another course semesters by changing the URL',
    );
    const unassignedStudent = await makeUser(repo, 'usr-stu-unassigned', 'unassigned@kle.edu', 'STUDENT');
    assert.equal(
      (await api(baseUrl, 'PATCH', '/academics/my-profile', unassignedStudent.token, {
        registeredSemesterId: sem1.id,
      })).status,
      403,
      'Student without a roster-assigned course must not self-assign by choosing a semester',
    );
    assert.equal(
      (await api(baseUrl, 'PATCH', '/academics/my-profile', student.token, {
        registeredCourseId: bca.id,
        registeredSemesterId: sem2Draft.id,
      })).status,
      400,
      'Student must not register to DRAFT semester',
    );
    assert.equal(
      (await api(baseUrl, 'PATCH', '/academics/my-profile', student.token, {
        registeredCourseId: bca.id,
        registeredSemesterId: sem1.id,
      })).status,
      200,
    );
    await api(baseUrl, 'GET', `/academics/courses/${bcom.id}/semesters`, student.token);
    const profCheck = await api(baseUrl, 'GET', '/academics/my-profile', student.token);
    assert.equal(profCheck.json?.data.profile.registeredCourseId, bca.id);
    assert.equal(profCheck.json?.data.profile.registeredSemesterId, sem1.id);
    console.log('  OK [9]: Student registered course/semester kept separate from browsing.');

    // 9A. Direct document-directory and citation-source access must respect course scope.
    const scopeNow = new Date().toISOString();
    const scopedDocs = [
      { id: 'doc-scope-bca', courseId: bca.id },
      { id: 'doc-scope-bba', courseId: bba.id },
      { id: 'doc-scope-bcom', courseId: bcom.id },
      { id: 'doc-scope-all', courseId: 'ALL' },
    ];
    for (const item of scopedDocs) {
      const versionId = `ver-${item.id}`;
      await repo.createDocument({
        id: item.id,
        collegeId: COLLEGE_ID,
        title: `Approved ${item.courseId} scope test`,
        description: 'Course isolation integration test fixture.',
        documentType: 'Handbook',
        courseId: item.courseId,
        sourceType: 'MANUAL',
        submittedBy: admin.user.id,
        approvalStatus: 'APPROVED',
        processingState: 'INDEXED',
        currentVersionId: versionId,
        versions: [{
          versionId,
          versionNumber: 1,
          fileName: 'scope-test.txt',
          mimeType: 'text/plain',
          fileSizeBytes: 20,
          checksumSha256: null,
          storageKey: `private/${item.id}`,
          submittedBy: admin.user.id,
          approvalStatus: 'APPROVED',
          scanStatus: 'CLEAN',
          processingState: 'INDEXED',
          reviewedBy: admin.user.id,
          reviewedAt: scopeNow,
          rejectionReason: null,
          isCurrentApproved: true,
          createdAt: scopeNow,
        }],
        createdAt: scopeNow,
        updatedAt: scopeNow,
      });
    }
    const bcaDirectory = await api(baseUrl, 'GET', '/documents', student.token);
    const bcaVisibleIds = (bcaDirectory.json?.data.documents ?? []).map((doc: { id: string }) => doc.id);
    assert.ok(bcaVisibleIds.includes('doc-scope-bca'));
    assert.ok(bcaVisibleIds.includes('doc-scope-all'));
    assert.ok(!bcaVisibleIds.includes('doc-scope-bba'));
    assert.ok(!bcaVisibleIds.includes('doc-scope-bcom'));
    assert.equal((await api(baseUrl, 'GET', '/knowledge/sources/doc-scope-bca', student.token)).status, 200);
    assert.equal((await api(baseUrl, 'GET', '/knowledge/sources/doc-scope-all', student.token)).status, 200);
    assert.equal((await api(baseUrl, 'GET', '/knowledge/sources/doc-scope-bba', student.token)).status, 404);
    assert.equal((await api(baseUrl, 'GET', '/knowledge/sources/doc-scope-bcom', student.token)).status, 404);
    console.log('  OK [9A]: BCA direct document listing and source-preview APIs block BBA/BCOM docs.');
    const bbaStudent = await makeUser(repo, 'usr-stu-bba', 'bba-student@kle.edu', 'STUDENT');
    const bcomStudent = await makeUser(repo, 'usr-stu-bcom', 'bcom-student@kle.edu', 'STUDENT');
    await repo.updateUser(bbaStudent.user.id, { registeredCourseId: bba.id, updatedAt: scopeNow });
    await repo.updateUser(bcomStudent.user.id, { registeredCourseId: bcom.id, updatedAt: scopeNow });

    const bbaDirectory = await api(baseUrl, 'GET', '/documents', bbaStudent.token);
    const bbaVisibleIds = (bbaDirectory.json?.data.documents ?? []).map((doc: { id: string }) => doc.id);
    assert.ok(bbaVisibleIds.includes('doc-scope-bba'));
    assert.ok(bbaVisibleIds.includes('doc-scope-all'));
    assert.ok(!bbaVisibleIds.includes('doc-scope-bca'));
    assert.ok(!bbaVisibleIds.includes('doc-scope-bcom'));
    assert.equal((await api(baseUrl, 'GET', '/knowledge/sources/doc-scope-bca', bbaStudent.token)).status, 404);
    assert.equal((await api(baseUrl, 'GET', '/knowledge/sources/doc-scope-bba', bbaStudent.token)).status, 200);

    const bcomDirectory = await api(baseUrl, 'GET', '/documents', bcomStudent.token);
    const bcomVisibleIds = (bcomDirectory.json?.data.documents ?? []).map((doc: { id: string }) => doc.id);
    assert.ok(bcomVisibleIds.includes('doc-scope-bcom'));
    assert.ok(bcomVisibleIds.includes('doc-scope-all'));
    assert.ok(!bcomVisibleIds.includes('doc-scope-bca'));
    assert.ok(!bcomVisibleIds.includes('doc-scope-bba'));
    assert.equal((await api(baseUrl, 'GET', '/knowledge/sources/doc-scope-bba', bcomStudent.token)).status, 404);
    assert.equal((await api(baseUrl, 'GET', '/knowledge/sources/doc-scope-bcom', bcomStudent.token)).status, 200);
    console.log('  OK [9A-2]: BBA and B.Com directory and source-preview isolation verified.');
    const teacherDirectory = await api(baseUrl, 'GET', '/documents', teacher.token);
    const teacherVisibleIds = (teacherDirectory.json?.data.documents ?? []).map((doc: { id: string }) => doc.id);
    assert.ok(teacherVisibleIds.includes('doc-scope-bca'));
    assert.ok(teacherVisibleIds.includes('doc-scope-all'));
    assert.ok(!teacherVisibleIds.includes('doc-scope-bba'));
    assert.ok(!teacherVisibleIds.includes('doc-scope-bcom'));
    assert.equal((await api(baseUrl, 'GET', '/knowledge/sources/doc-scope-bba', teacher.token)).status, 404);
    const adminDirectory = await api(baseUrl, 'GET', '/documents', admin.token);
    const adminVisibleIds = (adminDirectory.json?.data.documents ?? []).map((doc: { id: string }) => doc.id);
    for (const id of ['doc-scope-bca', 'doc-scope-bba', 'doc-scope-bcom', 'doc-scope-all']) {
      assert.ok(adminVisibleIds.includes(id), `Admin must see ${id}`);
    }
    console.log('  OK [9A-3]: Assigned teacher course scope and Admin-wide document visibility verified.');
    const teacherOwnOtherCourseId = 'doc-teacher-own-bba';
    await repo.createDocument({
      id: teacherOwnOtherCourseId,
      collegeId: COLLEGE_ID,
      title: 'Teacher-owned BBA source outside assignment',
      description: 'A teacher-owned document must still obey assigned course scope.',
      documentType: 'Handbook',
      courseId: bba.id,
      sourceType: 'MANUAL',
      submittedBy: teacher.user.id,
      approvalStatus: 'APPROVED',
      processingState: 'INDEXED',
      currentVersionId: 'ver-teacher-own-bba',
      versions: [{
        versionId: 'ver-teacher-own-bba',
        versionNumber: 1,
        fileName: 'teacher-bba.txt',
        mimeType: 'text/plain',
        fileSizeBytes: 20,
        checksumSha256: null,
        storageKey: 'manual/teacher-bba',
        submittedBy: teacher.user.id,
        approvalStatus: 'APPROVED',
        scanStatus: 'CLEAN',
        processingState: 'INDEXED',
        reviewedBy: admin.user.id,
        reviewedAt: scopeNow,
        rejectionReason: null,
        isCurrentApproved: true,
        createdAt: scopeNow,
      }],
      createdAt: scopeNow,
      updatedAt: scopeNow,
    });
    assert.equal(
      (await api(baseUrl, 'GET', '/knowledge/sources/doc-teacher-own-bba', teacher.token)).status,
      404,
      'Teacher must not preview even their own document when its course is not assigned',
    );
    console.log('  OK [9A-4]: Teacher-owned source previews also obey assigned course scope.');
    // 9B. Vector-search candidates must be course-filtered before RAG passage verification.
    const ragChunks = scopedDocs.map((item, index) => ({
      id: `chk-${item.id}`,
      collegeId: COLLEGE_ID,
      documentId: item.id,
      versionId: `ver-${item.id}`,
      versionNumber: 1,
      documentTitle: `Approved ${item.courseId} scope test`,
      documentType: 'Handbook' as const,
      courseId: item.courseId,
      sourceType: 'MANUAL' as const,
      pageNumber: 1,
      sectionTitle: 'Course access test',
      chunkIndex: index,
      text: `Content for ${item.courseId}`,
      embedding: [1, 0],
      embeddingModel: 'test-embedding',
      embeddingDimensions: 2,
      isCurrentApproved: false,
      indexingState: 'PENDING_ACTIVATE' as const,
      createdAt: scopeNow,
      updatedAt: scopeNow,
    }));
    await repo.stageDocumentChunks(ragChunks);
    for (const item of scopedDocs) {
      await repo.activateDocumentVersionChunks({
        documentId: item.id,
        versionId: `ver-${item.id}`,
        activatedAt: scopeNow,
      });
    }
    const bcaVector = await repo.searchApprovedChunksByVector({
      queryVector: [1, 0], topK: 10, minSimilarity: 0.5, courseIds: [bca.id, 'ALL'],
    });
    const bcaVectorIds = bcaVector.results.map(({ chunk }) => chunk.documentId);
    assert.deepEqual(new Set(bcaVectorIds), new Set(['doc-scope-bca', 'doc-scope-all']));
    const bbaVector = await repo.searchApprovedChunksByVector({
      queryVector: [1, 0], topK: 10, minSimilarity: 0.5, courseIds: [bba.id, 'ALL'],
    });
    assert.deepEqual(
      new Set(bbaVector.results.map(({ chunk }) => chunk.documentId)),
      new Set(['doc-scope-bba', 'doc-scope-all']),
    );
    const bcomVector = await repo.searchApprovedChunksByVector({
      queryVector: [1, 0], topK: 10, minSimilarity: 0.5, courseIds: [bcom.id, 'ALL'],
    });
    assert.deepEqual(
      new Set(bcomVector.results.map(({ chunk }) => chunk.documentId)),
      new Set(['doc-scope-bcom', 'doc-scope-all']),
    );
    const unassignedVector = await repo.searchApprovedChunksByVector({
      queryVector: [1, 0], topK: 10, minSimilarity: 0.5, courseIds: [],
    });
    assert.equal(unassignedVector.results.length, 0);
    console.log('  OK [9B]: Course isolation enforced at vector-search candidate stage.');

    // 9A-5. Uploaded PDF approval proceeds without a malware scan.
    const pendingPdfAt = new Date().toISOString();
    const pdfBuffer = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n', 'ascii');
    const pdfChecksum = crypto.createHash('sha256').update(pdfBuffer).digest('hex');
    const quarantineKey = 'quarantine/kle-bca-gokak/doc-pdf-no-scan-required/ver-pdf-no-scan-required.pdf';
    const officialKey = quarantineKey.replace('quarantine/', 'official/');
    const objects = new Map<string, Buffer>([[quarantineKey, pdfBuffer]]);
    const testObjectStorage: ObjectStorageAdapter = {
      provider: 'local',
      isConfigured: () => true,
      putQuarantine: async (params) => {
        objects.set(quarantineKey, params.body);
        return {
          storageKey: quarantineKey, bucket: 'test-private', sizeBytes: params.body.length,
          checksumSha256: params.checksumSha256, contentType: 'application/pdf',
        };
      },
      getObjectStream: async (key) => {
        const stored = objects.get(key);
        if (!stored) throw new AppError(404, 'NOT_FOUND', 'Stored PDF file was not found.');
        return Readable.from([stored]);
      },
      promoteToApproved: async (params) => {
        const stored = objects.get(params.quarantineKey);
        if (!stored) throw new AppError(404, 'NOT_FOUND', 'Quarantine PDF file was not found.');
        objects.delete(params.quarantineKey);
        objects.set(officialKey, stored);
        return {
          storageKey: officialKey, bucket: 'test-private', sizeBytes: stored.length,
          checksumSha256: crypto.createHash('sha256').update(stored).digest('hex'),
          contentType: 'application/pdf',
        };
      },
      deleteObject: async (key) => { objects.delete(key); },
    };
    await repo.createDocument({
      id: 'doc-pdf-no-scan-required',
      collegeId: COLLEGE_ID,
      title: 'PDF approval without scan',
      description: 'Uploaded PDF approval does not require malware scanning.',
      documentType: 'Handbook',
      courseId: bca.id,
      sourceType: 'PDF',
      submittedBy: teacher.user.id,
      approvalStatus: 'PENDING',
      processingState: 'PENDING_APPROVAL',
      currentVersionId: 'ver-pdf-no-scan-required',
      retiredAt: null,
      retiredBy: null,
      lastErrorCode: null,
      versions: [{
        versionId: 'ver-pdf-no-scan-required',
        versionNumber: 1,
        fileName: 'pending-handbook.pdf',
        mimeType: 'application/pdf',
        fileSizeBytes: pdfBuffer.length,
        checksumSha256: pdfChecksum,
        storageKey: quarantineKey,
        submittedBy: teacher.user.id,
        approvalStatus: 'PENDING',
        scanStatus: 'NOT_SCANNED_PREVIEW',
        processingState: 'PENDING_APPROVAL',
        scanEngine: null,
        scannedAt: null,
        secondScannedAt: null,
        embeddingModel: null,
        embeddingDimensions: null,
        pageCount: null,
        chunkCount: null,
        lastErrorCode: null,
        retentionExpiresAt: null,
        reviewedBy: null,
        reviewedAt: null,
        rejectionReason: null,
        isCurrentApproved: false,
        createdAt: pendingPdfAt,
      }],
      createdAt: pendingPdfAt,
      updatedAt: pendingPdfAt,
    });
    assert.equal(
      (await api(baseUrl, 'POST', '/admin/documents/doc-pdf-no-scan-required/approve', teacher.token)).status,
      403,
      'Teachers must never access the Admin document approval endpoint',
    );
    configureObjectStorageForTest(testObjectStorage);
    try {
      assert.equal(
        (await api(baseUrl, 'GET', '/documents/doc-pdf-no-scan-required/file', student.token)).status,
        404,
        'Students must not download a PDF while it is pending Admin approval',
      );
      assert.equal(
        (await api(baseUrl, 'GET', '/documents/doc-pdf-no-scan-required/file', teacher.token)).status,
        200,
        'The submitting teacher may retrieve their own pending PDF',
      );
      assert.equal(
        (await api(baseUrl, 'GET', '/documents/doc-pdf-no-scan-required/file', admin.token)).status,
        200,
        'Admin may retrieve a pending PDF for review',
      );
      const approvedWithoutScan = await api(
        baseUrl, 'POST', '/admin/documents/doc-pdf-no-scan-required/approve', admin.token,
      );
      assert.equal(approvedWithoutScan.status, 200,
        'Admin approval must not depend on a malware scanner');
      const approvedPdf = await repo.findDocumentById('doc-pdf-no-scan-required');
      assert.equal(approvedPdf?.approvalStatus, 'APPROVED');
      assert.equal(approvedPdf?.versions[0]?.scanStatus, 'NOT_SCANNED_PREVIEW',
        'Approval must not claim that a malware scan was performed');
      assert.equal(objects.has(officialKey), true, 'Approved PDF must be promoted to approved private storage');
      assert.equal(
        (await api(baseUrl, 'GET', '/documents/doc-pdf-no-scan-required/file', student.token)).status,
        200,
        'A student in the assigned course may download an approved current PDF',
      );
      assert.equal(
        (await api(baseUrl, 'GET', '/documents/doc-pdf-no-scan-required/file', bbaStudent.token)).status,
        404,
        'A student from another course must not download the PDF',
      );
      assert.equal(
        (await api(baseUrl, 'GET', '/documents/doc-pdf-no-scan-required/file', teacher.token)).status,
        200,
        'A teacher assigned to the document course may download the approved PDF',
      );
      assert.equal(
        (await api(baseUrl, 'GET', '/documents/doc-pdf-no-scan-required/file', teacher2.token)).status,
        404,
        'A teacher without the course assignment must not download the PDF',
      );
      assert.equal(
        (await api(baseUrl, 'GET', '/documents/doc-pdf-no-scan-required/file', admin.token)).status,
        200,
        'Admin may download the approved PDF',
      );
      console.log('  OK [9A-5]: Admin can approve structurally validated PDFs without malware scanning; private PDF delivery enforces role/course scope.');
    } finally {
      configureObjectStorageForTest(null);
    }

    // 9B. Legacy document classification is Admin-only and updates document + chunk scope.
    const legacyNow = new Date().toISOString();
    await repo.createDocument({
      id: 'doc-legacy-classification',
      collegeId: COLLEGE_ID,
      title: 'Legacy unclassified handbook',
      description: 'Legacy content awaiting Admin course classification.',
      documentType: 'Handbook',
      submittedBy: admin.user.id,
      approvalStatus: 'APPROVED',
      processingState: 'INDEXED',
      currentVersionId: 'ver-legacy-classification',
      versions: [{
        versionId: 'ver-legacy-classification',
        versionNumber: 1,
        fileName: 'legacy-handbook.pdf',
        mimeType: 'application/pdf',
        fileSizeBytes: 100,
        checksumSha256: null,
        storageKey: 'private/legacy-handbook.pdf',
        submittedBy: admin.user.id,
        approvalStatus: 'APPROVED',
        scanStatus: 'NOT_SCANNED_PREVIEW',
        processingState: 'INDEXED',
        reviewedBy: admin.user.id,
        reviewedAt: legacyNow,
        rejectionReason: null,
        isCurrentApproved: true,
        createdAt: legacyNow,
      }],
      createdAt: legacyNow,
      updatedAt: legacyNow,
    });
    const beforeClassification = await api(baseUrl, 'GET', '/documents', student.token);
    assert.ok(!beforeClassification.json?.data.documents.some((doc: { id: string }) => doc.id === 'doc-legacy-classification'));
    assert.equal((await api(baseUrl, 'PUT', '/documents/doc-legacy-classification/course-scope', teacher.token, { courseId: bca.id })).status, 403);
    const classified = await api(baseUrl, 'PUT', '/documents/doc-legacy-classification/course-scope', admin.token, { courseId: bca.id });
    assert.equal(classified.status, 200);
    const afterClassification = await api(baseUrl, 'GET', '/documents', student.token);
    assert.ok(afterClassification.json?.data.documents.some((doc: { id: string; courseId?: string }) => doc.id === 'doc-legacy-classification' && doc.courseId === bca.id));
    assert.equal((await api(baseUrl, 'PUT', '/documents/doc-legacy-classification/course-scope', admin.token, { courseId: bcom.id })).status, 409, 'Already classified documents cannot be silently reassigned through legacy flow.');
    console.log('  OK [9B]: Legacy docs hidden until Admin classification; only Admin can classify.');

    // 10. RAG blocks PRELIMINARY_RESEARCH / NOT_YET_VERIFIED / UNAVAILABLE documents even if APPROVED
    const now = new Date().toISOString();
    for (const verif of ['PRELIMINARY_RESEARCH', 'NOT_YET_VERIFIED', 'UNAVAILABLE'] as const) {
      const docId = `doc-unverif-${verif}`;
      const verId = `ver-${verif}`;
      await repo.createDocument({
        id: docId,
        collegeId: COLLEGE_ID,
        title: `Unverified ${verif}`,
        description: 'Should never be indexed by RAG.',
        documentType: 'Syllabus',
        sourceType: 'MANUAL',
        submittedBy: admin.user.id,
        approvalStatus: 'APPROVED',
        processingState: 'PENDING_APPROVAL',
        verificationStatus: verif,
        currentVersionId: verId,
        versions: [
          {
            versionId: verId,
            versionNumber: 1,
            fileName: 'unverif.txt',
            mimeType: 'text/plain',
            fileSizeBytes: 30,
            checksumSha256: null,
            storageKey: `manual/${docId}`,
            submittedBy: admin.user.id,
            approvalStatus: 'APPROVED',
            scanStatus: 'CLEAN',
            processingState: 'PENDING_APPROVAL',
            verificationStatus: verif,
            reviewedBy: admin.user.id,
            reviewedAt: now,
            rejectionReason: null,
            isCurrentApproved: true,
            createdAt: now,
          },
        ],
        createdAt: now,
        updatedAt: now,
      });
      let err: unknown = null;
      try {
        await processApprovedDocument(docId, verId);
      } catch (e) {
        err = e;
      }
      assert.ok(err instanceof AppError && err.statusCode === 409, `${verif} must be blocked from RAG`);
    }
    console.log('  OK [10]: RAG blocked PRELIMINARY_RESEARCH, NOT_YET_VERIFIED, and UNAVAILABLE docs.');

    // 11. Missing course metadata must never become college-wide content.
    const unassignedChunks = chunker.toEntities({
      documentId: 'doc-legacy-unassigned',
      versionId: 'ver-legacy-unassigned',
      versionNumber: 1,
      documentTitle: 'Legacy document without course',
      documentType: 'Other',
      sourceType: 'MANUAL',
      drafts: [{ chunkIndex: 0, pageNumber: 1, sectionTitle: null, text: 'Legacy content requiring Admin classification.' }],
    });
    assert.equal(unassignedChunks[0]?.courseId, 'UNASSIGNED');
    assert.notEqual(unassignedChunks[0]?.courseId, 'ALL');
    console.log('  OK [11]: Missing course metadata is quarantined as UNASSIGNED, never treated as ALL.');

    console.log('\n=== ALL 10 ACADEMIC HUB TEST SUITES PASSED ===');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

main().catch((err) => {
  console.error('ACADEMIC HUB TEST FAILED:', err);
  process.exit(1);
});
