import {
  ArrowRight,
  CheckCircle2,
  FileCheck2,
  Globe,
  KeyRound,
  RefreshCw,
  ShieldAlert,
  SlidersHorizontal,
  UserCheck,
  UserPlus,
  Users,
} from 'lucide-react';
import { FormEvent, useCallback, useEffect, useState } from 'react';
import {
  AppView,
  AcademicCourse,
  AuditLog,
  DocumentRecord,
  ModelConfig,
  UsageLimits,
  User,
  UserRole,
} from '../../types/campusgenie';
import { apiClient, ApiError, PublicUser } from '../../utils/apiClient';
import { formatFileSize } from '../../utils/pdfValidation';
import { AdminResearchCenter } from './AdminResearchCenter';
import { AdminSecurityPanel } from './AdminSecurityPanel';
import { StudentRosterPanel } from './StudentRosterPanel';

interface BackendPendingDoc {
  id: string;
  title: string;
  documentType: string;
  submittedBy: string;
  approvalStatus: 'PENDING' | 'APPROVED' | 'REJECTED';
  processingState?: string;
  currentVersionId: string;
  versions: Array<{
    versionId: string;
    versionNumber: number;
    fileName: string;
    fileSizeBytes: number;
    scanStatus: string;
    approvalStatus: string;
  }>;
}

interface BackendAuditLog {
  id: string;
  actorUserId: string;
  actorRole: string;
  action: string;
  targetType: string;
  summary: string;
  createdAt: string;
}

interface AdminDashboardProps {
  authenticatedUser: PublicUser | null;
  previewUserName: string;
  previewUsers: User[];
  previewDocuments: DocumentRecord[];
  previewAuditLogs: AuditLog[];
  previewUsageLimits: UsageLimits;
  previewModelConfig: ModelConfig;
  onUpdatePreviewUserRole: (userId: string, role: UserRole) => void;
  onTogglePreviewUserStatus: (userId: string) => void;
  onUpdatePreviewDocStatus: (
    docId: string,
    status: 'APPROVED' | 'REJECTED',
    reason?: string,
  ) => void;
  onOpenView: (view: AppView) => void;
  onOpenAuth: () => void;
  onNotify: (msg: string) => void;
}

