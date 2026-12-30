import {
  ArrowLeft,
  BookOpen,
  CheckCircle2,
  Eye,
  EyeOff,
  GraduationCap,
  KeyRound,
  Loader2,
  Lock,
  LogOut,
  Mail,
  ShieldCheck,
  User,
  X,
} from 'lucide-react';
import { FormEvent, useEffect, useState } from 'react';
import { useAuth } from '../../contexts/AuthContext';
import { apiClient, ApiError, PublicUser } from '../../utils/apiClient';
import { AmbientMediaBackground } from '../landing/AmbientMediaBackground';

export type AuthTab = 'login' | 'register' | 'forgot' | 'reset';
export type LoginRoleTab = 'STUDENT' | 'TEACHER' | 'ADMIN';

interface AuthModalProps {
  open: boolean;
  onClose: () => void;
  onNotify: (msg: string) => void;
  variant?: 'modal' | 'fullscreen';
  initialTab?: AuthTab;
  onOpenWorkspace?: () => void;
  onAuthSuccess?: (user: PublicUser) => void;
  onOpenAdminSetup?: (mode?: 'bootstrap' | 'invite' | 'reset') => void;
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const ROLE_TABS: Array<{
  id: LoginRoleTab;
  label: string;
  submitLabel: string;
}> = [
  {
    id: 'STUDENT',
    label: 'Student',
    submitLabel: 'Sign In as Student',
  },
  {
    id: 'TEACHER',
    label: 'Teacher',
    submitLabel: 'Sign In as Teacher',
  },
  {
    id: 'ADMIN',
    label: 'Admin',
    submitLabel: 'Sign In as Admin',
  },
];

function formatAuthError(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.isServiceUnavailable) {
      return `${err.message} Real authentication is temporarily unavailable.`;
    }
    return err.message;
  }
  if (err instanceof Error && err.message.trim()) {
    return err.message;
  }
  return 'Authentication request failed. Please try again.';
}

