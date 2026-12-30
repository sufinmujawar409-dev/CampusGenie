import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { apiClient, ApiError } from '../../utils/apiClient';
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
      const stream = new Blob([compressed]).stream().pipeThrough(new DecompressionStream('deflate-raw' as CompressionFormat));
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

export function StudentRosterPanel({ courses, enabled }: { courses: AcademicCourse[]; enabled: boolean }) {
  const [records, setRecords] = useState<RosterRecord[]>([]);
  const [courseId, setCourseId] = useState('');
  const [semesterId, setSemesterId] = useState('');
  const [semesters, setSemesters] = useState<AcademicSemester[]>([]);
  const [loadingSemesters, setLoadingSemesters] = useState(false);
  const [busy, setBusy] = useState(false);
  const [previewRows, setPreviewRows] = useState<ImportRow[] | null>(null);
  const [selectedFileName, setSelectedFileName] = useState('');
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const selectedSemester = useMemo(() => semesters.find((semester) => semester.id === semesterId) ?? null, [semesters, semesterId]);
  const validRows = useMemo(() => (previewRows ?? []).filter((row) => row.errors.length === 0), [previewRows]);
  const invalidCount = (previewRows?.length ?? 0) - validRows.length;

  const loadRoster = useCallback(async () => {
    if (!enabled) return;
    try {
      const result = await apiClient.get<{ records: RosterRecord[] }>('/admin/student-roster');
      setRecords(result.records ?? []);
    } catch (error) {
      setMessage({ ok: false, text: error instanceof ApiError ? error.message : 'Could not load student roster.' });
    }
  }, [enabled]);

  useEffect(() => { void loadRoster(); }, [loadRoster]);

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

  const prepareImport = async (file?: File) => {
    if (!file || !selectedSemester) return;
    setBusy(true);
    setMessage(null);
    setPreviewRows(null);
    try {
      const rows = file.name.toLowerCase().endsWith('.csv')
        ? parseCsv(await file.text(), selectedSemester)
        : await parseXlsx(file, selectedSemester);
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

  const downloadTemplate = () => {
    const content = [
      ['Student Name', 'Registration Number', 'Semester', 'Email', 'Academic Year'],
      ['Example Student', 'U15EW25S001', '1', 'student@example.com', selectedSemester?.academicYear ?? '2026-27'],
    ].map((row) => row.map((cell) => `"${cell.replace(/"/g, '""')}"`).join(',')).join('\r\n');
    const blob = new Blob([content], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'CampusGenie-Student-Roster-Template.csv';
    anchor.click();
    URL.revokeObjectURL(url);
  };

  return (
    <section id="admin-student-roster" className="rounded-[var(--radius-card)] border border-[var(--line)] bg-[var(--surface)]/92 p-5 shadow-[var(--shadow-sm)] dark:bg-[#0f131b]/90">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--line)] pb-3">
        <div><h2 className="font-display text-lg font-semibold text-[var(--ink)]">Student Eligibility Roster</h2>
          <p className="mt-1 text-xs text-[var(--muted)]">Only exact Registration Numbers in this Admin-approved roster can create student accounts. Roster email is informational; students verify their own email.</p></div>
        <span className="rounded-full bg-[var(--surface-subtle)] px-3 py-1 text-xs font-semibold text-[var(--ink-secondary)]">{records.length} records</span>
      </div>
      {!enabled ? <p className="mt-3 text-xs text-[var(--muted)]">Sign in with an Admin account to manage the roster.</p> : <>
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <label className="text-xs text-[var(--ink-secondary)]">1. Select Course
            <select value={courseId} onChange={(event) => setCourseId(event.target.value)} className="cg-input mt-1 h-10 w-full px-3">
              <option value="">Choose course</option>
              {courses.filter((course) => course.status === 'ACTIVE').map((course) => <option key={course.id} value={course.id}>{course.code} — {course.name}</option>)}
            </select>
          </label>
          <label className="text-xs text-[var(--ink-secondary)]">2. Select Semester
            <select value={semesterId} onChange={(event) => setSemesterId(event.target.value)} disabled={!courseId || loadingSemesters} className="cg-input mt-1 h-10 w-full px-3">
              <option value="">{loadingSemesters ? 'Loading semesters…' : 'Choose semester'}</option>
              {semesters.map((semester) => <option key={semester.id} value={semester.id}>Sem {semester.semesterNumber} — {semester.academicYear} ({semester.publicationStatus})</option>)}
            </select>
          </label>
        </div>
        <div className="mt-4 rounded-lg border border-[var(--line)] p-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div><p className="text-xs font-semibold text-[var(--ink)]">3. Upload Excel or CSV</p><p className="mt-1 text-[11px] text-[var(--muted)]">Required columns: Student Name, Registration Number, Semester, Email, Academic Year. Do not add Course; it is assigned above.</p></div>
            <button type="button" disabled={!selectedSemester || busy} onClick={downloadTemplate} className="cg-button-secondary px-3 py-2 text-xs disabled:opacity-50">Download CSV template</button>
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
        <div className="mt-4 overflow-x-auto"><table className="w-full min-w-[780px] text-left text-xs"><thead><tr className="border-b border-[var(--line)] text-[var(--muted)]"><th className="py-2">Registration Number</th><th>Name</th><th>Course</th><th>Semester</th><th>Email (roster)</th><th>Academic Year</th><th>Status</th><th>Action</th></tr></thead><tbody>{records.map((record) => <tr key={record.id} className="border-b border-[var(--line)]"><td className="py-2 font-mono">{record.id}</td><td>{record.fullName}</td><td>{courses.find((course) => course.id === record.courseId)?.code ?? 'Course unavailable'}</td><td>{record.semesterNumber ? `Sem ${record.semesterNumber}` : 'Not assigned'}</td><td>{record.email || '—'}</td><td>{record.academicYear || '—'}</td><td>{record.isEligible ? 'Eligible' : 'Disabled'}</td><td><button type="button" disabled={busy || !record.semesterId} onClick={() => void toggleEligibility(record)} className="text-[var(--accent)] underline disabled:opacity-40">{record.isEligible ? 'Deactivate' : 'Reactivate'}</button></td></tr>)}</tbody></table>
          {records.length === 0 && <p className="py-4 text-xs text-[var(--muted)]">No student records added yet.</p>}</div>
      </>}
    </section>
  );
}
