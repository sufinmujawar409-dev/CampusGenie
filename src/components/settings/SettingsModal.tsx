import { Download, Loader2, RotateCcw, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { UsageCounters, UsageLimits } from '../../types/campusgenie';
import { PublicUser } from '../../utils/apiClient';

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  userName: string;
  userEmail: string;
  usageLimits: UsageLimits;
  usageCounters: UsageCounters;
  onUpdateProfile: (name: string) => void;
  onExportJsonPreview: () => void;
  onExportPdfPreview: () => void;
  onResetPreviewData: () => void;
  onNotify: (msg: string) => void;
  authenticatedUser?: PublicUser | null;
  onUpdateAuthenticatedProfile?: (name: string) => Promise<void>;
}

export function SettingsModal({
  open,
  onClose,
  userName,
  userEmail,
  usageLimits,
  usageCounters,
  onUpdateProfile,
  onExportJsonPreview,
  onExportPdfPreview,
  onResetPreviewData,
  onNotify,
  authenticatedUser = null,
  onUpdateAuthenticatedProfile,
}: SettingsModalProps) {
  const effectiveName = authenticatedUser ? authenticatedUser.name : userName;
  const effectiveEmail = authenticatedUser ? authenticatedUser.email : userEmail;
  const [nameDraft, setNameDraft] = useState(effectiveName);
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [confirmAction, setConfirmAction] = useState<'deactivate' | 'delete' | null>(null);

  useEffect(() => {
    if (open) {
      setNameDraft(effectiveName);
      setProfileError(null);
      setConfirmAction(null);
    }
  }, [open, effectiveName]);

  if (!open) return null;

  const quotas = [
    { label: 'Chat messages', used: usageCounters.chatUsed, limit: usageLimits.chatDailyLimit },
    { label: 'Study plans', used: usageCounters.plannerUsed, limit: usageLimits.plannerDailyLimit },
    { label: 'Notes AI assist', used: usageCounters.notesAiUsed, limit: usageLimits.notesAiDailyLimit },
  ];

  return (
    <div
      className="fixed inset-0 z-[70] grid place-items-center bg-black/55 p-5"
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-modal-title"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-6 shadow-2xl"
      >
        <div className="mb-4 flex items-center justify-between">
          <div>
            <h2 id="settings-modal-title" className="font-display text-2xl font-semibold">
              Settings & Data Rights
            </h2>
            <p className="text-xs text-[var(--muted)]">
              {authenticatedUser
                ? `Signed in as ${authenticatedUser.role} · Profile edits sync with server`
                : 'Preview only · Real account actions require signing in'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close settings"
            className="grid h-8 w-8 place-items-center rounded-lg border border-[var(--line)] text-[var(--muted)] hover:bg-[var(--surface-subtle)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Profile */}
        <section className="border-b border-[var(--line)] pb-5">
          <h3 className="mb-3 text-sm font-semibold">
            {authenticatedUser ? 'Account profile' : 'Profile preview'}
          </h3>
          {profileError && (
            <p className="mb-2 rounded-lg border border-[var(--danger)]/30 bg-[var(--danger-soft)] px-3 py-2 text-xs text-[var(--danger)]">
              {profileError}
            </p>
          )}
          <div className="space-y-3 text-sm">
            <div>
              <label htmlFor="settings-name" className="mb-1 block text-xs font-semibold text-[var(--ink-secondary)]">
                Display name
              </label>
              <input
                id="settings-name"
                type="text"
                value={nameDraft}
                onChange={(e) => setNameDraft(e.target.value)}
                maxLength={80}
                disabled={savingProfile}
                className="h-9 w-full rounded-lg border border-[var(--line-strong)] bg-[var(--bg)] px-3"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-[var(--ink-secondary)]">
                {authenticatedUser ? 'Verified email' : 'Email (preview placeholder)'}
              </label>
              <input
                type="text"
                value={effectiveEmail}
                disabled
                className="h-9 w-full rounded-lg border border-[var(--line)] bg-[var(--surface-subtle)] px-3 text-[var(--muted)]"
              />
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                disabled={savingProfile}
                onClick={() => {
                  const trimmed = nameDraft.trim();
                  if (trimmed.length < 2) {
                    setProfileError('Display name must be at least 2 characters.');
                    return;
                  }
                  setProfileError(null);
                  if (authenticatedUser && onUpdateAuthenticatedProfile) {
                    setSavingProfile(true);
                    void onUpdateAuthenticatedProfile(trimmed)
                      .catch((err) => {
                        setProfileError(
                          err instanceof Error ? err.message : 'Unable to update profile.',
                        );
                      })
                      .finally(() => setSavingProfile(false));
                  } else {
                    onUpdateProfile(trimmed);
                  }
                }}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[var(--accent)] px-4 text-xs font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-60"
              >
                {savingProfile && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>Save display name</span>
              </button>
            </div>
          </div>
        </section>

        {/* Demo Usage Quota */}
        <section className="border-b border-[var(--line)] py-5">
          <div className="mb-3 flex items-baseline justify-between">
            <h3 className="text-sm font-semibold">Daily usage quota (demo)</h3>
            <span className="text-[11px] text-[var(--muted)]">Reset: {usageLimits.resetTimezone}</span>
          </div>
          <div className="space-y-2.5 text-xs">
            {quotas.map((q) => {
              const pct = Math.min(100, Math.round((q.used / Math.max(1, q.limit)) * 100));
              return (
                <div key={q.label}>
                  <div className="mb-1 flex justify-between text-[var(--ink-secondary)]">
                    <span>{q.label}</span>
                    <span className="font-mono-tabular">
                      {q.used} / {q.limit}
                    </span>
                  </div>
                  <div className="h-1.5 overflow-hidden rounded-full bg-[var(--surface-subtle)]">
                    <div
                      className="h-full rounded-full bg-[var(--accent)]"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* Personal Data Export */}
        <section className="border-b border-[var(--line)] py-5">
          <h3 className="mb-1 text-sm font-semibold">Export personal data</h3>
          <p className="mb-3 text-xs text-[var(--muted)]">
            Downloads your local preview chats, notes, and saved study plans only. Excludes passwords, tokens, and staff data.
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={onExportJsonPreview}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[var(--line-strong)] px-3.5 text-xs font-semibold hover:bg-[var(--surface-subtle)]"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Export JSON preview</span>
            </button>
            <button
              type="button"
              onClick={onExportPdfPreview}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[var(--line-strong)] px-3.5 text-xs font-semibold hover:bg-[var(--surface-subtle)]"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Export PDF preview</span>
            </button>
          </div>
        </section>

        {/* Account Lifecycle */}
        <section className="pt-5">
          <h3 className="mb-1 text-sm font-semibold">Account lifecycle (preview)</h3>
          <p className="mb-3 text-xs text-[var(--muted)]">
            In production, deactivation blocks login while preserving data; permanent deletion removes chats, notes, and plans (backups expire on the documented retention schedule).
          </p>

          {!confirmAction ? (
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setConfirmAction('deactivate')}
                className="h-9 rounded-lg border border-[var(--line-strong)] px-3.5 text-xs font-semibold text-[var(--amber)] hover:bg-[var(--amber-soft)]"
              >
                Deactivate account
              </button>
              <button
                type="button"
                onClick={() => setConfirmAction('delete')}
                className="h-9 rounded-lg border border-[var(--line)] px-3.5 text-xs font-semibold text-[var(--danger)] hover:bg-[var(--danger-soft)]"
              >
                Request permanent deletion
              </button>
              <button
                type="button"
                onClick={onResetPreviewData}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[var(--line)] px-3.5 text-xs font-medium text-[var(--muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--ink)]"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>Reset demo data</span>
              </button>
            </div>
          ) : (
            <div className="rounded-lg border border-[var(--line)] bg-[var(--surface-subtle)] p-3.5 text-xs">
              <p className="font-semibold text-[var(--ink)]">
                {confirmAction === 'deactivate'
                  ? 'Confirm preview deactivation request?'
                  : 'Confirm preview permanent deletion request?'}
              </p>
              <p className="mt-1 text-[var(--muted)]">
                No real account exists in Stage 3. Confirming only shows the intended confirmation flow.
              </p>
              <div className="mt-3 flex gap-2">
                <button
                  type="button"
                  onClick={() => {
                    onNotify(
                      confirmAction === 'deactivate'
                        ? 'Deactivation preview confirmed (no server account changed).'
                        : 'Permanent deletion preview confirmed (no server data removed).',
                    );
                    setConfirmAction(null);
                  }}
                  className="h-8 rounded-lg bg-[var(--danger)] px-3 font-semibold text-white"
                >
                  Confirm preview
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmAction(null)}
                  className="h-8 rounded-lg border border-[var(--line-strong)] px-3 font-medium"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
