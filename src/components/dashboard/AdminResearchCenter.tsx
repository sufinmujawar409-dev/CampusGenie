import {
  AlertTriangle,
  Bell,
  BookOpen,
  Building2,
  CalendarClock,
  CheckCircle2,
  Clock,
  ExternalLink,
  FileWarning,
  Globe,
  Layers,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Users,
  XCircle,
} from 'lucide-react';
import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import {
  AcademicResearchSource,
  AcademicVerificationStatus,
  MonitorJobRun,
  ResearchCandidate,
  ResearchContentCategory,
  ResearchNotification,
  ResearchSchedulerStatus,
} from '../../types/campusgenie';
import { apiClient, ApiError } from '../../utils/apiClient';

interface CategoryMeta {
  id: ResearchContentCategory;
  label: string;
  shortLabel: string;
  description: string;
  icon: typeof BookOpen;
}

const CATEGORIES: CategoryMeta[] = [
  {
    id: 'COURSE_SYLLABUS',
    label: 'Course & syllabus research',
    shortLabel: 'Courses & Syllabus',
    description: 'Official RCU UG syllabus portals (SEP 2024 & historical NEP 2020) and course offerings.',
    icon: BookOpen,
  },
  {
    id: 'SUBJECTS_UNITS',
    label: 'Subjects, units & chapters',
    shortLabel: 'Subjects & Units',
    description: 'Subject-level syllabus PDFs, codes, credits, unit breakdowns, and availability gaps.',
    icon: Layers,
  },
  {
    id: 'COLLEGE_PROFILE_DEPARTMENTS',
    label: 'College profile & departments',
    shortLabel: 'Profile & Depts',
    description: 'Institutional profile, affiliation, address, and confirmed campus departments.',
    icon: Building2,
  },
  {
    id: 'FACULTY_STAFF',
    label: 'Faculty & staff',
    shortLabel: 'Faculty & Staff',
    description: 'Teaching faculty, leadership, lab instructors, and administrative staff records.',
    icon: Users,
  },
  {
    id: 'FACILITIES_CAMPUS',
    label: 'Facilities, hostel, library & labs',
    shortLabel: 'Facilities & Labs',
    description: 'Computer laboratories, library, classrooms, Wi-Fi, and hostel verification status.',
    icon: Globe,
  },
  {
    id: 'CALENDAR_NOTICES_EVENTS',
    label: 'Academic calendar, notices & events',
    shortLabel: 'Calendar & Notices',
    description: 'RCU exam timetables, UUCMS circulars, academic calendars, and college events.',
    icon: CalendarClock,
  },
  {
    id: 'OFFICIAL_SOURCES',
    label: 'Official source management & history',
    shortLabel: 'Sources & History',
    description: 'Approved official URLs, weekly monitoring toggles, and check run history.',
    icon: RefreshCw,
  },
];

interface OverviewResponse {
  summary: {
    totalSources: number;
    approvedSources: number;
    pendingSources: number;
    monitoredSources: number;
    failedSourcesCount: number;
    pendingCandidates: number;
    unreadNotifications: number;
    malwareScannerConfigured: boolean;
  };
  categoryCounts: Record<
    ResearchContentCategory,
    { total: number; pending: number; monitored: number; failed: number }
  >;
  scheduler: ResearchSchedulerStatus;
  latestJob: MonitorJobRun | null;
}

function safeHref(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.toString() : null;
  } catch {
    return null;
  }
}

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return 'Never';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function verificationStyle(status: AcademicVerificationStatus): string {
  switch (status) {
    case 'VERIFIED_OFFICIAL':
      return 'border-[var(--teal)]/35 bg-[var(--teal-soft)] text-[var(--teal)]';
    case 'HISTORICAL':
      return 'border-[var(--line-strong)] bg-[var(--surface-subtle)] text-[var(--ink-secondary)]';
    case 'PRELIMINARY_RESEARCH':
      return 'border-[var(--amber)]/35 bg-[var(--amber)]/10 text-[var(--amber)]';
    case 'UNAVAILABLE':
      return 'border-[var(--danger)]/35 bg-[var(--danger-soft)] text-[var(--danger)]';
    default:
      return 'border-[var(--line)] bg-[var(--surface-subtle)] text-[var(--muted)]';
  }
}

function reviewStatusLabel(status: string): string {
  switch (status) {
    case 'PENDING_REVIEW':
      return 'Pending Review';
    case 'CORRECTION_REQUESTED':
      return 'Correction Requested';
    case 'APPROVED':
      return 'Approved';
    case 'REJECTED':
      return 'Rejected';
    default:
      return status;
  }
}

interface AdminResearchCenterProps {
  isLiveAdmin: boolean;
  onNotify: (msg: string) => void;
  onOpenAuth: () => void;
  onSummaryChange?: (pendingBadge: number) => void;
}

