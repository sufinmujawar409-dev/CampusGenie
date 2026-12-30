import {
  AlertTriangle,
  ArrowRight,
  CalendarPlus,
  CheckCircle2,
  FileText,
  FileUp,
  FolderCheck,
  Loader2,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import {
  AppView,
  AuditLog,
  CampusEvent,
  COLLEGE_ID,
  DocumentRecord,
} from '../../types/campusgenie';
import { apiClient, ApiError, PublicUser } from '../../utils/apiClient';
import { formatFileSize, validatePdfLocally } from '../../utils/pdfValidation';

type DocumentTypeOption = string;

interface BackendDocVersion {
  versionId: string;
  versionNumber: number;
  fileName: string;
  fileSizeBytes: number;
  approvalStatus: 'PENDING' | 'APPROVED' | 'REJECTED';
  scanStatus: string;
  processingState?: string;
  rejectionReason?: string | null;
  createdAt: string;
}

interface BackendDocument {
  id: string;
  title: string;
  description?: string;
  documentType: DocumentTypeOption;
  approvalStatus: 'PENDING' | 'APPROVED' | 'REJECTED';
  processingState?: string;
  currentVersionId: string;
  versions: BackendDocVersion[];
  createdAt: string;
  updatedAt: string;
}

interface BackendEvent {
  id: string;
  title: string;
  description: string;
  startDate: string;
  endDate: string;
  startTime: string;
  endTime: string;
  venue: string;
  organizer: string;
  status: 'DRAFT' | 'APPROVED' | 'CANCELLED' | 'ARCHIVED';
  updatedAt: string;
}

interface TeacherDashboardProps {
  authenticatedUser: PublicUser | null;
  previewUserName: string;
  previewDocuments: DocumentRecord[];
  previewEvents: CampusEvent[];
  previewLogs: AuditLog[];
  onAddPreviewDocument: (doc: DocumentRecord) => void;
  onSavePreviewEvent: (event: CampusEvent) => void;
  onDeletePreviewEvent: (id: string) => void;
  onOpenView: (view: AppView) => void;
  onOpenAuth: () => void;
  onNotify: (msg: string) => void;
}

const DOC_TYPES: DocumentTypeOption[] = [
  'Handbook',
  'Syllabus',
  'Exam Notice',
  'Calendar',
  'Announcement',
  'Other',
];

export function TeacherDashboard({
  authenticatedUser,
  previewUserName,
  previewDocuments,
  previewEvents,
  previewLogs,
  onAddPreviewDocument,
  onSavePreviewEvent,
  onDeletePreviewEvent,
  onOpenView,
  onOpenAuth,
  onNotify,
}: TeacherDashboardProps) {
  const isLiveTeacher = authenticatedUser?.role === 'TEACHER';
  const displayName = authenticatedUser ? authenticatedUser.name : previewUserName;

  // Live backend submissions & events (used strictly when authenticated as TEACHER)
  const [liveDocs, setLiveDocs] = useState<BackendDocument[]>([]);
  const [liveDocsLoading, setLiveDocsLoading] = useState(false);
  const [liveDocsError, setLiveDocsError] = useState<string | null>(null);

  const [liveEvents, setLiveEvents] = useState<BackendEvent[]>([]);
  const [liveEventsLoading, setLiveEventsLoading] = useState(false);
  const [liveEventsError, setLiveEventsError] = useState<string | null>(null);

  // PDF upload form state
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [docTitle, setDocTitle] = useState('');
  const [docType, setDocType] = useState<string>('Syllabus');
  const [docDescription, setDocDescription] = useState('');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadNotice, setUploadNotice] = useState<{
    tone: 'ok' | 'warn' | 'err';
    text: string;
  } | null>(null);

  // Event draft form state
  const [evtTitle, setEvtTitle] = useState('');
  const [evtDate, setEvtDate] = useState('');
  const [evtStartTime, setEvtStartTime] = useState('10:00');
  const [evtEndTime, setEvtEndTime] = useState('12:00');
  const [evtVenue, setEvtVenue] = useState('');
  const [evtOrganizer, setEvtOrganizer] = useState('');
  const [savingEvent, setSavingEvent] = useState(false);

  const loadTeacherData = useCallback(async () => {
    if (!isLiveTeacher) return;
    setLiveDocsLoading(true);
    setLiveEventsLoading(true);

    const [docsRes, eventsRes] = await Promise.allSettled([
      apiClient.get<{ documents: BackendDocument[] }>('/documents/my-submissions'),
      apiClient.get<{ events: BackendEvent[] }>('/events?all=true'),
    ]);

    if (docsRes.status === 'fulfilled') {
      setLiveDocs(Array.isArray(docsRes.value?.documents) ? docsRes.value.documents : []);
      setLiveDocsError(null);
    } else {
      setLiveDocsError(
        docsRes.reason instanceof ApiError
          ? docsRes.reason.message
          : 'Failed to load your document submissions.',
      );
    }
    setLiveDocsLoading(false);

    if (eventsRes.status === 'fulfilled') {
      setLiveEvents(Array.isArray(eventsRes.value?.events) ? eventsRes.value.events : []);
      setLiveEventsError(null);
    } else {
      setLiveEventsError(
        eventsRes.reason instanceof ApiError
          ? eventsRes.reason.message
          : 'Failed to load campus event drafts.',
      );
    }
    setLiveEventsLoading(false);
  }, [isLiveTeacher]);

  useEffect(() => {
    if (!isLiveTeacher) {
      setLiveDocs([]);
      setLiveEvents([]);
      setLiveDocsError(null);
      setLiveEventsError(null);
      return;
    }
    void loadTeacherData();
  }, [isLiveTeacher, loadTeacherData]);

  const handleUploadSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (uploading) return;
    setUploadNotice(null);

    if (!selectedFile) {
      setUploadNotice({ tone: 'err', text: 'Select a valid PDF file before submitting.' });
      return;
    }

    const validation = await validatePdfLocally(selectedFile);
    if (!validation.valid) {
      setUploadNotice({ tone: 'err', text: validation.reason || 'Invalid PDF file.' });
      return;
    }

    const cleanTitle = docTitle.trim() || selectedFile.name.replace(/\.pdf$/i, '');
    if (cleanTitle.length < 2) {
      setUploadNotice({ tone: 'err', text: 'Document title must be at least 2 characters.' });
      return;
    }

    if (!isLiveTeacher) {
      const now = Date.now();
      onAddPreviewDocument({
        id: `doc-preview-${now}`,
        collegeId: COLLEGE_ID,
        title: cleanTitle,
        documentType: docType,
        collection: 'OFFICIAL',
        submittedBy: `${displayName} (Teacher preview)`,
        approvalStatus: 'PENDING',
        currentVersionNumber: 1,
        versions: [
          {
            versionId: `ver-${now}`,
            versionNumber: 1,
            fileName: selectedFile.name,
            fileSizeBytes: selectedFile.size,
            submittedBy: `${displayName} (Teacher preview)`,
            submittedAt: now,
            approvalStatus: 'PENDING',
            scanStatus: 'CLEAN_LOCAL_CHECK',
            isCurrentApproved: false,
          },
        ],
        createdAt: now,
        updatedAt: now,
        isPreviewPlaceholder: true,
      });
      setUploadNotice({
        tone: 'warn',
        text: `Preview check passed (${formatFileSize(selectedFile.size)}). Recorded locally only — no backend upload or ClamAV scan occurred in Preview Mode.`,
      });
      setSelectedFile(null);
      setDocTitle('');
      setDocDescription('');
      return;
    }

    setUploading(true);
    try {
      const res = await apiClient.uploadBinary<{
        document: BackendDocument;
        uploadSummary?: {
          scanStatus: string;
          processingState: string;
          readyForApproval: boolean;
          scannerConfigured: boolean;
        };
      }>('/documents/upload', selectedFile, {
        headers: {
          'X-Doc-Title': cleanTitle,
          'X-Doc-Description': docDescription.trim(),
          'X-Doc-Type': docType as string,
          'X-Doc-File-Name': selectedFile.name,
        },
      });

      if (res?.document) {
        setLiveDocs((prev) => [res.document, ...prev.filter((d) => d.id !== res.document.id)]);
      }

      const scanStatus = res?.uploadSummary?.scanStatus ?? 'PENDING_SCAN';
      if (scanStatus === 'CLEAN' && res?.uploadSummary?.readyForApproval) {
        setUploadNotice({
          tone: 'ok',
          text: 'PDF uploaded to private quarantine, scanned CLEAN by ClamAV, and queued for Admin approval.',
        });
        onNotify('PDF uploaded and scanned CLEAN.');
      } else {
        setUploadNotice({
          tone: 'warn',
          text: `PDF stored in private quarantine with scan status ${scanStatus}. Admin approval remains blocked until a clean ClamAV scan completes.`,
        });
        onNotify(`PDF quarantined (${scanStatus}).`);
      }

      setSelectedFile(null);
      setDocTitle('');
      setDocDescription('');
    } catch (err) {
      const message =
        err instanceof ApiError
          ? err.message
          : 'PDF upload failed. Ensure private storage and ClamAV preconditions are satisfied.';
      setUploadNotice({ tone: 'err', text: message });
    } finally {
      setUploading(false);
    }
  };

  const handleCreateEventDraft = async (e: FormEvent) => {
    e.preventDefault();
    if (savingEvent || !evtTitle.trim() || !evtDate || !evtVenue.trim()) return;

    if (!isLiveTeacher) {
      onSavePreviewEvent({
        id: `evt-preview-${Date.now()}`,
        collegeId: COLLEGE_ID,
        title: evtTitle.trim(),
        description: 'Faculty preview event draft — not published to database.',
        eventDate: evtDate,
        startTime: evtStartTime,
        endTime: evtEndTime,
        venue: evtVenue.trim(),
        organizer: evtOrganizer.trim() || `${displayName} (Faculty)`,
        status: 'DRAFT',
        published: false,
        createdBy: 'TEACHER',
        updatedAt: Date.now(),
        isPreviewPlaceholder: true,
      });
      setEvtTitle('');
      setEvtDate('');
      setEvtVenue('');
      setEvtOrganizer('');
      return;
    }

    setSavingEvent(true);
    try {
      const created = await apiClient.post<{ event: BackendEvent }>('/events', {
        title: evtTitle.trim(),
        description: `Submitted by ${displayName} via Faculty Portal.`,
        startDate: evtDate,
        endDate: evtDate,
        startTime: evtStartTime,
        endTime: evtEndTime,
        venue: evtVenue.trim(),
        organizer: evtOrganizer.trim() || displayName,
        status: 'DRAFT',
      });
      if (created?.event) {
        setLiveEvents((prev) => [created.event, ...prev]);
      }
      setEvtTitle('');
      setEvtDate('');
      setEvtVenue('');
      setEvtOrganizer('');
      onNotify('Event draft saved to CampusGenie backend.');
    } catch (err) {
      onNotify(err instanceof ApiError ? err.message : 'Unable to save event draft.');
    } finally {
      setSavingEvent(false);
    }
  };

  const handleDeleteLiveEvent = async (id: string) => {
    try {
      await apiClient.delete(`/events/${encodeURIComponent(id)}`);
      setLiveEvents((prev) => prev.filter((ev) => ev.id !== id));
      onNotify('Event draft deleted.');
    } catch (err) {
      onNotify(err instanceof ApiError ? err.message : 'Could not delete event.');
    }
  };

  const officialPreviewDocs = previewDocuments.filter((d) => d.collection === 'OFFICIAL');
  const submissionCount = isLiveTeacher ? liveDocs.length : officialPreviewDocs.length;
  const pendingApprovalCount = isLiveTeacher
    ? liveDocs.filter((d) => d.approvalStatus === 'PENDING').length
    : officialPreviewDocs.filter((d) => d.approvalStatus === 'PENDING').length;
  const draftEventCount = isLiveTeacher ? liveEvents.length : previewEvents.length;

  return (
    <div className="mx-auto w-full max-w-[1180px] flex-1 px-4 py-6 sm:px-8 sm:py-8">
      {/* Faculty Status Header */}
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3 border-b border-[var(--line)] pb-4">
        <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--muted)]">
          <span className="font-semibold text-[var(--teal)]">
            {isLiveTeacher ? 'Verified Faculty Session' : 'Preview Mode — Demo Data'}
          </span>
          <span aria-hidden="true">·</span>
          <span>KLE College of BCA, Gokak</span>
          <span aria-hidden="true">·</span>
          <span>
            {isLiveTeacher
              ? `Connected to live /documents & /events APIs`
              : 'Local preview checks only; sign in with a Teacher account to submit official PDFs'}
          </span>
        </div>

        <div className="flex items-center gap-3">
          {isLiveTeacher ? (
            <button
              type="button"
              onClick={() => void loadTeacherData()}
              disabled={liveDocsLoading || liveEventsLoading}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--teal)] hover:underline disabled:opacity-50"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${liveDocsLoading ? 'animate-spin' : ''}`}
              />
              <span>Refresh status</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={onOpenAuth}
              className="text-xs font-semibold text-[var(--teal)] underline-offset-4 hover:underline"
            >
              Sign in as Teacher
            </button>
          )}
        </div>
      </div>

      {/* Teacher Welcome Banner */}
      <section className="cg-enter mb-6 rounded-[var(--radius-card)] border border-[var(--line)] bg-[var(--surface)]/92 p-6 shadow-[var(--shadow-sm)] backdrop-blur-sm dark:bg-[#0f131b]/90 sm:p-7">
        <div className="flex flex-col justify-between gap-5 lg:flex-row lg:items-center">
          <div className="max-w-[68ch]">
            <p className="text-xs font-medium text-[var(--muted)]">
              Faculty Contribution Workspace · Official Governance Pipeline
            </p>
            <h1 className="font-display mt-1.5 text-[clamp(1.7rem,2.9vw,2.35rem)] font-semibold leading-[1.15] tracking-[-0.025em] text-[var(--ink)] [text-wrap:balance]">
              Faculty Portal — {displayName}
            </h1>
            <p className="mt-2 text-[14.5px] leading-relaxed text-[var(--muted)]">
              Submit official syllabi, handbooks, and exam circulars into private quarantine, monitor
              real ClamAV scan and Admin approval states, and manage campus event drafts.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => onOpenView('documents')}
              className="cg-btn cg-btn-solid h-10 px-4 text-[13.5px] font-semibold"
            >
              <FileText className="h-4 w-4 shrink-0" />
              <span>Document Queue</span>
            </button>
            <button
              type="button"
              onClick={() => onOpenView('events')}
              className="cg-btn cg-btn-ghost h-10 px-4 text-[13.5px]"
            >
              <CalendarPlus className="h-4 w-4 shrink-0" />
              <span>Events Manager</span>
            </button>
          </div>
        </div>
      </section>

      {/* Teaching Workspace Overview Metrics */}
      <section
        aria-label="Teaching workspace overview"
        className="mb-6 grid grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-4"
      >
        <div className="rounded-[var(--radius-card)] border border-[var(--line)] bg-[var(--surface)]/92 p-4.5 shadow-[var(--shadow-sm)] dark:bg-[#0f131b]/90">
          <p className="text-xs font-medium text-[var(--muted)]">Submitted Official PDFs</p>
          <p className="font-mono-tabular mt-2 text-2xl font-semibold text-[var(--ink)]">
            {submissionCount}
          </p>
          <p className="mt-1 text-xs text-[var(--muted)]">
            {isLiveTeacher ? 'Returned from backend submissions' : 'Local preview entries'}
          </p>
        </div>

        <div className="rounded-[var(--radius-card)] border border-[var(--line)] bg-[var(--surface)]/92 p-4.5 shadow-[var(--shadow-sm)] dark:bg-[#0f131b]/90">
          <p className="text-xs font-medium text-[var(--muted)]">Pending Review / Scan</p>
          <p className="font-mono-tabular mt-2 text-2xl font-semibold text-[var(--amber)]">
            {pendingApprovalCount}
          </p>
          <p className="mt-1 text-xs text-[var(--muted)]">
            Requires clean ClamAV scan + Admin sign-off
          </p>
        </div>

        <div className="rounded-[var(--radius-card)] border border-[var(--line)] bg-[var(--surface)]/92 p-4.5 shadow-[var(--shadow-sm)] dark:bg-[#0f131b]/90">
          <p className="text-xs font-medium text-[var(--muted)]">Campus Event Drafts</p>
          <p className="font-mono-tabular mt-2 text-2xl font-semibold text-[var(--ink)]">
            {draftEventCount}
          </p>
          <p className="mt-1 text-xs text-[var(--muted)]">
            {isLiveTeacher ? 'Stored in CampusGenie events' : 'Draft preview slots'}
          </p>
        </div>

        <div className="rounded-[var(--radius-card)] border border-[var(--line)] bg-[var(--surface)]/92 p-4.5 shadow-[var(--shadow-sm)] dark:bg-[#0f131b]/90">
          <p className="text-xs font-medium text-[var(--muted)]">Upload Guardrails</p>
          <p className="font-mono-tabular mt-2 text-2xl font-semibold text-[var(--teal)]">
            20 MB PDF
          </p>
          <p className="mt-1 text-xs text-[var(--muted)]">
            Quarantine storage + %PDF- signature verified
          </p>
        </div>
      </section>

      {/* Main Split: Left 7 cols (Upload + My Submissions) | Right 5 cols (Events + Resources + Activity) */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <div className="space-y-5 lg:col-span-7">
          {/* PDF Document Submission Panel */}
          <section className="rounded-[var(--radius-card)] border border-[var(--line)] bg-[var(--surface)]/92 p-5 shadow-[var(--shadow-sm)] dark:bg-[#0f131b]/90">
            <div className="border-b border-[var(--line)] pb-3.5">
              <p className="text-xs font-medium text-[var(--muted)]">
                Raw Binary Stream · POST /api/v1/documents/upload
              </p>
              <h2 className="font-display mt-0.5 text-xl font-semibold text-[var(--ink)]">
                Submit Official PDF Document
              </h2>
            </div>

            {uploadNotice && (
              <div
                role="status"
                className={`mt-4 flex items-start gap-2.5 rounded-lg border px-3.5 py-2.5 text-xs leading-relaxed ${
                  uploadNotice.tone === 'ok'
                    ? 'border-[var(--line)] bg-[var(--teal-soft)] text-[var(--teal)]'
                    : uploadNotice.tone === 'warn'
                      ? 'border-[var(--line)] bg-[var(--amber-soft)] text-[var(--amber)]'
                      : 'border-[var(--line)] bg-[var(--danger-soft)] text-[var(--danger)]'
                }`}
              >
                {uploadNotice.tone === 'ok' ? (
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                ) : (
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                )}
                <span>{uploadNotice.text}</span>
              </div>
            )}

            <form onSubmit={(e) => void handleUploadSubmit(e)} className="mt-4 space-y-3.5 text-sm">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="td-doc-title"
                    className="mb-1 block text-xs font-semibold text-[var(--ink-secondary)]"
                  >
                    Document title
                  </label>
                  <input
                    id="td-doc-title"
                    type="text"
                    maxLength={160}
                    value={docTitle}
                    onChange={(e) => setDocTitle(e.target.value)}
                    placeholder="e.g., BCA 4th Sem DBMS Syllabus"
                    className="cg-input h-9.5 w-full px-3 text-xs"
                  />
                </div>
                <div>
                  <label
                    htmlFor="td-doc-type"
                    className="mb-1 block text-xs font-semibold text-[var(--ink-secondary)]"
                  >
                    Category
                  </label>
                  <select
                    id="td-doc-type"
                    value={docType}
                    onChange={(e) => setDocType(e.target.value as DocumentTypeOption)}
                    className="cg-input h-9.5 w-full px-2.5 text-xs"
                  >
                    {DOC_TYPES.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label
                  htmlFor="td-doc-desc"
                  className="mb-1 block text-xs font-semibold text-[var(--ink-secondary)]"
                >
                  Short summary (optional)
                </label>
                <input
                  id="td-doc-desc"
                  type="text"
                  maxLength={300}
                  value={docDescription}
                  onChange={(e) => setDocDescription(e.target.value)}
                  placeholder="Scope, academic year, or department circular note"
                  className="cg-input h-9.5 w-full px-3 text-xs"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-dashed border-[var(--line-strong)] bg-[var(--bg)]/60 px-4 py-3">
                <div className="min-w-0">
                  <p className="truncate text-xs font-semibold text-[var(--ink)]">
                    {selectedFile
                      ? `${selectedFile.name} (${formatFileSize(selectedFile.size)})`
                      : 'No PDF selected yet (max 20 MB)'}
                  </p>
                  <p className="mt-0.5 text-[11.5px] text-[var(--muted)]">
                    {isLiveTeacher
                      ? 'Uploaded via raw application/pdf stream into private quarantine.'
                      : 'Preview Mode runs local PDF validation without server storage.'}
                  </p>
                </div>

                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".pdf,application/pdf"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0] ?? null;
                    setSelectedFile(f);
                    if (f && !docTitle.trim()) {
                      setDocTitle(f.name.replace(/\.pdf$/i, ''));
                    }
                    e.target.value = '';
                  }}
                />

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="cg-btn cg-btn-ghost h-9 px-3 text-xs"
                  >
                    Choose PDF
                  </button>
                  <button
                    type="submit"
                    disabled={uploading}
                    className="cg-btn cg-btn-solid h-9 px-3.5 text-xs font-semibold disabled:opacity-50"
                  >
                    {uploading ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <FileUp className="h-3.5 w-3.5" />
                    )}
                    <span>{isLiveTeacher ? 'Upload to Quarantine' : 'Validate Preview PDF'}</span>
                  </button>
                </div>
              </div>
            </form>
          </section>

          {/* My Submitted Documents & Backend Statuses */}
          <section className="rounded-[var(--radius-card)] border border-[var(--line)] bg-[var(--surface)]/92 p-5 shadow-[var(--shadow-sm)] dark:bg-[#0f131b]/90">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--line)] pb-3.5">
              <div>
                <h2 className="font-display text-xl font-semibold text-[var(--ink)]">
                  My Document Submissions
                </h2>
                <p className="mt-0.5 text-xs text-[var(--muted)]">
                  {isLiveTeacher
                    ? 'Actual scan and Admin approval states from GET /api/v1/documents/my-submissions'
                    : 'Local preview submissions (not persisted to MongoDB Atlas)'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => onOpenView('documents')}
                className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--teal)] underline-offset-4 hover:underline"
              >
                <span>Open all</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>

            {isLiveTeacher && liveDocsError && (
              <p className="mt-3 text-xs text-[var(--danger)]">{liveDocsError}</p>
            )}

            {isLiveTeacher && liveDocsLoading ? (
              <p className="py-6 text-xs text-[var(--muted)]">Loading your submissions…</p>
            ) : isLiveTeacher ? (
              liveDocs.length === 0 ? (
                <p className="py-6 text-xs text-[var(--muted)]">
                  You have not submitted any official documents yet.
                </p>
              ) : (
                <div className="mt-3 overflow-x-auto">
                  <table className="w-full min-w-[540px] border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-[var(--line)] text-[var(--muted)]">
                        <th className="py-2 pr-3 font-semibold">Document</th>
                        <th className="py-2 pr-3 font-semibold">Scan State</th>
                        <th className="py-2 pr-3 font-semibold">Approval</th>
                        <th className="py-2 text-right font-semibold">Size</th>
                      </tr>
                    </thead>
                    <tbody>
                      {liveDocs.map((doc) => {
                        const latest =
                          doc.versions.find((v) => v.versionId === doc.currentVersionId) ??
                          doc.versions[0];
                        return (
                          <tr
                            key={doc.id}
                            className="border-b border-[var(--line)] last:border-b-0"
                          >
                            <td className="py-2.5 pr-3">
                              <p className="font-semibold text-[var(--ink)]">{doc.title}</p>
                              <p className="font-mono-tabular text-[11px] text-[var(--muted)]">
                                {doc.documentType} · v{latest?.versionNumber ?? 1}
                              </p>
                            </td>
                            <td className="font-mono-tabular py-2.5 pr-3 text-[11.5px] text-[var(--ink-secondary)]">
                              {latest?.scanStatus ?? doc.processingState ?? 'PENDING_SCAN'}
                            </td>
                            <td className="py-2.5 pr-3 font-semibold">
                              <span
                                className={
                                  doc.approvalStatus === 'APPROVED'
                                    ? 'text-[var(--teal)]'
                                    : doc.approvalStatus === 'REJECTED'
                                      ? 'text-[var(--danger)]'
                                      : 'text-[var(--amber)]'
                                }
                              >
                                {doc.approvalStatus}
                              </span>
                            </td>
                            <td className="font-mono-tabular py-2.5 text-right text-[var(--muted)]">
                              {latest ? formatFileSize(latest.fileSizeBytes) : '—'}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )
            ) : (
              <div className="mt-3 divide-y divide-[var(--line)]">
                {officialPreviewDocs.map((doc) => {
                  const latest = doc.versions[0];
                  return (
                    <div
                      key={doc.id}
                      className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="truncate font-semibold text-[var(--ink)]">{doc.title}</p>
                        <p className="font-mono-tabular mt-0.5 text-[11px] text-[var(--muted)]">
                          {doc.documentType} · Scan: {latest?.scanStatus ?? 'NOT_SCANNED_PREVIEW'}
                        </p>
                      </div>
                      <span className="font-mono-tabular font-semibold text-[var(--amber)]">
                        {doc.approvalStatus} (preview)
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>

        {/* Right 5 Columns */}
        <div className="space-y-5 lg:col-span-5">
          {/* Event Draft Management */}
          <section className="rounded-[var(--radius-card)] border border-[var(--line)] bg-[var(--surface)]/92 p-5 shadow-[var(--shadow-sm)] dark:bg-[#0f131b]/90">
            <div className="flex items-center justify-between border-b border-[var(--line)] pb-3">
              <h2 className="font-display text-lg font-semibold text-[var(--ink)]">
                Event Draft Management
              </h2>
              <button
                type="button"
                onClick={() => onOpenView('events')}
                className="text-xs font-semibold text-[var(--teal)] underline-offset-4 hover:underline"
              >
                Open full view
              </button>
            </div>

            <form onSubmit={(e) => void handleCreateEventDraft(e)} className="mt-3.5 space-y-2.5 text-xs">
              <input
                type="text"
                required
                value={evtTitle}
                onChange={(e) => setEvtTitle(e.target.value)}
                placeholder="Event draft title (e.g., BCA Project Expo)"
                className="cg-input h-9 w-full px-3"
              />
              <div className="grid grid-cols-3 gap-2">
                <input
                  type="date"
                  required
                  value={evtDate}
                  onChange={(e) => setEvtDate(e.target.value)}
                  className="cg-input font-mono-tabular h-9 px-2"
                />
                <input
                  type="time"
                  value={evtStartTime}
                  onChange={(e) => setEvtStartTime(e.target.value)}
                  className="cg-input font-mono-tabular h-9 px-2"
                />
                <input
                  type="time"
                  value={evtEndTime}
                  onChange={(e) => setEvtEndTime(e.target.value)}
                  className="cg-input font-mono-tabular h-9 px-2"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  required
                  value={evtVenue}
                  onChange={(e) => setEvtVenue(e.target.value)}
                  placeholder="Venue"
                  className="cg-input h-9 px-3"
                />
                <input
                  type="text"
                  value={evtOrganizer}
                  onChange={(e) => setEvtOrganizer(e.target.value)}
                  placeholder="Organizer"
                  className="cg-input h-9 px-3"
                />
              </div>
              <button
                type="submit"
                disabled={savingEvent}
                className="cg-btn cg-btn-solid h-9 w-full text-xs font-semibold"
              >
                {isLiveTeacher ? 'Save Event Draft' : 'Save Local Draft (Preview)'}
              </button>
            </form>

            {isLiveTeacher && liveEventsError && (
              <p className="mt-3 text-xs text-[var(--danger)]">{liveEventsError}</p>
            )}

            <div className="mt-4 divide-y divide-[var(--line)] border-t border-[var(--line)]">
              {isLiveTeacher ? (
                liveEvents.length === 0 ? (
                  <p className="py-3 text-xs text-[var(--muted)]">No campus events recorded yet.</p>
                ) : (
                  liveEvents.slice(0, 4).map((ev) => (
                    <div key={ev.id} className="flex items-start justify-between gap-2 py-2.5 text-xs">
                      <div className="min-w-0">
                        <p className="truncate font-semibold text-[var(--ink)]">{ev.title}</p>
                        <p className="font-mono-tabular mt-0.5 text-[11px] text-[var(--muted)]">
                          {ev.startDate} · {ev.status} · {ev.venue}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleDeleteLiveEvent(ev.id)}
                        aria-label={`Delete ${ev.title}`}
                        className="grid h-7 w-7 shrink-0 place-items-center rounded text-[var(--muted)] hover:bg-[var(--danger-soft)] hover:text-[var(--danger)]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))
                )
              ) : previewEvents.length === 0 ? (
                <p className="py-3 text-xs text-[var(--muted)]">
                  No preview drafts added yet. Use the form above to test draft creation.
                </p>
              ) : (
                previewEvents.slice(0, 4).map((ev) => (
                  <div key={ev.id} className="flex items-start justify-between gap-2 py-2.5 text-xs">
                    <div className="min-w-0">
                      <p className="truncate font-semibold text-[var(--ink)]">{ev.title}</p>
                      <p className="font-mono-tabular mt-0.5 text-[11px] text-[var(--muted)]">
                        {ev.eventDate} · {ev.venue} · Draft
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => onDeletePreviewEvent(ev.id)}
                      aria-label={`Delete ${ev.title}`}
                      className="grid h-7 w-7 shrink-0 place-items-center rounded text-[var(--muted)] hover:bg-[var(--danger-soft)] hover:text-[var(--danger)]"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))
              )}
            </div>
          </section>

          {/* Academic Resources */}
          <section className="rounded-[var(--radius-card)] border border-[var(--line)] bg-[var(--surface)]/92 p-5 shadow-[var(--shadow-sm)] dark:bg-[#0f131b]/90">
            <div className="flex items-center gap-2 border-b border-[var(--line)] pb-3">
              <FolderCheck className="h-4 w-4 text-[var(--teal)]" />
              <h2 className="font-display text-lg font-semibold text-[var(--ink)]">
                Academic Governance Standards
              </h2>
            </div>
            <ul className="mt-3 space-y-2.5 text-xs leading-relaxed text-[var(--ink-secondary)]">
              <li>
                <strong className="text-[var(--ink)]">PDF-Only Quarantine:</strong> Official files
                must use <code className="font-mono-tabular">.pdf</code> with a verified header up
                to 20 MB.
              </li>
              <li>
                <strong className="text-[var(--ink)]">Malware &amp; Approval Gate:</strong> Only
                documents with a <code className="font-mono-tabular">CLEAN</code> ClamAV scan and
                Admin approval enter student answers.
              </li>
              <li>
                <strong className="text-[var(--ink)]">Student Privacy Isolation:</strong> Faculty
                tools govern official campus documents and events only—student private notes stay
                isolated.
              </li>
            </ul>
          </section>

          {/* Recent Activity */}
          <section className="rounded-[var(--radius-card)] border border-[var(--line)] bg-[var(--surface)]/92 p-5 shadow-[var(--shadow-sm)] dark:bg-[#0f131b]/90">
            <h2 className="font-display border-b border-[var(--line)] pb-3 text-lg font-semibold text-[var(--ink)]">
              Recent Activity
            </h2>
            <div className="mt-2 divide-y divide-[var(--line)]">
              {previewLogs
                .filter((l) => l.targetType === 'DOCUMENT' || l.targetType === 'EVENT' || l.actorRole === 'TEACHER')
                .slice(0, 4)
                .map((log) => (
                  <div key={log.id} className="py-2.5 text-xs">
                    <p className="font-mono-tabular font-semibold text-[var(--ink)]">{log.action}</p>
                    <p className="mt-0.5 text-[var(--muted)]">{log.summary}</p>
                  </div>
                ))}
              {previewLogs.filter(
                (l) => l.targetType === 'DOCUMENT' || l.targetType === 'EVENT' || l.actorRole === 'TEACHER',
              ).length === 0 && (
                <p className="py-3 text-xs text-[var(--muted)]">
                  No recent document or event activity recorded in this session yet.
                </p>
              )}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
