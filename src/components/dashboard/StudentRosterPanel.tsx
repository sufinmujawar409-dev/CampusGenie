import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { apiClient, ApiError, PublicUser } from '../../utils/apiClient';
import { AcademicCourse, AcademicSemester } from '../../types/campusgenie';

interface RosterRecord {
  id: string;
  fullName: string;
  courseId: string;
  semesterId?: string | null;
  semesterNumber?: number | null;
  email?: string | null;
  academicYear?: string | null;
  isEligible: boolean;
  createdAt: string;
  updatedAt: string;
}
interface ImportRow {
  collegeStudentId: string;
  fullName: string;
  semester: string;
  email: string;
  academicYear: string;
  errors: string[];
}
type RawCell = { value: string; type: string };

function parseCsvLine(line: string): string[] {
  const cells: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (char === '"') {
      if (quoted && line[i + 1] === '"') { cell += '"'; i += 1; }
      else quoted = !quoted;
    } else if (char === ',' && !quoted) {
      cells.push(cell.trim()); cell = '';
    } else cell += char;
  }
  cells.push(cell.trim());
  return cells;
}

function normalizeHeader(value: string): string {
  return value.toLowerCase().replace(/[\s_-]/g, '');
}

function mapRows(rows: RawCell[][], selectedSemester: AcademicSemester): ImportRow[] {
  if (rows.length < 2) throw new Error('The file must contain a header and at least one student row.');
  const headers = rows[0].map((cell) => normalizeHeader(cell.value));
  const findColumn = (names: string[]) => headers.findIndex((header) => names.includes(header));
  const idIndex = findColumn(['registrationnumber', 'collegestudentid', 'studentid', 'rollno', 'collegeid']);
  const nameIndex = findColumn(['studentname', 'fullname', 'name']);
  const semesterIndex = findColumn(['semester', 'semesternumber']);
  const emailIndex = findColumn(['email', 'emailaddress']);
  const yearIndex = findColumn(['academicyear', 'year']);
  if ([idIndex, nameIndex, semesterIndex, emailIndex, yearIndex].some((index) => index < 0)) {
    throw new Error('Required columns: Student Name, Registration Number, Semester, Email, Academic Year.');
  }

  const seen = new Map<string, number>();
  const result = rows.slice(1).map((cells, index): ImportRow => {
    const get = (column: number) => cells[column]?.value.trim() ?? '';
    const collegeStudentId = get(idIndex);
    const fullName = get(nameIndex);
    const semester = get(semesterIndex);
    const email = get(emailIndex);
    const academicYear = get(yearIndex);
    const errors: string[] = [];
    if (!collegeStudentId) errors.push('Registration Number is missing.');
    if (!fullName || fullName.length < 2) errors.push('Student Name is missing or too short.');
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errors.push('A valid Email is required.');
    if (!academicYear) errors.push('Academic Year is missing.');
    const semesterMatch = semester.match(/\d+/);
    if (!semesterMatch || Number(semesterMatch[0]) !== selectedSemester.semesterNumber) {
      errors.push(`Semester must match selected Sem ${selectedSemester.semesterNumber}.`);
    }
    if (academicYear.toLowerCase() !== selectedSemester.academicYear.trim().toLowerCase()) {
      errors.push(`Academic Year must be ${selectedSemester.academicYear} for the selected semester.`);
    }
    if (collegeStudentId) {
      const key = collegeStudentId.toLowerCase();
      const firstRow = seen.get(key);
      if (firstRow !== undefined) errors.push(`Duplicate or case-only duplicate Registration Number (first seen on row ${firstRow}).`);
      else seen.set(key, index + 2);
    }
    return { collegeStudentId, fullName, semester, email, academicYear, errors };
  });
  return result;
}

function parseCsv(csv: string, selectedSemester: AcademicSemester): ImportRow[] {
  const lines = csv.replace(/^\uFEFF/, '').split(/\r?\n/).filter((line) => line.trim());
  return mapRows(lines.map((line) => parseCsvLine(line).map((value) => ({ value, type: 'text' }))), selectedSemester);
}