export function AdminResearchCenter({
  isLiveAdmin,
  onNotify,
  onOpenAuth,
  onSummaryChange,
}: AdminResearchCenterProps) {
  const [activeCategory, setActiveCategory] = useState<ResearchContentCategory>('COURSE_SYLLABUS');
  const [activeSubView, setActiveSubView] = useState<'sources' | 'changes' | 'history'>('sources');
  const [overview, setOverview] = useState<OverviewResponse | null>(null);
  const [sources, setSources] = useState<AcademicResearchSource[]>([]);
  const [candidates, setCandidates] = useState<ResearchCandidate[]>([]);
  const [jobs, setJobs] = useState<MonitorJobRun[]>([]);
  const [notifications, setNotifications] = useState<ResearchNotification[]>([]);
  const [loading, setLoading] = useState(false);
  const [runningSweep, setRunningSweep] = useState(false);
  const [retryingSourceId, setRetryingSourceId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  // Reason input state for Reject / Request Correction
  const [reviewModalTarget, setReviewModalTarget] = useState<{
    kind: 'source' | 'candidate';
    id: string;
    title: string;
    action: 'reject' | 'request_correction';
  } | null>(null);
  const [reviewReason, setReviewReason] = useState('');

  // Add new official source form state
  const [showAddForm, setShowAddForm] = useState(false);
  const [formTitle, setFormTitle] = useState('');
  const [formUrl, setFormUrl] = useState('');
  const [formCourseCode, setFormCourseCode] = useState('BCA');
  const [formSemesterRange, setFormSemesterRange] = useState('All Semesters');
  const [formScheme, setFormScheme] = useState('RCU-SEP-UG-2024');
  const [formYear, setFormYear] = useState('2024-25');
  const [formVerification, setFormVerification] =
    useState<AcademicVerificationStatus>('PRELIMINARY_RESEARCH');
  const [formNotes, setFormNotes] = useState('');
  const [submittingSource, setSubmittingSource] = useState(false);

  const loadAll = useCallback(async () => {
    if (!isLiveAdmin) return;
    setLoading(true);
    setError(null);
    try {
      const [ovRes, srcRes, candRes, jobRes, notifRes] = await Promise.all([
        apiClient.get<OverviewResponse>('/admin/research/overview'),
        apiClient.get<{ sources: AcademicResearchSource[] }>('/admin/research/sources'),
        apiClient.get<{ candidates: ResearchCandidate[] }>('/admin/research/candidates'),
        apiClient.get<{ jobs: MonitorJobRun[]; scheduler: ResearchSchedulerStatus }>(
          '/admin/research/jobs',
        ),
        apiClient.get<{ notifications: ResearchNotification[] }>(
          '/admin/research/notifications?unreadOnly=false',
        ),
      ]);
      setOverview(ovRes);
      setSources(srcRes.sources ?? []);
      setCandidates(candRes.candidates ?? []);
      setJobs(jobRes.jobs ?? []);
      setNotifications(notifRes.notifications ?? []);
      const badge =
        (ovRes.summary?.pendingCandidates ?? 0) +
        (ovRes.summary?.failedSourcesCount ?? 0) +
        (ovRes.summary?.unreadNotifications ?? 0);
      onSummaryChange?.(badge);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : 'Failed to load Admin Research Center data.',
      );
    } finally {
      setLoading(false);
    }
  }, [isLiveAdmin, onSummaryChange]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const filteredSources = useMemo(() => {
    if (activeCategory === 'OFFICIAL_SOURCES') return sources;
    return sources.filter(
      (s) => (s.contentCategory ?? 'OFFICIAL_SOURCES') === activeCategory,
    );
  }, [sources, activeCategory]);

  const failedSources = useMemo(() => sources.filter((s) => Boolean(s.lastError)), [sources]);
  const unreadNotifications = useMemo(
    () => notifications.filter((n) => !n.readAt),
    [notifications],
  );

  const handleRunNow = async () => {
    setRunningSweep(true);
    setFeedback(null);
    try {
      const res = await apiClient.post<{ job: MonitorJobRun }>('/admin/research/monitor/run-now');
      setFeedback({
        ok: res.job.failedCount === 0,
        text: `Sweep ${res.job.status}: checked ${res.job.sourcesChecked}, unchanged ${res.job.unchangedCount}, changed ${res.job.changedCount}, failed ${res.job.failedCount}.`,
      });
      onNotify(`Official source check completed (${res.job.status}).`);
      await loadAll();
    } catch (err) {
      setFeedback({
        ok: false,
        text: err instanceof ApiError ? err.message : 'Manual check failed to start.',
      });
    } finally {
      setRunningSweep(false);
    }
  };

  const handleRetrySource = async (sourceId: string) => {
    setRetryingSourceId(sourceId);
    setFeedback(null);
    try {
      const res = await apiClient.post<{ job: MonitorJobRun }>(
        `/admin/research/monitor/retry/${encodeURIComponent(sourceId)}`,
      );
      setFeedback({
        ok: res.job.failedCount === 0,
        text:
          res.job.failedCount === 0
            ? 'Retry succeeded for the selected source.'
            : `Retry finished with errors: ${res.job.errors[0]?.message ?? 'check failed'}.`,
      });
      await loadAll();
    } catch (err) {
      setFeedback({
        ok: false,
        text: err instanceof ApiError ? err.message : 'Retry request failed.',
      });
    } finally {
      setRetryingSourceId(null);
    }
  };

  const handleToggleMonitoring = async (source: AcademicResearchSource) => {
    setFeedback(null);
    try {
      await apiClient.patch(`/admin/research/sources/${encodeURIComponent(source.id)}`, {
        monitoringEnabled: !source.monitoringEnabled,
      });
      onNotify(
        !source.monitoringEnabled
          ? `Weekly monitoring enabled for "${source.sourceTitle}".`
          : `Weekly monitoring paused for "${source.sourceTitle}".`,
      );
      await loadAll();
    } catch (err) {
      setFeedback({
        ok: false,
        text: err instanceof ApiError ? err.message : 'Could not update monitoring toggle.',
      });
    }
  };

  const handleApproveSource = async (source: AcademicResearchSource, enableMonitoring: boolean) => {
    setFeedback(null);
    try {
      await apiClient.post(`/admin/research/sources/${encodeURIComponent(source.id)}/review`, {
        action: 'approve',
        enableMonitoring,
      });
      onNotify(`Approved "${source.sourceTitle}".`);
      await loadAll();
    } catch (err) {
      setFeedback({
        ok: false,
        text: err instanceof ApiError ? err.message : 'Approval failed.',
      });
    }
  };

  const handleApproveCandidate = async (candidate: ResearchCandidate) => {
    setFeedback(null);
    try {
      const res = await apiClient.post<{ notice?: string }>(
        `/admin/research/candidates/${encodeURIComponent(candidate.id)}/review`,
        { action: 'approve' },
      );
      setFeedback({
        ok: true,
        text:
          res.notice ??
          'Candidate approved. Structured academic records remain unchanged until updated explicitly.',
      });
      onNotify(`Approved change candidate v${candidate.versionNumber}.`);
      await loadAll();
    } catch (err) {
      setFeedback({
        ok: false,
        text: err instanceof ApiError ? err.message : 'Candidate approval failed.',
      });
    }
  };

  const handleSubmitReviewModal = async (e: FormEvent) => {
    e.preventDefault();
    if (!reviewModalTarget) return;
    if (reviewReason.trim().length < 3) {
      setFeedback({ ok: false, text: 'Enter at least 3 characters explaining the decision.' });
      return;
    }
    setFeedback(null);
    try {
      const endpoint =
        reviewModalTarget.kind === 'source'
          ? `/admin/research/sources/${encodeURIComponent(reviewModalTarget.id)}/review`
          : `/admin/research/candidates/${encodeURIComponent(reviewModalTarget.id)}/review`;
      await apiClient.post(endpoint, {
        action: reviewModalTarget.action,
        reason: reviewReason.trim(),
      });
      onNotify(
        reviewModalTarget.action === 'reject'
          ? `Rejected "${reviewModalTarget.title}".`
          : `Requested correction for "${reviewModalTarget.title}".`,
      );
      setReviewModalTarget(null);
      setReviewReason('');
      await loadAll();
    } catch (err) {
      setFeedback({
        ok: false,
        text: err instanceof ApiError ? err.message : 'Review action failed.',
      });
    }
  };

  const handleMarkNotificationRead = async (id: string) => {
    try {
      await apiClient.post(`/admin/research/notifications/${encodeURIComponent(id)}/read`);
      setNotifications((prev) =>
        prev.map((n) => (n.id === id ? { ...n, readAt: new Date().toISOString() } : n)),
      );
      await loadAll();
    } catch {
      // Non-blocking
    }
  };

  const handleAddSource = async (e: FormEvent) => {
    e.preventDefault();
    setSubmittingSource(true);
    setFeedback(null);
    try {
      await apiClient.post('/admin/research/sources', {
        sourceTitle: formTitle.trim(),
        officialUrl: formUrl.trim() ? formUrl.trim() : null,
        courseCode: formCourseCode.trim().toUpperCase(),
        semesterRange: formSemesterRange.trim(),
        syllabusScheme: formScheme.trim(),
        academicYear: formYear.trim(),
        retrievalDate: new Date().toISOString().slice(0, 10),
        verificationStatus: formVerification,
        contentCategory: activeCategory,
        monitoringEnabled: false,
        notes: formNotes.trim(),
      });
      setFormTitle('');
      setFormUrl('');
      setFormNotes('');
      setShowAddForm(false);
      onNotify('Official source added for Admin review.');
      await loadAll();
    } catch (err) {
      setFeedback({
        ok: false,
        text: err instanceof ApiError ? err.message : 'Could not add official source.',
      });
    } finally {
      setSubmittingSource(false);
    }
  };

  if (!isLiveAdmin) {
    return (
      <section className="rounded-[var(--radius-card)] border border-[var(--line-strong)] bg-[var(--surface)]/92 p-7 text-center shadow-[var(--shadow-sm)] dark:bg-[#0f131b]/90">
        <ShieldAlert className="mx-auto h-8 w-8 text-[var(--amber)]" />
        <h2 className="font-display mt-3 text-xl font-semibold text-[var(--ink)]">
          Admin Sign-In Required
        </h2>
        <p className="mx-auto mt-2 max-w-[54ch] text-xs leading-relaxed text-[var(--muted)]">
          The Admin Research Center manages official Rani Channamma University (rcub.ac.in) and
          KLE College of BCA, Gokak (klebcagokak.com) monitoring, change reviews, and approval
          controls. Backend endpoints strictly enforce Admin authentication.
        </p>
        <button
          type="button"
          onClick={onOpenAuth}
          className="cg-btn cg-btn-solid mt-5 h-9 px-4 text-xs font-semibold"
        >
          Sign in as Admin
        </button>
      </section>
    );
  }

  const activeCategoryMeta =
    CATEGORIES.find((c) => c.id === activeCategory) ?? CATEGORIES[0];

  return (
    <div className="space-y-5">
      {/* Scheduler & Governance Status Strip */}
      <section className="rounded-[var(--radius-card)] border border-[var(--line-strong)] bg-[var(--surface)]/94 p-5 shadow-[var(--shadow-sm)] dark:bg-[#0f131b]/92">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-[68ch]">
            <p className="text-xs font-semibold text-[var(--accent)]">
              Weekly Official-Source Monitor · Allowlist: rcub.ac.in, klebcagokak.com
            </p>
            <h2 className="font-display mt-1 text-xl font-semibold text-[var(--ink)]">
              Admin Research Center
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-[var(--muted)]">
              Detected changes always create <strong className="text-[var(--ink)]">PENDING_REVIEW</strong>{' '}
              candidates. Nothing is automatically overwritten or published to students, and RCU
              syllabus links alone never confirm a course is offered at KLE Gokak.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleRunNow()}
              disabled={runningSweep}
              className="cg-btn cg-btn-solid h-9 px-3.5 text-xs font-semibold disabled:opacity-50"
            >
              {runningSweep ? (
                <RefreshCw className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Play className="h-3.5 w-3.5" />
              )}
              <span>{runningSweep ? 'Checking…' : 'Run Check Now'}</span>
            </button>
            <button
              type="button"
              onClick={() => setShowAddForm((prev) => !prev)}
              className="cg-btn cg-btn-ghost h-9 px-3.5 text-xs font-semibold"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Add Source</span>
            </button>
            <button
              type="button"
              onClick={() => void loadAll()}
              disabled={loading}
              className="cg-btn cg-btn-ghost h-9 px-3 text-xs"
              aria-label="Refresh research center"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {/* Summary Metrics */}
        {overview && (
          <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            <div className="rounded-lg border border-[var(--line)] bg-[var(--surface-subtle)]/75 p-3">
              <p className="text-[11px] text-[var(--muted)]">Total Sources</p>
              <p className="font-mono-tabular mt-0.5 text-lg font-semibold text-[var(--ink)]">
                {overview.summary.totalSources}
              </p>
            </div>
            <div className="rounded-lg border border-[var(--line)] bg-[var(--surface-subtle)]/75 p-3">
              <p className="text-[11px] text-[var(--muted)]">Monitored Weekly</p>
              <p className="font-mono-tabular mt-0.5 text-lg font-semibold text-[var(--teal)]">
                {overview.summary.monitoredSources}
              </p>
            </div>
            <div className="rounded-lg border border-[var(--line)] bg-[var(--surface-subtle)]/75 p-3">
              <p className="text-[11px] text-[var(--muted)]">Pending Sources</p>
              <p className="font-mono-tabular mt-0.5 text-lg font-semibold text-[var(--amber)]">
                {overview.summary.pendingSources}
              </p>
            </div>
            <div className="rounded-lg border border-[var(--line)] bg-[var(--surface-subtle)]/75 p-3">
              <p className="text-[11px] text-[var(--muted)]">Change Candidates</p>
              <p className="font-mono-tabular mt-0.5 text-lg font-semibold text-[var(--accent)]">
                {overview.summary.pendingCandidates}
              </p>
            </div>
            <div className="rounded-lg border border-[var(--line)] bg-[var(--surface-subtle)]/75 p-3">
              <p className="text-[11px] text-[var(--muted)]">Failed Checks</p>
              <p className="font-mono-tabular mt-0.5 text-lg font-semibold text-[var(--danger)]">
                {overview.summary.failedSourcesCount}
              </p>
            </div>
            <div className="rounded-lg border border-[var(--line)] bg-[var(--surface-subtle)]/75 p-3">
              <p className="text-[11px] text-[var(--muted)]">Alerts Unread</p>
              <p className="font-mono-tabular mt-0.5 text-lg font-semibold text-[var(--ink)]">
                {overview.summary.unreadNotifications}
              </p>
            </div>
          </div>
        )}

        {/* Honest Scheduler & ClamAV Notices */}
        {overview && (
          <div className="mt-4 space-y-2 text-[11.5px]">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg border border-[var(--line)] bg-[var(--surface-subtle)]/65 px-3.5 py-2 text-[var(--ink-secondary)]">
              <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--ink)]">
                <Clock className="h-3.5 w-3.5 text-[var(--accent)]" />
                {overview.scheduler.scheduleExpression}
              </span>
              <span>
                Last run: <strong>{formatDateTime(overview.scheduler.lastRunAt)}</strong>
              </span>
              <span>
                Next due: <strong>{formatDateTime(overview.scheduler.nextRunAt)}</strong>
              </span>
              <span className="text-[var(--muted)]">
                Process timer:{' '}
                <strong className={overview.scheduler.activeInCurrentProcess ? 'text-[var(--teal)]' : 'text-[var(--amber)]'}>
                  {overview.scheduler.activeInCurrentProcess ? 'Active' : 'Inactive'}
                </strong>
                {' · '}External cron: <strong>Not provisioned</strong>
              </span>
            </div>

            <div className="flex items-start gap-2 rounded-lg border border-[var(--amber)]/35 bg-[var(--amber)]/8 px-3.5 py-2 text-[var(--ink-secondary)]">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--amber)]" />
              <span>
                {overview.scheduler.limitationNotice}
                {!overview.summary.malwareScannerConfigured
                  ? ' Also note: ClamAV malware scanning is not configured in this environment, so newly discovered PDFs must not be auto-approved or indexed for RAG.'
                  : ''}
              </span>
            </div>
          </div>
        )}
      </section>

      {error && (
        <div className="rounded-lg border border-[var(--danger)]/35 bg-[var(--danger-soft)] px-4 py-2.5 text-xs text-[var(--danger)]">
          {error}
        </div>
      )}

      {feedback && (
        <div
          role="status"
          className={`flex items-center gap-2 rounded-lg border px-4 py-2.5 text-xs ${
            feedback.ok
              ? 'border-[var(--teal)]/35 bg-[var(--teal-soft)] text-[var(--teal)]'
              : 'border-[var(--danger)]/35 bg-[var(--danger-soft)] text-[var(--danger)]'
          }`}
        >
          {feedback.ok ? (
            <CheckCircle2 className="h-4 w-4 shrink-0" />
          ) : (
            <XCircle className="h-4 w-4 shrink-0" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      {/* Unread Admin Notifications */}
      {unreadNotifications.length > 0 && (
        <section className="rounded-[var(--radius-card)] border border-[var(--line)] bg-[var(--surface)]/92 p-4 shadow-[var(--shadow-sm)] dark:bg-[#0f131b]/90">
          <div className="mb-2 flex items-center gap-2 text-xs font-semibold text-[var(--ink)]">
            <Bell className="h-4 w-4 text-[var(--accent)]" />
            <span>Admin Research Alerts ({unreadNotifications.length} unread)</span>
          </div>
          <div className="divide-y divide-[var(--line)]">
            {unreadNotifications.slice(0, 4).map((n) => (
              <div key={n.id} className="flex flex-wrap items-start justify-between gap-2 py-2 text-xs">
                <div className="min-w-0">
                  <p className="font-semibold text-[var(--ink)]">{n.title}</p>
                  <p className="mt-0.5 text-[var(--muted)]">{n.message}</p>
                </div>
                <button
                  type="button"
                  onClick={() => void handleMarkNotificationRead(n.id)}
                  className="shrink-0 text-[11px] font-semibold text-[var(--accent)] hover:underline"
                >
                  Mark read
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Add Official Source Drawer */}
      {showAddForm && (
        <section className="rounded-[var(--radius-card)] border border-[var(--line-strong)] bg-[var(--surface)]/95 p-5 shadow-[var(--shadow-sm)] dark:bg-[#0f131b]/95">
          <h3 className="font-display text-lg font-semibold text-[var(--ink)]">
            Add Official Source ({activeCategoryMeta.shortLabel})
          </h3>
          <form onSubmit={(e) => void handleAddSource(e)} className="mt-3 grid grid-cols-1 gap-3 text-xs sm:grid-cols-2">
            <input
              type="text"
              required
              minLength={3}
              maxLength={200}
              value={formTitle}
              onChange={(e) => setFormTitle(e.target.value)}
              placeholder="Official source title"
              className="cg-input h-9 px-3 sm:col-span-2"
            />
            <input
              type="url"
              value={formUrl}
              onChange={(e) => setFormUrl(e.target.value)}
              placeholder="https://rcub.ac.in/... or https://klebcagokak.com/..."
              className="cg-input h-9 px-3 sm:col-span-2"
            />
            <input
              type="text"
              required
              value={formCourseCode}
              onChange={(e) => setFormCourseCode(e.target.value)}
              placeholder="Course code (BCA, BBA, BCOM, BA, ALL)"
              className="cg-input h-9 px-3"
            />
            <input
              type="text"
              required
              value={formSemesterRange}
              onChange={(e) => setFormSemesterRange(e.target.value)}
              placeholder="Semester range or scope"
              className="cg-input h-9 px-3"
            />
            <input
              type="text"
              required
              value={formScheme}
              onChange={(e) => setFormScheme(e.target.value)}
              placeholder="Syllabus scheme (e.g., RCU-SEP-UG-2024)"
              className="cg-input h-9 px-3"
            />
            <input
              type="text"
              required
              value={formYear}
              onChange={(e) => setFormYear(e.target.value)}
              placeholder="Academic year (e.g., 2024-25)"
              className="cg-input h-9 px-3"
            />
            <select
              value={formVerification}
              onChange={(e) => setFormVerification(e.target.value as AcademicVerificationStatus)}
              className="cg-input h-9 px-2.5 sm:col-span-2"
            >
              <option value="PRELIMINARY_RESEARCH">Preliminary Research</option>
              <option value="VERIFIED_OFFICIAL">Verified Official</option>
              <option value="HISTORICAL">Historical</option>
              <option value="NOT_YET_VERIFIED">Not Yet Verified</option>
              <option value="UNAVAILABLE">Unavailable</option>
            </select>
            <textarea
              rows={3}
              value={formNotes}
              onChange={(e) => setFormNotes(e.target.value)}
              placeholder="Verification notes, gaps, or confirmation details (do not invent unverified facts)"
              className="cg-input p-3 sm:col-span-2"
            />
            <div className="flex items-center gap-2 sm:col-span-2">
              <button
                type="submit"
                disabled={submittingSource}
                className="cg-btn cg-btn-solid h-9 px-4 text-xs font-semibold disabled:opacity-50"
              >
                {submittingSource ? 'Saving…' : 'Save Source (Pending Review)'}
              </button>
              <button
                type="button"
                onClick={() => setShowAddForm(false)}
                className="cg-btn cg-btn-ghost h-9 px-4 text-xs"
              >
                Cancel
              </button>
            </div>
          </form>
        </section>
      )}

      {/* Main Split: 7 Category Navigation | Content Area */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <aside className="lg:col-span-3">
          <nav
            aria-label="Research Center categories"
            className="rounded-[var(--radius-card)] border border-[var(--line)] bg-[var(--surface)]/92 p-2 shadow-[var(--shadow-sm)] dark:bg-[#0f131b]/90"
          >
            <p className="px-2.5 pb-1.5 pt-1 text-[11px] font-semibold uppercase tracking-wide text-[var(--muted)]">
              Sections
            </p>
            <ul className="space-y-0.5">
              {CATEGORIES.map((cat) => {
                const Icon = cat.icon;
                const count = overview?.categoryCounts[cat.id];
                const isSelected = activeCategory === cat.id && activeSubView === 'sources';
                return (
                  <li key={cat.id}>
                    <button
                      type="button"
                      onClick={() => {
                        setActiveCategory(cat.id);
                        setActiveSubView('sources');
                      }}
                      className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition ${
                        isSelected
                          ? 'bg-[var(--accent)]/12 font-semibold text-[var(--accent)]'
                          : 'text-[var(--ink-secondary)] hover:bg-[var(--surface-subtle)]'
                      }`}
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <Icon className="h-3.5 w-3.5 shrink-0" />
                        <span className="truncate">{cat.shortLabel}</span>
                      </span>
                      <span className="font-mono-tabular shrink-0 text-[11px] text-[var(--muted)]">
                        {cat.id === 'OFFICIAL_SOURCES' ? sources.length : (count?.total ?? 0)}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>

            <div className="mt-3 border-t border-[var(--line)] pt-2">
              <button
                type="button"
                onClick={() => setActiveSubView('changes')}
                className={`flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs transition ${
                  activeSubView === 'changes'
                    ? 'bg-[var(--accent)]/12 font-semibold text-[var(--accent)]'
                    : 'text-[var(--ink-secondary)] hover:bg-[var(--surface-subtle)]'
                }`}
              >
                <span className="flex items-center gap-2">
                  <FileWarning className="h-3.5 w-3.5 shrink-0" />
                  <span>Change Review Queue</span>
                </span>
                <span className="font-mono-tabular text-[11px] font-semibold text-[var(--amber)]">
                  {candidates.filter((c) => c.reviewStatus === 'PENDING_REVIEW' || c.reviewStatus === 'CORRECTION_REQUESTED').length}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setActiveSubView('history')}
                className={`mt-0.5 flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs transition ${
                  activeSubView === 'history'
                    ? 'bg-[var(--accent)]/12 font-semibold text-[var(--accent)]'
                    : 'text-[var(--ink-secondary)] hover:bg-[var(--surface-subtle)]'
                }`}
              >
                <span className="flex items-center gap-2">
                  <Clock className="h-3.5 w-3.5 shrink-0" />
                  <span>Check History &amp; Failures</span>
                </span>
                <span className="font-mono-tabular text-[11px] text-[var(--danger)]">
                  {failedSources.length}
                </span>
              </button>
            </div>
          </nav>
        </aside>

        <div className="lg:col-span-9">
          {activeSubView === 'sources' && (
            <section className="rounded-[var(--radius-card)] border border-[var(--line)] bg-[var(--surface)]/92 p-5 shadow-[var(--shadow-sm)] dark:bg-[#0f131b]/90">
              <div className="border-b border-[var(--line)] pb-3">
                <h3 className="font-display text-lg font-semibold text-[var(--ink)]">
                  {activeCategoryMeta.label}
                </h3>
                <p className="mt-0.5 text-xs text-[var(--muted)]">
                  {activeCategoryMeta.description}
                </p>
              </div>

              {filteredSources.length === 0 ? (
                <p className="py-8 text-center text-xs text-[var(--muted)]">
                  No research sources recorded under this category yet.
                </p>
              ) : (
                <div className="mt-3 space-y-3">
                  {filteredSources.map((src) => {
                    const href = safeHref(src.officialUrl);
                    const canMonitorUrl =
                      Boolean(src.officialUrl) &&
                      /^https:\/\/([a-z0-9-]+\.)*(rcub\.ac\.in|klebcagokak\.com)(\/|$)/i.test(
                        src.officialUrl ?? '',
                      );
                    return (
                      <article
                        key={src.id}
                        className="rounded-xl border border-[var(--line)] bg-[var(--surface-subtle)]/45 p-4 text-xs"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <h4 className="font-semibold text-[var(--ink)]">{src.sourceTitle}</h4>
                              <span
                                className={`inline-flex items-center rounded border px-1.5 py-0.5 text-[10px] font-semibold ${verificationStyle(
                                  src.verificationStatus,
                                )}`}
                              >
                                {src.verificationStatus.replace(/_/g, ' ')}
                              </span>
                              <span className="rounded border border-[var(--line)] bg-[var(--surface)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--ink-secondary)]">
                                {reviewStatusLabel(src.reviewStatus)}
                              </span>
                            </div>

                            <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[var(--muted)]">
                              <span>Course: {src.courseCode}</span>
                              <span>Scope: {src.semesterRange}</span>
                              <span>Scheme: {src.syllabusScheme}</span>
                              <span>Year: {src.academicYear}</span>
                              <span>Retrieved: {src.retrievalDate}</span>
                            </div>

                            {href && (
                              <a
                                href={href}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="mt-1.5 inline-flex items-center gap-1 break-all text-[11px] font-medium text-[var(--accent)] hover:underline"
                              >
                                <span>{href}</span>
                                <ExternalLink className="h-3 w-3 shrink-0" />
                              </a>
                            )}

                            <p className="mt-2 leading-relaxed text-[var(--ink-secondary)]">
                              {src.notes}
                            </p>

                            {src.rejectionReason && (
                              <p className="mt-2 rounded border border-[var(--danger)]/30 bg-[var(--danger-soft)] px-2.5 py-1.5 text-[11px] text-[var(--danger)]">
                                Review note: {src.rejectionReason}
                              </p>
                            )}

                            <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-[var(--muted)]">
                              <span>Last checked: {formatDateTime(src.lastCheckedAt)}</span>
                              <span>Last OK: {formatDateTime(src.lastSuccessAt)}</span>
                              {src.discoveredPdfUrls && src.discoveredPdfUrls.length > 0 && (
                                <span className="font-medium text-[var(--ink)]">
                                  PDFs found: {src.discoveredPdfUrls.length}
                                </span>
                              )}
                            </div>

                            {src.lastError && (
                              <p className="mt-2 rounded border border-[var(--danger)]/30 bg-[var(--danger-soft)] px-2.5 py-1.5 text-[11px] text-[var(--danger)]">
                                Last check failed: {src.lastError}
                              </p>
                            )}
                          </div>

                          <div className="flex shrink-0 flex-col gap-1.5 sm:items-end">
                            {src.reviewStatus !== 'APPROVED' && (
                              <button
                                type="button"
                                onClick={() => void handleApproveSource(src, canMonitorUrl)}
                                className="h-7 rounded-md bg-[var(--teal)] px-2.5 text-[11px] font-semibold text-white"
                              >
                                {canMonitorUrl ? 'Approve & Monitor' : 'Approve Source'}
                              </button>
                            )}

                            {src.reviewStatus === 'APPROVED' && canMonitorUrl && (
                              <button
                                type="button"
                                onClick={() => void handleToggleMonitoring(src)}
                                className={`h-7 rounded-md border px-2.5 text-[11px] font-semibold ${
                                  src.monitoringEnabled
                                    ? 'border-[var(--teal)]/40 bg-[var(--teal-soft)] text-[var(--teal)]'
                                    : 'border-[var(--line)] bg-[var(--surface)] text-[var(--ink-secondary)]'
                                }`}
                              >
                                {src.monitoringEnabled ? 'Monitoring ON' : 'Enable Monitoring'}
                              </button>
                            )}

                            {canMonitorUrl && (
                              <button
                                type="button"
                                disabled={retryingSourceId === src.id}
                                onClick={() => void handleRetrySource(src.id)}
                                className="inline-flex h-7 items-center gap-1 rounded-md border border-[var(--line)] bg-[var(--surface)] px-2.5 text-[11px] font-semibold text-[var(--accent)] hover:bg-[var(--surface-subtle)] disabled:opacity-50"
                              >
                                <RotateCcw className="h-3 w-3" />
                                <span>{retryingSourceId === src.id ? 'Checking…' : 'Check / Retry'}</span>
                              </button>
                            )}

                            {src.reviewStatus !== 'REJECTED' && (
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setReviewModalTarget({
                                      kind: 'source',
                                      id: src.id,
                                      title: src.sourceTitle,
                                      action: 'request_correction',
                                    });
                                    setReviewReason('');
                                  }}
                                  className="h-7 rounded-md border border-[var(--line)] px-2 text-[11px] font-medium text-[var(--amber)] hover:bg-[var(--amber)]/10"
                                >
                                  Needs Fix
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setReviewModalTarget({
                                      kind: 'source',
                                      id: src.id,
                                      title: src.sourceTitle,
                                      action: 'reject',
                                    });
                                    setReviewReason('');
                                  }}
                                  className="h-7 rounded-md border border-[var(--line)] px-2 text-[11px] font-medium text-[var(--danger)] hover:bg-[var(--danger-soft)]"
                                >
                                  Reject
                                </button>
                              </div>
                            )}
                          </div>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </section>
          )}

          {activeSubView === 'changes' && (
            <section className="rounded-[var(--radius-card)] border border-[var(--line)] bg-[var(--surface)]/92 p-5 shadow-[var(--shadow-sm)] dark:bg-[#0f131b]/90">
              <div className="border-b border-[var(--line)] pb-3">
                <h3 className="font-display text-lg font-semibold text-[var(--ink)]">
                  Change Review Queue (Old vs. New Snapshots)
                </h3>
                <p className="mt-0.5 text-xs text-[var(--muted)]">
                  Detected website or PDF link changes stay PENDING_REVIEW. Approving a candidate
                  never auto-overwrites academic records or bypasses ClamAV scanning.
                </p>
              </div>

              {candidates.length === 0 ? (
                <p className="py-8 text-center text-xs text-[var(--muted)]">
                  No change candidates recorded yet. Approved monitored sources will appear here
                  whenever content hashes, ETags, Last-Modified headers, or PDF links change.
                </p>
              ) : (
                <div className="mt-3 space-y-4">
                  {candidates.map((cand) => (
                    <article
                      key={cand.id}
                      className="rounded-xl border border-[var(--line)] bg-[var(--surface-subtle)]/40 p-4 text-xs"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <p className="font-semibold text-[var(--ink)]">
                            {cand.sourceTitle} — Candidate v{cand.versionNumber}
                          </p>
                          <p className="mt-0.5 text-[11px] text-[var(--muted)]">
                            {cand.changeSummary} · Captured {formatDateTime(cand.createdAt)} ·{' '}
                            {reviewStatusLabel(cand.reviewStatus)}
                          </p>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5">
                          {cand.reviewStatus !== 'APPROVED' && (
                            <button
                              type="button"
                              onClick={() => void handleApproveCandidate(cand)}
                              className="h-7 rounded-md bg-[var(--teal)] px-2.5 text-[11px] font-semibold text-white"
                            >
                              Approve
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setReviewModalTarget({
                                kind: 'candidate',
                                id: cand.id,
                                title: `${cand.sourceTitle} v${cand.versionNumber}`,
                                action: 'request_correction',
                              });
                              setReviewReason('');
                            }}
                            className="h-7 rounded-md border border-[var(--line)] px-2 text-[11px] font-medium text-[var(--amber)]"
                          >
                            Request Correction
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setReviewModalTarget({
                                kind: 'candidate',
                                id: cand.id,
                                title: `${cand.sourceTitle} v${cand.versionNumber}`,
                                action: 'reject',
                              });
                              setReviewReason('');
                            }}
                            className="h-7 rounded-md border border-[var(--line)] px-2 text-[11px] font-medium text-[var(--danger)]"
                          >
                            Reject
                          </button>
                        </div>
                      </div>

                      {/* Old vs New Snapshot Comparison */}
                      <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2">
                        <div className="rounded-lg border border-[var(--line)] bg-[var(--surface)] p-3">
                          <p className="text-[11px] font-semibold text-[var(--muted)]">
                            Previous Snapshot
                          </p>
                          <p className="mt-1 font-medium text-[var(--ink)]">
                            {cand.previousSnapshot?.pageTitle ?? 'No prior title'}
                          </p>
                          <p className="font-mono-tabular mt-1 break-all text-[10px] text-[var(--muted)]">
                            Hash: {cand.previousSnapshot?.contentHash?.slice(0, 16) ?? '—'} · ETag:{' '}
                            {cand.previousSnapshot?.etag ?? '—'}
                          </p>
                          <p className="mt-1.5 text-[11px] leading-relaxed text-[var(--ink-secondary)]">
                            {cand.previousSnapshot?.excerpt?.slice(0, 220) ?? 'No excerpt captured.'}
                          </p>
                          <p className="mt-1.5 text-[10px] text-[var(--muted)]">
                            PDFs: {cand.previousSnapshot?.discoveredPdfUrls.length ?? 0}
                          </p>
                        </div>

                        <div className="rounded-lg border border-[var(--accent)]/35 bg-[var(--surface)] p-3">
                          <p className="text-[11px] font-semibold text-[var(--accent)]">
                            New Snapshot
                          </p>
                          <p className="mt-1 font-medium text-[var(--ink)]">
                            {cand.newSnapshot.pageTitle ?? 'No title captured'}
                          </p>
                          <p className="font-mono-tabular mt-1 break-all text-[10px] text-[var(--muted)]">
                            Hash: {cand.newSnapshot.contentHash?.slice(0, 16) ?? '—'} · ETag:{' '}
                            {cand.newSnapshot.etag ?? '—'}
                          </p>
                          <p className="mt-1.5 text-[11px] leading-relaxed text-[var(--ink-secondary)]">
                            {cand.newSnapshot.excerpt?.slice(0, 220) ?? 'No excerpt captured.'}
                          </p>
                          <p className="mt-1.5 text-[10px] text-[var(--muted)]">
                            PDFs: {cand.newSnapshot.discoveredPdfUrls.length}
                          </p>
                        </div>
                      </div>

                      {cand.reviewReason && (
                        <p className="mt-2.5 rounded border border-[var(--danger)]/30 bg-[var(--danger-soft)] px-2.5 py-1.5 text-[11px] text-[var(--danger)]">
                          Review reason: {cand.reviewReason}
                        </p>
                      )}
                    </article>
                  ))}
                </div>
              )}
            </section>
          )}

          {activeSubView === 'history' && (
            <section className="space-y-5">
              {/* Failed Sources Retry List */}
              {failedSources.length > 0 && (
                <div className="rounded-[var(--radius-card)] border border-[var(--danger)]/35 bg-[var(--surface)]/92 p-5 shadow-[var(--shadow-sm)] dark:bg-[#0f131b]/90">
                  <h3 className="font-display text-lg font-semibold text-[var(--danger)]">
                    Failed Official Source Checks ({failedSources.length})
                  </h3>
                  <div className="mt-3 divide-y divide-[var(--line)]">
                    {failedSources.map((src) => (
                      <div
                        key={src.id}
                        className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-xs"
                      >
                        <div className="min-w-0">
                          <p className="font-semibold text-[var(--ink)]">{src.sourceTitle}</p>
                          <p className="mt-0.5 text-[11px] text-[var(--danger)]">{src.lastError}</p>
                        </div>
                        <button
                          type="button"
                          disabled={retryingSourceId === src.id}
                          onClick={() => void handleRetrySource(src.id)}
                          className="inline-flex h-7 items-center gap-1 rounded-md border border-[var(--line)] px-2.5 text-[11px] font-semibold text-[var(--accent)]"
                        >
                          <RotateCcw className="h-3 w-3" />
                          <span>{retryingSourceId === src.id ? 'Retrying…' : 'Retry'}</span>
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Job Run History */}
              <div className="rounded-[var(--radius-card)] border border-[var(--line)] bg-[var(--surface)]/92 p-5 shadow-[var(--shadow-sm)] dark:bg-[#0f131b]/90">
                <h3 className="font-display text-lg font-semibold text-[var(--ink)]">
                  Monitoring Job History
                </h3>
                {jobs.length === 0 ? (
                  <p className="py-6 text-xs text-[var(--muted)]">
                    No monitoring runs recorded yet. Approve an official source with monitoring
                    enabled and click <strong>Run Check Now</strong>.
                  </p>
                ) : (
                  <div className="mt-3 overflow-x-auto">
                    <table className="w-full min-w-[600px] border-collapse text-left text-xs">
                      <thead>
                        <tr className="border-b border-[var(--line)] text-[var(--muted)]">
                          <th className="py-2 pr-3 font-semibold">Started</th>
                          <th className="py-2 pr-3 font-semibold">Trigger</th>
                          <th className="py-2 pr-3 font-semibold">Status</th>
                          <th className="py-2 pr-3 font-semibold">Checked</th>
                          <th className="py-2 pr-3 font-semibold">Changed</th>
                          <th className="py-2 font-semibold">Failed</th>
                        </tr>
                      </thead>
                      <tbody>
                        {jobs.map((job) => (
                          <tr key={job.id} className="border-b border-[var(--line)] last:border-b-0">
                            <td className="font-mono-tabular py-2 pr-3 text-[11px]">
                              {formatDateTime(job.startedAt)}
                            </td>
                            <td className="py-2 pr-3 text-[11px]">{job.triggerType}</td>
                            <td className="py-2 pr-3 font-semibold">
                              <span
                                className={
                                  job.status === 'COMPLETED'
                                    ? 'text-[var(--teal)]'
                                    : job.status === 'FAILED'
                                      ? 'text-[var(--danger)]'
                                      : 'text-[var(--amber)]'
                                }
                              >
                                {job.status}
                              </span>
                            </td>
                            <td className="font-mono-tabular py-2 pr-3">{job.sourcesChecked}</td>
                            <td className="font-mono-tabular py-2 pr-3">{job.changedCount}</td>
                            <td className="font-mono-tabular py-2">{job.failedCount}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </section>
          )}
        </div>
      </div>

      {/* Inline Review Reason Modal */}
      {reviewModalTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Provide review reason"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
        >
          <form
            onSubmit={(e) => void handleSubmitReviewModal(e)}
            className="w-full max-w-md rounded-[var(--radius-card)] border border-[var(--line-strong)] bg-[var(--surface)] p-5 shadow-[var(--shadow-md)] dark:bg-[#0f131b]"
          >
            <h3 className="font-display text-lg font-semibold text-[var(--ink)]">
              {reviewModalTarget.action === 'reject'
                ? 'Reject Entry'
                : 'Request Correction'}
            </h3>
            <p className="mt-1 text-xs text-[var(--muted)]">{reviewModalTarget.title}</p>
            <textarea
              required
              minLength={3}
              maxLength={600}
              rows={3}
              value={reviewReason}
              onChange={(e) => setReviewReason(e.target.value)}
              placeholder="Explain why this entry is rejected or what needs correction..."
              className="cg-input mt-3 w-full p-3 text-xs"
            />
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setReviewModalTarget(null)}
                className="cg-btn cg-btn-ghost h-8 px-3 text-xs"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="cg-btn cg-btn-solid h-8 px-3.5 text-xs font-semibold"
              >
                Submit Decision
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
