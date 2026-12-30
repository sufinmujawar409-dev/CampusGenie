import assert from 'node:assert/strict';
import { MemoryRepository } from '../repositories/memoryRepository';
import { COLLEGE_ID, SyllabusVersionEntity } from '../types/domain';

async function run() {
  const repo = new MemoryRepository();
  const version: SyllabusVersionEntity = {
    id: 'syllabus-version-test-1',
    collegeId: COLLEGE_ID,
    documentId: 'document-test-1',
    documentVersionId: 'document-version-test-1',
    courseId: 'course-bca-test',
    semesterNumber: 1,
    versionNumber: 1,
    status: 'PENDING_REVIEW',
    sourceLanguage: 'English',
    semester: {
      semesterNumber: 1,
      semesterName: 'Semester I',
      academicYear: '2026-27',
      syllabusScheme: 'TEST-SCHEME',
      sourcePages: [1],
      subjects: [{
        name: 'Programming Fundamentals',
        code: 'BCA101',
        category: 'Theory',
        credits: null,
        lectureHours: null,
        practicalHours: null,
        tutorialHours: null,
        objectives: [],
        outcomes: [],
        units: [{
          unitNumber: 1,
          title: 'Introduction',
          description: null,
          chapters: ['Algorithms'],
          hours: null,
          sourcePages: [1],
        }],
        practicals: [],
        assignments: [],
        assessment: [],
        textbooks: [],
        references: [],
        sourcePages: [1],
      }],
    },
    createdBy: 'admin-test',
    createdAt: '2026-12-31T00:00:00.000Z',
    publishedBy: null,
    publishedAt: null,
    archivedAt: null,
  };

  await repo.createSyllabusVersion(version);
  await assert.rejects(
    repo.createSyllabusVersion({ ...version, id: 'syllabus-version-test-duplicate-id' }),
    /Syllabus semester version number already exists/,
  );
  const history = await repo.listSyllabusVersions({
    courseId: version.courseId,
    semesterNumber: 1,
  });
  assert.equal(history.length, 1);
  assert.equal(history[0].status, 'PENDING_REVIEW');
  assert.equal(history[0].semester.subjects[0].name, 'Programming Fundamentals');

  const updated = await repo.updateSyllabusVersion(version.id, {
    status: 'ARCHIVED',
    archivedAt: '2026-12-31T01:00:00.000Z',
  });
  assert.equal(updated?.status, 'ARCHIVED');
  assert.equal(updated?.archivedAt, '2026-12-31T01:00:00.000Z');

  const filtered = await repo.listSyllabusVersions({ documentId: 'another-document' });
  assert.equal(filtered.length, 0);

  console.log('Syllabus version repository tests passed.');
}

void run();
