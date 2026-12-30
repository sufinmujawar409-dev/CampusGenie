import { FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { apiClient, ApiError } from '../../utils/apiClient';
import { AcademicCourse } from '../../types/campusgenie';

interface RosterRecord {
  id: string;
  fullName: string;
  courseId: string;
  isEligible: boolean;
  createdAt: string;
  updatedAt: string;
}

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

function parseRosterCsv(csv: string): Array<{ collegeStudentId: string; fullName: string; courseId: string; isEligible: boolean }> {
  const lines = csv.replace(/^\\uFEFF/, '').split(/\\r?\\n/).filter((line) => line.trim());
  if (lines.length < 2) throw new Error('CSV must contain a header and at least one student row.');
  const headers = parseCsvLine(lines[0]).map((header) => header.toLowerCase().replace(/[ _-]/g, ''));
  const index = (names: string[]) => headers.findIndex((header) => names.includes(header));
  const idIndex = index(['collegestudentid', 'studentid', 'rollno', 'collegeid']);
  const nameIndex = index(['fullname', 'name', 'studentname']);
  const courseIndex = index(['courseid']);
  if ([idIndex, nameIndex, courseIndex].some((value) => value < 0)) {
    throw new Error('CSV headers must include collegeStudentId, fullName and courseId.');
  }
  const seen = new Set<string>();
  return lines.slice(1).map((line, rowIndex) => {
    const cells = parseCsvLine(line);
    const collegeStudentId = cells[idIndex] ?? '';
    const fullName = cells[nameIndex] ?? '';
    const courseId = cells[courseIndex] ?? '';
    const exactId = collegeStudentId.trim();
    if (!exactId || !fullName.trim() || !courseId.trim()) throw new Error(`Row ${rowIndex + 2} is missing a required value.`);
    const key = exactId.toLowerCase();
    if (seen.has(key)) throw new Error(`Duplicate or case-only duplicate Registration Number in CSV: ${exactId}`);
    seen.add(key);
    return { collegeStudentId: exactId, fullName: fullName.trim(), courseId: courseId.trim(), isEligible: true };
  });
}

export function StudentRosterPanel({ courses, enabled }: { courses: AcademicCourse[]; enabled: boolean }) {
  const [records, setRecords] = useState<RosterRecord[]>([]);
  const [studentId, setStudentId] = useState('');
  const [fullName, setFullName] = useState('');
  const [courseId, setCourseId] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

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

  const saveRecords = async (items: Array<{ collegeStudentId: string; fullName: string; courseId: string; isEligible: boolean }>) => {
    setBusy(true); setMessage(null);
    try {
      const result = await apiClient.put<{ savedCount: number }>('/admin/student-roster/import', { records: items });
      setMessage({ ok: true, text: `Saved ${result.savedCount} roster record(s). Existing IDs are updated.` });
      await loadRoster();
    } catch (error) {
      setMessage({ ok: false, text: error instanceof ApiError ? error.message : 'Unable to save roster records.' });
    } finally { setBusy(false); }
  };

  const addOne = async (event: FormEvent) => {
    event.preventDefault();
    await saveRecords([{ collegeStudentId: studentId.trim(), fullName: fullName.trim(), courseId, isEligible: true }]);
    setStudentId(''); setFullName('');
  };

  const importCsv = async (file?: File) => {
    if (!file) return;
    setBusy(true); setMessage(null);
    try {
      const rows = parseRosterCsv(await file.text());
      const result = await apiClient.put<{ savedCount: number }>('/admin/student-roster/import', { records: rows });
      setMessage({ ok: true, text: `Imported ${result.savedCount} student record(s).` });
      await loadRoster();
    } catch (error) {
      setMessage({ ok: false, text: error instanceof Error ? error.message : 'CSV import failed.' });
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const toggleEligibility = async (record: RosterRecord) => {
    await saveRecords([{ collegeStudentId: record.id, fullName: record.fullName, courseId: record.courseId, isEligible: !record.isEligible }]);
  };

  return (
    <section id="admin-student-roster" className="rounded-[var(--radius-card)] border border-[var(--line)] bg-[var(--surface)]/92 p-5 shadow-[var(--shadow-sm)] dark:bg-[#0f131b]/90">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--line)] pb-3">
        <div><h2 className="font-display text-lg font-semibold text-[var(--ink)]">Student Eligibility Roster</h2>
          <p className="mt-1 text-xs text-[var(--muted)]">Only students listed here can register. Their college ID and name must match.</p></div>
        <span className="rounded-full bg-[var(--surface-subtle)] px-3 py-1 text-xs font-semibold text-[var(--ink-secondary)]">{records.length} records</span>
      </div>
      {!enabled ? <p className="mt-3 text-xs text-[var(--muted)]">Sign in with an Admin account to manage the roster.</p> : <>
        <form onSubmit={addOne} className="mt-4 grid gap-3 md:grid-cols-4">
          <label className="text-xs text-[var(--ink-secondary)]">College ID / Roll No<input required value={studentId} onChange={(e) => setStudentId(e.target.value)} className="cg-input mt-1 h-10 w-full px-3" placeholder="e.g. BCA2026-01" /></label>
          <label className="text-xs text-[var(--ink-secondary)]">Student full name<input required value={fullName} onChange={(e) => setFullName(e.target.value)} className="cg-input mt-1 h-10 w-full px-3" placeholder="As per college record" /></label>
          <label className="text-xs text-[var(--ink-secondary)]">Course<select required value={courseId} onChange={(e) => setCourseId(e.target.value)} className="cg-input mt-1 h-10 w-full px-3"><option value="">Select course</option>{courses.filter((course) => course.status === 'ACTIVE').map((course) => <option key={course.id} value={course.id}>{course.code} — {course.name}</option>)}</select></label>
          <button disabled={busy || !courseId} className="cg-button-primary self-end px-4 py-2 text-xs disabled:opacity-50" type="submit">{busy ? 'Saving…' : 'Add student'}</button>
        </form>
        <div className="mt-4 flex flex-wrap items-center gap-3 rounded-lg border border-[var(--line)] p-3">
          <div className="min-w-0 flex-1"><p className="text-xs font-semibold text-[var(--ink)]">Bulk import CSV</p><p className="mt-1 text-[11px] text-[var(--muted)]">Required headers: collegeStudentId, fullName, courseId. Use the exact Academic Hub course ID.</p></div>
          <input ref={fileRef} type="file" accept=".csv,text/csv" disabled={busy} onChange={(e) => void importCsv(e.target.files?.[0])} className="max-w-full text-xs text-[var(--ink-secondary)]" />
        </div>
        {message && <p role="status" className={`mt-3 rounded-lg p-3 text-xs ${message.ok ? 'bg-emerald-500/10 text-emerald-700' : 'bg-red-500/10 text-red-600'}`}>{message.text}</p>}
        <div className="mt-4 overflow-x-auto"><table className="w-full min-w-[520px] text-left text-xs"><thead><tr className="border-b border-[var(--line)] text-[var(--muted)]"><th className="py-2">College ID</th><th>Name</th><th>Course</th><th>Status</th><th>Action</th></tr></thead><tbody>{records.map((record) => <tr key={record.id} className="border-b border-[var(--line)]"><td className="py-2 font-mono">{record.id}</td><td>{record.fullName}</td><td>{courses.find((course) => course.id === record.courseId)?.code ?? 'Course unavailable'}</td><td>{record.isEligible ? 'Eligible' : 'Disabled'}</td><td><button type="button" disabled={busy} onClick={() => void toggleEligibility(record)} className="text-[var(--accent)] underline">{record.isEligible ? 'Deactivate' : 'Reactivate'}</button></td></tr>)}</tbody></table>
          {records.length === 0 && <p className="py-4 text-xs text-[var(--muted)]">No student records added yet.</p>}</div>
      </>}
    </section>
  );
}