export function AuthModal({
  open,
  onClose,
  onNotify,
  variant = 'modal',
  initialTab = 'login',
  onOpenWorkspace,
  onAuthSuccess,
  onOpenAdminSetup,
}: AuthModalProps) {
  const {
    status,
    user,
    isAuthenticated,
    isVerifying,
    sessionError,
    clearSessionError,
    login,
    register,
    verifyStudentEmail,
    logout,
    forgotPassword,
    resetPassword,
  } = useAuth();

  const [tab, setTab] = useState<AuthTab>(initialTab);
  const [loginRole, setLoginRole] = useState<LoginRoleTab>('STUDENT');
  const [name, setName] = useState('');
  const [collegeStudentId, setCollegeStudentId] = useState('');
  const [courseCode, setCourseCode] = useState<'BCA' | 'BBA' | 'BCOM'>('BCA');
  const [studentOtp, setStudentOtp] = useState('');
  const [verificationPending, setVerificationPending] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [resetToken, setResetToken] = useState('');
  const [adminPasscode, setAdminPasscode] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showPasscode, setShowPasscode] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [initialBootstrapAvailable, setInitialBootstrapAvailable] = useState(false);

  useEffect(() => {
    if (!open) return;
    let active = true;
    setInitialBootstrapAvailable(false);
    void apiClient.get<{ allowed: boolean; configured: boolean; adminExists: boolean; permanentlyDisabled?: boolean }>('/auth/bootstrap-status', { skipAuth: true })
      .then((status) => {
        if (active) setInitialBootstrapAvailable(Boolean(status.allowed && status.configured && !status.adminExists && !status.permanentlyDisabled));
      })
      .catch(() => { if (active) setInitialBootstrapAvailable(false); });
    return () => { active = false; };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    setTab(initialTab);
    setLoginRole('STUDENT');
    setName('');
    setCollegeStudentId('');
    setCourseCode('BCA');
    setStudentOtp('');
    setVerificationPending(false);
    setEmail('');
    setErrorMessage(null);
    setSuccessMessage(null);
    setPassword('');
    setConfirmPassword('');
    setResetToken('');
    setAdminPasscode('');
    setShowPassword(false);
    setShowPasscode(false);
  }, [open, initialTab]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) {
        onClose();
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [open, onClose, submitting]);

  if (!open) return null;

  const isBusy = submitting || isVerifying;
  const activeRoleMeta = ROLE_TABS.find((r) => r.id === loginRole) ?? ROLE_TABS[0];

  const switchRole = (nextRole: LoginRoleTab) => {
    if (isBusy || nextRole === loginRole) return;
    setLoginRole(nextRole);
    setErrorMessage(null);
    setSuccessMessage(null);
    setEmail('');
    setPassword('');
    setAdminPasscode('');
    setShowPassword(false);
    setShowPasscode(false);
  };

  const switchTab = (next: AuthTab) => {
    if (isBusy) return;
    setTab(next);
    setErrorMessage(null);
    setSuccessMessage(null);
    setPassword('');
    setConfirmPassword('');
    setResetToken('');
    setAdminPasscode('');
    setShowPassword(false);
    setShowPasscode(false);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (isBusy) return;

    setErrorMessage(null);
    setSuccessMessage(null);
    clearSessionError();

    const trimmedEmail = email.trim().toLowerCase();
    const trimmedName = name.trim();

    if (tab === 'login') {
      if (!EMAIL_PATTERN.test(trimmedEmail)) {
        setErrorMessage('Please enter a valid email address.');
        return;
      }
      if (!password || password.length > 128) {
        setErrorMessage('Please enter your password (1–128 characters).');
        return;
      }

      if (loginRole === 'ADMIN' && !/^\d{10}$/.test(adminPasscode)) {
        setErrorMessage('Enter your exact 10-digit numeric Admin security passcode.');
        return;
      }

      setSubmitting(true);
      try {
        const verifiedUser = await login(
          trimmedEmail,
          password,
          loginRole === 'ADMIN' ? adminPasscode : undefined,
          loginRole,
        );
        setPassword('');
        setAdminPasscode('');
        setShowPassword(false);
        setShowPasscode(false);
        onNotify(`Signed in as ${verifiedUser.name} (${verifiedUser.role}).`);
        if (onAuthSuccess) {
          onAuthSuccess(verifiedUser);
        } else {
          onClose();
        }
      } catch (err) {
        setPassword('');
        setAdminPasscode('');
        setErrorMessage(formatAuthError(err));
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (tab === 'register') {
      setSubmitting(true);
      try {
        if (verificationPending) {
          if (!/^[0-9]{6}$/.test(studentOtp)) {
            setErrorMessage('Enter the 6-digit code sent to your email.');
            return;
          }
          const verifiedUser = await verifyStudentEmail(trimmedEmail, studentOtp);
          setPassword('');
          setStudentOtp('');
          setName('');
          setCollegeStudentId('');
          setVerificationPending(false);
          setShowPassword(false);
          onNotify(`Student account activated for ${verifiedUser.name}.`);
          if (onAuthSuccess) onAuthSuccess(verifiedUser);
          else onClose();
          return;
        }
        if (trimmedName.length < 2 || trimmedName.length > 80) {
          setErrorMessage('Full name must be between 2 and 80 characters.');
          return;
        }
        if (!EMAIL_PATTERN.test(trimmedEmail) || trimmedEmail.length > 160) {
          setErrorMessage('Please enter a valid email address.');
          return;
        }
        if (collegeStudentId.trim().length < 2) {
          setErrorMessage('Enter your college ID or roll number.');
          return;
        }
        if (password.length < 8 || password.length > 128) {
          setErrorMessage('Password must be between 8 and 128 characters.');
          return;
        }
        const result = await register(trimmedName, trimmedEmail, password, collegeStudentId, courseCode);
        setVerificationPending(result.verificationRequired);
        setSuccessMessage('A 6-digit verification code has been sent to your email. Enter it below to activate your account.');
        setPassword('');
      } catch (err) {
        setErrorMessage(formatAuthError(err));
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (tab === 'forgot') {
      if (!EMAIL_PATTERN.test(trimmedEmail) || trimmedEmail.length > 160) {
        setErrorMessage('Please enter a valid email address.');
        return;
      }

      setSubmitting(true);
      try {
        const result = await forgotPassword(trimmedEmail);
        setSuccessMessage(
          result.emailDeliveryConfigured
            ? 'If an active account exists for this email, a single-use password reset link has been sent.'
            : 'If an active account exists for this email, a single-use reset token was generated on the server. Email delivery is not active yet in this environment.',
        );
      } catch (err) {
        setErrorMessage(formatAuthError(err));
      } finally {
        setSubmitting(false);
      }
      return;
    }

    // Reset password flow
    const trimmedToken = resetToken.trim();
    if (trimmedToken.length < 32 || trimmedToken.length > 256) {
      setErrorMessage('Reset token must be between 32 and 256 characters.');
      return;
    }
    if (password.length < 8 || password.length > 128) {
      setErrorMessage('New password must be between 8 and 128 characters.');
      return;
    }
    if (password !== confirmPassword) {
      setErrorMessage('New password and confirmation do not match.');
      return;
    }

    setSubmitting(true);
    try {
      const result = await resetPassword(trimmedToken, password);
      setResetToken('');
      setPassword('');
      setConfirmPassword('');
      setShowPassword(false);
      if (result.reset) {
        setTab('login');
        setSuccessMessage('Password updated successfully. Please sign in with your new password.');
        onNotify('Password updated. Please sign in.');
      }
    } catch (err) {
      setResetToken('');
      setPassword('');
      setConfirmPassword('');
      setErrorMessage(formatAuthError(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleSignOut = async () => {
    if (submitting) return;
    setSubmitting(true);
    try {
      await logout();
      setErrorMessage(null);
      setSuccessMessage('Signed out safely.');
      onNotify('Signed out.');
    } finally {
      setSubmitting(false);
    }
  };

  const heading = isAuthenticated
    ? 'Active campus session'
    : tab === 'login'
      ? 'Sign in to CampusGenie'
      : tab === 'register'
        ? 'Create Student account'
        : tab === 'forgot'
          ? 'Forgot password'
          : 'Reset password';

  const subtitle = isAuthenticated
    ? 'KLE College of BCA · Gokak'
    : tab === 'login'
      ? 'KLE College of BCA · Gokak — Unified Campus Portal'
      : tab === 'register'
        ? 'Public registration creates a Student account only'
        : tab === 'forgot'
          ? 'Request a single-use password recovery token'
          : 'Apply your single-use token to set a new password';

  const renderRoleIcon = (roleId: LoginRoleTab, active: boolean) => {
    const cls = `h-3.5 w-3.5 shrink-0 ${active ? 'text-[#0a0f1d]' : 'text-[#9aa7bd]'}`;
    if (roleId === 'STUDENT') return <GraduationCap className={cls} />;
    if (roleId === 'TEACHER') return <BookOpen className={cls} />;
    return <ShieldCheck className={cls} />;
  };

  const cardContent = (
    <div
      onClick={(e) => e.stopPropagation()}
      className="cg-enter relative w-full max-w-[464px] overflow-hidden rounded-[20px] border border-white/16 bg-[linear-gradient(165deg,rgba(15,23,42,0.92)_0%,rgba(8,12,24,0.94)_58%,rgba(5,8,16,0.96)_100%)] p-6 text-[#f2f5fa] shadow-[0_32px_90px_rgba(0,0,0,0.82),inset_0_1px_0_rgba(255,255,255,0.16)] backdrop-blur-2xl sm:p-8"
    >
      {/* Subtle overhead ambient key light inside glass edge */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-24 left-1/2 h-44 w-72 -translate-x-1/2 rounded-full bg-[#f59e0b]/12 blur-3xl"
      />

      <div className="relative">
        <div className="mb-5 flex items-start justify-between gap-4">
          <div className="min-w-0">
            <p className="text-[11.5px] font-medium tracking-wide text-[#d4b062]">
              CampusGenie
            </p>
            <h2
              id="auth-modal-title"
              className="font-display mt-1 text-[25px] font-semibold leading-tight tracking-[-0.02em] text-white sm:text-[27px]"
            >
              {heading}
            </h2>
            <p className="mt-1 text-[12.5px] leading-snug text-[#9ca8bd]">
              {subtitle}
            </p>
          </div>

          {variant === 'modal' && (
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              aria-label="Close authentication dialog"
              className="grid h-9 w-9 shrink-0 place-items-center rounded-[10px] border border-white/14 bg-white/[0.04] text-[#b4bdce] transition-colors hover:border-white/35 hover:bg-white/[0.09] hover:text-white disabled:opacity-50"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        {isVerifying && (
          <div
            role="status"
            aria-live="polite"
            className="mb-4 flex items-center gap-2.5 rounded-[11px] border border-white/16 bg-white/[0.05] px-3.5 py-2.5 text-[12.5px] text-[#e6ebf5]"
          >
            <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[#facc15]" />
            <span>Verifying your campus session with the server…</span>
          </div>
        )}

        {sessionError && !errorMessage && (
          <div
            role="alert"
            className="mb-4 rounded-[11px] border border-[#f27786]/40 bg-[#f27786]/12 px-3.5 py-2.5 text-[12.5px] leading-relaxed text-[#ffd6dc]"
          >
            {sessionError}
          </div>
        )}

        {isAuthenticated && user ? (
          <div className="space-y-4">
            <div className="rounded-[12px] border border-white/14 bg-[#060a14]/80 p-4">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="truncate text-[15px] font-semibold text-white">{user.name}</p>
                  <p className="truncate text-[12.5px] text-[#a7b0c0]">{user.email}</p>
                </div>
                <span className="inline-flex shrink-0 items-center gap-1.5 text-[12px] font-semibold text-[#fcd34d]">
                  <ShieldCheck className="h-3.5 w-3.5" />
                  {user.role}
                </span>
              </div>
              <p className="mt-2.5 text-[12px] leading-relaxed text-[#9ea8ba]">
                Session authenticated by the CampusGenie server ({status}).
              </p>
            </div>

            <div className="flex flex-col gap-2.5 sm:flex-row">
              {onOpenWorkspace ? (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenWorkspace();
                  }}
                  className="cg-btn h-11 flex-1 rounded-[11px] border border-[#fde047]/60 bg-[linear-gradient(180deg,#fde047_0%,#f59e0b_100%)] px-4 text-[13.5px] font-semibold text-[#0a0f1d] shadow-[0_8px_24px_rgba(245,158,11,0.28)] hover:brightness-105"
                >
                  Open Workspace
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onClose}
                  className="cg-btn h-11 flex-1 rounded-[11px] border border-[#fde047]/60 bg-[linear-gradient(180deg,#fde047_0%,#f59e0b_100%)] px-4 text-[13.5px] font-semibold text-[#0a0f1d] shadow-[0_8px_24px_rgba(245,158,11,0.28)] hover:brightness-105"
                >
                  Continue
                </button>
              )}
              <button
                type="button"
                onClick={() => void handleSignOut()}
                disabled={submitting}
                className="cg-btn h-11 rounded-[11px] border border-white/20 bg-white/[0.06] px-4 text-[13.5px] font-medium text-white hover:border-white/45 disabled:opacity-50"
              >
                {submitting ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <LogOut className="h-4 w-4" />
                )}
                <span>Sign out</span>
              </button>
            </div>
          </div>
        ) : (
          <>
            {tab === 'login' ? (
              <div
                role="tablist"
                aria-label="Select campus role"
                className="mb-5 grid grid-cols-3 gap-1.5 rounded-[12px] border border-white/12 bg-[#050811]/90 p-1.5 shadow-inner"
              >
                {ROLE_TABS.map((roleItem) => {
                  const active = loginRole === roleItem.id;
                  return (
                    <button
                      key={roleItem.id}
                      type="button"
                      role="tab"
                      disabled={isBusy}
                      aria-selected={active}
                      onClick={() => switchRole(roleItem.id)}
                      className={`flex h-10 items-center justify-center gap-1.5 whitespace-nowrap rounded-[9px] px-2 text-[13px] transition-all duration-200 disabled:opacity-60 ${
                        active
                          ? 'bg-[linear-gradient(180deg,#fde047_0%,#f59e0b_100%)] font-semibold text-[#0a0f1d] shadow-[0_6px_18px_rgba(245,158,11,0.32),inset_0_1px_0_rgba(255,255,255,0.45)]'
                          : 'font-medium text-[#a3b0c4] hover:bg-white/[0.05] hover:text-white'
                      }`}
                    >
                      {renderRoleIcon(roleItem.id, active)}
                      <span>{roleItem.label}</span>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="mb-4">
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => switchTab('login')}
                  className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-[#fcd34d] transition-colors hover:text-[#fde68a] disabled:opacity-50"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  <span>Back to role sign in</span>
                </button>
              </div>
            )}

            {errorMessage && (
              <div
                role="alert"
                aria-live="assertive"
                className="mb-4 rounded-[11px] border border-[#f27786]/40 bg-[#f27786]/12 px-3.5 py-2.5 text-[12.5px] leading-relaxed text-[#ffd6dc]"
              >
                {errorMessage}
              </div>
            )}

            {successMessage && (
              <div
                role="status"
                aria-live="polite"
                className="mb-4 flex items-start gap-2 rounded-[11px] border border-[#3ad1bc]/35 bg-[#3ad1bc]/10 px-3.5 py-2.5 text-[12.5px] leading-relaxed text-[#cbf7ef]"
              >
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#3ad1bc]" />
                <span>{successMessage}</span>
              </div>
            )}

            <form
              key={tab === 'login' ? `login-${loginRole}` : tab}
              onSubmit={(e) => void handleSubmit(e)}
              noValidate
              className="cg-enter space-y-3.5 text-sm"
            >
              {tab === 'register' && !verificationPending && (
                <>
                  <div>
                    <label htmlFor="auth-name" className="mb-1.5 block text-[12px] font-semibold text-[#d2dae8]">Full name</label>
                    <input id="auth-name" type="text" required minLength={2} maxLength={80} disabled={isBusy} autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Your full name" className="h-11 w-full rounded-[11px] border border-white/15 bg-[#050811]/90 px-3.5 text-[13.5px] text-white placeholder:text-[#78849b] focus:border-[#f59e0b]/75 focus:outline-none disabled:opacity-60" />
                  </div>
                  <div>
                    <label htmlFor="auth-college-id" className="mb-1.5 block text-[12px] font-semibold text-[#d2dae8]">College ID / Roll number</label>
                    <input id="auth-college-id" type="text" required maxLength={40} disabled={isBusy} value={collegeStudentId} onChange={(e) => setCollegeStudentId(e.target.value)} placeholder="Enter your college ID" className="h-11 w-full rounded-[11px] border border-white/15 bg-[#050811]/90 px-3.5 text-[13.5px] text-white placeholder:text-[#78849b] focus:border-[#f59e0b]/75 focus:outline-none disabled:opacity-60" />
                  </div>
                  <div>
                    <label htmlFor="auth-course" className="mb-1.5 block text-[12px] font-semibold text-[#d2dae8]">Your course</label>
                    <select id="auth-course" required disabled={isBusy} value={courseCode} onChange={(e) => setCourseCode(e.target.value as 'BCA' | 'BBA' | 'BCOM')} className="h-11 w-full rounded-[11px] border border-white/15 bg-[#050811]/90 px-3.5 text-[13.5px] text-white focus:border-[#f59e0b]/75 focus:outline-none">
                      <option value="BCA">BCA</option><option value="BBA">BBA</option><option value="BCOM">B.Com</option>
                    </select>
                  </div>
                </>
              )}
              {tab === 'register' && verificationPending && (
                <div>
                  <label htmlFor="auth-student-otp" className="mb-1.5 block text-[12px] font-semibold text-[#fde68a]">Email verification code</label>
                  <input id="auth-student-otp" type="text" inputMode="numeric" pattern="[0-9]{6}" required minLength={6} maxLength={6} disabled={isBusy} autoComplete="one-time-code" value={studentOtp} onChange={(e) => setStudentOtp(e.target.value.replace(/\D/g, '').slice(0, 6))} placeholder="Enter 6-digit code" className="font-mono-tabular h-11 w-full rounded-[11px] border border-[#f59e0b]/40 bg-[#050811]/90 px-3.5 text-[16px] tracking-[0.35em] text-white placeholder:text-[#78849b] focus:border-[#f59e0b]/75 focus:outline-none" />
                  <p className="mt-2 text-[11px] text-[#aeb9cb]">Check your email. The code expires after 10 minutes.</p>
                </div>
              )}

              {tab !== 'reset' && (
                <div>
                  <label
                    htmlFor="auth-email"
                    className="mb-1.5 block text-[12px] font-semibold text-[#d2dae8]"
                  >
                    Email address
                  </label>
                  <div className="relative">
                    <Mail
                      aria-hidden="true"
                      className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#7f8ca3]"
                    />
                    <input
                      id="auth-email"
                      type="email"
                      required
                      maxLength={160}
                      disabled={isBusy || (tab === 'register' && verificationPending)}
                      autoComplete="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="Enter your email address"
                      className="h-11 w-full rounded-[11px] border border-white/15 bg-[#050811]/90 pl-10 pr-3.5 text-[13.5px] text-white placeholder:text-[#78849b] transition-colors focus:border-[#f59e0b]/75 focus:outline-none disabled:opacity-60"
                    />
                  </div>
                </div>
              )}

              {tab === 'reset' && (
                <div>
                  <label
                    htmlFor="auth-token"
                    className="mb-1.5 block text-[12px] font-semibold text-[#d2dae8]"
                  >
                    Reset token
                  </label>
                  <div className="relative">
                    <KeyRound
                      aria-hidden="true"
                      className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#7f8ca3]"
                    />
                    <input
                      id="auth-token"
                      type="text"
                      required
                      minLength={32}
                      maxLength={256}
                      disabled={isBusy}
                      autoComplete="off"
                      spellCheck={false}
                      value={resetToken}
                      onChange={(e) => setResetToken(e.target.value)}
                      placeholder="Single-use token (32–256 characters)"
                      className="font-mono-tabular h-11 w-full rounded-[11px] border border-white/15 bg-[#050811]/90 pl-10 pr-3.5 text-[12.5px] text-white placeholder:text-[#78849b] transition-colors focus:border-[#f59e0b]/75 focus:outline-none disabled:opacity-60"
                    />
                  </div>
                </div>
              )}

              {(tab === 'login' || (tab === 'register' && !verificationPending) || tab === 'reset') && (
                <div>
                  <label
                    htmlFor="auth-password"
                    className="mb-1.5 block text-[12px] font-semibold text-[#d2dae8]"
                  >
                    {tab === 'reset' ? 'New password' : 'Password'}
                  </label>
                  <div className="relative">
                    <Lock
                      aria-hidden="true"
                      className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#7f8ca3]"
                    />
                    <input
                      id="auth-password"
                      type={showPassword ? 'text' : 'password'}
                      required
                      minLength={tab === 'login' ? 1 : 8}
                      maxLength={128}
                      disabled={isBusy}
                      autoComplete={tab === 'login' ? 'current-password' : 'new-password'}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder={tab === 'login' ? 'Enter your password' : 'Minimum 8 characters'}
                      className="h-11 w-full rounded-[11px] border border-white/15 bg-[#050811]/90 pl-10 pr-10 text-[13.5px] text-white placeholder:text-[#78849b] transition-colors focus:border-[#f59e0b]/75 focus:outline-none disabled:opacity-60"
                    />
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => setShowPassword((prev) => !prev)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-2.5 top-1/2 grid h-8 w-8 -translate-y-1/2 place-items-center rounded-[8px] text-[#8d99b0] transition-colors hover:bg-white/[0.06] hover:text-white"
                    >
                      {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>
              )}

              {/* Mandatory 10-digit security passcode — rendered ONLY on the Admin tab */}
              {tab === 'login' && loginRole === 'ADMIN' && (
                <div>
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <label
                      htmlFor="auth-admin-passcode"
                      className="block text-[12px] font-semibold text-[#fde68a]"
                    >
                      Admin security passcode (10 digits)
                    </label>
                    <span className="font-mono-tabular text-[11px] text-[#9eaac0]">
                      {adminPasscode.length}/10 digits
                    </span>
                  </div>
                  <div className="relative">
                    <KeyRound
                      aria-hidden="true"
                      className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#eab308]"
                    />
                    <input
                      id="auth-admin-passcode"
                      type={showPasscode ? 'text' : 'password'}
                      inputMode="numeric"
                      pattern="\d{10}"
                      required
                      minLength={10}
                      maxLength={10}
                      disabled={isBusy}
                      autoComplete="one-time-code"
                      value={adminPasscode}
                      onChange={(e) =>
                        setAdminPasscode(e.target.value.replace(/\D/g, '').slice(0, 10))
                      }
                      placeholder="10-digit numeric passcode (leading 0s allowed)"
                      className="font-mono-tabular h-11 w-full rounded-[11px] border border-[#f59e0b]/40 bg-[#050811]/90 pl-10 pr-10 text-[13.5px] tracking-[0.14em] text-white placeholder:tracking-normal placeholder:text-[#78849b] transition-colors focus:border-[#facc15] focus:outline-none disabled:opacity-60"
                    />
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => setShowPasscode((prev) => !prev)}
                      aria-label={showPasscode ? 'Hide Admin passcode' : 'Show Admin passcode'}
                      className="absolute right-2.5 top-1/2 grid h-8 w-8 -translate-y-1/2 place-items-center rounded-[8px] text-[#8d99b0] transition-colors hover:bg-white/[0.06] hover:text-white"
                    >
                      {showPasscode ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>
              )}

              {tab === 'login' && (
                <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5 text-[12px]">
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => switchTab('forgot')}
                    className="font-medium text-[#cbd5e1] underline-offset-4 transition-colors hover:text-[#fde047] hover:underline disabled:opacity-50"
                  >
                    Forgot password?
                  </button>

                  {loginRole === 'ADMIN' && onOpenAdminSetup && initialBootstrapAvailable && (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => {
                        onClose();
                        onOpenAdminSetup('bootstrap');
                      }}
                      className="font-medium text-[#9aa7bd] underline-offset-4 transition-colors hover:text-white hover:underline disabled:opacity-50"
                    >
                      Initial setup / recovery
                    </button>
                  )}
                </div>
              )}

              {tab === 'reset' && (
                <div>
                  <label
                    htmlFor="auth-confirm"
                    className="mb-1.5 block text-[12px] font-semibold text-[#d2dae8]"
                  >
                    Confirm new password
                  </label>
                  <div className="relative">
                    <Lock
                      aria-hidden="true"
                      className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#7f8ca3]"
                    />
                    <input
                      id="auth-confirm"
                      type="password"
                      required
                      minLength={8}
                      maxLength={128}
                      disabled={isBusy}
                      autoComplete="new-password"
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="Re-enter new password"
                      className="h-11 w-full rounded-[11px] border border-white/15 bg-[#050811]/90 pl-10 pr-3.5 text-[13.5px] text-white placeholder:text-[#78849b] transition-colors focus:border-[#f59e0b]/75 focus:outline-none disabled:opacity-60"
                    />
                  </div>
                </div>
              )}

              {tab === 'register' && (
                <p className="text-[12px] leading-relaxed text-[#9ea8ba]">
                  Public registration creates a <strong className="font-semibold text-white">Student</strong>{' '}
                  account only. Faculty and Administrator accounts are invitation-only.
                </p>
              )}

              <button
                type="submit"
                disabled={isBusy}
                className="cg-btn mt-1 h-11 w-full rounded-[11px] border border-[#fde047]/65 bg-[linear-gradient(180deg,#fde047_0%,#f59e0b_100%)] text-[14px] font-semibold text-[#0a0f1d] shadow-[0_10px_26px_rgba(245,158,11,0.28),inset_0_1px_0_rgba(255,255,255,0.45)] transition-all hover:brightness-105 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {isBusy && <Loader2 className="h-4 w-4 animate-spin" />}
                <span>
                  {submitting
                    ? tab === 'login'
                      ? 'Signing in…'
                      : tab === 'register'
                        ? 'Creating Student account…'
                        : tab === 'forgot'
                          ? 'Sending request…'
                          : 'Updating password…'
                    : tab === 'login'
                      ? activeRoleMeta.submitLabel
                      : tab === 'register'
                        ? 'Create Student Account'
                        : tab === 'forgot'
                          ? 'Send reset instructions'
                          : 'Update password'}
                </span>
              </button>

              {tab === 'login' && loginRole === 'STUDENT' && (
                <div className="border-t border-white/10 pt-3.5 text-center text-[12.5px] text-[#9ca8bd]">
                  New student?{' '}
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => switchTab('register')}
                    className="font-semibold text-[#fcd34d] underline-offset-4 transition-colors hover:text-[#fde68a] hover:underline disabled:opacity-50"
                  >
                    Create Student Account
                  </button>
                </div>
              )}

              {tab === 'login' && loginRole === 'TEACHER' && (
                <p className="border-t border-white/10 pt-3.5 text-[12px] leading-relaxed text-[#9ca8bd]">
                  <strong className="font-semibold text-[#e2e8f0]">Invitation-only account policy:</strong>{' '}
                  Teacher accounts cannot be created through public sign-up and are provisioned
                  exclusively by a College Administrator.
                </p>
              )}

              {tab === 'login' && loginRole === 'ADMIN' && (
                <p className="border-t border-white/10 pt-3.5 text-[12px] leading-relaxed text-[#9ca8bd]">
                  Administrator sign-in verifies your email, password, and personal 10-digit
                  security passcode on the server.
                </p>
              )}

              {tab === 'forgot' && (
                <div className="border-t border-white/10 pt-3.5 text-center text-[12.5px] text-[#9ca8bd]">
                  Already received a token?{' '}
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => switchTab('reset')}
                    className="font-semibold text-[#fcd34d] underline-offset-4 transition-colors hover:text-[#fde68a] hover:underline disabled:opacity-50"
                  >
                    Enter reset token
                  </button>
                </div>
              )}
            </form>
          </>
        )}
      </div>
    </div>
  );

  if (variant === 'fullscreen') {
    return (
      <div
        className="fixed inset-0 z-[70] flex min-h-dvh flex-col overflow-y-auto bg-[#040712] text-white"
        role="dialog"
        aria-modal="true"
        aria-labelledby="auth-modal-title"
      >
        <AmbientMediaBackground variant="auth" fixed />
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 z-0 bg-[radial-gradient(ellipse_75%_60%_at_50%_40%,rgba(245,158,11,0.08)_0%,rgba(15,23,42,0.72)_45%,rgba(3,6,14,0.92)_100%)]"
        />

        <div className="relative z-10 flex min-h-dvh flex-col">
          <header className="mx-auto flex h-16 w-full max-w-[1360px] items-center justify-between gap-4 px-4 sm:px-8 lg:px-12">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="cg-btn h-9.5 border border-white/22 bg-[#070b16]/75 px-3.5 text-[13.5px] font-medium text-white backdrop-blur-md hover:border-white/55 disabled:opacity-50"
            >
              <ArrowLeft className="h-4 w-4 shrink-0" />
              <span>Back to CampusGenie</span>
            </button>

            {onOpenWorkspace && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenWorkspace();
                }}
                className="cg-btn h-9.5 border border-white/22 bg-white/[0.06] px-3.5 text-[13px] font-medium text-[#e7ecf5] backdrop-blur-md hover:border-white/55 hover:text-white"
              >
                {isAuthenticated ? 'Open Workspace' : 'Open Workspace Preview'}
              </button>
            )}
          </header>

          <main className="flex flex-1 items-center justify-center px-4 pb-12 pt-4 sm:px-6">
            {cardContent}
          </main>
        </div>
      </div>
    );
  }

  return (
    <div
      className="fixed inset-0 z-[70] grid place-items-center overflow-y-auto bg-[#03060f]/80 p-4 backdrop-blur-lg sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-modal-title"
      onClick={() => {
        if (!submitting) onClose();
      }}
    >
      {cardContent}
    </div>
  );
}
