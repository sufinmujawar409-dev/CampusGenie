import { Loader2, LogOut, Menu, Moon, ShieldCheck, Sun } from 'lucide-react';
import { AppView, ThemeMode, UserRole } from '../../types/campusgenie';
import { PublicUser } from '../../utils/apiClient';

interface TopbarProps {
  activeView: AppView;
  activeRole: UserRole;
  theme: ThemeMode;
  onToggleTheme: () => void;
  onOpenMobileMenu: () => void;
  onOpenAuth: () => void;
  authenticatedUser?: PublicUser | null;
  isVerifyingAuth?: boolean;
  onSignOut?: () => void;
}

const VIEW_LABELS: Record<AppView, string> = {
  landing: 'Overview',
  dashboard: 'Dashboard',
  academics: 'Academic Hub',
  chat: 'AI Assistant',
  planner: 'Study Planner',
  notes: 'Personal Notes',
  events: 'Campus Events',
  documents: 'Documents',
  admin: 'Governance Console',
};

const ROLE_PREFIX: Record<UserRole, string> = {
  STUDENT: 'Student',
  TEACHER: 'Teacher',
  ADMIN: 'Admin',
};

export function Topbar({
  activeView,
  activeRole,
  theme,
  onToggleTheme,
  onOpenMobileMenu,
  onOpenAuth,
  authenticatedUser = null,
  isVerifyingAuth = false,
  onSignOut,
}: TopbarProps) {
  const effectiveRole = authenticatedUser ? authenticatedUser.role : activeRole;
  const pageTitle =
    activeView === 'dashboard'
      ? `${ROLE_PREFIX[effectiveRole]} Dashboard`
      : `${ROLE_PREFIX[effectiveRole]} / ${VIEW_LABELS[activeView]}`;

  return (
    <header className="relative z-20 flex h-[52px] shrink-0 items-center justify-between gap-4 border-b border-[var(--line)] bg-[var(--surface)]/72 px-4 backdrop-blur-md dark:bg-[#0d1118]/80 sm:px-6">
      <div className="flex min-w-0 items-center gap-2.5">
        <button
          type="button"
          onClick={onOpenMobileMenu}
          aria-label="Open navigation menu"
          className="-ml-2 grid h-10 w-10 shrink-0 place-items-center rounded-[6px] text-[var(--ink)] transition-colors hover:bg-[var(--surface-hover)] lg:hidden"
        >
          <Menu className="h-5 w-5" />
        </button>
        <span className="font-display truncate whitespace-nowrap text-[17.5px] font-semibold tracking-[-0.02em] text-[var(--ink)]">
          {pageTitle}
        </span>
        {!authenticatedUser && !isVerifyingAuth && (
          <span className="hidden truncate text-xs text-[var(--muted)] md:inline">
            · Preview Mode — Demo Data
          </span>
        )}
      </div>

      <div className="flex shrink-0 items-center gap-2">
        <button
          type="button"
          onClick={onToggleTheme}
          aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`}
          className="cg-btn cg-btn-ghost h-9 px-3 text-[13px]"
        >
          {theme === 'dark' ? (
            <>
              <Sun className="h-4 w-4 shrink-0" />
              <span className="hidden sm:inline">Light</span>
            </>
          ) : (
            <>
              <Moon className="h-4 w-4 shrink-0" />
              <span className="hidden sm:inline">Dark</span>
            </>
          )}
        </button>

        {isVerifyingAuth ? (
          <span className="inline-flex h-9 items-center gap-1.5 rounded-[6px] border border-[var(--line)] bg-[var(--surface-subtle)] px-3 text-[12.5px] font-medium text-[var(--muted)]">
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
            <span className="hidden sm:inline">Verifying…</span>
          </span>
        ) : authenticatedUser ? (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onOpenAuth}
              className="cg-btn cg-btn-ghost hidden h-9 px-3 text-[12.5px] sm:inline-flex"
              title={`Verified ${authenticatedUser.role} account`}
            >
              <ShieldCheck className="h-3.5 w-3.5 text-[var(--teal)]" />
              <span className="max-w-[130px] truncate">{authenticatedUser.name}</span>
              <span className="font-mono-tabular text-[11px] text-[var(--muted)]">
                {authenticatedUser.role}
              </span>
            </button>
            {onSignOut && (
              <button
                type="button"
                onClick={onSignOut}
                className="cg-btn cg-btn-solid h-9 px-3.5 text-[13px] font-semibold"
              >
                <LogOut className="h-3.5 w-3.5 shrink-0" />
                <span>Sign out</span>
              </button>
            )}
          </div>
        ) : (
          <button
            type="button"
            onClick={onOpenAuth}
            className="cg-btn cg-btn-solid h-9 px-3.5 text-[13px] font-semibold"
          >
            Sign in
          </button>
        )}
      </div>
    </header>
  );
}
