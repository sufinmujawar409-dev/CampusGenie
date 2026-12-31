import { FileUp, LoaderCircle, RefreshCw, Sparkles, UploadCloud } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { AcademicCourse } from '../../types/campusgenie';
import { apiClient, ApiError } from '../../utils/apiClient';

interface Props { course: AcademicCourse; onNotify: (message: string) => void; }
interface DraftVersion {
  id: string;
  semesterNumber: number;
  versionNumber: number;
  status: string;
  semester: {
    semesterName: string | null;
    academicYear: string | null;
    syllabusScheme: string | null;
    subjects: Array<{ name: string; code: string | null; credits: number | null; units: Array<{ unitNumber: number; title: string }> }>;
  };
}
interface Preview {
  documentId: string;
  documentTitle: string;
  pageCount: number;
  model: string;
  extraction: {
    sourceLanguage: string;
    warnings: string[];
    semesters: DraftVersion['semester'][];
  };
}
const messageOf = (error: unknown) => error instanceof ApiError ? error.message : 'The syllabus PDF could not be processed.';

export default function SyllabusImportPanel({ course, onNotify }: Props) {
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [versions, setVersions] = useState<DraftVersion[]>([]);

  const loadVersions = useCallback(async () => {
    try {
      const result = await apiClient.get<{ versions: DraftVersion[] }>(
        `/documents/syllabus-versions?courseId=${encodeURIComponent(course.id)}`,
      );
      setVersions(result.versions ?? []);
    } catch (error) {
      setMessage(messageOf(error));
    }
  }, [course.id]);

  useEffect(() => { void loadVersions(); }, [loadVersions]);

  const uploadAndExtract = async () => {
    if (!file) return;
    setBusy(true); setMessage('Uploading PDF to secure storage…'); setPreview(null);
    try {
      const uploaded = await apiClient.uploadBinary<{ document: { id: string } }>(
        '/documents/upload',
        file,
        { headers: {
          'X-Doc-Title': file.name.replace(/\.pdf$/i, ''),
          'X-Doc-Description': `Official syllabus uploaded for ${course.code}`,
          'X-Doc-Type': 'Syllabus',
          'X-Doc-Course-Id': course.id,
          'X-Doc-File-Name': file.name,
        } },
      );
      setMessage('PDF uploaded. AI is reading its pages and identifying semester-wise syllabus data…');
      const extracted = await apiClient.post<Preview>(
        `/documents/${encodeURIComponent(uploaded.document.id)}/syllabus-extraction-preview`,
        {},
      );
      setPreview(extracted);
      setMessage('Extraction complete. Review the subjects and details below, then save them as pending drafts.');
    } catch (error) {
      setMessage(messageOf(error));
    } finally {
      setBusy(false);
    }
  };

  const saveDrafts = async () => {
    if (!preview) return;
    setBusy(true); setMessage('Saving semester drafts…');
    try {
      await apiClient.post(
        `/documents/${encodeURIComponent(preview.documentId)}/syllabus-import-draft`,
        {},
      );
      setMessage('Drafts saved. Existing published semesters have not been changed.');
      setPreview(null); setFile(null);
      await loadVersions();
      onNotify('Syllabus extraction saved for Admin review. Nothing was published automatically.');
    } catch (error) {
      setMessage(messageOf(error));
    } finally {
      setBusy(false);
    }
  };

  const publishVersion = async (version: DraftVersion) => {
    if (!window.confirm(`Publish Semester ${version.semesterNumber} from this PDF? This will replace only that semester's current syllabus and archive its previous version.`)) return;
    setBusy(true);
    try {
      await apiClient.post(`/documents/syllabus-versions/${encodeURIComponent(version.id)}/publish`, {});
      setMessage(`Semester ${version.semesterNumber} published successfully.`);
      await loadVersions();
      onNotify(`Semester ${version.semesterNumber} syllabus published.`);
    } catch (error) {
      setMessage(messageOf(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="mt-4 rounded-[10px] border border-[var(--teal)]/35 bg-[var(--surface-subtle)] p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="flex items-center gap-2 text-sm font-semibold text-[var(--ink)]"><Sparkles className="h-4 w-4 text-[var(--teal)]" /> Smart PDF-to-Syllabus Import</h3>
          <p className="mt-1 text-xs text-[var(--muted)]">Upload one semester PDF, multiple PDFs, or one combined PDF. AI extracts all identifiable semesters and subjects.</p>
        </div>
        <button type="button" onClick={() => void loadVersions()} disabled={busy} className="cg-btn cg-btn-ghost h-8 px-2 text-xs"><RefreshCw className="h-3.5 w-3.5" /> Refresh</button>
      </div>
      <div className="mt-3 grid gap-2 sm:grid-cols-[1fr_auto]">
        <label className="flex min-h-11 cursor-pointer items-center gap-2 rounded-md border border-dashed border-[var(--line)] bg-[var(--surface)] px-3 text-xs text-[var(--muted)]">
          <UploadCloud className="h-4 w-4 shrink-0" />
          <span className="min-w-0 flex-1 truncate">{file ? file.name : 'Choose official syllabus PDF'}</span>
          <input type="file" accept="application/pdf,.pdf" className="sr-only" disabled={busy} onChange={(event) => { setFile(event.target.files?.[0] ?? null); setPreview(null); }} />
        </label>
        <button type="button" onClick={() => void uploadAndExtract()} disabled={!file || busy} className="cg-btn cg-btn-solid h-11 px-4 text-xs font-semibold disabled:opacity-50">
          {busy ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <FileUp className="h-4 w-4" />} Upload & Extract
        </button>
      </div>
      <p className="mt-2 text-[10px] text-[var(--muted)]">Text-based PDFs only; scanned/image-only PDFs are not supported because OCR is disabled. AI preserves the PDF language and does not invent missing details.</p>
      {message && <p className="mt-3 rounded-md border border-[var(--line)] bg-[var(--surface)] p-2.5 text-xs text-[var(--ink)]">{message}</p>}

      {preview && (
        <div className="mt-4 space-y-3 rounded-lg border border-[var(--teal)]/30 bg-[var(--surface)] p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div><p className="text-sm font-semibold text-[var(--ink)]">AI extraction preview</p><p className="text-[10px] text-[var(--muted)]">{preview.pageCount} PDF pages · Language: {preview.extraction.sourceLanguage} · {preview.extraction.semesters.length} semester(s) detected</p></div>
            <span className="rounded border border-amber-500/40 px-2 py-1 text-[10px] font-semibold text-amber-700 dark:text-amber-300">NOT PUBLISHED</span>
          </div>
          {preview.extraction.warnings.length > 0 && <ul className="list-disc pl-5 text-xs text-amber-700 dark:text-amber-300">{preview.extraction.warnings.map((warning, index) => <li key={index}>{warning}</li>)}</ul>}
          <div className="space-y-2">
            {preview.extraction.semesters.map((semester, index) => (
              <div key={index} className="rounded-md border border-[var(--line)] p-3">
                <p className="text-xs font-semibold text-[var(--ink)]">{semester.semesterName || `Semester ${index + 1}`} · {semester.subjects.length} subject(s)</p>
                <p className="mt-1 text-[10px] text-[var(--muted)]">Academic year: {semester.academicYear || 'Not found'} · Scheme: {semester.syllabusScheme || 'Not found'}</p>
                <ul className="mt-2 grid gap-1 text-xs text-[var(--ink)] sm:grid-cols-2">{semester.subjects.map((subject, subjectIndex) => <li key={subjectIndex} className="rounded bg-[var(--surface-subtle)] px-2 py-1">{subject.name}{subject.code ? ` · ${subject.code}` : ''}{subject.credits !== null ? ` · ${subject.credits} credits` : ''}<span className="block text-[10px] text-[var(--muted)]">{subject.units.length} unit(s)</span></li>)}</ul>
              </div>
            ))}
          </div>
          <details><summary className="cursor-pointer text-xs font-semibold text-[var(--teal)]">View complete extracted JSON and page references</summary><pre className="mt-2 max-h-72 overflow-auto whitespace-pre-wrap break-words rounded bg-[var(--surface-subtle)] p-2 text-[10px] text-[var(--ink)]">{JSON.stringify(preview.extraction, null, 2)}</pre></details>
          <button type="button" onClick={() => void saveDrafts()} disabled={busy} className="cg-btn cg-btn-solid h-9 px-3 text-xs font-semibold">Save extracted semester drafts</button>
        </div>
      )}

      <div className="mt-4 border-t border-[var(--line)] pt-3">
        <p className="mb-2 text-xs font-semibold text-[var(--ink)]">Syllabus import history</p>
        {versions.length === 0 ? <p className="text-[11px] text-[var(--muted)]">No imported syllabus versions for this course yet.</p> : (
          <div className="space-y-2">{versions.map((version) => (
            <div key={version.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--line)] bg-[var(--surface)] px-3 py-2">
              <div><p className="text-xs font-semibold text-[var(--ink)]">Semester {version.semesterNumber} · v{version.versionNumber}</p><p className="text-[10px] text-[var(--muted)]">{version.semester.subjects.length} subjects · {version.semester.academicYear || 'Year not found'} · {version.status.replace(/_/g, ' ')}</p></div>
              {version.status === 'PENDING_REVIEW' && <button type="button" disabled={busy} onClick={() => void publishVersion(version)} className="cg-btn cg-btn-solid h-8 px-3 text-[10px] font-semibold">Publish semester</button>}
            </div>
          ))}</div>
        )}
      </div>
    </section>
  );
}
