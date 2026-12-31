import assert from 'node:assert/strict';
import { MemoryRepository } from '../repositories/memoryRepository';
import { AcademicSubjectEntity, COLLEGE_ID } from '../types/domain';

async function run() {
  const repo = new MemoryRepository();
  const base: AcademicSubjectEntity = {
    id: 'subject-old',
    collegeId: COLLEGE_ID,
    courseId: 'course-bca-test',
    semesterId: 'semester-bca-1-test',
    name: 'Programming Fundamentals',
    nameNormalized: 'programming fundamentals',
    code: 'BCA101',
    codeNormalized: 'BCA101',
    description: '',
    credits: null,
    classification: 'THEORY',
    units: [],
    syllabusDocumentId: 'document-old',
    publicationStatus: 'APPROVED',
    syllabusVersionId: 'syllabus-version-old',
    verificationStatus: 'VERIFIED_OFFICIAL',
    sourceInfo: null,
    submittedBy: 'admin-test',
    reviewedBy: 'admin-test',
    reviewedAt: '2026-12-31T00:00:00.000Z',
    rejectionReason: null,
    createdAt: '2026-12-31T00:00:00.000Z',
    updatedAt: '2026-12-31T00:00:00.000Z',
  };

  await repo.createAcademicSubject(base);
  const replacement = await repo.createAcademicSubject({
    ...base,
    id: 'subject-new',
    syllabusDocumentId: 'document-new',
    publicationStatus: 'PENDING',
    syllabusVersionId: 'syllabus-version-new',
    reviewedBy: null,
    reviewedAt: null,
  });

  assert.equal(replacement.id, 'subject-new');
  const rows = await repo.listAcademicSubjectsBySemester(base.courseId, base.semesterId);
  assert.equal(rows.length, 2);
  assert.equal(rows.filter((row) => row.publicationStatus === 'APPROVED').length, 1);
  assert.equal(rows.filter((row) => row.publicationStatus === 'PENDING').length, 1);
  const currentVersionRows = await repo.listAcademicSubjectsBySemester(
    base.courseId,
    base.semesterId,
    { syllabusVersionId: 'syllabus-version-new' },
  );
  assert.equal(currentVersionRows.length, 1);
  assert.equal(currentVersionRows[0].id, 'subject-new');

  console.log('Syllabus subject version-isolation tests passed.');
}

void run();
