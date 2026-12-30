import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Info,
  KeyRound,
  Loader2,
  Lock,
  Mail,
  ShieldCheck,
} from 'lucide-react';
import { FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { useAuth } from '../../contexts/AuthContext';
import { apiClient, ApiError, PublicUser } from '../../utils/apiClient';
import { AmbientMediaBackground } from '../landing/AmbientMediaBackground';
import { OneTimePasscodeReveal } from './OneTimePasscodeReveal';
import {
  TokenVerificationState,
  clearVerifiedBootstrapSession,
  extractVerifyTokenFromSearch,
  loadVerifiedBootstrapSession,
  normalizeBootstrapEmail,
  normalizeBootstrapSecret,
  saveVerifiedBootstrapSession,
  verifyBootstrapUrlTokenSafely,
} from './bootstrapRecovery';

type SetupMode = 'bootstrap' | 'invite' | 'reset';

interface BootstrapStatusResponse {
  allowed: boolean;
  configured: boolean;
  emailConfigured: boolean;
  bootstrapSecretConfigured: boolean;
  passcodePepperConfigured: boolean;
  authorizedAdminEmailHint?: string | null;
  gmailSenderEmailHint?: string | null;
  emailDeliveryConfigured: boolean;
  emailVerificationReady: boolean;
  emailDeliveryProvider?: 'gmail-oauth' | 'smtp' | 'none';
  gmailOAuthConfigured?: boolean;
  gmailOAuthConnected?: boolean;
  gmailBootstrapDisabled?: boolean;
  adminExists: boolean;
  permanentlyDisabled: boolean;
}

interface PasscodeSetupResponse {
  user: PublicUser;
  token: string;
  initialPasscode: string;
  revealOnce: true;
}

interface AdminSetupViewProps {
  initialMode?: SetupMode;
  onExit: () => void;
  onCompleteToDashboard: (user: PublicUser) => void;
  onNotify: (msg: string) => void;
}

function getErrorText(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  if (err instanceof Error && err.message.trim()) return err.message;
  return 'Request failed. Please verify your inputs and try again.';
}

export function AdminSetupView({
  initialMode = 'bootstrap',
  onExit,
  onCompleteToDashboard,
  onNotify,
}: AdminSetupViewProps) {
  const { acceptSession } = useAuth();
  const [mode, setMode] = useState<SetupMode>(initialMode);
  const [statusLoading, setStatusLoading] = useState(true);
  const [bootstrapStatus, setBootstrapStatus] = useState<BootstrapStatusResponse | null>(null);

  // Form states (password, bootstrapSecret, and passcodes are never persisted to web storage)
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [bootstrapSecret, setBootstrapSecret] = useState('');
  const [bootstrapToken, setBootstrapToken] = useState('');
  const [otherToken, setOtherToken] = useState('');
  const [verificationState, setVerificationState] = useState<TokenVerificationState>('unverified');
  const [verifiedAt, setVerifiedAt] = useState<string | null>(null);
  const [verifiedEmailHint, setVerifiedEmailHint] = useState<string | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [verifyingPastedToken, setVerifyingPastedToken] = useState(false);
  const [connectingGmail, setConnectingGmail] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);

  const popupRef = useRef<Window | null>(null);
  const pollTimerRef = useRef<number | null>(null);
  const attemptedVerifyTokensRef = useRef<Set<string>>(new Set());

  // Held purely in React memory until the Admin confirms they saved it, then immediately cleared.
  const [revealedPasscode, setRevealedPasscode] = useState<string | null>(null);
  const [pendingSession, setPendingSession] = useState<{
    token: string;
    user: PublicUser;
  } | null>(null);

  const refreshBootstrapStatus = useCallback(async () => {
    setStatusLoading(true);
    try {
      const res = await apiClient.get<BootstrapStatusResponse>('/auth/bootstrap-status', {
        skipAuth: true,
      });
      setBootstrapStatus(res);
    } catch {
      setBootstrapStatus(null);
    } finally {
      setStatusLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshBootstrapStatus();
  }, [refreshBootstrapStatus]);

  useEffect(() => {
    const clearTimer = () => {
      if (pollTimerRef.current !== null) {
        window.clearInterval(pollTimerRef.current);
        pollTimerRef.current = null;
      }
    };

    const handleMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (popupRef.current && event.source !== popupRef.current) return;
      const data = event.data as { type?: unknown; error?: unknown; senderEmail?: unknown } | null;
      if (!data || typeof data !== 'object') return;

      if (data.type === 'CAMPUSGENIE_GMAIL_OAUTH_SUCCESS') {
        clearTimer();
        popupRef.current = null;
        setConnectingGmail(false);
        setErrorMessage(null);
        const sender = typeof data.senderEmail === 'string' ? data.senderEmail : 'authorized Gmail account';
        setInfoMessage(`Gmail API delivery connected for ${sender}. You can now send the verification link.`);
        void refreshBootstrapStatus();
      } else if (data.type === 'CAMPUSGENIE_GMAIL_OAUTH_ERROR') {
        clearTimer();
        popupRef.current = null;
        setConnectingGmail(false);
        setErrorMessage(
          typeof data.error === 'string' && data.error
            ? data.error
            : 'Google Gmail authorization failed or was cancelled.',
        );
        void refreshBootstrapStatus();
      }
    };

    window.addEventListener('message', handleMessage);
    return () => {
      window.removeEventListener('message', handleMessage);
      clearTimer();
    };
  }, [refreshBootstrapStatus]);

  const getSessionStorageSafe = () =>
    typeof window !== 'undefined' ? window.sessionStorage : null;

  // Safely verify emailed ?verifyToken=... (removing from URL ONLY after backend confirms),
  // or restore an already-verified token in this tab if the page was refreshed after URL cleanup.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const storage = getSessionStorageSafe();
    const verifyToken = extractVerifyTokenFromSearch(window.location.search);

    if (!verifyToken) {
      const recovered = loadVerifiedBootstrapSession(storage);
      if (recovered) {
        setBootstrapToken(recovered.token);
        setVerificationState('verified');
        setVerifiedAt(recovered.verifiedAt);
        setVerifiedEmailHint(recovered.verifiedEmailHint);
        setInfoMessage(
          'Verified email token restored for this browser session. Enter your authorized Admin email, bootstrap key, and password to finish setup.',
        );
      }
      return;
    }

    setMode('bootstrap');
    setVerificationState('verifying');
    setBootstrapToken('');
    setVerifiedAt(null);
    setVerifiedEmailHint(null);
    setErrorMessage(null);
    setInfoMessage('Verifying single-use email token with server…');

    let active = true;
    const runVerification = async () => {
      const outcome = await verifyBootstrapUrlTokenSafely({
        verifyToken,
        pathname: window.location.pathname,
        search: window.location.search,
        attemptedTokens: attemptedVerifyTokensRef.current,
        storage,
        verifyRequest: (tok) =>
          apiClient.post<{
            emailVerified: boolean;
            verifiedAt: string;
            expiresAt?: string;
            verifiedEmailHint?: string | null;
          }>('/auth/bootstrap/verify-email', { verificationToken: tok }, { skipAuth: true }),
        onUrlCleanup: (cleanUrl) => {
          window.history.replaceState(window.history.state, '', cleanUrl);
        },
      });

      if (!active || outcome.status === 'duplicate') return;

      if (outcome.status === 'verified') {
        setBootstrapToken(outcome.session.token);
        setVerificationState('verified');
        setVerifiedAt(outcome.session.verifiedAt);
        setVerifiedEmailHint(outcome.session.verifiedEmailHint);
        setErrorMessage(null);
        setInfoMessage(
          'Email ownership verified. Enter your full name, authorized INITIAL_ADMIN_EMAIL, bootstrap key, and new password to finish setup.',
        );
      } else {
        setBootstrapToken('');
        setVerificationState('failed');
        setVerifiedAt(null);
        setVerifiedEmailHint(null);
        setInfoMessage(null);
        setErrorMessage(
          `${outcome.errorMessage} To recover, enter your authorized INITIAL_ADMIN_EMAIL and server bootstrap key below and click "Send email verification token".`,
        );
      }
    };

    void runVerification();
    return () => {
      active = false;
    };
  }, []);

  const resetAllBootstrapInputs = () => {
    setPassword('');
    setConfirmPassword('');
    setBootstrapSecret('');
    setBootstrapToken('');
    setVerificationState('unverified');
    setVerifiedAt(null);
    setVerifiedEmailHint(null);
    clearVerifiedBootstrapSession(getSessionStorageSafe());
  };

  const resetOnTabSwitch = () => {
    // Keep bootstrapToken / verificationState / bootstrapSecret intact when switching tabs accidentally.
    setPassword('');
    setConfirmPassword('');
    setOtherToken('');
  };

  const handleRequestVerification = async () => {
    if (submitting || connectingGmail || verifyingPastedToken) return;
    setErrorMessage(null);
    setInfoMessage(null);
    const normalizedEmail = normalizeBootstrapEmail(email);
    const normalizedSecret = normalizeBootstrapSecret(bootstrapSecret);
    if (!normalizedEmail || normalizedSecret.length < 24) {
      setErrorMessage('Enter the authorized email and server bootstrap key (24+ characters).');
      return;
    }
    setSubmitting(true);
    try {
      const res = await apiClient.post<{
        verificationRequested: boolean;
        emailDeliveryConfigured: boolean;
      }>(
        '/auth/bootstrap/request',
        { email: normalizedEmail, bootstrapSecret: normalizedSecret },
        { skipAuth: true },
      );
      if (res.verificationRequested) {
        setBootstrapToken('');
        setVerificationState('unverified');
        setVerifiedAt(null);
        setVerifiedEmailHint(null);
        clearVerifiedBootstrapSession(getSessionStorageSafe());
        setInfoMessage(
          'Single-use verification link sent to the authorized Admin email (INITIAL_ADMIN_EMAIL). Open that link from your inbox to verify and continue setup.',
        );
      }
    } catch (err) {
      setErrorMessage(getErrorText(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleVerifyPastedToken = async () => {
    if (submitting || connectingGmail || verifyingPastedToken) return;
    const candidate = bootstrapToken.trim();
    if (candidate.length < 32) {
      setErrorMessage('Paste a valid verification token (32+ characters) or open the link from your email.');
      return;
    }
    if (attemptedVerifyTokensRef.current.has(candidate) && verificationState === 'verified') {
      return;
    }
    setErrorMessage(null);
    setInfoMessage(null);
    setVerificationState('verifying');
    setVerifyingPastedToken(true);
    try {
      const outcome = await verifyBootstrapUrlTokenSafely({
        verifyToken: candidate,
        pathname: typeof window !== 'undefined' ? window.location.pathname : '/admin-setup',
        search: typeof window !== 'undefined' ? window.location.search : '',
        attemptedTokens: attemptedVerifyTokensRef.current,
        storage: getSessionStorageSafe(),
        verifyRequest: (tok) =>
          apiClient.post<{
            emailVerified: boolean;
            verifiedAt: string;
            expiresAt?: string;
            verifiedEmailHint?: string | null;
          }>('/auth/bootstrap/verify-email', { verificationToken: tok }, { skipAuth: true }),
        onUrlCleanup: (cleanUrl) => {
          if (typeof window !== 'undefined' && extractVerifyTokenFromSearch(window.location.search)) {
            window.history.replaceState(window.history.state, '', cleanUrl);
          }
        },
      });

      if (outcome.status === 'verified') {
        setBootstrapToken(outcome.session.token);
        setVerificationState('verified');
        setVerifiedAt(outcome.session.verifiedAt);
        setVerifiedEmailHint(outcome.session.verifiedEmailHint);
        setInfoMessage('Email ownership verified. You can now complete Initial Admin Setup.');
      } else if (outcome.status === 'failed') {
        setBootstrapToken('');
        setVerificationState('failed');
        setVerifiedAt(null);
        setVerifiedEmailHint(null);
        setErrorMessage(
          `${outcome.errorMessage} Request a fresh verification link using "Send email verification token".`,
        );
      }
    } finally {
      setVerifyingPastedToken(false);
    }
  };

  const handleConnectBootstrapGmail = async () => {
    if (submitting || connectingGmail || verifyingPastedToken) return;
    setErrorMessage(null);
    setInfoMessage(null);
    const normalizedEmail = normalizeBootstrapEmail(email);
    const normalizedSecret = normalizeBootstrapSecret(bootstrapSecret);
    if (!normalizedEmail || normalizedSecret.length < 24) {
      setErrorMessage(
        'Enter the authorized INITIAL_ADMIN_EMAIL and server bootstrap key (24+ characters) to authorize the one-time Gmail connection.',
      );
      return;
    }

    setConnectingGmail(true);
    try {
      const authGrant = await apiClient.post<{
        authorized: boolean;
        operatorToken: string;
      }>(
        '/email/google/bootstrap-authorize',
        { email: normalizedEmail, bootstrapSecret: normalizedSecret },
        { skipAuth: true },
      );

      const connectData = await apiClient.get<{
        authorizationUrl: string;
        redirectUri: string;
      }>('/email/google/connect?mode=json', {
        skipAuth: true,
        headers: {
          'X-Gmail-Bootstrap-Token': authGrant.operatorToken,
        },
      });

      const popup = window.open(
        connectData.authorizationUrl,
        'cg_gmail_oauth',
        'width=600,height=720,scrollbars=yes,resizable=yes',
      );
      if (!popup) {
        setConnectingGmail(false);
        setErrorMessage('Popup window was blocked. Please allow popups for CampusGenie and try again.');
        return;
      }

      popupRef.current = popup;
      if (pollTimerRef.current !== null) {
        window.clearInterval(pollTimerRef.current);
      }
      pollTimerRef.current = window.setInterval(() => {
        if (popup.closed) {
          if (pollTimerRef.current !== null) {
            window.clearInterval(pollTimerRef.current);
            pollTimerRef.current = null;
          }
          popupRef.current = null;
          setConnectingGmail(false);
          void refreshBootstrapStatus();
        }
      }, 500);
    } catch (err) {
      setConnectingGmail(false);
      setErrorMessage(getErrorText(err));
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting || verifyingPastedToken) return;
    setErrorMessage(null);
    setInfoMessage(null);

    if (mode === 'bootstrap') {
      const normalizedEmail = normalizeBootstrapEmail(email);
      const normalizedSecret = normalizeBootstrapSecret(bootstrapSecret);
      const normalizedToken = bootstrapToken.trim();

      if (password.length < 10) {
        setErrorMessage('Admin password must be at least 10 characters.');
        return;
      }
      if (password !== confirmPassword) {
        setErrorMessage('Passwords do not match.');
        return;
      }
      if (normalizedSecret.length < 24) {
        setErrorMessage('Server bootstrap authorization key (24+ characters) is required.');
        return;
      }
      if (verificationState !== 'verified' || normalizedToken.length < 32) {
        setErrorMessage(
          'Email ownership must be verified before completing setup. Open the verification link from your authorized email or click "Verify token".',
        );
        return;
      }

      setSubmitting(true);
      try {
        const res = await apiClient.post<PasscodeSetupResponse>(
          '/auth/bootstrap/complete',
          {
            name: name.trim(),
            email: normalizedEmail,
            password,
            bootstrapSecret: normalizedSecret,
            verificationToken: normalizedToken,
          },
          { skipAuth: true },
        );
        resetAllBootstrapInputs();
        setRevealedPasscode(res.initialPasscode);
        setPendingSession({ token: res.token, user: res.user });
        onNotify('Initial Admin account created. Save your 10-digit passcode immediately.');
      } catch (err) {
        setPassword('');
        setConfirmPassword('');
        if (err instanceof ApiError && err.code === 'RESET_TOKEN_INVALID') {
          setBootstrapToken('');
          setVerificationState('failed');
          setVerifiedAt(null);
          setVerifiedEmailHint(null);
          clearVerifiedBootstrapSession(getSessionStorageSafe());
        }
        setErrorMessage(getErrorText(err));
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (mode === 'invite') {
      if (password.length < 10) {
        setErrorMessage('Admin password must be at least 10 characters.');
        return;
      }
      if (password !== confirmPassword) {
        setErrorMessage('Passwords do not match.');
        return;
      }
      if (otherToken.trim().length < 32) {
        setErrorMessage('A valid Admin invitation token is required.');
        return;
      }

      setSubmitting(true);
      try {
        const res = await apiClient.post<PasscodeSetupResponse>(
          '/auth/admin-invite/accept',
          {
            token: otherToken.trim(),
            name: name.trim(),
            password,
          },
          { skipAuth: true },
        );
        setPassword('');
        setConfirmPassword('');
        setOtherToken('');
        setRevealedPasscode(res.initialPasscode);
        setPendingSession({ token: res.token, user: res.user });
        onNotify('Admin account activated. Save your 10-digit passcode immediately.');
      } catch (err) {
        setPassword('');
        setConfirmPassword('');
        setErrorMessage(getErrorText(err));
      } finally {
        setSubmitting(false);
      }
      return;
    }

    // Passcode reset completion
    if (otherToken.trim().length < 32 || !password) {
      setErrorMessage('A valid passcode reset token and your current Admin password are required.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await apiClient.post<PasscodeSetupResponse>(
        '/auth/admin-passcode-reset/complete',
        { token: otherToken.trim(), password },
        { skipAuth: true },
      );
      setPassword('');
      setOtherToken('');
      setRevealedPasscode(res.initialPasscode);
      setPendingSession({ token: res.token, user: res.user });
      onNotify('New 10-digit Admin passcode generated. Save it immediately.');
    } catch (err) {
      setPassword('');
      setErrorMessage(getErrorText(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmSavedPasscode = async () => {
    const session = pendingSession;
    setRevealedPasscode(null);
    setPendingSession(null);
    if (!session) {
      onExit();
      return;
    }
    try {
      const verified = await acceptSession(session.token);
      onCompleteToDashboard(verified);
    } catch {
      onNotify('Account setup completed. Please sign in with your email, password, and 10-digit passcode.');
      onExit();
    }
  };

  return (
    <div className="fixed inset-0 z-[75] flex min-h-dvh flex-col overflow-y-auto bg-black text-white">
      <AmbientMediaBackground variant="auth" fixed />
      <div className="relative z-10 flex min-h-dvh flex-col">
        <header className="mx-auto flex h-16 w-full max-w-[1360px] items-center justify-between gap-4 px-4 sm:px-8 lg:px-12">
          <button
            type="button"
            disabled={Boolean(revealedPasscode)}
            onClick={onExit}
            className="cg-btn h-9.5 border border-white/25 bg-black/55 px-3.5 text-[13.5px] font-medium text-white backdrop-blur-md hover:border-white/55 disabled:opacity-40"
          >
            <ArrowLeft className="h-4 w-4 shrink-0" />
            <span>Back to CampusGenie</span>
          </button>
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#b2bccd]">
            <Lock className="h-3.5 w-3.5 text-[#3ad1bc]" />
            Protected Administrator Setup
          </span>
        </header>

        <main className="flex flex-1 items-center justify-center px-4 pb-12 pt-4 sm:px-6">
          <div className="cg-enter w-full max-w-[520px] rounded-[14px] border border-white/18 bg-[#0b0e15]/92 p-6 text-[#f2f5fa] shadow-[0_28px_80px_rgba(0,0,0,0.75)] backdrop-blur-2xl sm:p-7">
            {revealedPasscode ? (
              <OneTimePasscodeReveal
                passcode={revealedPasscode}
                confirmLabel="I saved it — enter Admin Console"
                onConfirmAndClear={() => void handleConfirmSavedPasscode()}
              />
            ) : (
              <>
                <div className="mb-4 flex items-start gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] border border-white/18 bg-white/[0.06] text-[#3ad1bc]">
                    {mode === 'bootstrap' ? (
                      <ShieldCheck className="h-5 w-5" />
                    ) : (
                      <KeyRound className="h-5 w-5" />
                    )}
                  </div>
                  <div>
                    <h1 className="font-display text-xl font-semibold text-white">
                      {mode === 'bootstrap'
                        ? 'Initial Admin Bootstrap'
                        : mode === 'invite'
                          ? 'Activate Admin Invitation'
                          : 'Complete Passcode Reset'}
                    </h1>
                    <p className="mt-0.5 text-xs text-[#9ea8ba]">
                      KLE College of BCA, Gokak — secured one-time setup
                    </p>
                  </div>
                </div>

                <div
                  role="tablist"
                  className="mb-4 grid grid-cols-3 gap-1 rounded-[8px] border border-white/12 bg-[#06080d] p-1 text-[12px] font-medium"
                >
                  {(
                    [
                      { id: 'bootstrap', label: 'Initial Setup' },
                      { id: 'invite', label: 'Accept Invite' },
                      { id: 'reset', label: 'Passcode Reset' },
                    ] as const
                  ).map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      role="tab"
                      aria-selected={mode === item.id}
                      onClick={() => {
                        setMode(item.id);
                        setErrorMessage(null);
                        setInfoMessage(null);
                        resetOnTabSwitch();
                      }}
                      className={`h-8 rounded-[6px] transition-colors ${
                        mode === item.id
                          ? 'border border-white/20 bg-[linear-gradient(105deg,#141924_0%,#222a3a_100%)] text-white'
                          : 'text-[#95a0b3] hover:text-white'
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>

                {mode === 'bootstrap' && (
                  <div className="mb-4 rounded-[8px] border border-white/14 bg-white/[0.04] p-3 text-xs leading-relaxed text-[#c6cfde]">
                    {statusLoading ? (
                      <span className="inline-flex items-center gap-2">
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        Checking server bootstrap status…
                      </span>
                    ) : bootstrapStatus?.permanentlyDisabled || bootstrapStatus?.adminExists ? (
                      <span className="text-[#ffd6dc]">
                        Initial Admin bootstrap is permanently disabled because an Administrator
                        account has already been initialized.
                      </span>
                    ) : !bootstrapStatus?.configured ? (
                      <div className="flex items-start gap-2">
                        <Info className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
                        <span>
                          Bootstrap is awaiting server configuration. Set{' '}
                          <code className="font-mono-tabular text-white">
                            ADMIN_BOOTSTRAP_SECRET
                          </code>
                          ,{' '}
                          <code className="font-mono-tabular text-white">INITIAL_ADMIN_EMAIL</code>
                          , and{' '}
                          <code className="font-mono-tabular text-white">PASSCODE_PEPPER</code>{' '}
                          (minimum 32 characters, separate from JWT_SECRET) in server environment
                          secrets before activating the first Admin.
                        </span>
                      </div>
                    ) : (
                      <div className="space-y-1.5">
                        <div className="flex items-start gap-2">
                          <Info className="mt-0.5 h-4 w-4 shrink-0 text-[#3ad1bc]" />
                          <span>
                            Bootstrap is enabled exclusively for the server-configured{' '}
                            <code className="font-mono-tabular text-white">INITIAL_ADMIN_EMAIL</code>
                            {bootstrapStatus.authorizedAdminEmailHint ? (
                              <>
                                {' '}
                                (<strong className="text-white">{bootstrapStatus.authorizedAdminEmailHint}</strong>)
                              </>
                            ) : null}
                            .
                            {bootstrapStatus.emailDeliveryConfigured ? (
                              <>
                                {' '}
                                Email delivery is ready (
                                {bootstrapStatus.emailDeliveryProvider === 'gmail-oauth'
                                  ? 'Gmail API OAuth'
                                  : 'SMTP'}
                                ).
                              </>
                            ) : bootstrapStatus.gmailOAuthConfigured &&
                              !bootstrapStatus.gmailBootstrapDisabled ? (
                              <>
                                {' '}
                                Connect Google Gmail OAuth below before sending the verification email.
                              </>
                            ) : (
                              <>
                                {' '}
                                Email delivery is not ready yet. Configure Google Gmail OAuth or SMTP secrets on the server.
                              </>
                            )}
                          </span>
                        </div>
                        <p className="pl-6 text-[11px] text-[#a7b3c7]">
                          Note: The Gmail sender account
                          {bootstrapStatus.gmailSenderEmailHint
                            ? ` (${bootstrapStatus.gmailSenderEmailHint})`
                            : ''}{' '}
                          and the authorized Admin login email (
                          {bootstrapStatus.authorizedAdminEmailHint ?? 'INITIAL_ADMIN_EMAIL'}) are
                          different addresses. Enter your authorized Admin email manually below.
                        </p>
                      </div>
                    )}
                  </div>
                )}

                {errorMessage && (
                  <div
                    role="alert"
                    className="mb-4 rounded-[8px] border border-[#f27786]/40 bg-[#f27786]/12 px-3.5 py-2.5 text-xs text-[#ffd6dc]"
                  >
                    {errorMessage}
                  </div>
                )}

                {infoMessage && (
                  <div
                    role="status"
                    className="mb-4 rounded-[8px] border border-[#3ad1bc]/35 bg-[#3ad1bc]/10 px-3.5 py-2.5 text-xs text-[#cbf7ef]"
                  >
                    {infoMessage}
                  </div>
                )}

                <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3 text-sm">
                  {mode !== 'reset' && (
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-[#d2dae8]">
                        Full name
                      </label>
                      <input
                        type="text"
                        required
                        minLength={2}
                        maxLength={80}
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        placeholder="Administrator full name"
                        className="h-10 w-full rounded-[7px] border border-white/18 bg-[#06080d] px-3 text-xs text-white placeholder:text-[#7c879b] focus:border-white/55 focus:outline-none"
                      />
                    </div>
                  )}

                  {mode === 'bootstrap' && (
                    <>
                      <div>
                        <label className="mb-1 block text-xs font-semibold text-[#d2dae8]">
                          Authorized Admin email ({bootstrapStatus?.authorizedAdminEmailHint ?? 'INITIAL_ADMIN_EMAIL'})
                        </label>
                        <input
                          type="email"
                          required
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          placeholder="Enter authorized INITIAL_ADMIN_EMAIL"
                          className="h-10 w-full rounded-[7px] border border-white/18 bg-[#06080d] px-3 text-xs text-white placeholder:text-[#7c879b] focus:border-white/55 focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-xs font-semibold text-[#d2dae8]">
                          Server bootstrap authorization key
                        </label>
                        <input
                          type="password"
                          required
                          minLength={24}
                          autoComplete="off"
                          value={bootstrapSecret}
                          onChange={(e) => setBootstrapSecret(e.target.value)}
                          placeholder="Server-configured ADMIN_BOOTSTRAP_SECRET"
                          className="h-10 w-full rounded-[7px] border border-white/18 bg-[#06080d] px-3 text-xs text-white placeholder:text-[#7c879b] focus:border-white/55 focus:outline-none"
                        />
                      </div>
                      {bootstrapStatus?.configured &&
                        !bootstrapStatus.permanentlyDisabled &&
                        !bootstrapStatus.adminExists &&
                        bootstrapStatus.gmailOAuthConfigured &&
                        !bootstrapStatus.gmailOAuthConnected &&
                        !bootstrapStatus.gmailBootstrapDisabled && (
                          <button
                            type="button"
                            onClick={() => void handleConnectBootstrapGmail()}
                            disabled={submitting || connectingGmail || verifyingPastedToken}
                            className="cg-btn h-9 w-full border border-[#3ad1bc]/45 bg-[#3ad1bc]/12 text-xs font-semibold text-[#cbf7ef] hover:border-[#3ad1bc]/80 disabled:opacity-50"
                          >
                            {connectingGmail ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Mail className="h-3.5 w-3.5" />
                            )}
                            <span>
                              {connectingGmail
                                ? 'Waiting for Google authorization…'
                                : 'Connect Gmail OAuth for Email Delivery'}
                            </span>
                          </button>
                        )}
                      {bootstrapStatus?.emailDeliveryConfigured && (
                        <button
                          type="button"
                          onClick={() => void handleRequestVerification()}
                          disabled={submitting || connectingGmail || verifyingPastedToken}
                          className="cg-btn h-8.5 w-full border border-white/25 bg-white/[0.06] text-xs font-medium text-white hover:border-white/50 disabled:opacity-50"
                        >
                          Send email verification token
                        </button>
                      )}
                    </>
                  )}

                  <div>
                    <div className="mb-1 flex items-center justify-between gap-2">
                      <label className="text-xs font-semibold text-[#d2dae8]">
                        {mode === 'bootstrap'
                          ? 'Verified email token'
                          : mode === 'invite'
                            ? 'One-time invitation token'
                            : 'One-time passcode reset token'}
                      </label>
                      {mode === 'bootstrap' && (
                        <span
                          className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10.5px] font-semibold ${
                            verificationState === 'verified'
                              ? 'bg-emerald-500/15 text-emerald-300'
                              : verificationState === 'verifying'
                                ? 'bg-sky-500/15 text-sky-300'
                                : verificationState === 'failed'
                                  ? 'bg-[#f27786]/15 text-[#ffd6dc]'
                                  : 'bg-white/10 text-[#b7c2d6]'
                          }`}
                        >
                          {verificationState === 'verified' ? (
                            <>
                              <CheckCircle2 className="h-3 w-3" />
                              <span>
                                Verified{verifiedEmailHint ? ` (${verifiedEmailHint})` : ''}
                              </span>
                            </>
                          ) : verificationState === 'verifying' ? (
                            <>
                              <Loader2 className="h-3 w-3 animate-spin" />
                              <span>Verifying…</span>
                            </>
                          ) : verificationState === 'failed' ? (
                            <>
                              <AlertCircle className="h-3 w-3" />
                              <span>Failed — request fresh link</span>
                            </>
                          ) : (
                            <span>Unverified</span>
                          )}
                        </span>
                      )}
                    </div>
                    <div className="flex gap-2">
                      <input
                        type="password"
                        required
                        minLength={32}
                        autoComplete="off"
                        spellCheck={false}
                        value={mode === 'bootstrap' ? bootstrapToken : otherToken}
                        onChange={(e) => {
                          const nextVal = e.target.value;
                          if (mode === 'bootstrap') {
                            setBootstrapToken(nextVal);
                            setVerificationState('unverified');
                            setVerifiedAt(null);
                            setVerifiedEmailHint(null);
                            clearVerifiedBootstrapSession(getSessionStorageSafe());
                          } else {
                            setOtherToken(nextVal);
                          }
                        }}
                        placeholder={
                          mode === 'bootstrap'
                            ? 'Auto-filled when link is verified, or paste token and verify'
                            : 'Paste single-use token'
                        }
                        className="font-mono-tabular h-10 flex-1 rounded-[7px] border border-white/18 bg-[#06080d] px-3 text-xs text-white placeholder:text-[#7c879b] focus:border-white/55 focus:outline-none"
                      />
                      {mode === 'bootstrap' &&
                        verificationState !== 'verified' &&
                        bootstrapToken.trim().length >= 32 && (
                          <button
                            type="button"
                            disabled={verifyingPastedToken || submitting}
                            onClick={() => void handleVerifyPastedToken()}
                            className="cg-btn h-10 shrink-0 border border-[#3ad1bc]/45 bg-[#3ad1bc]/12 px-3 text-xs font-semibold text-[#cbf7ef] hover:border-[#3ad1bc]/80 disabled:opacity-50"
                          >
                            {verifyingPastedToken ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              'Verify token'
                            )}
                          </button>
                        )}
                    </div>
                    {mode === 'bootstrap' && verificationState === 'verified' && verifiedAt && (
                      <p className="mt-1 text-[11px] text-emerald-300/90">
                        Confirmed at {new Date(verifiedAt).toLocaleTimeString()}.
                      </p>
                    )}
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[#d2dae8]">
                      {mode === 'reset' ? 'Current Admin password' : 'Create Admin password (10+ chars)'}
                    </label>
                    <input
                      type="password"
                      required
                      minLength={mode === 'reset' ? 1 : 10}
                      maxLength={128}
                      autoComplete={mode === 'reset' ? 'current-password' : 'new-password'}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder={mode === 'reset' ? 'Enter current password' : 'Minimum 10 characters'}
                      className="h-10 w-full rounded-[7px] border border-white/18 bg-[#06080d] px-3 text-xs text-white placeholder:text-[#7c879b] focus:border-white/55 focus:outline-none"
                    />
                  </div>

                  {mode !== 'reset' && (
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-[#d2dae8]">
                        Confirm password
                      </label>
                      <input
                        type="password"
                        required
                        minLength={10}
                        maxLength={128}
                        autoComplete="new-password"
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        placeholder="Re-enter password"
                        className="h-10 w-full rounded-[7px] border border-white/18 bg-[#06080d] px-3 text-xs text-white placeholder:text-[#7c879b] focus:border-white/55 focus:outline-none"
                      />
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={
                      submitting ||
                      (mode === 'bootstrap' &&
                        Boolean(
                          !bootstrapStatus?.configured ||
                            bootstrapStatus?.permanentlyDisabled ||
                            bootstrapStatus?.adminExists,
                        ))
                    }
                    className="cg-btn mt-2 h-11 w-full border border-white bg-[linear-gradient(180deg,#ffffff_0%,#e8ebf2_52%,#ced4e0_100%)] text-sm font-semibold text-[#0d1017] disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
                    <span>
                      {mode === 'bootstrap'
                        ? 'Complete Initial Admin Setup'
                        : mode === 'invite'
                          ? 'Activate Admin Account'
                          : 'Generate New 10-Digit Passcode'}
                    </span>
                  </button>
                </form>
              </>
            )}
          </div>
        </main>
      </div>
    </div>
  );
}
