import { ShieldAlert } from 'lucide-react';
import { useState } from 'react';
import { ALLOW_LISTED_MODELS } from '../../data/previewData';
import {
  AuditLog,
  DocumentRecord,
  ModelConfig,
  UsageLimits,
  User,
  UserRole,
} from '../../types/campusgenie';
import { formatFileSize } from '../../utils/pdfValidation';

interface AdminConsoleViewProps {
  users: User[];
  documents: DocumentRecord[];
  auditLogs: AuditLog[];
  usageLimits: UsageLimits;
  modelConfig: ModelConfig;
  onUpdateUserRole: (userId: string, role: UserRole) => void;
  onToggleUserStatus: (userId: string) => void;
  onUpdateDocumentStatus: (docId: string, status: 'APPROVED' | 'REJECTED', reason?: string) => void;
  onUpdateUsageLimits: (limits: UsageLimits) => void;
  onUpdateModelConfig: (config: ModelConfig) => void;
  onClearLogs: () => void;
}

type AdminTab = 'users' | 'documents' | 'limits' | 'models' | 'logs';

export function AdminConsoleView({
  users,
  documents,
  auditLogs,
  usageLimits,
  modelConfig,
  onUpdateUserRole,
  onToggleUserStatus,
  onUpdateDocumentStatus,
  onUpdateUsageLimits,
  onUpdateModelConfig,
  onClearLogs,
}: AdminConsoleViewProps) {
  const [tab, setTab] = useState<AdminTab>('users');
  const [limitsDraft, setLimitsDraft] = useState<UsageLimits>(usageLimits);
  const [modelDraft, setModelDraft] = useState<ModelConfig>(modelConfig);
  const [logFilter, setLogFilter] = useState('');

  // Strict privacy guard: Official documents only — NEVER student notes or private chats.
  const officialDocs = documents.filter((d) => d.collection === 'OFFICIAL');
  const filteredLogs = auditLogs.filter((l) => {
    const q = logFilter.trim().toLowerCase();
    return (
      !q ||
      l.action.toLowerCase().includes(q) ||
      l.summary.toLowerCase().includes(q) ||
      l.actorRole.toLowerCase().includes(q)
    );
  });

  return (
    <div className="mx-auto w-full max-w-[1100px] flex-1 px-4 py-7 sm:px-8 sm:py-9">
      <div className="mb-5 border-b border-[var(--line)] pb-5">
        <p className="mb-1 text-xs font-medium text-[var(--muted)]">
          Administration · Local preview only
        </p>
        <h1 className="font-display text-[clamp(1.75rem,2.8vw,2.3rem)] font-semibold leading-tight tracking-[-0.02em]">
          Admin Console
        </h1>
        <p className="mt-1 max-w-[65ch] text-sm text-[var(--muted)]">
          Manage preview accounts, official document approvals, AI usage limits, allow-listed models, and security audit logs. Private student chats and notes are never accessible here.
        </p>
      </div>

      <div className="mb-5 flex items-center gap-2.5 rounded-lg border border-[var(--line)] bg-[var(--surface-subtle)] px-4 py-2.5 text-xs text-[var(--ink-secondary)]">
        <ShieldAlert className="h-4 w-4 shrink-0 text-[var(--amber)]" />
        <span>
          Preview notice: All controls below operate on temporary browser data only. Real authorization is enforced exclusively by the future Express backend.
        </span>
      </div>

      {/* Tabs */}
      <div
        role="tablist"
        aria-label="Admin console sections"
        className="mb-5 inline-flex flex-wrap gap-1 rounded-lg border border-[var(--line)] bg-[var(--surface-subtle)] p-1 text-xs font-medium"
      >
        {(
          [
            { id: 'users', label: 'Users & roles' },
            { id: 'documents', label: 'Official documents' },
            { id: 'limits', label: 'Usage limits' },
            { id: 'models', label: 'Model config' },
            { id: 'logs', label: 'Audit logs' },
          ] as const
        ).map((item) => (
          <button
            key={item.id}
            role="tab"
            aria-selected={tab === item.id}
            type="button"
            onClick={() => setTab(item.id)}
            className={`h-8 whitespace-nowrap rounded-md px-3 transition-colors ${
              tab === item.id
                ? 'bg-[var(--surface)] text-[var(--ink)] shadow-sm'
                : 'text-[var(--muted)] hover:text-[var(--ink)]'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {/* TAB: USERS */}
      {tab === 'users' && (
        <div className="overflow-x-auto rounded-xl border border-[var(--line)] bg-[var(--surface)]">
          <table className="w-full min-w-[680px] border-collapse text-left text-[13px]">
            <thead>
              <tr className="border-b border-[var(--line)] bg-[var(--surface-subtle)] text-[var(--ink-secondary)]">
                <th className="px-4 py-3 font-semibold">Account</th>
                <th className="px-4 py-3 font-semibold">Email (placeholder)</th>
                <th className="px-4 py-3 font-semibold">Role</th>
                <th className="px-4 py-3 font-semibold">Status</th>
                <th className="px-4 py-3 font-semibold">Action</th>
              </tr>
            </thead>
            <tbody>
              {users.map((user) => (
                <tr key={user.id} className="border-b border-[var(--line)] last:border-b-0">
                  <td className="px-4 py-3 font-medium">{user.name}</td>
                  <td className="px-4 py-3 text-[var(--muted)]">{user.email}</td>
                  <td className="px-4 py-3">
                    <select
                      aria-label={`Change role for ${user.name}`}
                      value={user.role}
                      onChange={(e) => onUpdateUserRole(user.id, e.target.value as UserRole)}
                      className="h-8 rounded-md border border-[var(--line-strong)] bg-[var(--bg)] px-2 text-xs font-medium"
                    >
                      <option value="STUDENT">Student</option>
                      <option value="TEACHER">Teacher</option>
                      <option value="ADMIN">Admin</option>
                    </select>
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={`text-xs font-semibold ${
                        user.accountStatus === 'ACTIVE'
                          ? 'text-[var(--teal)]'
                          : 'text-[var(--danger)]'
                      }`}
                    >
                      {user.accountStatus}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    <button
                      type="button"
                      onClick={() => onToggleUserStatus(user.id)}
                      className="text-xs font-semibold text-[var(--accent)] hover:underline"
                    >
                      {user.accountStatus === 'ACTIVE' ? 'Deactivate' : 'Activate'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* TAB: DOCUMENTS */}
      {tab === 'documents' && (
        <div className="space-y-4">
          {officialDocs.length === 0 ? (
            <p className="rounded-xl border border-[var(--line)] bg-[var(--surface)] p-6 text-sm text-[var(--muted)]">
              No official document submissions in preview queue.
            </p>
          ) : (
            officialDocs.map((doc) => (
              <div
                key={doc.id}
                className="rounded-xl border border-[var(--line)] bg-[var(--surface)] p-5"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h3 className="text-[15px] font-semibold text-[var(--ink)]">{doc.title}</h3>
                    <p className="mt-0.5 text-xs text-[var(--muted)]">
                      {doc.documentType} · Submitted by {doc.submittedBy} · Status:{' '}
                      <strong
                        className={
                          doc.approvalStatus === 'APPROVED'
                            ? 'text-[var(--teal)]'
                            : doc.approvalStatus === 'REJECTED'
                              ? 'text-[var(--danger)]'
                              : 'text-[var(--amber)]'
                        }
                      >
                        {doc.approvalStatus}
                      </strong>
                    </p>
                  </div>
                  {doc.approvalStatus === 'PENDING' && (
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => onUpdateDocumentStatus(doc.id, 'APPROVED')}
                        className="h-8 rounded-lg bg-[var(--teal)] px-3 text-xs font-semibold text-white"
                      >
                        Approve (preview)
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateDocumentStatus(doc.id, 'REJECTED', 'Rejected during preview review.')
                        }
                        className="h-8 rounded-lg border border-[var(--line)] px-3 text-xs font-semibold text-[var(--danger)] hover:bg-[var(--danger-soft)]"
                      >
                        Reject
                      </button>
                    </div>
                  )}
                </div>

                <div className="mt-3 space-y-1.5 border-t border-[var(--line)] pt-3 text-xs text-[var(--muted)]">
                  <p className="font-semibold text-[var(--ink-secondary)]">Version history</p>
                  {doc.versions.map((v) => (
                    <p key={v.versionId} className="font-mono-tabular">
                      v{v.versionNumber} · {v.fileName} · {formatFileSize(v.fileSizeBytes)} · Scan: {v.scanStatus} · {v.approvalStatus}
                    </p>
                  ))}
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* TAB: USAGE LIMITS */}
      {tab === 'limits' && (
        <div className="max-w-lg rounded-xl border border-[var(--line)] bg-[var(--surface)] p-5">
          <h2 className="mb-3 text-sm font-semibold">Daily AI usage limits (preview config)</h2>
          <div className="space-y-3 text-sm">
            <div>
              <label htmlFor="lim-chat" className="mb-1 block text-xs font-semibold text-[var(--ink-secondary)]">
                Chat requests / day
              </label>
              <input
                id="lim-chat"
                type="number"
                min={1}
                max={500}
                value={limitsDraft.chatDailyLimit}
                onChange={(e) =>
                  setLimitsDraft({ ...limitsDraft, chatDailyLimit: Number(e.target.value) || 1 })
                }
                className="font-mono-tabular h-9 w-full rounded-lg border border-[var(--line-strong)] bg-[var(--bg)] px-3"
              />
            </div>
            <div>
              <label htmlFor="lim-plan" className="mb-1 block text-xs font-semibold text-[var(--ink-secondary)]">
                Study plans / day
              </label>
              <input
                id="lim-plan"
                type="number"
                min={1}
                max={50}
                value={limitsDraft.plannerDailyLimit}
                onChange={(e) =>
                  setLimitsDraft({ ...limitsDraft, plannerDailyLimit: Number(e.target.value) || 1 })
                }
                className="font-mono-tabular h-9 w-full rounded-lg border border-[var(--line-strong)] bg-[var(--bg)] px-3"
              />
            </div>
            <div>
              <label htmlFor="lim-notes" className="mb-1 block text-xs font-semibold text-[var(--ink-secondary)]">
                Notes AI assist / day
              </label>
              <input
                id="lim-notes"
                type="number"
                min={1}
                max={100}
                value={limitsDraft.notesAiDailyLimit}
                onChange={(e) =>
                  setLimitsDraft({ ...limitsDraft, notesAiDailyLimit: Number(e.target.value) || 1 })
                }
                className="font-mono-tabular h-9 w-full rounded-lg border border-[var(--line-strong)] bg-[var(--bg)] px-3"
              />
            </div>
            <button
              type="button"
              onClick={() => onUpdateUsageLimits(limitsDraft)}
              className="mt-2 h-9 rounded-lg bg-[var(--accent)] px-4 text-xs font-semibold text-white"
            >
              Save preview limits
            </button>
          </div>
        </div>
      )}

      {/* TAB: MODEL CONFIG */}
      {tab === 'models' && (
        <div className="max-w-lg rounded-xl border border-[var(--line)] bg-[var(--surface)] p-5">
          <h2 className="mb-1 text-sm font-semibold">Allow-listed AI models (preview)</h2>
          <p className="mb-4 text-xs text-[var(--muted)]">
            Final model IDs and matching embedding vector dimensions must be confirmed before live backend integration.
          </p>
          <div className="space-y-3 text-sm">
            {(
              [
                { key: 'chatModel', label: 'Chat model', options: ALLOW_LISTED_MODELS.chat },
                { key: 'plannerModel', label: 'Study planner model', options: ALLOW_LISTED_MODELS.planner },
                { key: 'notesModel', label: 'Notes assist model', options: ALLOW_LISTED_MODELS.notes },
                { key: 'embeddingModel', label: 'Embedding model', options: ALLOW_LISTED_MODELS.embedding },
              ] as const
            ).map((field) => (
              <div key={field.key}>
                <label className="mb-1 block text-xs font-semibold text-[var(--ink-secondary)]">
                  {field.label}
                </label>
                <select
                  value={modelDraft[field.key]}
                  onChange={(e) => setModelDraft({ ...modelDraft, [field.key]: e.target.value })}
                  className="font-mono-tabular h-9 w-full rounded-lg border border-[var(--line-strong)] bg-[var(--bg)] px-2.5 text-xs"
                >
                  {field.options.map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                </select>
              </div>
            ))}
            <button
              type="button"
              onClick={() => onUpdateModelConfig(modelDraft)}
              className="mt-2 h-9 rounded-lg bg-[var(--accent)] px-4 text-xs font-semibold text-white"
            >
              Save preview config
            </button>
          </div>
        </div>
      )}

      {/* TAB: AUDIT LOGS */}
      {tab === 'logs' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <input
              type="search"
              value={logFilter}
              onChange={(e) => setLogFilter(e.target.value)}
              placeholder="Filter logs by action or role"
              aria-label="Filter audit logs"
              className="h-9 w-full max-w-xs rounded-lg border border-[var(--line)] bg-[var(--surface)] px-3 text-xs"
            />
            <button
              type="button"
              onClick={onClearLogs}
              className="h-9 rounded-lg border border-[var(--line-strong)] px-3 text-xs font-medium hover:bg-[var(--surface-subtle)]"
            >
              Clear preview logs
            </button>
          </div>

          <div className="overflow-x-auto rounded-xl border border-[var(--line)] bg-[var(--surface)]">
            <table className="w-full min-w-[680px] border-collapse text-left text-[13px]">
              <thead>
                <tr className="border-b border-[var(--line)] bg-[var(--surface-subtle)] text-[var(--ink-secondary)]">
                  <th className="px-4 py-3 font-semibold">Time</th>
                  <th className="px-4 py-3 font-semibold">Action</th>
                  <th className="px-4 py-3 font-semibold">Role</th>
                  <th className="px-4 py-3 font-semibold">Summary (no private content)</th>
                </tr>
              </thead>
              <tbody>
                {filteredLogs.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="px-4 py-6 text-center text-xs text-[var(--muted)]">
                      No matching audit log entries.
                    </td>
                  </tr>
                ) : (
                  filteredLogs.map((log) => (
                    <tr key={log.id} className="border-b border-[var(--line)] last:border-b-0">
                      <td className="font-mono-tabular whitespace-nowrap px-4 py-3 text-xs text-[var(--muted)]">
                        {new Date(log.timestamp).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </td>
                      <td className="font-mono-tabular px-4 py-3 text-xs font-medium">
                        {log.action}
                      </td>
                      <td className="px-4 py-3 text-xs">{log.actorRole}</td>
                      <td className="px-4 py-3 text-[var(--ink-secondary)]">{log.summary}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