async function readZipEntry(buffer: ArrayBuffer, name: string): Promise<Uint8Array | null> {
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);
  let eocd = -1;
  for (let i = Math.max(0, bytes.length - 65557); i <= bytes.length - 22; i += 1) {
    if (view.getUint32(i, true) === 0x06054b50) eocd = i;
  }
  if (eocd < 0) throw new Error('This Excel file is not a valid .xlsx workbook.');
  const count = view.getUint16(eocd + 10, true);
  let cursor = view.getUint32(eocd + 16, true);
  const decoder = new TextDecoder();
  for (let i = 0; i < count; i += 1) {
    if (view.getUint32(cursor, true) !== 0x02014b50) throw new Error('Excel workbook structure is invalid.');
    const method = view.getUint16(cursor + 10, true);
    const compressedSize = view.getUint32(cursor + 20, true);
    const nameLength = view.getUint16(cursor + 28, true);
    const extraLength = view.getUint16(cursor + 30, true);
    const commentLength = view.getUint16(cursor + 32, true);
    const localOffset = view.getUint32(cursor + 42, true);
    const entryName = decoder.decode(bytes.slice(cursor + 46, cursor + 46 + nameLength));
    if (entryName === name) {
      const localNameLength = view.getUint16(localOffset + 26, true);
      const localExtraLength = view.getUint16(localOffset + 28, true);
      const dataStart = localOffset + 30 + localNameLength + localExtraLength;
      const compressed = bytes.slice(dataStart, dataStart + compressedSize);
      if (method === 0) return compressed;
      if (method !== 8) throw new Error('This Excel workbook uses an unsupported compression method.');
      const compressedBuffer = compressed.buffer.slice(compressed.byteOffset, compressed.byteOffset + compressed.byteLength) as ArrayBuffer;
      const stream = new Blob([compressedBuffer]).stream().pipeThrough(new DecompressionStream('deflate-raw' as CompressionFormat));
      return new Uint8Array(await new Response(stream).arrayBuffer());
    }
    cursor += 46 + nameLength + extraLength + commentLength;
  }
  return null;
}

async function parseXlsx(file: File, selectedSemester: AcademicSemester): Promise<ImportRow[]> {
  const buffer = await file.arrayBuffer();
  const decoder = new TextDecoder();
  const sharedBytes = await readZipEntry(buffer, 'xl/sharedStrings.xml');
  const sheetBytes = await readZipEntry(buffer, 'xl/worksheets/sheet1.xml');
  if (!sheetBytes) throw new Error('Could not find the first worksheet in this Excel file.');
  const shared: string[] = [];
  if (sharedBytes) {
    const xml = new DOMParser().parseFromString(decoder.decode(sharedBytes), 'application/xml');
    Array.from(xml.getElementsByTagName('si')).forEach((item) => {
      shared.push(Array.from(item.getElementsByTagName('t')).map((part) => part.textContent ?? '').join(''));
    });
  }
  const xml = new DOMParser().parseFromString(decoder.decode(sheetBytes), 'application/xml');
  const rowElements = Array.from(xml.getElementsByTagName('row'));
  const rows: RawCell[][] = rowElements.map((row) => {
    const cells: RawCell[] = [];
    Array.from(row.getElementsByTagName('c')).forEach((cell) => {
      const reference = cell.getAttribute('r') ?? '';
      const letters = reference.match(/[A-Z]+/i)?.[0] ?? '';
      let column = 0;
      for (const char of letters.toUpperCase()) column = column * 26 + char.charCodeAt(0) - 64;
      column -= 1;
      const type = cell.getAttribute('t') ?? 'n';
      const valueNode = cell.getElementsByTagName('v')[0];
      let value = valueNode?.textContent ?? '';
      if (type === 's') value = shared[Number(value)] ?? '';
      else if (type === 'inlineStr') value = Array.from(cell.getElementsByTagName('t')).map((part) => part.textContent ?? '').join('');
      cells[column] = { value, type };
    });
    return cells.map((cell) => cell ?? { value: '', type: 'blank' });
  });
  const headers = rows[0]?.map((cell) => normalizeHeader(cell.value)) ?? [];
  const idIndex = headers.findIndex((header) => ['registrationnumber', 'collegestudentid', 'studentid', 'rollno', 'collegeid'].includes(header));
  if (idIndex < 0) throw new Error('Excel file must include a Registration Number column.');
  rows.slice(1).forEach((row, index) => {
    if (row[idIndex]?.type === 'n' && row[idIndex]?.value) {
      throw new Error(`Excel row ${index + 2}: Registration Number is stored as a number. Format that column as Text and re-enter the original ID to preserve every character.`);
    }
  });
  return mapRows(rows, selectedSemester);
}

