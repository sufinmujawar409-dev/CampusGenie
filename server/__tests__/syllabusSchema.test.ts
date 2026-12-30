import assert from 'node:assert/strict';
import { validateSyllabusExtraction } from '../academics/syllabusSchema';

const valid = validateSyllabusExtraction(
  {
    sourceLanguage: 'English',
    warnings: ['Credits not present in source PDF'],
    semesters: [
      {
        semesterNumber: 1,
        semesterName: 'Semester I',
        academicYear: null,
        syllabusScheme: null,
        sourcePages: [1, 2, 999],
        subjects: [
          {
            name: 'Programming Fundamentals',
            code: null,
            category: 'Theory',
            credits: null,
            lectureHours: 4,
            practicalHours: null,
            tutorialHours: null,
            objectives: [],
            outcomes: ['Understand basic programming concepts'],
            units: [
              {
                unitNumber: 1,
                title: 'Introduction',
                description: null,
                chapters: ['Algorithms'],
                hours: null,
                sourcePages: [2, 300],
              },
            ],
            practicals: [],
            assignments: [],
            assessment: [],
            textbooks: [],
            references: [],
            sourcePages: [1, 2],
          },
        ],
      },
    ],
  },
  2,
);

assert.equal(valid.semesters.length, 1);
assert.equal(valid.semesters[0].subjects[0].code, null);
assert.equal(valid.semesters[0].subjects[0].credits, null);
assert.deepEqual(valid.semesters[0].sourcePages, [1, 2]);
assert.deepEqual(valid.semesters[0].subjects[0].units[0].sourcePages, [2]);

const empty = {
  sourceLanguage: 'Unknown',
  semesters: [{ semesterNumber: 1, subjects: [] }],
};
assert.throws(() => validateSyllabusExtraction(empty, 2));

const noReadablePages = { sourceLanguage: 'English', semesters: [] };
assert.throws(() => validateSyllabusExtraction(noReadablePages, 0));

console.log('Syllabus extraction schema tests passed.');
