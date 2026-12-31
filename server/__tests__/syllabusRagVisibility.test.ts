import assert from 'node:assert/strict';
import { getPublishedSyllabusPageSet } from '../rag/ragPipeline';
import type { SyllabusVersionEntity } from '../types/domain';

const makeVersion = (
  overrides: Partial<SyllabusVersionEntity>,
): SyllabusVersionEntity => ({
  id: 'version-current',
  collegeId: 'kle-bca-gokak',
  documentId: 'document-combined',
  documentVersionId: 'pdf-v2',
  courseId: 'course-bca',
  semesterNumber: 1,
  versionNumber: 2,
  status: 'PUBLISHED',
  sourceLanguage: 'English',
  semester: {
    semesterNumber: 1,
    semesterName: 'Semester 1',
    academicYear: '2026-27',
    syllabusScheme: 'Scheme A',
    sourcePages: [2],
    subjects: [
      {
        name: 'Programming',
        code: 'BCA101',
        category: 'Theory',
        credits: 4,
        lectureHours: 4,
        practicalHours: null,
        tutorialHours: null,
        objectives: [],
        outcomes: [],
        units: [
          {
            unitNumber: 1,
            title: 'Introduction',
            description: null,
            chapters: [],
            hours: null,
            sourcePages: [3],
          },
        ],
        practicals: [],
        assignments: [],
        assessment: [],
        textbooks: [],
        references: [],
        sourcePages: [4],
      },
    ],
  },
  createdBy: 'admin',
  createdAt: '2026-12-31T00:00:00.000Z',
  publishedBy: 'admin',
  publishedAt: '2026-12-31T00:00:00.000Z',
  archivedAt: null,
  ...overrides,
});

const current = makeVersion({});
const archived = makeVersion({
  id: 'version-archived',
  semesterNumber: 2,
  status: 'ARCHIVED',
  semester: {
    ...current.semester,
    semesterNumber: 2,
    sourcePages: [8],
    subjects: [],
  },
});
const anotherPdfVersion = makeVersion({
  id: 'version-other-pdf',
  documentVersionId: 'pdf-v1',
  semesterNumber: 3,
  semester: {
    ...current.semester,
    semesterNumber: 3,
    sourcePages: [9],
    subjects: [],
  },
});
const otherDocument = makeVersion({
  id: 'version-other-document',
  documentId: 'another-document',
  semesterNumber: 4,
  semester: {
    ...current.semester,
    semesterNumber: 4,
    sourcePages: [10],
    subjects: [],
  },
});

const pages = getPublishedSyllabusPageSet(
  [current, archived, anotherPdfVersion, otherDocument],
  'document-combined',
  'pdf-v2',
);
assert.deepEqual([...pages].sort((a, b) => a - b), [2, 3, 4]);

const noPublishedPages = getPublishedSyllabusPageSet(
  [archived],
  'document-combined',
  'pdf-v2',
);
assert.equal(noPublishedPages.size, 0);

console.log('Syllabus RAG page visibility tests passed.');