export function AdminDashboard({
  authenticatedUser,
  previewUserName,
  previewUsers,
  previewDocuments,
  previewAuditLogs,
  previewUsageLimits,
  previewModelConfig,
  onUpdatePreviewUserRole,
  onTogglePreviewUserStatus,
  onUpdatePreviewDocStatus,
  onOpenView,
  onOpenAuth,
  onNotify,
}: AdminDashboardProps) {
  const isLiveAdmin = String(authenticatedUser?.role ?? '').toUpperCase() === 'ADMIN';
  const displayName = authenticatedUser ? authenticatedUser.name : previewUserName;

  const [dashboardTab, setDashboardTab] = useState<'overview' | 'research'>('overview');
  const [researchBadgeCount, setResearchBadgeCount] = useState(0);
  const [academicCourses, setAcademicCourses] = useState<AcademicCourse[]>([]);
  const [selectedTeacherId, setSelectedTeacherId] = useState('');
  const [teacherCourseDraft, setTeacherCourseDraft] = useState<string[]>([]);
  const [teacherCoursesLoading, setTeacherCoursesLoading] = useState(false);
  const [teacherCoursesSaving, setTeacherCoursesSaving] = useState(false);
  const [legacyDocuments, setLegacyDocuments] = useState<DocumentRecord[]>([]);
  const [classifyingDocumentId, setClassifyingDocumentId] = useState<string | null>(null);

  const [liveUsers, setLiveUsers] = useState<PublicUser[]>([]);
  const [livePendingDocs, setLivePendingDocs] = useState<BackendPendingDoc[]>([]);
  const [liveAuditLogs, setLiveAuditLogs] = useState<BackendAuditLog[]>([]);
  const [liveLimits, setLiveLimits] = useState<UsageLimits | null>(null);
  const [liveModelConfig, setLiveModelConfig] = useState<ModelConfig | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Teacher / Staff Provisioning Form (live ADMIN -> POST /api/v1/admin/users)
  const [newName, setNewName] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newRole, setNewRole] = useState<UserRole>('TEACHER');
  const [provisioning, setProvisioning] = useState(false);
  const [actionFeedback, setActionFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const loadAdminOverview = useCallback(async () => {
    if (!isLiveAdmin) return;
    setLoading(true);
    setLoadError(null);

    const [usersRes, coursesRes, docsRes, logsRes, limitsRes, modelsRes, allDocsRes] = await Promise.allSettled([
      apiClient.get<{ users: PublicUser[] }>('/admin/users'),
      apiClient.get<{ courses: AcademicCourse[] }>('/academics/courses'),
      apiClient.get<{ documents: BackendPendingDoc[] }>('/admin/documents/pending'),
      apiClient.get<{ logs: BackendAuditLog[] }>('/admin/audit-logs'),
      apiClient.get<{ limits: UsageLimits }>('/admin/usage-limits'),
      apiClient.get<{ config: ModelConfig }>('/admin/model-config'),
      apiClient.get<{ documents: DocumentRecord[] }>('/documents'),
    ]);

    const errors: string[] = [];

    if (usersRes.status === 'fulfilled') {
      setLiveUsers(Array.isArray(usersRes.value?.users) ? usersRes.value.users : []);
    } else {
      errors.push('users');
    }

    if (coursesRes.status === 'fulfilled') {
      setAcademicCourses(Array.isArray(coursesRes.value?.courses) ? coursesRes.value.courses : []);
    } else {
      errors.push('academic courses');
    }

    if (docsRes.status === 'fulfilled') {
      setLivePendingDocs(Array.isArray(docsRes.value?.documents) ? docsRes.value.documents : []);
    } else {
      errors.push('pending documents');
    }

    if (allDocsRes.status === 'fulfilled') {
      setLegacyDocuments((allDocsRes.value?.documents ?? []).filter((doc) => !doc.courseId || doc.courseId === 'UNASSIGNED'));
    } else {
      errors.push('legacy document classification list');
    }

    if (logsRes.status === 'fulfilled') {
      setLiveAuditLogs(Array.isArray(logsRes.value?.logs) ? logsRes.value.logs : []);
    } else {
      errors.push('audit logs');
    }

    if (limitsRes.status === 'fulfilled' && limitsRes.value?.limits) {
      setLiveLimits(limitsRes.value.limits);
    }

    if (modelsRes.status === 'fulfilled' && modelsRes.value?.config) {
      setLiveModelConfig(modelsRes.value.config);
    }

    if (errors.length > 0) {
      setLoadError(`Unable to fetch ${errors.join(', ')} from backend admin API.`);
    }
    setLoading(false);
  }, [isLiveAdmin]);

  useEffect(() => {
    if (!isLiveAdmin) {
      setLiveUsers([]);
      setLivePendingDocs([]);
      setLiveAuditLogs([]);
      setLiveLimits(null);
      setLiveModelConfig(null);
      setLoadError(null);
      return;
    }
    void loadAdminOverview();
  }, [isLiveAdmin, loadAdminOverview]);

  const handleProvisionAccount = async (e: FormEvent) => {
    e.preventDefault();
    if (provisioning) return;
    setActionFeedback(null);

    if (!isLiveAdmin) {
      setActionFeedback({
        ok: false,
        text: 'Account creation requires an authenticated Admin session. In Preview Mode, use the role/status controls below on demo rows.',
      });
      return;
    }

    setProvisioning(true);
    try {
      const created = await apiClient.post<{ user: PublicUser }>('/admin/users', {
        name: newName.trim(),
        email: newEmail.trim().toLowerCase(),
        password: newPassword,
        role: newRole,
      });
      setNewPassword('');
      if (created?.user) {
        setLiveUsers((prev) => [created.user, ...prev]);
        setActionFeedback({
          ok: true,
          text: `Provisioned verified ${created.user.role} account for ${created.user.email}.`,
        });
        onNotify(`Provisioned ${created.user.role} account.`);
        setNewName('');
        setNewEmail('');
      }
    } catch (err) {
      setNewPassword('');
      setActionFeedback({
        ok: false,
        text: err instanceof ApiError ? err.message : 'Failed to provision account.',
      });
    } finally {
      setProvisioning(false);
    }
  };

  const selectedTeacher = liveUsers.find((user) => user.id === selectedTeacherId && user.role === 'TEACHER');

  useEffect(() => {
    if (!selectedTeacherId) {
      setTeacherCourseDraft([]);
      return;
    }
    const teacher = liveUsers.find((user) => user.id === selectedTeacherId && user.role === 'TEACHER');
    setTeacherCourseDraft(teacher?.assignedCourseIds ?? []);
  }, [selectedTeacherId, liveUsers]);

  const handleSaveTeacherCourses = async () => {
    if (!isLiveAdmin || !selectedTeacher || teacherCoursesSaving) return;
    setTeacherCoursesSaving(true);
    setActionFeedback(null);
    try {
      const result = await apiClient.put<{ teacher: PublicUser }>(
        `/academics/teachers/${encodeURIComponent(selectedTeacher.id)}/courses`,
        { courseIds: teacherCourseDraft },
      );
      if (result?.teacher) {
        setLiveUsers((current) => current.map((user) => user.id === result.teacher.id ? result.teacher : user));
        setActionFeedback({ ok: true, text: `Saved ${teacherCourseDraft.length} course assignment(s) for ${result.teacher.name}.` });
        onNotify('Teacher course assignments saved.');
      }
    } catch (err) {
      setActionFeedback({ ok: false, text: err instanceof ApiError ? err.message : 'Unable to save teacher course assignments.' });
    } finally {
      setTeacherCoursesSaving(false);
    }
  };

  const handleClassifyLegacyDocument = async (document: DocumentRecord, courseId: string) => {
    if (!isLiveAdmin || classifyingDocumentId) return;
    setClassifyingDocumentId(document.id);
    setActionFeedback(null);
    try {
      await apiClient.put<{ document: DocumentRecord }>(
        `/documents/${encodeURIComponent(document.id)}/course-scope`,
        { courseId },
      );
      setLegacyDocuments((current) => current.filter((item) => item.id !== document.id));
      setActionFeedback({ ok: true, text: `Classified "${document.title}" as ${courseId === 'ALL' ? 'common college information' : (academicCourses.find((course) => course.id === courseId)?.code ?? 'selected course')}.` });
      onNotify('Legacy document course scope updated.');
    } catch (err) {
      setActionFeedback({ ok: false, text: err instanceof ApiError ? err.message : 'Unable to classify legacy document.' });
    } finally {
      setClassifyingDocumentId(null);
    }
  };

  const handleLiveRoleChange = async (userId: string, role: UserRole) => {
    setActionFeedback(null);
    try {
      const res = await apiClient.patch<{ user: PublicUser }>(
        `/admin/users/${encodeURIComponent(userId)}/role`,
        { role },
      );
      if (res?.user) {
        setLiveUsers((prev) => prev.map((u) => (u.id === userId ? res.user : u)));
        onNotify(`Role updated to ${role}; user sessions invalidated.`);
      }
    } catch (err) {
      setActionFeedback({
        ok: false,
        text: err instanceof ApiError ? err.message : 'Role update failed.',
      });
    }
  };

  const handleLiveStatusToggle = async (user: PublicUser) => {
    setActionFeedback(null);
    const nextStatus = user.accountStatus === 'ACTIVE' ? 'DEACTIVATED' : 'ACTIVE';
    try {
      const res = await apiClient.patch<{ user: PublicUser }>(
        `/admin/users/${encodeURIComponent(user.id)}`,
        { accountStatus: nextStatus },
      );
      if (res?.user) {
        setLiveUsers((prev) => prev.map((u) => (u.id === user.id ? res.user : u)));
        onNotify(`Account marked ${nextStatus}.`);
      }
    } catch (err) {
      setActionFeedback({
        ok: false,
        text: err instanceof ApiError ? err.message : 'Status update failed.',
      });
    }
  };

  const handleLivePasswordReset = async (user: PublicUser) => {
    setActionFeedback(null);
    try {
      const res = await apiClient.post<{ triggered: boolean; emailDeliveryConfigured: boolean }>(
        `/admin/users/${encodeURIComponent(user.id)}/password-reset`,
      );
      setActionFeedback({
        ok: Boolean(res?.triggered),
        text: res?.emailDeliveryConfigured
          ? `Reset token sent to ${user.email}.`
          : `Single-use reset recorded for ${user.email} (email delivery is not configured in this environment).`,
      });
    } catch (err) {
      setActionFeedback({
        ok: false,
        text: err instanceof ApiError ? err.message : 'Reset trigger failed.',
      });
    }
  };

  const handleLiveDocReview = async (docId: string, action: 'approve' | 'reject') => {
    setActionFeedback(null);
    try {
      if (action === 'approve') {
        await apiClient.post(`/admin/documents/${encodeURIComponent(docId)}/approve`);
        setLivePendingDocs((prev) => prev.filter((d) => d.id !== docId));
        onNotify('Document approved and promoted from quarantine.');
      } else {
        await apiClient.post(`/admin/documents/${encodeURIComponent(docId)}/reject`, {
          reason: 'Rejected during Admin Dashboard review.',
        });
        setLivePendingDocs((prev) => prev.filter((d) => d.id !== docId));
        onNotify('Document rejected.');
      }
    } catch (err) {
      setActionFeedback({
        ok: false,
        text:
          err instanceof ApiError
            ? err.message
            : 'Document review failed. Please check the document status and object storage availability.',
      });
    }
  };

  const displayUsers = isLiveAdmin ? liveUsers : previewUsers;
  const students = displayUsers.filter((u) => u.role === 'STUDENT');
  const teachers = displayUsers.filter((u) => u.role === 'TEACHER');

  // Strict privacy: Official college docs only — NEVER private student notes or conversations
  const officialPreviewDocs = previewDocuments.filter((d) => d.collection === 'OFFICIAL');
  const pendingDocsCount = isLiveAdmin
    ? livePendingDocs.length
    : officialPreviewDocs.filter((d) => d.approvalStatus === 'PENDING').length;

  const activeLimits = liveLimits ?? previewUsageLimits;
  const activeModels = liveModelConfig ?? previewModelConfig;

  return (
    <div className="mx-auto w-full max-w-[1200px] flex-1 px-4 py-6 sm:px-8 sm:py-8">
      {/* Governance Header & Mode Indicator */}
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3 border-b border-[var(--line)] pb-4">
        <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--muted)]">
          <span className="font-semibold text-[var(--ink)]">
            {isLiveAdmin ? 'Verified Administrator Session' : 'Preview Mode — Demo Data'}
          </span>
          <span aria-hidden="true">·</span>
          <span>KLE College of BCA, Gokak</span>
          <span aria-hidden="true">·</span>
          <span>
            {isLiveAdmin
              ? 'Connected to /api/v1/admin/* governance endpoints'
              : 'Temporary browser state only; backend RBAC blocks unauthorized actions'}
          </span>
        </div>

        <div className="flex items-center gap-3">
          {isLiveAdmin ? (
            <button
              type="button"
              onClick={() => void loadAdminOverview()}
              disabled={loading}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--accent)] hover:underline disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Sync console</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={onOpenAuth}
              className="text-xs font-semibold text-[var(--accent)] underline-offset-4 hover:underline"
            >
              Sign in as Admin
            </button>
          )}
        </div>
      </div>

      {/* Executive Command Header */}
      <section className="cg-enter mb-5 rounded-[var(--radius-card)] border border-[var(--line-strong)] bg-[var(--surface)]/94 p-6 shadow-[var(--shadow-sm)] backdrop-blur-sm dark:bg-[#0f131b]/92 sm:p-7">
        <div className="flex flex-col justify-between gap-5 lg:flex-row lg:items-center">
          <div className="max-w-[68ch]">
            <p className="text-xs font-medium text-[var(--muted)]">
              Enterprise Governance · Strict Privacy Isolation
            </p>
            <h1 className="font-display mt-1.5 text-[clamp(1.7rem,2.9vw,2.35rem)] font-semibold leading-[1.15] tracking-[-0.025em] text-[var(--ink)] [text-wrap:balance]">
              Administration Overview — {displayName}
            </h1>
            <p className="mt-2 text-[14.5px] leading-relaxed text-[var(--muted)]">
              Oversee student and faculty accounts, approve Teacher role onboarding, review
              quarantined official PDFs, inspect security audit logs, and govern AI quotas.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => document.getElementById('admin-student-roster')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
              className="cg-btn cg-btn-ghost h-10 px-4 text-[13.5px]"
            >
              <Users className="h-4 w-4 shrink-0" />
              <span>Student Roster</span>
            </button>
            <button
              type="button"
              onClick={() => onOpenView('admin')}
              className="cg-btn cg-btn-solid h-10 px-4 text-[13.5px] font-semibold"
            >
              <SlidersHorizontal className="h-4 w-4 shrink-0" />
              <span>Preview Console</span>
            </button>
            <button
              type="button"
              onClick={() => onOpenView('documents')}
              className="cg-btn cg-btn-ghost h-10 px-4 text-[13.5px]"
            >
              <FileCheck2 className="h-4 w-4 shrink-0" />
              <span>Official Docs</span>
            </button>
          </div>
        </div>
      </section>

      {/* Privacy Guarantee Notice */}
      <div className="mb-5 flex items-center gap-2.5 rounded-lg border border-[var(--line)] bg-[var(--surface-subtle)]/90 px-4 py-2.5 text-xs text-[var(--ink-secondary)]">
        <ShieldAlert className="h-4 w-4 shrink-0 text-[var(--amber)]" />
        <span>
          Privacy boundary: Administrators cannot read private student conversations or personal
          revision notes here or via backend endpoints.
        </span>
      </div>

      {/* Admin Dashboard Section Switcher */}
      <div
        role="tablist"
        aria-label="Admin Dashboard sections"
        className="mb-6 flex flex-wrap items-center gap-2 border-b border-[var(--line)] pb-3"
      >
        <button
          type="button"
          role="tab"
          aria-selected={dashboardTab === 'overview'}
          onClick={() => setDashboardTab('overview')}
          className={`inline-flex h-9 items-center gap-2 rounded-lg px-3.5 text-xs font-semibold transition ${
            dashboardTab === 'overview'
              ? 'bg-[var(--accent)] text-white shadow-[var(--shadow-sm)]'
              : 'border border-[var(--line)] bg-[var(--surface)]/80 text-[var(--ink-secondary)] hover:bg-[var(--surface-subtle)]'
          }`}
        >
          <SlidersHorizontal className="h-3.5 w-3.5" />
          <span>Governance Overview</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={dashboardTab === 'research'}
          onClick={() => setDashboardTab('research')}
          className={`inline-flex h-9 items-center gap-2 rounded-lg px-3.5 text-xs font-semibold transition ${
            dashboardTab === 'research'
              ? 'bg-[var(--accent)] text-white shadow-[var(--shadow-sm)]'
              : 'border border-[var(--line)] bg-[var(--surface)]/80 text-[var(--ink-secondary)] hover:bg-[var(--surface-subtle)]'
          }`}
        >
          <Globe className="h-3.5 w-3.5" />
          <span>Research Center</span>
          {researchBadgeCount > 0 && (
            <span className="font-mono-tabular rounded bg-[var(--amber)]/20 px-1.5 py-0.5 text-[10px] font-bold text-[var(--amber)]">
              {researchBadgeCount}
            </span>
          )}
        </button>
      </div>

      {dashboardTab === 'research' ? (
        <AdminResearchCenter
          isLiveAdmin={isLiveAdmin}
          onNotify={onNotify}
          onOpenAuth={onOpenAuth}
          onSummaryChange={setResearchBadgeCount}
        />
      ) : (
        <>

      {loadError && (
        <div className="mb-5 rounded-lg border border-[var(--danger)]/30 bg-[var(--danger-soft)] px-4 py-2.5 text-xs text-[var(--danger)]">
          {loadError}
        </div>
      )}

      {actionFeedback && (
        <div
          role="status"
          className={`mb-5 flex items-center gap-2 rounded-lg border px-4 py-2.5 text-xs ${
            actionFeedback.ok
              ? 'border-[var(--line)] bg-[var(--teal-soft)] text-[var(--teal)]'
              : 'border-[var(--line)] bg-[var(--danger-soft)] text-[var(--danger)]'
          }`}
        >
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{actionFeedback.text}</span>
        </div>
      )}

      {/* System Overview Metrics */}
      <section
        aria-label="System governance overview"
        className="mb-6 grid grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-4"
      >
        <div className="rounded-[var(--radius-card)] border border-[var(--line)] bg-[var(--surface)]/92 p-4.5 shadow-[var(--shadow-sm)] dark:bg-[#0f131b]/90">
          <div className="flex items-center justify-between text-xs font-medium text-[var(--muted)]">
            <span>Student Accounts</span>
            <Users className="h-4 w-4 text-[var(--accent)]" />
          </div>
          <p className="font-mono-tabular mt-2 text-2xl font-semibold text-[var(--ink)]">
            {students.length}
          </p>
          <p className="mt-1 text-xs text-[var(--muted)]">
            {students.filter((s) => s.accountStatus === 'ACTIVE').length} active
          </p>
        </div>

        <div className="rounded-[var(--radius-card)] border border-[var(--line)] bg-[var(--surface)]/92 p-4.5 shadow-[var(--shadow-sm)] dark:bg-[#0f131b]/90">
          <div className="flex items-center justify-between text-xs font-medium text-[var(--muted)]">
            <span>Teacher Accounts</span>
            <UserCheck className="h-4 w-4 text-[var(--teal)]" />
          </div>
          <p className="font-mono-tabular mt-2 text-2xl font-semibold text-[var(--ink)]">
            {teachers.length}
          </p>
          <p className="mt-1 text-xs text-[var(--muted)]">
            Admin-approved faculty contributors
          </p>
        </div>

        <div className="rounded-[var(--radius-card)] border border-[var(--line)] bg-[var(--surface)]/92 p-4.5 shadow-[var(--shadow-sm)] dark:bg-[#0f131b]/90">
          <div className="flex items-center justify-between text-xs font-medium text-[var(--muted)]">
            <span>Pending Official PDFs</span>
            <FileCheck2 className="h-4 w-4 text-[var(--amber)]" />
          </div>
          <p className="font-mono-tabular mt-2 text-2xl font-semibold text-[var(--amber)]">
            {pendingDocsCount}
          </p>
          <p className="mt-1 text-xs text-[var(--muted)]">
            Awaiting Admin review and approval
          </p>
        </div>

        <div className="rounded-[var(--radius-card)] border border-[var(--line)] bg-[var(--surface)]/92 p-4.5 shadow-[var(--shadow-sm)] dark:bg-[#0f131b]/90">
          <div className="flex items-center justify-between text-xs font-medium text-[var(--muted)]">
            <span>Audit Trail Entries</span>
            <ShieldAlert className="h-4 w-4 text-[var(--ink-secondary)]" />
          </div>
          <p className="font-mono-tabular mt-2 text-2xl font-semibold text-[var(--ink)]">
            {isLiveAdmin ? liveAuditLogs.length : previewAuditLogs.length}
          </p>
          <p className="mt-1 text-xs text-[var(--muted)]">
            {isLiveAdmin ? 'Live system governance events' : 'Preview session events'}
          </p>
        </div>
      </section>

      {/* Main Split: Left 7 cols (User/Teacher Management + Official Doc Approvals) | Right 5 cols (Teacher Approval/Provisioning + Config + Audit) */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <div className="space-y-5 lg:col-span-7">
          {/* Student & Teacher Directory Management */}
          <section className="rounded-[var(--radius-card)] border border-[var(--line)] bg-[var(--surface)]/92 p-5 shadow-[var(--shadow-sm)] dark:bg-[#0f131b]/90">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--line)] pb-3.5">
              <div>
                <h2 className="font-display text-xl font-semibold text-[var(--ink)]">
                  Student &amp; Teacher Management
                </h2>
                <p className="mt-0.5 text-xs text-[var(--muted)]">
                  {isLiveAdmin
                    ? 'Live accounts from GET /api/v1/admin/users'
                    : 'Demo accounts (actions update local preview only)'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => onOpenView('admin')}
                className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--accent)] underline-offset-4 hover:underline"
              >
                <span>Manage all</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="mt-3 overflow-x-auto">
              <table className="w-full min-w-[560px] border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-[var(--line)] text-[var(--muted)]">
                    <th className="py-2 pr-3 font-semibold">User</th>
                    <th className="py-2 pr-3 font-semibold">Role</th>
                    <th className="py-2 pr-3 font-semibold">Status</th>
                    <th className="py-2 text-right font-semibold">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {displayUsers.slice(0, 6).map((u) => (
                    <tr key={u.id} className="border-b border-[var(--line)] last:border-b-0">
                      <td className="py-2.5 pr-3">
                        <p className="font-semibold text-[var(--ink)]">{u.name}</p>
                        <p className="font-mono-tabular text-[11px] text-[var(--muted)]">
                          {u.email}
                        </p>
                      </td>
                      <td className="py-2.5 pr-3">
                        <select
                          aria-label={`Role for ${u.name}`}
                          value={u.role}
                          onChange={(e) => {
                            const nextRole = e.target.value as UserRole;
                            if (isLiveAdmin) {
                              void handleLiveRoleChange(u.id, nextRole);
                            } else {
                              onUpdatePreviewUserRole(u.id, nextRole);
                            }
                          }}
                          className="cg-input h-7 px-2 text-xs font-medium"
                        >
                          <option value="STUDENT">Student</option>
                          <option value="TEACHER">Teacher</option>
                          <option value="ADMIN">Admin</option>
                        </select>
                      </td>
                      <td className="py-2.5 pr-3 font-semibold">
                        <span
                          className={
                            u.accountStatus === 'ACTIVE'
                              ? 'text-[var(--teal)]'
                              : 'text-[var(--danger)]'
                          }
                        >
                          {u.accountStatus}
                        </span>
                      </td>
                      <td className="py-2.5 text-right">
                        <div className="inline-flex items-center gap-2.5">
                          <button
                            type="button"
                            onClick={() => {
                              if (isLiveAdmin) {
                                void handleLiveStatusToggle(u as PublicUser);
                              } else {
                                onTogglePreviewUserStatus(u.id);
                              }
                            }}
                            className="font-semibold text-[var(--accent)] hover:underline"
                          >
                            {u.accountStatus === 'ACTIVE' ? 'Deactivate' : 'Activate'}
                          </button>
                          {isLiveAdmin && (
                            <button
                              type="button"
                              onClick={() => void handleLivePasswordReset(u as PublicUser)}
                              title="Trigger single-use password reset"
                              className="inline-flex items-center gap-1 font-medium text-[var(--muted)] hover:text-[var(--ink)]"
                            >
                              <KeyRound className="h-3 w-3" />
                              <span>Reset</span>
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* Official College Document Approval Queue */}
          <section className="rounded-[var(--radius-card)] border border-[var(--line)] bg-[var(--surface)]/92 p-5 shadow-[var(--shadow-sm)] dark:bg-[#0f131b]/90">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--line)] pb-3.5">
              <div>
                <h2 className="font-display text-xl font-semibold text-[var(--ink)]">
                  College Document Approval Queue
                </h2>
                <p className="mt-0.5 text-xs text-[var(--muted)]">
                  Official documents only · Clean ClamAV scan required before promotion
                </p>
              </div>
              <button
                type="button"
                onClick={() => onOpenView('documents')}
                className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--accent)] underline-offset-4 hover:underline"
              >
                <span>Inspect queue</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>

            {isLiveAdmin ? (
              livePendingDocs.length === 0 ? (
                <p className="py-5 text-xs text-[var(--muted)]">
                  No pending official document approvals in the backend queue.
                </p>
              ) : (
                <div className="mt-2 divide-y divide-[var(--line)]">
                  {livePendingDocs.map((doc) => {
                    const latest =
                      doc.versions.find((v) => v.versionId === doc.currentVersionId) ??
                      doc.versions[0];
                    return (
                      <div
                        key={doc.id}
                        className="flex flex-wrap items-center justify-between gap-3 py-3 text-xs"
                      >
                        <div className="min-w-0">
                          <p className="font-semibold text-[var(--ink)]">{doc.title}</p>
                          <p className="font-mono-tabular mt-0.5 text-[11px] text-[var(--muted)]">
                            {doc.documentType} · Scan: {latest?.scanStatus ?? 'PENDING_SCAN'} ·{' '}
                            {latest ? formatFileSize(latest.fileSizeBytes) : ''}
                          </p>
                          {latest?.scanStatus === 'SCAN_FAILED' && (
                            <p className="mt-2 max-w-xl rounded-lg bg-amber-500/10 p-2 text-[11px] leading-relaxed text-amber-700">
                              Security scan failed. PDF approval stays blocked until ClamAV is configured, reachable, and returns a verified CLEAN result. After fixing the scanner, use Retry scan &amp; approve.
                            </p>
                          )}
                          {(latest?.scanStatus === 'INFECTED' || latest?.scanStatus === 'BLOCKED') && (
                            <p className="mt-2 rounded-lg bg-red-500/10 p-2 text-[11px] text-red-700">
                              This PDF is blocked and cannot be approved.
                            </p>
                          )}
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={latest?.scanStatus === 'INFECTED' || latest?.scanStatus === 'BLOCKED'}
                            onClick={() => void handleLiveDocReview(doc.id, 'approve')}
                            className="h-7 rounded-md bg-[var(--teal)] px-2.5 font-semibold text-white disabled:cursor-not-allowed disabled:opacity-40"
                          >
                            {latest?.scanStatus === 'SCAN_FAILED' ? 'Retry scan & approve' : 'Approve'}
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleLiveDocReview(doc.id, 'reject')}
                            className="h-7 rounded-md border border-[var(--line)] px-2.5 font-semibold text-[var(--danger)] hover:bg-[var(--danger-soft)]"
                          >
                            Reject
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )
            ) : (
              <div className="mt-2 divide-y divide-[var(--line)]">
                {officialPreviewDocs.map((doc) => {
                  const latest = doc.versions[0];
                  return (
                    <div
                      key={doc.id}
                      className="flex flex-wrap items-center justify-between gap-3 py-3 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="font-semibold text-[var(--ink)]">{doc.title}</p>
                        <p className="font-mono-tabular mt-0.5 text-[11px] text-[var(--muted)]">
                          {doc.documentType} · {doc.approvalStatus} · Scan:{' '}
                          {latest?.scanStatus ?? 'NOT_SCANNED_PREVIEW'}
                        </p>
                      </div>
                      {doc.approvalStatus === 'PENDING' && (
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => onUpdatePreviewDocStatus(doc.id, 'APPROVED')}
                            className="h-7 rounded-md bg-[var(--teal)] px-2.5 font-semibold text-white"
                          >
                            Approve (preview)
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              onUpdatePreviewDocStatus(
                                doc.id,
                                'REJECTED',
                                'Rejected in Admin preview.',
                              )
                            }
                            className="h-7 rounded-md border border-[var(--line)] px-2.5 font-semibold text-[var(--danger)]"
                          >
                            Reject
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>

        {/* Right 5 Columns */}
        <div className="space-y-5 lg:col-span-5">
          {/* Teacher Approval & Account Provisioning Interface */}
          <section className="rounded-[var(--radius-card)] border border-[var(--line)] bg-[var(--surface)]/92 p-5 shadow-[var(--shadow-sm)] dark:bg-[#0f131b]/90">
            <div className="flex items-center gap-2 border-b border-[var(--line)] pb-3">
              <UserPlus className="h-4 w-4 text-[var(--accent)]" />
              <h2 className="font-display text-lg font-semibold text-[var(--ink)]">
                Teacher Approval &amp; Provisioning
              </h2>
            </div>
            <p className="mt-2.5 text-xs leading-relaxed text-[var(--muted)]">
              Public sign-up is locked to Student accounts. Provision verified faculty or promote
              existing users to Teacher from here.
            </p>

            <form onSubmit={(e) => void handleProvisionAccount(e)} className="mt-3.5 space-y-2.5 text-xs">
              <input
                type="text"
                required
                minLength={2}
                maxLength={80}
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="Faculty or staff full name"
                className="cg-input h-9 w-full px-3"
              />
              <input
                type="email"
                required
                maxLength={160}
                value={newEmail}
                onChange={(e) => setNewEmail(e.target.value)}
                placeholder="faculty@klebcagokak.edu.in"
                className="cg-input h-9 w-full px-3"
              />
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="password"
                  required
                  minLength={8}
                  maxLength={128}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="Initial password (8+ chars)"
                  className="cg-input h-9 px-3"
                />
                <select
                  value={newRole}
                  onChange={(e) => setNewRole(e.target.value as UserRole)}
                  className="cg-input h-9 px-2.5"
                >
                  <option value="TEACHER">Teacher</option>
                  <option value="STUDENT">Student</option>
                </select>
              </div>
              <p className="text-[11px] text-[var(--muted)]">
                To add another Administrator, use the invite-only flow below so they receive a
                unique one-time 10-digit passcode.
              </p>
              <button
                type="submit"
                disabled={provisioning}
                className="cg-btn cg-btn-solid h-9 w-full text-xs font-semibold disabled:opacity-50"
              >
                {isLiveAdmin ? `Create ${newRole} Account` : 'Provisioning Requires Live Admin'}
              </button>
            </form>
          </section>

          {/* Admin-managed teacher course assignments */}
          <section className="rounded-[var(--radius-card)] border border-[var(--line)] bg-[var(--surface)]/92 p-5 shadow-[var(--shadow-sm)] dark:bg-[#0f131b]/90">
            <div className="flex items-center gap-2 border-b border-[var(--line)] pb-3">
              <Users className="h-4 w-4 text-[var(--accent)]" />
              <h2 className="font-display text-lg font-semibold text-[var(--ink)]">Teacher Course Management</h2>
            </div>
            <p className="mt-2.5 text-xs leading-relaxed text-[var(--muted)]">Select a teacher and choose the Academic Hub courses they are allowed to manage. These assignments also limit their college-document access.</p>
            {!isLiveAdmin ? (
              <p className="mt-3 rounded-lg bg-[var(--surface-subtle)] p-3 text-xs text-[var(--muted)]">Sign in with an Admin account to manage teacher course assignments.</p>
            ) : (
              <div className="mt-3 space-y-3">
                <label className="block text-xs font-semibold text-[var(--ink-secondary)]" htmlFor="teacher-course-account">Teacher account</label>
                <select id="teacher-course-account" value={selectedTeacherId} onChange={(event) => setSelectedTeacherId(event.target.value)} className="cg-input h-10 w-full px-3 text-xs">
                  <option value="">Choose a teacher</option>
                  {liveUsers.filter((user) => user.role === 'TEACHER').map((teacher) => <option key={teacher.id} value={teacher.id}>{teacher.name} — {teacher.email}</option>)}
                </select>
                {selectedTeacher ? (
                  <>
                    <div className="space-y-2">
                      {academicCourses.filter((course) => course.status === 'ACTIVE').map((course) => (
                        <label key={course.id} className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-[var(--line)] px-3 py-2.5 text-xs">
                          <input type="checkbox" checked={teacherCourseDraft.includes(course.id)} onChange={(event) => setTeacherCourseDraft((current) => event.target.checked ? [...current, course.id] : current.filter((id) => id !== course.id))} className="mt-0.5 accent-[var(--accent)]" />
                          <span><span className="font-semibold text-[var(--ink)]">{course.code}</span><span className="ml-1.5 text-[var(--muted)]">{course.name}</span></span>
                        </label>
                      ))}
                      {academicCourses.filter((course) => course.status === 'ACTIVE').length === 0 && <p className="text-xs text-[var(--muted)]">No active Academic Hub courses found. Add or activate courses first.</p>}
                    </div>
                    <p className="text-[11px] text-[var(--muted)]">Selected: {teacherCourseDraft.length} course(s). Changes take effect after saving.</p>
                    <button type="button" onClick={() => void handleSaveTeacherCourses()} disabled={teacherCoursesSaving || academicCourses.filter((course) => course.status === 'ACTIVE').length === 0} className="cg-btn cg-btn-solid h-9 w-full text-xs font-semibold disabled:opacity-50">{teacherCoursesSaving ? 'Saving assignments…' : 'Save Teacher Courses'}</button>
                  </>
                ) : <p className="rounded-lg bg-[var(--surface-subtle)] p-3 text-xs text-[var(--muted)]">Choose a teacher to view and update their course assignments.</p>}
              </div>
            )}
          </section>

          {/* Legacy document course classification */}
          <section className="rounded-[var(--radius-card)] border border-[var(--line)] bg-[var(--surface)]/92 p-5 shadow-[var(--shadow-sm)] dark:bg-[#0f131b]/90">
            <div className="flex items-center gap-2 border-b border-[var(--line)] pb-3">
              <FileCheck2 className="h-4 w-4 text-[var(--accent)]" />
              <h2 className="font-display text-lg font-semibold text-[var(--ink)]">Legacy Document Classification</h2>
            </div>
            <p className="mt-2.5 text-xs leading-relaxed text-[var(--muted)]">Older documents without a course assignment stay hidden from student answers until an Admin classifies them.</p>
            {!isLiveAdmin ? (
              <p className="mt-3 rounded-lg bg-[var(--surface-subtle)] p-3 text-xs text-[var(--muted)]">Admin access is required.</p>
            ) : legacyDocuments.length === 0 ? (
              <p className="mt-3 rounded-lg bg-[var(--surface-subtle)] p-3 text-xs text-[var(--muted)]">No unclassified legacy documents found.</p>
            ) : (
              <div className="mt-3 space-y-3">
                {legacyDocuments.map((document) => (
                  <div key={document.id} className="rounded-lg border border-[var(--line)] p-3">
                    <p className="text-sm font-semibold text-[var(--ink)]">{document.title}</p>
                    <p className="mt-1 text-[11px] text-[var(--muted)]">{document.documentType} · {document.approvalStatus} · {document.sourceType ?? 'Document'}</p>
                    <div className="mt-2 flex flex-wrap gap-2">
                      {academicCourses.filter((course) => course.status === 'ACTIVE').map((course) => (
                        <button key={course.id} type="button" disabled={classifyingDocumentId !== null} onClick={() => void handleClassifyLegacyDocument(document, course.id)} className="cg-btn cg-btn-ghost h-8 px-3 text-xs disabled:opacity-50">{classifyingDocumentId === document.id ? 'Saving…' : course.code}</button>
                      ))}
                      <button type="button" disabled={classifyingDocumentId !== null} onClick={() => void handleClassifyLegacyDocument(document, 'ALL')} className="cg-btn cg-btn-solid h-8 px-3 text-xs disabled:opacity-50">ALL / Common</button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          <AdminSecurityPanel
            isLiveAdmin={isLiveAdmin}
            liveAdmins={liveUsers.filter((u) => u.role === 'ADMIN')}
            onRefresh={() => void loadAdminOverview()}
            onNotify={onNotify}
          />

          {/* System Configuration Summary */}
          <section className="rounded-[var(--radius-card)] border border-[var(--line)] bg-[var(--surface)]/92 p-5 shadow-[var(--shadow-sm)] dark:bg-[#0f131b]/90">
            <div className="flex items-center justify-between border-b border-[var(--line)] pb-3">
              <h2 className="font-display text-lg font-semibold text-[var(--ink)]">
                System Configuration
              </h2>
              <button
                type="button"
                onClick={() => onOpenView('admin')}
                className="text-xs font-semibold text-[var(--accent)] underline-offset-4 hover:underline"
              >
                Configure
              </button>
            </div>
            <dl className="mt-3 space-y-2 text-xs">
              <div className="flex justify-between gap-2">
                <dt className="text-[var(--muted)]">Daily chat / planner / notes quota</dt>
                <dd className="font-mono-tabular font-semibold text-[var(--ink)]">
                  {activeLimits.chatDailyLimit} / {activeLimits.plannerDailyLimit} /{' '}
                  {activeLimits.notesAiDailyLimit}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-[var(--muted)]">Reset timezone</dt>
                <dd className="font-mono-tabular text-[var(--ink-secondary)]">
                  {activeLimits.resetTimezone}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-[var(--muted)]">Generation allow-list</dt>
                <dd className="font-mono-tabular truncate text-[var(--ink-secondary)]">
                  {activeModels.chatModel}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-[var(--muted)]">Embedding model</dt>
                <dd className="font-mono-tabular truncate text-[var(--ink-secondary)]">
                  {activeModels.embeddingModel}
                </dd>
              </div>
            </dl>
          </section>

          {/* Audit Logs Feed */}
          <section className="rounded-[var(--radius-card)] border border-[var(--line)] bg-[var(--surface)]/92 p-5 shadow-[var(--shadow-sm)] dark:bg-[#0f131b]/90">
            <div className="flex items-center justify-between border-b border-[var(--line)] pb-3">
              <h2 className="font-display text-lg font-semibold text-[var(--ink)]">
                Recent Audit Logs
              </h2>
              <button
                type="button"
                onClick={() => onOpenView('admin')}
                className="text-xs font-semibold text-[var(--accent)] underline-offset-4 hover:underline"
              >
                Full log
              </button>
            </div>
            <div className="mt-2 divide-y divide-[var(--line)]">
              {(isLiveAdmin ? liveAuditLogs.slice(0, 4) : previewAuditLogs.slice(0, 4)).map(
                (log) => (
                  <div key={log.id} className="py-2.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono-tabular font-semibold text-[var(--ink)]">
                        {log.action}
                      </span>
                      <span className="font-mono-tabular text-[11px] text-[var(--muted)]">
                        {log.actorRole}
                      </span>
                    </div>
                    <p className="mt-0.5 text-[var(--muted)]">{log.summary}</p>
                  </div>
                ),
              )}
              {isLiveAdmin && liveAuditLogs.length === 0 && (
                <p className="py-3 text-xs text-[var(--muted)]">No audit events recorded yet.</p>
              )}
            </div>
          </section>
        </div>
      </div>

      {/* Full-width roster workspace uses the space below the governance columns. */}
      <div className="mt-5 w-full">
        <StudentRosterPanel courses={academicCourses} enabled={isLiveAdmin} />
      </div>
        </>
      )}
    </div>
  );
}
