import { Check, Copy, KeyRound, Loader2, Mail, RefreshCw, ShieldCheck, Unlink, UserPlus } from 'lucide-react';
import { FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { useAuth } from '../../contexts/AuthContext';
import { apiClient, ApiError, PublicUser } from '../../utils/apiClient';
import { OneTimePasscodeReveal } from '../auth/OneTimePasscodeReveal';

interface AdminSecurityPanelProps {
  isLiveAdmin: boolean;
  liveAdmins: PublicUser[];
  onRefresh: () => void;
  onNotify: (msg: string) => void;
}

interface OneTimeTokenResult {
  label: string;
  token: string;
  expiresAt: string;
  setupPath: string;
  emailDeliveryConfigured: boolean;
}

interface GmailOAuthStatusResponse {
  connected: boolean;
  oauthConfigured: boolean;
  senderEmail: string | null;
  scopes: string[];
  connectedVia: 'ADMIN_SESSION' | 'BOOTSTRAP_OPERATOR' | null;
  connectedAt: string | null;
  lastRefreshedAt: string | null;
  lastUsedAt: string | null;
  accessTokenExpiresAt: string | null;
  bootstrapConnectDisabled: boolean;
  activeEmailProvider: 'gmail-oauth' | 'smtp' | 'none';
}

export function AdminSecurityPanel({
  isLiveAdmin,
  liveAdmins,
  onRefresh,
  onNotify,
}: AdminSecurityPanelProps) {
  const { acceptSession } = useAuth();
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviting, setInviting] = useState(false);

  const [currentPassword, setCurrentPassword] = useState('');
  const [currentPasscode, setCurrentPasscode] = useState('');
  const [rotating, setRotating] = useState(false);

  const [resettingId, setResettingId] = useState<string | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [tokenResult, setTokenResult] = useState<OneTimeTokenResult | null>(null);
  const [copiedToken, setCopiedToken] = useState(false);

  // Held in memory only until the Admin confirms saving it.
  const [revealedPasscode, setRevealedPasscode] = useState<string | null>(null);
  const [rotatedToken, setRotatedToken] = useState<string | null>(null);

  // Gmail API OAuth connection status & controls
  const [gmailStatus, setGmailStatus] = useState<GmailOAuthStatusResponse | null>(null);
  const [gmailLoading, setGmailLoading] = useState(false);
  const [gmailActionBusy, setGmailActionBusy] = useState(false);
  const [confirmRevokeGmail, setConfirmRevokeGmail] = useState(false);
  const oauthPopupRef = useRef<Window | null>(null);
  const oauthPollRef = useRef<number | null>(null);

  const loadGmailStatus = useCallback(async () => {
    if (!isLiveAdmin) {
      setGmailStatus(null);
      return;
    }
    setGmailLoading(true);
    try {
      const res = await apiClient.get<GmailOAuthStatusResponse>('/email/google/status');
      setGmailStatus(res);
    } catch {
      setGmailStatus(null);
    } finally {
      setGmailLoading(false);
    }
  }, [isLiveAdmin]);

  useEffect(() => {
    void loadGmailStatus();
  }, [loadGmailStatus]);

  useEffect(() => {
    const clearPoll = () => {
      if (oauthPollRef.current !== null) {
        window.clearInterval(oauthPollRef.current);
        oauthPollRef.current = null;
      }
    };

    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (oauthPopupRef.current && event.source !== oauthPopupRef.current) return;
      const data = event.data as { type?: unknown; error?: unknown; senderEmail?: unknown } | null;
      if (!data || typeof data !== 'object') return;

      if (data.type === 'CAMPUSGENIE_GMAIL_OAUTH_SUCCESS') {
        clearPoll();
        oauthPopupRef.current = null;
        setGmailActionBusy(false);
        setErrorText(null);
        setConfirmRevokeGmail(false);
        onNotify('Google Gmail OAuth delivery connected.');
        void loadGmailStatus();
      } else if (data.type === 'CAMPUSGENIE_GMAIL_OAUTH_ERROR') {
        clearPoll();
        oauthPopupRef.current = null;
        setGmailActionBusy(false);
        setErrorText(
          typeof data.error === 'string' && data.error
            ? data.error
            : 'Google Gmail OAuth authorization failed.',
        );
        void loadGmailStatus();
      }
    };

    window.addEventListener('message', onMessage);
    return () => {
      window.removeEventListener('message', onMessage);
      clearPoll();
    };
  }, [loadGmailStatus, onNotify]);

  const handleInviteAdmin = async (e: FormEvent) => {
    e.preventDefault();
    if (!isLiveAdmin || inviting) return;
    setErrorText(null);
    setTokenResult(null);
    setInviting(true);
    try {
      const res = await apiClient.post<{
        email: string;
        expiresAt: string;
        emailDeliveryConfigured: boolean;
        setupPath: string;
        inviteToken: string;
      }>('/admin/admins/invite', { email: inviteEmail.trim().toLowerCase() });
      setInviteEmail('');
      setTokenResult({
        label: `One-time Admin invitation token for ${res.email}`,
        token: res.inviteToken,
        expiresAt: res.expiresAt,
        setupPath: res.setupPath,
        emailDeliveryConfigured: res.emailDeliveryConfigured,
      });
      onNotify('Admin invitation created.');
      onRefresh();
    } catch (err) {
      setErrorText(err instanceof ApiError ? err.message : 'Unable to create Admin invitation.');
    } finally {
      setInviting(false);
    }
  };

  const handleRotatePasscode = async (e: FormEvent) => {
    e.preventDefault();
    if (!isLiveAdmin || rotating) return;
    if (!/^\d{10}$/.test(currentPasscode)) {
      setErrorText('Enter your exact current 10-digit numeric passcode.');
      return;
    }
    setErrorText(null);
    setRotating(true);
    try {
      const res = await apiClient.post<{
        user: PublicUser;
        token: string;
        initialPasscode: string;
        revealOnce: true;
      }>('/admin/me/passcode/rotate', {
        currentPassword,
        currentPasscode,
      });
      setCurrentPassword('');
      setCurrentPasscode('');
      setRevealedPasscode(res.initialPasscode);
      setRotatedToken(res.token);
      onNotify('Passcode rotated. Save your new 10-digit passcode immediately.');
    } catch (err) {
      setCurrentPassword('');
      setCurrentPasscode('');
      setErrorText(err instanceof ApiError ? err.message : 'Unable to rotate passcode.');
    } finally {
      setRotating(false);
    }
  };

  const handleResetAdminPasscode = async (targetAdmin: PublicUser) => {
    if (!isLiveAdmin || resettingId) return;
    setErrorText(null);
    setTokenResult(null);
    setResettingId(targetAdmin.id);
    try {
      const res = await apiClient.post<{
        targetAdminId: string;
        expiresAt: string;
        emailDeliveryConfigured: boolean;
        setupPath: string;
        resetToken: string;
      }>(`/admin/admins/${encodeURIComponent(targetAdmin.id)}/passcode-reset`);
      setTokenResult({
        label: `One-time passcode reset token for ${targetAdmin.email}`,
        token: res.resetToken,
        expiresAt: res.expiresAt,
        setupPath: res.setupPath,
        emailDeliveryConfigured: res.emailDeliveryConfigured,
      });
      onNotify(`Passcode reset initiated for ${targetAdmin.name}; active sessions revoked.`);
      onRefresh();
    } catch (err) {
      setErrorText(err instanceof ApiError ? err.message : 'Unable to initiate passcode reset.');
    } finally {
      setResettingId(null);
    }
  };

  const handleCopyToken = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedToken(true);
      window.setTimeout(() => setCopiedToken(false), 2000);
    } catch {
      setCopiedToken(false);
    }
  };

  const handleConfirmRotated = async () => {
    const nextToken = rotatedToken;
    setRevealedPasscode(null);
    setRotatedToken(null);
    if (nextToken) {
      try {
        await acceptSession(nextToken);
      } catch {
        onNotify('Passcode updated. Please sign in again with your new passcode.');
      }
    }
    onRefresh();
  };

  const handleConnectGmail = async () => {
    if (!isLiveAdmin || gmailActionBusy) return;
    setErrorText(null);
    setConfirmRevokeGmail(false);
    setGmailActionBusy(true);
    try {
      const data = await apiClient.get<{ authorizationUrl: string; redirectUri: string }>(
        '/email/google/connect?mode=json',
      );
      const popup = window.open(
        data.authorizationUrl,
        'cg_gmail_oauth',
        'width=600,height=720,scrollbars=yes,resizable=yes',
      );
      if (!popup) {
        setGmailActionBusy(false);
        setErrorText('Popup was blocked by your browser. Please allow popups and try again.');
        return;
      }
      oauthPopupRef.current = popup;
      if (oauthPollRef.current !== null) {
        window.clearInterval(oauthPollRef.current);
      }
      oauthPollRef.current = window.setInterval(() => {
        if (popup.closed) {
          if (oauthPollRef.current !== null) {
            window.clearInterval(oauthPollRef.current);
            oauthPollRef.current = null;
          }
          oauthPopupRef.current = null;
          setGmailActionBusy(false);
          void loadGmailStatus();
        }
      }, 500);
    } catch (err) {
      setGmailActionBusy(false);
      setErrorText(err instanceof ApiError ? err.message : 'Unable to start Gmail OAuth flow.');
    }
  };

  const handleRefreshGmailToken = async () => {
    if (!isLiveAdmin || gmailActionBusy) return;
    setErrorText(null);
    setGmailActionBusy(true);
    try {
      await apiClient.post('/email/google/refresh');
      onNotify('Gmail OAuth access token refreshed.');
      await loadGmailStatus();
    } catch (err) {
      setErrorText(err instanceof ApiError ? err.message : 'Unable to refresh Gmail OAuth token.');
    } finally {
      setGmailActionBusy(false);
    }
  };

  const handleRevokeGmail = async () => {
    if (!isLiveAdmin || gmailActionBusy) return;
    setErrorText(null);
    setGmailActionBusy(true);
    try {
      await apiClient.post('/email/google/revoke');
      setConfirmRevokeGmail(false);
      onNotify('Gmail OAuth connection revoked and stored tokens wiped.');
      await loadGmailStatus();
    } catch (err) {
      setErrorText(err instanceof ApiError ? err.message : 'Unable to revoke Gmail OAuth connection.');
    } finally {
      setGmailActionBusy(false);
    }
  };

  return (
    <section className="rounded-[var(--radius-card)] border border-[var(--line)] bg-[var(--surface)]/92 p-5 shadow-[var(--shadow-sm)] dark:bg-[#0f131b]/90">
      <div className="flex items-center gap-2 border-b border-[var(--line)] pb-3">
        <ShieldCheck className="h-4 w-4 text-[var(--accent)]" />
        <h2 className="font-display text-lg font-semibold text-[var(--ink)]">
          Admin Security &amp; Passcodes
        </h2>
      </div>

      {revealedPasscode ? (
        <div className="mt-4 rounded-[10px] border border-white/15 bg-[#0b0e15] p-4">
          <OneTimePasscodeReveal
            passcode={revealedPasscode}
            title="New 10-digit Admin passcode"
            subtitle="All previous sessions have been revoked. Save this passcode now; it will not be displayed again."
            confirmLabel="I have saved my new passcode"
            onConfirmAndClear={() => void handleConfirmRotated()}
          />
        </div>
      ) : (
        <div className="mt-3 space-y-4 text-xs">
          {errorText && (
            <div className="rounded-[8px] border border-[var(--danger)]/40 bg-[var(--danger)]/10 px-3 py-2 text-[var(--danger)]">
              {errorText}
            </div>
          )}

          {tokenResult && (
            <div className="space-y-2 rounded-[8px] border border-[var(--accent)]/40 bg-[var(--accent)]/10 p-3 text-[var(--ink)]">
              <div className="flex items-center justify-between gap-2">
                <p className="font-semibold">{tokenResult.label}</p>
                <button
                  type="button"
                  onClick={() => setTokenResult(null)}
                  className="text-[11px] font-medium text-[var(--muted)] hover:text-[var(--ink)]"
                >
                  Dismiss
                </button>
              </div>
              <p className="text-[11px] text-[var(--muted)]">
                Deliver out of band for <code className="font-mono-tabular">{tokenResult.setupPath}</code>{' '}
                before {new Date(tokenResult.expiresAt).toLocaleString()}.
                {!tokenResult.emailDeliveryConfigured &&
                  ' (Email delivery is not configured yet.)'}
              </p>
              <div className="flex items-center gap-2">
                <code className="font-mono-tabular flex-1 truncate rounded bg-[var(--bg)] px-2 py-1.5 text-[11px]">
                  {tokenResult.token}
                </code>
                <button
                  type="button"
                  onClick={() => void handleCopyToken(tokenResult.token)}
                  className="cg-btn h-7 border border-[var(--line)] px-2.5 text-[11px] font-semibold"
                >
                  {copiedToken ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  <span>{copiedToken ? 'Copied' : 'Copy'}</span>
                </button>
              </div>
            </div>
          )}

          {/* Invite new Admin */}
          <form onSubmit={(e) => void handleInviteAdmin(e)} className="space-y-2">
            <p className="flex items-center gap-1.5 font-semibold text-[var(--ink)]">
              <UserPlus className="h-3.5 w-3.5 text-[var(--accent)]" />
              Invite new Administrator
            </p>
            <p className="text-[11px] leading-relaxed text-[var(--muted)]">
              Creates a single-use invite token so the new Admin sets their own password and views
              their unique 10-digit passcode once.
            </p>
            <div className="flex gap-2">
              <input
                type="email"
                required
                disabled={!isLiveAdmin || inviting}
                value={inviteEmail}
                onChange={(e) => setInviteEmail(e.target.value)}
                placeholder="new-admin@klebcagokak.edu.in"
                className="cg-input h-9 flex-1 px-3"
              />
              <button
                type="submit"
                disabled={!isLiveAdmin || inviting}
                className="cg-btn cg-btn-solid h-9 px-3 text-xs font-semibold disabled:opacity-50"
              >
                {inviting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : 'Invite'}
              </button>
            </div>
          </form>

          {/* Rotate own 10-digit passcode */}
          <form
            onSubmit={(e) => void handleRotatePasscode(e)}
            className="space-y-2 border-t border-[var(--line)] pt-3"
          >
            <p className="flex items-center gap-1.5 font-semibold text-[var(--ink)]">
              <KeyRound className="h-3.5 w-3.5 text-[var(--accent)]" />
              Rotate my 10-digit passcode
            </p>
            <input
              type="password"
              required
              disabled={!isLiveAdmin || rotating}
              autoComplete="current-password"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              placeholder="Current Admin password"
              className="cg-input h-9 w-full px-3"
            />
            <div className="flex gap-2">
              <input
                type="password"
                inputMode="numeric"
                pattern="\d{10}"
                maxLength={10}
                required
                disabled={!isLiveAdmin || rotating}
                autoComplete="one-time-code"
                value={currentPasscode}
                onChange={(e) =>
                  setCurrentPasscode(e.target.value.replace(/\D/g, '').slice(0, 10))
                }
                placeholder="Current 10-digit passcode"
                className="font-mono-tabular cg-input h-9 flex-1 px-3"
              />
              <button
                type="submit"
                disabled={!isLiveAdmin || rotating}
                className="cg-btn h-9 border border-[var(--line)] px-3 text-xs font-semibold text-[var(--ink)] hover:border-[var(--accent)] disabled:opacity-50"
              >
                {rotating ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : 'Rotate'}
              </button>
            </div>
          </form>

          {/* Reset/Recover Admin Passcode */}
          {isLiveAdmin && liveAdmins.length > 0 && (
            <div className="space-y-1.5 border-t border-[var(--line)] pt-3">
              <p className="font-semibold text-[var(--ink)]">Passcode recovery</p>
              <div className="divide-y divide-[var(--line)]">
                {liveAdmins.map((admin) => (
                  <div key={admin.id} className="flex items-center justify-between gap-2 py-1.5">
                    <div className="min-w-0">
                      <p className="truncate font-medium text-[var(--ink)]">{admin.name}</p>
                      <p className="truncate text-[11px] text-[var(--muted)]">{admin.email}</p>
                    </div>
                    <button
                      type="button"
                      disabled={resettingId === admin.id}
                      onClick={() => void handleResetAdminPasscode(admin)}
                      className="h-7 shrink-0 rounded-md border border-[var(--line)] px-2.5 text-[11px] font-semibold text-[var(--ink)] hover:border-[var(--accent)] disabled:opacity-50"
                    >
                      {resettingId === admin.id ? 'Resetting…' : 'Reset passcode'}
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Gmail API OAuth Delivery Status & Controls */}
          {isLiveAdmin && (
            <div className="space-y-2 border-t border-[var(--line)] pt-3">
              <div className="flex items-center justify-between gap-2">
                <p className="flex items-center gap-1.5 font-semibold text-[var(--ink)]">
                  <Mail className="h-3.5 w-3.5 text-[var(--accent)]" />
                  Gmail API Email Delivery
                </p>
                {gmailLoading ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--muted)]" />
                ) : (
                  <span
                    className={`rounded-md px-2 py-0.5 text-[11px] font-semibold ${
                      gmailStatus?.connected
                        ? 'bg-emerald-500/15 text-emerald-500'
                        : 'bg-amber-500/15 text-amber-500'
                    }`}
                  >
                    {gmailStatus?.connected ? 'Connected' : 'Not connected'}
                  </span>
                )}
              </div>

              {gmailStatus ? (
                <div className="space-y-2 rounded-[8px] border border-[var(--line)] bg-[var(--bg)]/70 p-2.5 text-[11px]">
                  <div className="flex flex-wrap items-center justify-between gap-1 text-[var(--muted)]">
                    <span>Sender:</span>
                    <span className="font-mono-tabular font-medium text-[var(--ink)]">
                      {gmailStatus.senderEmail ?? 'Not set'}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-1 text-[var(--muted)]">
                    <span>Active provider:</span>
                    <span className="font-mono-tabular font-medium text-[var(--ink)]">
                      {gmailStatus.activeEmailProvider}
                    </span>
                  </div>
                  {gmailStatus.lastRefreshedAt && (
                    <div className="flex flex-wrap items-center justify-between gap-1 text-[var(--muted)]">
                      <span>Last refreshed:</span>
                      <span className="text-[var(--ink)]">
                        {new Date(gmailStatus.lastRefreshedAt).toLocaleString()}
                      </span>
                    </div>
                  )}

                  <div className="flex flex-wrap gap-2 pt-1">
                    {gmailStatus.oauthConfigured && (
                      <button
                        type="button"
                        disabled={gmailActionBusy}
                        onClick={() => void handleConnectGmail()}
                        className="cg-btn cg-btn-solid h-7.5 px-2.5 text-[11px] font-semibold disabled:opacity-50"
                      >
                        {gmailActionBusy ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <Mail className="h-3 w-3" />
                        )}
                        <span>{gmailStatus.connected ? 'Reconnect Gmail' : 'Connect Gmail'}</span>
                      </button>
                    )}
                    {gmailStatus.connected && (
                      <>
                        <button
                          type="button"
                          disabled={gmailActionBusy}
                          onClick={() => void handleRefreshGmailToken()}
                          className="cg-btn h-7.5 border border-[var(--line)] px-2.5 text-[11px] font-semibold text-[var(--ink)] hover:border-[var(--accent)] disabled:opacity-50"
                        >
                          <RefreshCw className="h-3 w-3" />
                          <span>Refresh Token</span>
                        </button>
                        {!confirmRevokeGmail ? (
                          <button
                            type="button"
                            disabled={gmailActionBusy}
                            onClick={() => setConfirmRevokeGmail(true)}
                            className="cg-btn h-7.5 border border-[var(--danger)]/40 px-2.5 text-[11px] font-semibold text-[var(--danger)] hover:bg-[var(--danger)]/10 disabled:opacity-50"
                          >
                            <Unlink className="h-3 w-3" />
                            <span>Revoke Access</span>
                          </button>
                        ) : (
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={gmailActionBusy}
                              onClick={() => void handleRevokeGmail()}
                              className="cg-btn h-7.5 bg-[var(--danger)] px-2.5 text-[11px] font-semibold text-white disabled:opacity-50"
                            >
                              Confirm Revoke
                            </button>
                            <button
                              type="button"
                              disabled={gmailActionBusy}
                              onClick={() => setConfirmRevokeGmail(false)}
                              className="cg-btn h-7.5 border border-[var(--line)] px-2 text-[11px] font-medium text-[var(--muted)]"
                            >
                              Cancel
                            </button>
                          </div>
                        )}
                      </>
                    )}
                  </div>
                </div>
              ) : (
                !gmailLoading && (
                  <p className="text-[11px] text-[var(--muted)]">
                    Configure server OAuth secrets to connect Gmail API delivery.
                  </p>
                )
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
