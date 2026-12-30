import { AlertTriangle, CheckCircle2, History, UploadCloud } from 'lucide-react';
import { DragEvent, useRef, useState } from 'react';
import { COLLEGE_ID, DocumentRecord, UserRole } from '../../types/campusgenie';
import { formatFileSize, validatePdfLocally } from '../../utils/pdfValidation';

interface DocumentsViewProps {
  role: UserRole;
  userName: string;
  documents: DocumentRecord[];
  onAddDocument: (doc: DocumentRecord) => void;
  onUpdateDocumentStatus: (docId: string, status: 'APPROVED' | 'REJECTED', reason?: string) => void;
}

export function DocumentsView({
  role,
  userName,
  documents,
  onAddDocument,
  onUpdateDocumentStatus,
}: DocumentsViewProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [historyDocId, setHistoryDocId] = useState<string | null>(null);

  const isOfficialRole = role === 'TEACHER' || role === 'ADMIN';
  const visibleDocs =
    role === 'ADMIN'
      ? documents.filter((d) => d.collection === 'OFFICIAL')
      : documents;

  const processFile = async (file: File) => {
    const result = await validatePdfLocally(file);
    if (!result.valid) {
      setFeedback({ ok: false, text: result.reason || 'Invalid PDF file.' });
      return;
    }

    const now = Date.now();
    const record: DocumentRecord = {
      id: `doc-preview-${now}`,
      collegeId: COLLEGE_ID,
      title: file.name,
      documentType: 'Other',
      collection: isOfficialRole ? 'OFFICIAL' : 'STUDENT_PRIVATE_NOTE',
      submittedBy: `${userName} (${role} preview)`,
      approvalStatus: 'PENDING',
      currentVersionNumber: 1,
      versions: [
        {
          versionId: `ver-${now}`,
          versionNumber: 1,
          fileName: file.name,
          fileSizeBytes: file.size,
          submittedBy: `${userName} (${role} preview)`,
          submittedAt: now,
          approvalStatus: 'PENDING',
          scanStatus: 'CLEAN_LOCAL_CHECK',
          isCurrentApproved: false,
        },
      ],
      createdAt: now,
      updatedAt: now,
      isPreviewPlaceholder: true,
    };

    onAddDocument(record);
    setFeedback({
      ok: true,
      text: isOfficialRole
        ? `Passed local PDF pre-check (${formatFileSize(file.size)}). Added to preview queue as Pending. Not uploaded to a server; real malware scanning runs on the backend.`
        : `Passed local PDF pre-check (${formatFileSize(file.size)}). Placed under Student Private Notes preview only — never indexed as an official college document.`,
    });
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) void processFile(file);
  };

  const historyDoc = documents.find((d) => d.id === historyDocId) || null;

  return (
    <div className="mx-auto w-full max-w-[1100px] flex-1 px-4 py-7 sm:px-8 sm:py-9">
      <div className="mb-6 border-b border-[var(--line)] pb-5">
        <p className="mb-1 text-xs font-medium text-[var(--muted)]">
          Knowledge / RAG · PDF only · 20 MB max
        </p>
        <h1 className="font-display text-[clamp(1.75rem,2.8vw,2.3rem)] font-semibold leading-tight tracking-[-0.02em]">
          College Documents
        </h1>
        <p className="mt-1 max-w-[64ch] text-sm text-[var(--muted)]">
          Official PDFs require Teacher/Admin submission, backend malware scanning, and Admin approval before entering RAG retrieval. Admin can approve their own upload.
        </p>
      </div>

      {/* Dropzone */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={handleDrop}
        className={`mb-5 rounded-xl border-[1.5px] border-dashed px-6 py-10 text-center transition-colors ${
          dragging
            ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
            : 'border-[var(--line-strong)] bg-[var(--surface)]'
        }`}
      >
        <UploadCloud className="mx-auto h-7 w-7 text-[var(--accent)]" />
        <h2 className="mt-3 text-[15.5px] font-semibold text-[var(--ink)]">
          {isOfficialRole
            ? `Test official PDF validation (${role.toLowerCase()} preview)`
            : 'Test personal PDF validation (separate from official docs)'}
        </h2>
        <p className="mx-auto mt-1 max-w-[56ch] text-xs text-[var(--muted)]">
          Validates .pdf extension, %PDF- file signature, and 20 MB limit locally. Nothing is uploaded to a server. Client-side checks do NOT replace backend malware scanning.
        </p>
        <input
          ref={inputRef}
          type="file"
          accept=".pdf,application/pdf"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void processFile(file);
            e.target.value = '';
          }}
        />
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          className="mt-4 h-9 rounded-lg bg-[var(--accent)] px-4 text-[13px] font-semibold text-white hover:bg-[var(--accent-hover)]"
        >
          Choose PDF file
        </button>
      </div>

      {feedback && (
        <div
          className={`mb-5 flex items-start gap-2.5 rounded-lg border px-4 py-3 text-xs font-medium ${
            feedback.ok
              ? 'border-[var(--line)] bg-[var(--teal-soft)] text-[var(--teal)]'
              : 'border-[var(--line)] bg-[var(--danger-soft)] text-[var(--danger)]'
          }`}
        >
          {feedback.ok ? (
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
          ) : (
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      {/* Documents Table */}
      <div className="overflow-x-auto rounded-xl border border-[var(--line)] bg-[var(--surface)]">
        <table className="w-full min-w-[700px] border-collapse text-left text-[13px]">
          <thead>
            <tr className="border-b border-[var(--line)] bg-[var(--surface-subtle)] text-[var(--ink-secondary)]">
              <th className="px-4 py-3 font-semibold">Document</th>
              <th className="px-4 py-3 font-semibold">Collection</th>
              <th className="px-4 py-3 font-semibold">Submitted by</th>
              <th className="px-4 py-3 font-semibold">Version / Status</th>
              <th className="px-4 py-3 font-semibold">Actions</th>
            </tr>
          </thead>
          <tbody>
            {visibleDocs.map((doc) => (
              <tr
                key={doc.id}
                className="border-b border-[var(--line)] last:border-b-0 hover:bg-[var(--bg)]"
              >
                <td className="px-4 py-3">
                  <p className="font-medium text-[var(--ink)]">{doc.title}</p>
                  <p className="text-[11.5px] text-[var(--muted)]">
                    {doc.documentType} · Local preview record
                  </p>
                </td>
                <td className="px-4 py-3 text-[var(--ink-secondary)]">
                  {doc.collection === 'OFFICIAL' ? 'Official College Docs' : 'Student Private Notes'}
                </td>
                <td className="px-4 py-3 text-[var(--muted)]">{doc.submittedBy}</td>
                <td className="px-4 py-3">
                  <span className="font-mono-tabular text-xs text-[var(--muted)]">
                    v{doc.currentVersionNumber} ·{' '}
                  </span>
                  <span
                    className={`text-xs font-semibold ${
                      doc.approvalStatus === 'APPROVED'
                        ? 'text-[var(--teal)]'
                        : doc.approvalStatus === 'REJECTED'
                          ? 'text-[var(--danger)]'
                          : 'text-[var(--amber)]'
                    }`}
                  >
                    {doc.collection === 'STUDENT_PRIVATE_NOTE' ? 'Private' : doc.approvalStatus}
                  </span>
                </td>
                <td className="px-4 py-3">
                  <div className="flex flex-wrap items-center gap-3 text-xs font-semibold">
                    {role === 'ADMIN' && doc.collection === 'OFFICIAL' && doc.approvalStatus === 'PENDING' && (
                      <>
                        <button
                          type="button"
                          onClick={() => onUpdateDocumentStatus(doc.id, 'APPROVED')}
                          className="text-[var(--teal)] hover:underline"
                        >
                          Approve
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            onUpdateDocumentStatus(doc.id, 'REJECTED', 'Rejected in preview review.')
                          }
                          className="text-[var(--danger)] hover:underline"
                        >
                          Reject
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      onClick={() => setHistoryDocId(doc.id)}
                      className="inline-flex items-center gap-1 text-[var(--accent)] hover:underline"
                    >
                      <History className="h-3.5 w-3.5" />
                      <span>Versions</span>
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Version History Modal */}
      {historyDoc && (
        <div
          className="fixed inset-0 z-[70] grid place-items-center bg-black/55 p-5"
          role="dialog"
          aria-modal="true"
          onClick={() => setHistoryDocId(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-6 shadow-2xl"
          >
            <h2 className="font-display text-xl font-semibold">Version history (preview)</h2>
            <p className="mt-1 text-xs text-[var(--muted)]">{historyDoc.title}</p>

            <div className="mt-4 space-y-2.5">
              {historyDoc.versions.map((v) => (
                <div
                  key={v.versionId}
                  className="rounded-lg border border-[var(--line)] bg-[var(--bg)] p-3 text-xs"
                >
                  <div className="flex items-center justify-between gap-2 font-semibold">
                    <span className="font-mono-tabular">Version {v.versionNumber}</span>
                    <span
                      className={
                        v.approvalStatus === 'APPROVED'
                          ? 'text-[var(--teal)]'
                          : v.approvalStatus === 'REJECTED'
                            ? 'text-[var(--danger)]'
                            : 'text-[var(--amber)]'
                      }
                    >
                      {v.approvalStatus}
                    </span>
                  </div>
                  <p className="mt-1 text-[var(--muted)]">
                    {v.fileName} · {formatFileSize(v.fileSizeBytes)} · Scan: {v.scanStatus}
                  </p>
                  {v.rejectionReason && (
                    <p className="mt-1 text-[var(--danger)]">Reason: {v.rejectionReason}</p>
                  )}
                </div>
              ))}
            </div>

            <div className="mt-5 flex justify-end">
              <button
                type="button"
                onClick={() => setHistoryDocId(null)}
                className="h-9 rounded-lg border border-[var(--line-strong)] px-4 text-xs font-semibold"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