function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of data) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function buildStoredZip(files: Array<{ name: string; content: string }>): Blob {
  const encoder = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let localOffset = 0;
  const w16 = (v: DataView, o: number, n: number) => v.setUint16(o, n, true);
  const w32 = (v: DataView, o: number, n: number) => v.setUint32(o, n >>> 0, true);
  for (const file of files) {
    const name = encoder.encode(file.name), data = encoder.encode(file.content), crc = crc32(data);
    const local = new Uint8Array(30 + name.length + data.length), lv = new DataView(local.buffer);
    w32(lv, 0, 0x04034b50); w16(lv, 4, 20); w16(lv, 6, 0); w16(lv, 8, 0);
    w16(lv, 10, 0); w16(lv, 12, 0); w32(lv, 14, crc); w32(lv, 18, data.length);
    w32(lv, 22, data.length); w16(lv, 26, name.length); w16(lv, 28, 0);
    local.set(name, 30); local.set(data, 30 + name.length); localParts.push(local);
    const central = new Uint8Array(46 + name.length), cv = new DataView(central.buffer);
    w32(cv, 0, 0x02014b50); w16(cv, 4, 20); w16(cv, 6, 20); w16(cv, 8, 0);
    w16(cv, 10, 0); w16(cv, 12, 0); w16(cv, 14, 0); w32(cv, 16, crc);
    w32(cv, 20, data.length); w32(cv, 24, data.length); w16(cv, 28, name.length);
    w16(cv, 30, 0); w16(cv, 32, 0); w16(cv, 34, 0); w16(cv, 36, 0);
    w32(cv, 38, 0); w32(cv, 42, localOffset); central.set(name, 46); centralParts.push(central);
    localOffset += local.length;
  }
  const centralSize = centralParts.reduce((total, part) => total + part.length, 0);
  const end = new Uint8Array(22), ev = new DataView(end.buffer);
  w32(ev, 0, 0x06054b50); w16(ev, 4, 0); w16(ev, 6, 0);
  w16(ev, 8, files.length); w16(ev, 10, files.length);
  w32(ev, 12, centralSize); w32(ev, 16, localOffset); w16(ev, 20, 0);
  const zipParts = [...localParts, ...centralParts, end].map((part) =>
    part.buffer.slice(part.byteOffset, part.byteOffset + part.byteLength) as ArrayBuffer,
  );
  return new Blob(zipParts, { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}

function downloadBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function createExcelTemplate(academicYear: string, semesterNumber: number): Blob {
  const rows = [
    ['Student Name', 'Registration Number', 'Semester', 'Email', 'Academic Year'],
    ['Example Student', 'U15EW25S001', String(semesterNumber), 'student@example.com', academicYear],
  ];
  const columns = ['A', 'B', 'C', 'D', 'E'];
  const sheetRows = rows.map((row, rowIndex) => {
    const cells = row.map((value, columnIndex) => {
      const safe = value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
      return `<c r="${columns[columnIndex]}${rowIndex + 1}" t="inlineStr"><is><t xml:space="preserve">${safe}</t></is></c>`;
    }).join('');
    return `<row r="${rowIndex + 1}">${cells}</row>`;
  }).join('');
  return buildStoredZip([
    { name: '[Content_Types].xml', content: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>' },
    { name: '_rels/.rels', content: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>' },
    { name: 'xl/workbook.xml', content: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Student Roster" sheetId="1" r:id="rId1"/></sheets></workbook>' },
    { name: 'xl/_rels/workbook.xml.rels', content: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>' },
    { name: 'xl/worksheets/sheet1.xml', content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${sheetRows}</sheetData></worksheet>` },
  ]);
}

export function StudentRosterPanel({ courses, enabled }: { courses: AcademicCourse[]; enabled: boolean }) {
  const [fallbackCourses, setFallbackCourses] = useState<AcademicCourse[]>([]);
  const [courseLoadError, setCourseLoadError] = useState('');
  const courseOptions = courses.length > 0 ? courses : fallbackCourses;
  const [records, setRecords] = useState<RosterRecord[]>([]);
  const [rosterListExpanded, setRosterListExpanded] = useState(false);
  const [studentUsers, setStudentUsers] = useState<PublicUser[]>([]);
  const [filterCourseId, setFilterCourseId] = useState('');
  const [filterSemesterNumber, setFilterSemesterNumber] = useState('');
  const [courseId, setCourseId] = useState('');
  const [semesterId, setSemesterId] = useState('');
  const [semesters, setSemesters] = useState<AcademicSemester[]>([]);
  const [loadingSemesters, setLoadingSemesters] = useState(false);
  const [semesterAcademicYear, setSemesterAcademicYear] = useState('2026-27');
  const [creatingSemesters, setCreatingSemesters] = useState(false);
  const [busy, setBusy] = useState(false);
  const [previewRows, setPreviewRows] = useState<ImportRow[] | null>(null);
  const [selectedFileName, setSelectedFileName] = useState('');
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const selectedSemester = useMemo(() => semesters.find((semester) => semester.id === semesterId) ?? null, [semesters, semesterId]);
  const validRows = useMemo(() => (previewRows ?? []).filter((row) => row.errors.length === 0), [previewRows]);
  const invalidCount = (previewRows?.length ?? 0) - validRows.length;
  const visibleRecords = useMemo(() => records.filter((record) =>
    (!filterCourseId || record.courseId === filterCourseId) &&
    (!filterSemesterNumber || String(record.semesterNumber ?? '') === filterSemesterNumber)
  ), [records, filterCourseId, filterSemesterNumber]);
  // Semester filters represent the college's six-semester UG structure, not only
  // semesters that already have roster rows. This keeps the filter usable for an empty roster.
  const availableFilterSemesters = useMemo(() => [1, 2, 3, 4, 5, 6], []);
  const currentYearSemesterNumbers = useMemo(() => new Set(semesters
    .filter((semester) => semester.academicYear === semesterAcademicYear.trim() && semester.syllabusScheme === 'RCU-SEP-UG-2024')
    .map((semester) => semester.semesterNumber)), [semesters, semesterAcademicYear]);
  const hasMissingCurrentYearSemesters = [1, 2, 3, 4, 5, 6].some((number) => !currentYearSemesterNumbers.has(number));

  const loadRoster = useCallback(async () => {
    if (!enabled) return;
    try {
      const [rosterResult, usersResult] = await Promise.all([
        apiClient.get<{ records: RosterRecord[] }>('/admin/student-roster'),
        apiClient.get<{ users: PublicUser[] }>('/admin/users'),
      ]);
      setRecords(rosterResult.records ?? []);
      setStudentUsers((usersResult.users ?? []).filter((user) => user.role === 'STUDENT'));
    } catch (error) {
      setMessage({ ok: false, text: error instanceof ApiError ? error.message : 'Could not load student roster.' });
    }
  }, [enabled]);

  useEffect(() => { void loadRoster(); }, [loadRoster]);

  // The Admin overview and roster share the same course endpoint. Keep a local fallback
  // so the roster remains usable if the parent dashboard has not populated its prop yet.
  useEffect(() => {
    if (!enabled || courses.length > 0) {
      setCourseLoadError('');
      return;
    }
    let cancelled = false;
    apiClient.get<{ courses: AcademicCourse[] }>('/academics/courses')
      .then((result) => {
        if (cancelled) return;
        const loaded = Array.isArray(result?.courses) ? result.courses : [];
        setFallbackCourses(loaded);
        setCourseLoadError(loaded.length ? '' : 'The academic courses endpoint returned no course records.');
      })
      .catch((error) => {
        if (!cancelled) setCourseLoadError(error instanceof ApiError ? error.message : 'Could not load academic courses.');
      });
    return () => { cancelled = true; };
  }, [courses.length, enabled]);

  useEffect(() => {
    setSemesterId('');
    setSemesters([]);
    setPreviewRows(null);
    if (!enabled || !courseId) return;
    let cancelled = false;
    setLoadingSemesters(true);
    apiClient.get<{ semesters: AcademicSemester[] }>(`/academics/courses/${encodeURIComponent(courseId)}/semesters`)
      .then((result) => { if (!cancelled) setSemesters(result.semesters ?? []); })
      .catch((error) => { if (!cancelled) setMessage({ ok: false, text: error instanceof ApiError ? error.message : 'Could not load semesters for this course.' }); })
      .finally(() => { if (!cancelled) setLoadingSemesters(false); });
    return () => { cancelled = true; };
  }, [courseId, enabled]);

  const createMissingSemesters = async () => {
    if (!courseId || creatingSemesters || !/^[0-9]{4}-[0-9]{2}$/.test(semesterAcademicYear.trim())) {
      setMessage({ ok: false, text: 'Select a course and enter the academic year in YYYY-YY format.' });
      return;
    }
    setCreatingSemesters(true);
    setMessage(null);
    try {
      const targetYear = semesterAcademicYear.trim();
      const targetScheme = 'RCU-SEP-UG-2024';
      const existingNumbers = new Set(semesters
        .filter((semester) => semester.academicYear === targetYear && semester.syllabusScheme === targetScheme)
        .map((semester) => semester.semesterNumber));
      for (let number = 1; number <= 6; number += 1) {
        if (existingNumbers.has(number)) continue;
        await apiClient.post(`/academics/courses/${encodeURIComponent(courseId)}/semesters`, {
          semesterNumber: number,
          name: `Semester ${number}`,
          academicYear: semesterAcademicYear.trim(),
          syllabusScheme: 'RCU-SEP-UG-2024',
          publicationStatus: 'DRAFT',
          verificationStatus: 'NOT_YET_VERIFIED',
        });
      }
      const refreshed = await apiClient.get<{ semesters: AcademicSemester[] }>(`/academics/courses/${encodeURIComponent(courseId)}/semesters`);
      setSemesters([...(refreshed.semesters ?? [])].sort((a, b) => b.academicYear.localeCompare(a.academicYear) || a.semesterNumber - b.semesterNumber));
      setMessage({ ok: true, text: `Semester 1–6 for ${targetYear} are ready for Admin roster imports. They remain DRAFT until officially verified.` });
    } catch (error) {
      setMessage({ ok: false, text: error instanceof ApiError ? error.message : 'Could not create the semester records.' });
    } finally {
      setCreatingSemesters(false);
    }
  };

  const prepareImport = async (file?: File) => {
    if (!file || !selectedSemester) return;
    if (!file.name.toLowerCase().endsWith('.csv') && !file.name.toLowerCase().endsWith('.xlsx')) {
      setMessage({ ok: false, text: 'Choose an .xlsx Excel file or a .csv file.' });
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setMessage({ ok: false, text: 'Roster file must be 10 MB or smaller.' });
      return;
    }
    setBusy(true);
    setMessage(null);
    setPreviewRows(null);
    try {
      const rows = file.name.toLowerCase().endsWith('.csv')
        ? parseCsv(await file.text(), selectedSemester)
        : await parseXlsx(file, selectedSemester);
      if (rows.length > 1000) throw new Error('A single import can contain at most 1,000 student rows.');
      setPreviewRows(rows);
      setSelectedFileName(file.name);
      setMessage({ ok: true, text: `Preview ready: ${rows.length} row(s), ${rows.filter((row) => row.errors.length === 0).length} valid and ${rows.filter((row) => row.errors.length > 0).length} needing correction.` });
    } catch (error) {
      setMessage({ ok: false, text: error instanceof Error ? error.message : 'Could not read this roster file.' });
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const confirmImport = async () => {
    if (!selectedSemester || validRows.length === 0 || busy) return;
    setBusy(true);
    setMessage(null);
    try {
      const result = await apiClient.put<{ savedCount: number }>('/admin/student-roster/import', {
        courseId,
        semesterId,
        records: validRows.map((row) => ({
          collegeStudentId: row.collegeStudentId,
          fullName: row.fullName,
          email: row.email,
          academicYear: row.academicYear,
          isEligible: true,
        })),
      });
      setMessage({ ok: true, text: `Imported ${result.savedCount} student record(s) from ${selectedFileName}. ${invalidCount} invalid row(s) were not saved.` });
      setPreviewRows(null);
      setSelectedFileName('');
      await loadRoster();
    } catch (error) {
      setMessage({ ok: false, text: error instanceof ApiError ? error.message : 'Unable to save roster records.' });
    } finally { setBusy(false); }
  };

  const toggleEligibility = async (record: RosterRecord) => {
    if (!record.semesterId || busy) {
      setMessage({ ok: false, text: 'This older roster record has no semester assignment. Re-import it with the correct course and semester before changing eligibility.' });
      return;
    }
    setBusy(true);
    try {
      const result = await apiClient.put<{ savedCount: number }>('/admin/student-roster/import', {
        courseId: record.courseId,
        semesterId: record.semesterId,
        records: [{
          collegeStudentId: record.id,
          fullName: record.fullName,
          email: record.email || 'not-provided@example.invalid',
          academicYear: record.academicYear || '',
          isEligible: !record.isEligible,
        }],
      });
      setMessage({ ok: true, text: result.savedCount ? 'Student eligibility updated.' : 'No roster record was changed.' });
      await loadRoster();
    } catch (error) {
      setMessage({ ok: false, text: error instanceof ApiError ? error.message : 'Unable to update eligibility.' });
    } finally { setBusy(false); }
  };

  const downloadTemplate = (format: 'xlsx' | 'csv') => {
    const academicYear = selectedSemester?.academicYear ?? '2026-27';
    const semesterNumber = selectedSemester?.semesterNumber ?? 1;
    if (format === 'xlsx') {
      downloadBlob(createExcelTemplate(academicYear, semesterNumber), 'CampusGenie-Student-Roster-Template.xlsx');
      return;
    }
    const csv = [
      ['Student Name', 'Registration Number', 'Semester', 'Email', 'Academic Year'],
      ['Example Student', 'U15EW25S001', String(semesterNumber), 'student@example.com', academicYear],
    ].map((row) => row.map((cell) => `"${cell.replace(/"/g, '""')}"`).join(',')).join('\\r\\n');
    downloadBlob(new Blob([csv], { type: 'text/csv;charset=utf-8' }), 'CampusGenie-Student-Roster-Template.csv');
  };

  return (
    <section id="admin-student-roster" className="w-full min-w-0 rounded-[var(--radius-card)] border border-[var(--line)] bg-[var(--surface)]/92 p-6 shadow-[var(--shadow-sm)] dark:bg-[#0f131b]/90">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--line)] pb-3">
        <div><h2 className="font-display text-lg font-semibold text-[var(--ink)]">Student Eligibility Roster</h2>
          <p className="mt-1 text-xs text-[var(--muted)]">Only exact Registration Numbers in this Admin-approved roster can create student accounts. Roster email is informational; students verify their own email.</p></div>
        <div className="flex items-center gap-2">
          <span className="rounded-full bg-[var(--surface-subtle)] px-3 py-1 text-xs font-semibold text-[var(--ink-secondary)]">{records.length} records</span>
          {enabled && <button type="button" aria-expanded={rosterListExpanded} aria-controls="student-roster-record-list" onClick={() => setRosterListExpanded((expanded) => !expanded)} className="cg-button-secondary min-h-9 px-3 py-2 text-xs font-semibold">{rosterListExpanded ? 'Collapse list' : 'View all students'}</button>}
        </div>
      </div>
      {!enabled ? <p className="mt-3 text-xs text-[var(--muted)]">Sign in with an Admin account to manage the roster.</p> : <>
        {courseLoadError && <p role="status" className="mt-3 rounded-lg bg-amber-500/10 p-3 text-xs text-amber-700">{courseLoadError}</p>}
        {courseOptions.length === 0 && !courseLoadError && <p className="mt-3 rounded-lg bg-[var(--surface-subtle)] p-3 text-xs text-[var(--muted)]">Loading available courses…</p>}
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <label className="text-xs text-[var(--ink-secondary)]">1. Select Course
            <select value={courseId} onChange={(event) => setCourseId(event.target.value)} className="cg-input mt-1 h-12 w-full px-4 text-sm">
              <option value="">Choose course</option>
              {courseOptions.map((course) => <option key={course.id} value={course.id}>{course.code} — {course.name} ({String(course.status).toUpperCase()})</option>)}
            </select>
          </label>
          <label className="text-xs text-[var(--ink-secondary)]">2. Select Semester
            <select value={semesterId} onChange={(event) => setSemesterId(event.target.value)} disabled={!courseId || loadingSemesters} className="cg-input mt-1 h-12 w-full px-4 text-sm">
              <option value="">{loadingSemesters ? 'Loading semesters…' : 'Choose semester'}</option>
              {semesters.map((semester) => <option key={semester.id} value={semester.id}>Sem {semester.semesterNumber} — {semester.academicYear} ({semester.publicationStatus})</option>)}
            </select>
          </label>
        </div>
        {courseId && hasMissingCurrentYearSemesters && <div className="mt-3 rounded-xl border border-[var(--line)] bg-[var(--surface-subtle)]/70 p-4"><p className="text-xs font-semibold text-[var(--ink)]">Missing semester records?</p><p className="mt-1 text-[11px] text-[var(--muted)]">Create any missing Semester 1–6 records for this course. They will stay DRAFT until verified; this does not publish syllabus content.</p><div className="mt-2 flex flex-wrap items-center gap-2"><input aria-label="Academic year for semester records" value={semesterAcademicYear} onChange={(event) => setSemesterAcademicYear(event.target.value)} placeholder="2026-27" className="cg-input h-11 w-36 px-3 text-sm" /><button type="button" disabled={creatingSemesters || loadingSemesters} onClick={() => void createMissingSemesters()} className="cg-button-secondary min-h-11 px-5 py-2.5 text-sm disabled:opacity-50">{creatingSemesters ? 'Creating…' : 'Create missing Semesters 1–6'}</button></div></div>}
        <div className="mt-4 rounded-lg border border-[var(--line)] p-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div><p className="text-xs font-semibold text-[var(--ink)]">3. Upload Excel or CSV</p><p className="mt-1 text-[11px] text-[var(--muted)]">Required columns: Student Name, Registration Number, Semester, Email, Academic Year. Do not add Course; it is assigned above.</p></div>
            <div className="flex gap-2">
              <button type="button" disabled={busy} onClick={() => downloadTemplate('xlsx')} className="cg-button-secondary min-h-10 px-4 py-2.5 text-sm disabled:opacity-50">Excel template</button>
              <button type="button" disabled={busy} onClick={() => downloadTemplate('csv')} className="cg-button-secondary px-3 py-2 text-xs disabled:opacity-50">CSV template</button>
            </div>
          </div>
          <input ref={fileRef} type="file" accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv" disabled={!selectedSemester || busy} onChange={(event) => void prepareImport(event.target.files?.[0])} className="mt-3 max-w-full text-xs text-[var(--ink-secondary)]" />
          <p className="mt-2 text-[11px] text-[var(--muted)]">Keep Registration Number cells formatted as Text in Excel. This protects leading zeros and every original character.</p>
        </div>
        {previewRows && <div className="mt-4 rounded-lg border border-[var(--line)] p-3">
          <div className="flex flex-wrap items-center justify-between gap-2"><div><p className="text-sm font-semibold text-[var(--ink)]">Import preview — {selectedFileName}</p><p className="mt-1 text-xs text-[var(--muted)]">{validRows.length} valid · {invalidCount} need correction. Only valid rows will be saved.</p></div><button type="button" onClick={() => { setPreviewRows(null); setSelectedFileName(''); }} className="text-xs underline text-[var(--muted)]">Cancel preview</button></div>
          <div className="mt-3 max-h-72 overflow-auto"><table className="w-full min-w-[760px] text-left text-xs"><thead className="sticky top-0 bg-[var(--surface)]"><tr className="border-b border-[var(--line)] text-[var(--muted)]"><th className="p-2">Registration Number</th><th className="p-2">Student Name</th><th className="p-2">Semester</th><th className="p-2">Email</th><th className="p-2">Academic Year</th><th className="p-2">Validation</th></tr></thead><tbody>{previewRows.map((row, index) => <tr key={`${row.collegeStudentId}-${index}`} className="border-b border-[var(--line)] align-top"><td className="p-2 font-mono">{row.collegeStudentId || '—'}</td><td className="p-2">{row.fullName || '—'}</td><td className="p-2">{row.semester || '—'}</td><td className="p-2">{row.email || '—'}</td><td className="p-2">{row.academicYear || '—'}</td><td className="p-2">{row.errors.length === 0 ? <span className="text-emerald-600">Valid</span> : <span className="text-red-600">{row.errors.join(' ')}</span>}</td></tr>)}</tbody></table></div>
          <button type="button" disabled={busy || validRows.length === 0} onClick={() => void confirmImport()} className="cg-button-primary mt-3 px-4 py-2 text-xs disabled:opacity-50">{busy ? 'Saving…' : `Confirm and save ${validRows.length} valid row(s)`}</button>
        </div>}
        {message && <p role="status" className={`mt-3 rounded-lg p-3 text-xs ${message.ok ? 'bg-emerald-500/10 text-emerald-700' : 'bg-red-500/10 text-red-600'}`}>{message.text}</p>}
        {rosterListExpanded && <div id="student-roster-record-list" className="mt-4 rounded-xl border border-[var(--line)] p-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="text-xs text-[var(--ink-secondary)]">Filter by Course
            <select value={filterCourseId} onChange={(event) => { setFilterCourseId(event.target.value); setFilterSemesterNumber(''); }} className="cg-input mt-1 h-11 w-full px-4 text-sm">
              <option value="">All courses</option>
              {courseOptions.map((course) => <option key={course.id} value={course.id}>{course.code}</option>)}
            </select>
          </label>
          <label className="text-xs text-[var(--ink-secondary)]">Filter by Semester
            <select value={filterSemesterNumber} onChange={(event) => setFilterSemesterNumber(event.target.value)} className="cg-input mt-1 h-9 w-full px-3">
              <option value="">All semesters</option>
              {availableFilterSemesters.map((number) => <option key={number} value={String(number)}>Semester {number}</option>)}
            </select>
          </label>
        </div>
        <div className="mt-4 overflow-x-auto"><table className="w-full min-w-[1040px] text-left text-xs"><thead><tr className="border-b border-[var(--line)] text-[var(--muted)]"><th className="py-2">Registration Number</th><th>Name</th><th>Course</th><th>Semester</th><th>Academic Year</th><th>Roster Email</th><th>Account</th><th>Last Login</th><th>Eligibility</th><th>Action</th></tr></thead><tbody>{visibleRecords.map((record) => {
            const account = studentUsers.find((user) =>
              user.collegeStudentId?.trim().toLowerCase() === record.id.toLowerCase(),
            );
            return <tr key={record.id} className="border-b border-[var(--line)]"><td className="py-2 font-mono">{record.id}</td><td>{record.fullName}</td><td>{courseOptions.find((course) => course.id === record.courseId)?.code ?? 'Course unavailable'}</td><td>{record.semesterNumber ? `Sem ${record.semesterNumber}` : 'Not assigned'}</td><td>{record.academicYear || '—'}</td><td>{record.email || '—'}</td><td>{account ? account.accountStatus : 'Not registered'}</td><td>{account?.lastLoginAt ? new Date(account.lastLoginAt).toLocaleString() : 'Never'}</td><td>{record.isEligible ? 'Eligible' : 'Disabled'}</td><td><button type="button" disabled={busy || !record.semesterId} onClick={() => void toggleEligibility(record)} className="text-[var(--accent)] underline disabled:opacity-40">{record.isEligible ? 'Deactivate' : 'Reactivate'}</button></td></tr>;
          })}</tbody></table>
          {visibleRecords.length === 0 && <p className="py-4 text-xs text-[var(--muted)]">No student records match these filters.</p>}</div>
        </div>}
      </>}
    </section>
  );
}
