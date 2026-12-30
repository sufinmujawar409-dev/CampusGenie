import { AppError } from '../utils/apiResponse';

export interface SyllabusPageReference {
  pageNumber: number;
  excerpt?: string | null;
}

export interface SyllabusUnit {
  unitNumber: number;
  title: string;
  description: string | null;
  chapters: string[];
  hours: number | null;
  sourcePages: number[];
}

export interface SyllabusSubjectDraft {
  name: string;
  code: string | null;
  category: string | null;
  credits: number | null;
  lectureHours: number | null;
  practicalHours: number | null;
  tutorialHours: number | null;
  objectives: string[];
  outcomes: string[];
  units: SyllabusUnit[];
  practicals: string[];
  assignments: string[];
  assessment: string[];
  textbooks: string[];
  references: string[];
  sourcePages: number[];
}

export interface SyllabusSemesterDraft {
  semesterNumber: number;
  semesterName: string | null;
  academicYear: string | null;
  syllabusScheme: string | null;
  sourcePages: number[];
  subjects: SyllabusSubjectDraft[];
}

export interface SyllabusExtractionDraft {
  sourceLanguage: 'English' | 'Kannada' | 'Hindi' | 'Other' | 'Unknown';
  semesters: SyllabusSemesterDraft[];
  warnings: string[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function cleanText(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const cleaned = value.trim();
  return cleaned ? cleaned : null;
}

function cleanTextList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is string => typeof item === 'string')
    .map((item) => item.trim())
    .filter(Boolean);
}

function cleanNumber(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return null;
  return value;
}

function cleanPages(value: unknown, pageCount: number): number[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter(
    (page): page is number =>
      Number.isInteger(page) && page >= 1 && page <= pageCount,
  ))].sort((a, b) => a - b);
}

/**
 * Validates and normalizes structured output from the syllabus extraction model.
 * It never invents missing values: unknown fields become null or empty arrays.
 * Only pages present in the extracted text are accepted as source references.
 */
export function validateSyllabusExtraction(
  raw: unknown,
  pageCount: number,
): SyllabusExtractionDraft {
  if (!Number.isInteger(pageCount) || pageCount < 1) {
    throw new AppError(422, 'INVALID_AI_OUTPUT', 'The PDF has no readable text pages.');
  }
  if (!isRecord(raw) || !Array.isArray(raw.semesters)) {
    throw new AppError(422, 'INVALID_AI_OUTPUT', 'AI output does not contain a valid semesters list.');
  }

  const language = raw.sourceLanguage;
  const sourceLanguage: SyllabusExtractionDraft['sourceLanguage'] =
    language === 'English' || language === 'Kannada' || language === 'Hindi' || language === 'Other'
      ? language
      : 'Unknown';

  const semesters: SyllabusSemesterDraft[] = [];
  const seenSemesterNumbers = new Set<number>();

  for (const item of raw.semesters) {
    if (!isRecord(item)) continue;
    const semesterNumber = item.semesterNumber;
    if (
      typeof semesterNumber !== 'number' ||
      !Number.isInteger(semesterNumber) ||
      semesterNumber < 1 ||
      semesterNumber > 12 ||
      seenSemesterNumbers.has(semesterNumber) ||
      !Array.isArray(item.subjects)
    ) {
      continue;
    }
    seenSemesterNumbers.add(semesterNumber);

    const subjects: SyllabusSubjectDraft[] = [];
    const seenSubjectKeys = new Set<string>();
    for (const subjectRaw of item.subjects) {
      if (!isRecord(subjectRaw)) continue;
      const name = cleanText(subjectRaw.name);
      if (!name) continue;
      const code = cleanText(subjectRaw.code);
      const key = (code || name).toLocaleLowerCase();
      if (seenSubjectKeys.has(key)) continue;
      seenSubjectKeys.add(key);

      const units: SyllabusUnit[] = [];
      if (Array.isArray(subjectRaw.units)) {
        for (const unitRaw of subjectRaw.units) {
          if (!isRecord(unitRaw)) continue;
          const unitNumber = unitRaw.unitNumber;
          const title = cleanText(unitRaw.title);
          if (typeof unitNumber !== 'number' || !Number.isInteger(unitNumber) || unitNumber < 1 || !title) continue;
          units.push({
            unitNumber,
            title,
            description: cleanText(unitRaw.description),
            chapters: cleanTextList(unitRaw.chapters),
            hours: cleanNumber(unitRaw.hours),
            sourcePages: cleanPages(unitRaw.sourcePages, pageCount),
          });
        }
      }

      subjects.push({
        name,
        code,
        category: cleanText(subjectRaw.category),
        credits: cleanNumber(subjectRaw.credits),
        lectureHours: cleanNumber(subjectRaw.lectureHours),
        practicalHours: cleanNumber(subjectRaw.practicalHours),
        tutorialHours: cleanNumber(subjectRaw.tutorialHours),
        objectives: cleanTextList(subjectRaw.objectives),
        outcomes: cleanTextList(subjectRaw.outcomes),
        units,
        practicals: cleanTextList(subjectRaw.practicals),
        assignments: cleanTextList(subjectRaw.assignments),
        assessment: cleanTextList(subjectRaw.assessment),
        textbooks: cleanTextList(subjectRaw.textbooks),
        references: cleanTextList(subjectRaw.references),
        sourcePages: cleanPages(subjectRaw.sourcePages, pageCount),
      });
    }

    semesters.push({
      semesterNumber,
      semesterName: cleanText(item.semesterName),
      academicYear: cleanText(item.academicYear),
      syllabusScheme: cleanText(item.syllabusScheme),
      sourcePages: cleanPages(item.sourcePages, pageCount),
      subjects,
    });
  }

  if (semesters.length === 0 || semesters.every((semester) => semester.subjects.length === 0)) {
    throw new AppError(
      422,
      'INVALID_AI_OUTPUT',
      'No syllabus subjects could be safely identified. The current published syllabus will remain unchanged.',
    );
  }

  return {
    sourceLanguage,
    semesters: semesters.sort((a, b) => a.semesterNumber - b.semesterNumber),
    warnings: cleanTextList(raw.warnings),
  };
}
