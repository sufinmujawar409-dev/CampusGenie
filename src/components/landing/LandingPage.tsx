import { ArrowRight, ChevronDown, Loader2, LogOut, Menu, ShieldCheck, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { PublicUser } from '../../utils/apiClient';
import { AuthTab } from '../auth/AuthModal';
import { AmbientMediaBackground } from './AmbientMediaBackground';

interface LandingPageProps {
  onOpenWorkspace: () => void;
  onOpenAuth: (tab?: AuthTab) => void;
  authenticatedUser?: PublicUser | null;
  isVerifyingAuth?: boolean;
  onSignOut?: () => void;
}

const NAV_LINKS = [
  { href: '#features', label: 'Features' },
  { href: '#how-it-works', label: 'How It Works' },
  { href: '#governance', label: 'Governance' },
  { href: '#faqs', label: 'FAQs' },
] as const;

const FEATURES = [
  {
    index: '01',
    title: 'College-grounded campus Q&A',
    description:
      'Ask syllabus, examination, handbook, and schedule questions scoped specifically to KLE College of BCA, Gokak. Off-topic requests stay clearly outside campus boundaries.',
    meta: 'Verified scope · Zero guesswork',
  },
  {
    index: '02',
    title: 'Source-linked academic documents',
    description:
      'Inspect citations linking answers back to reviewed official handbooks, syllabi, timetables, and notices instead of unverified summaries.',
    meta: 'Approved PDFs · Explicit page context',
  },
  {
    index: '03',
    title: 'Structured 7-day study planner',
    description:
      'Organize subject blocks, revision windows, rest breaks, and daily targets in a balanced weekly timetable built around your real academic commitments.',
    meta: '24-hour timetable · Revision goals',
  },
  {
    index: '04',
    title: 'Private notes & unit revision',
    description:
      'Maintain personal subject notes locally, capture exam checklists, and keep private study material strictly separate from institution-wide records.',
    meta: 'Personal workspace · Role isolated',
  },
] as const;

const STEPS = [
  {
    step: '01',
    title: 'Faculty upload & security screening',
    description:
      'Authorized teachers submit official campus PDFs into private quarantine storage where structure limits and malware checks gate further processing.',
  },
  {
    step: '02',
    title: 'Administrative verification & approval',
    description:
      'College administrators inspect document versions and scan records before promoting approved official sources for campus retrieval.',
  },
  {
    step: '03',
    title: 'Grounded student answers & study organization',
    description:
      'Students receive cited guidance tied to approved campus sources—or clear honesty notices whenever a policy is missing from official documents.',
  },
] as const;

const GOVERNANCE_RULES = [
  {
    label: 'College boundary',
    value: 'KLE College of BCA, Gokak only',
  },
  {
    label: 'Public sign-up policy',
    value: 'Student accounts only (no public role elevation)',
  },
  {
    label: 'Official PDF gate',
    value: 'Quarantine storage, validation check & Admin approval',
  },
  {
    label: 'Missing record behavior',
    value: 'Explicit refusal instead of invented rules or dates',
  },
] as const;

const FAQS = [
  {
    question: 'Who is CampusGenie designed for?',
    answer:
      'CampusGenie serves students, teachers, and administrators at KLE College of BCA, Gokak—giving students cited academic clarity while keeping faculty document submission and admin governance strictly separated.',
  },
  {
    question: 'How does CampusGenie avoid fabricated college policies or dates?',
    answer:
      'Answers stay strictly inside campus boundaries and rely on reviewed institutional sources. When a rule, deadline, or event is absent from approved documents, the assistant explicitly states that it is unavailable rather than guessing.',
  },
  {
    question: 'Can anyone register as faculty or publish official circulars?',
    answer:
      'No. Public sign-up is restricted strictly to Student accounts. Teacher and Admin privileges are provisioned through authorized administrative controls, and official documents require approval before activation.',
  },
  {
    question: 'What runs in the interactive Workspace right now?',
    answer:
      'Clicking Open CampusGenie enters the local workspace preview where you can test chat conversations, citation inspection, the 7-day study planner, notes, document checks, and role previews stored locally in your browser. Live authentication will bind in the upcoming stage.',
  },
] as const;

export function LandingPage({
  onOpenWorkspace,
  onOpenAuth,
  authenticatedUser = null,
  isVerifyingAuth = false,
  onSignOut,
}: LandingPageProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [openFaq, setOpenFaq] = useState<number | null>(0);
  const menuBtnRef = useRef<HTMLButtonElement | null>(null);
  const firstDrawerLinkRef = useRef<HTMLAnchorElement | null>(null);

  useEffect(() => {
    if (!menuOpen) return;
    firstDrawerLinkRef.current?.focus();

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMenuOpen(false);
        menuBtnRef.current?.focus();
      }
    };
    const mql = window.matchMedia('(min-width: 768px)');
    const handleResize = (e: MediaQueryListEvent) => {
      if (e.matches) setMenuOpen(false);
    };

    document.addEventListener('keydown', handleKeyDown);
    mql.addEventListener('change', handleResize);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      mql.removeEventListener('change', handleResize);
      document.body.style.overflow = prevOverflow;
    };
  }, [menuOpen]);

  const closeMenu = () => setMenuOpen(false);

  return (
    <div className="relative min-h-dvh w-full bg-black text-white selection:bg-white selection:text-black">
      <AmbientMediaBackground variant="landing" fixed />

      <div className="relative z-10 flex min-h-dvh flex-col">
        {/* Top Navigation Bar */}
        <header className="sticky top-0 z-50 border-b border-white/[0.08] bg-black/55 backdrop-blur-xl">
          <div className="mx-auto flex h-16 max-w-[1360px] items-center justify-between gap-4 px-4 sm:px-8 lg:px-12">
            {/* Brand Zone (single compact lockup) */}
            <a
              href="#top"
              className="flex shrink-0 items-center gap-2.5 rounded-[6px] py-1 text-white"
            >
              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-[7px] border border-white/25 bg-[linear-gradient(135deg,#242b38_0%,#0a0d14_100%)] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.28)]">
                <svg
                  viewBox="0 0 24 24"
                  className="h-4 w-4"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.9"
                  aria-hidden="true"
                >
                  <path d="M4.5 6.5A2.5 2.5 0 0 1 7 4h4.5v15H7a2.5 2.5 0 0 0-2.5 2.5V6.5Z" />
                  <path d="M19.5 6.5A2.5 2.5 0 0 0 17 4h-4.5v15H17a2.5 2.5 0 0 1 2.5 2.5V6.5Z" />
                </svg>
              </span>
              <span className="font-display whitespace-nowrap text-[18px] font-semibold tracking-[-0.025em]">
                CampusGenie
              </span>
            </a>

            {/* Center Navigation Links (Desktop / Tablet wide) */}
            <nav
              aria-label="Primary sections"
              className="hidden items-center gap-2 md:flex"
            >
              {NAV_LINKS.map((item) => (
                <a
                  key={item.href}
                  href={item.href}
                  className="whitespace-nowrap shrink-0 rounded-[7px] border border-white/20 bg-[linear-gradient(105deg,#080a0f_0%,#1c212c_52%,#2d3444_100%)] px-3.5 py-2 text-[13.5px] font-normal tracking-[-0.01em] text-[#eef2f8] transition-all duration-200 hover:border-white/55 hover:shadow-[0_0_18px_rgba(200,215,240,0.16)]"
                >
                  {item.label}
                </a>
              ))}
            </nav>

            {/* Right Actions */}
            <div className="flex shrink-0 items-center gap-2 sm:gap-2.5">
              {isVerifyingAuth ? (
                <span className="hidden h-9.5 items-center gap-1.5 rounded-[6px] border border-white/20 bg-white/[0.05] px-3.5 text-[12.5px] font-medium text-[#b8c2d4] sm:inline-flex">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>Verifying…</span>
                </span>
              ) : authenticatedUser ? (
                <>
                  <button
                    type="button"
                    onClick={() => onOpenAuth('login')}
                    className="cg-btn hidden h-9.5 border border-white/25 bg-white/[0.07] px-3.5 text-[12.5px] font-medium text-white backdrop-blur-md hover:border-white/55 sm:inline-flex"
                  >
                    <ShieldCheck className="h-3.5 w-3.5 text-[#7cebd9]" />
                    <span className="max-w-[140px] truncate">{authenticatedUser.name}</span>
                  </button>
                  {onSignOut && (
                    <button
                      type="button"
                      onClick={onSignOut}
                      aria-label="Sign out"
                      title="Sign out"
                      className="cg-btn hidden h-9.5 border border-white/25 bg-white/[0.05] px-3 text-[12.5px] font-medium text-[#dbe2ef] hover:border-white/55 hover:text-white sm:inline-flex"
                    >
                      <LogOut className="h-3.5 w-3.5" />
                      <span className="hidden lg:inline">Sign Out</span>
                    </button>
                  )}
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => onOpenAuth('login')}
                  className="cg-btn hidden h-9.5 border border-white/30 bg-[linear-gradient(135deg,rgba(255,255,255,0.1),rgba(8,10,16,0.72)_50%,rgba(160,180,210,0.1))] px-4 text-[13.5px] font-medium text-white backdrop-blur-md hover:border-white/65 sm:inline-flex"
                >
                  Sign In
                </button>
              )}
              <button
                type="button"
                onClick={onOpenWorkspace}
                className="cg-btn h-9.5 border border-white bg-[linear-gradient(180deg,#ffffff_0%,#e8ebf2_52%,#ced4e0_100%)] px-3.5 text-[13px] font-semibold text-[#0d1017] shadow-[inset_0_1px_0_rgba(255,255,255,0.95)] hover:bg-[linear-gradient(180deg,#ffffff_0%,#f4f7ff_44%,#d8e1f4_100%)] sm:px-4 sm:text-[13.5px]"
              >
                <span className="whitespace-nowrap">Open Workspace</span>
              </button>
              <button
                ref={menuBtnRef}
                type="button"
                onClick={() => setMenuOpen((v) => !v)}
                aria-controls="landing-mobile-nav"
                aria-expanded={menuOpen}
                aria-label={menuOpen ? 'Close navigation menu' : 'Open navigation menu'}
                className="grid h-10.5 w-10.5 shrink-0 place-items-center rounded-[6px] border border-white/25 bg-black/60 text-white transition-colors hover:border-white/50 hover:bg-white/10 md:hidden"
              >
                {menuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
              </button>
            </div>
          </div>
        </header>

        {/* Accessible Mobile Navigation Drawer */}
        {menuOpen && (
          <div
            className="fixed inset-0 z-40 flex flex-col bg-black/88 px-5 pb-8 pt-24 backdrop-blur-2xl md:hidden"
            role="dialog"
            aria-modal="true"
            aria-label="Mobile navigation"
            id="landing-mobile-nav"
            onClick={closeMenu}
          >
            <nav
              aria-label="Mobile sections"
              className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center gap-3"
              onClick={(e) => e.stopPropagation()}
            >
              {NAV_LINKS.map((item, idx) => (
                <a
                  key={item.href}
                  ref={idx === 0 ? firstDrawerLinkRef : undefined}
                  href={item.href}
                  onClick={closeMenu}
                  className="flex h-13 items-center justify-between rounded-[9px] border border-white/20 bg-[linear-gradient(105deg,#090b10_0%,#191f2a_60%,#252c3b_100%)] px-4 text-[16px] font-medium text-white transition-colors hover:border-white/55"
                >
                  <span>{item.label}</span>
                  <ArrowRight className="h-4 w-4 text-[#a8b2c4]" />
                </a>
              ))}

              <div className="mt-4 grid grid-cols-1 gap-2.5 border-t border-white/12 pt-5">
                <button
                  type="button"
                  onClick={() => {
                    closeMenu();
                    onOpenWorkspace();
                  }}
                  className="cg-btn h-12 w-full border border-white bg-[linear-gradient(180deg,#ffffff_0%,#e7eaf1_52%,#ced4df_100%)] px-4 text-[15px] font-semibold text-[#0d1017]"
                >
                  Open CampusGenie
                </button>
                {authenticatedUser && onSignOut ? (
                  <button
                    type="button"
                    onClick={() => {
                      closeMenu();
                      onSignOut();
                    }}
                    className="cg-btn h-12 w-full border border-white/30 bg-white/[0.06] px-4 text-[15px] font-medium text-white hover:border-white/60"
                  >
                    Sign Out ({authenticatedUser.name})
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      closeMenu();
                      onOpenAuth('login');
                    }}
                    className="cg-btn h-12 w-full border border-white/30 bg-white/[0.06] px-4 text-[15px] font-medium text-white hover:border-white/60"
                  >
                    Sign In
                  </button>
                )}
              </div>
            </nav>
          </div>
        )}

        {/* First Fold: Hero + Truthful Capabilities */}
        <main id="top" className="flex-1">
          <section className="mx-auto flex min-h-[calc(100dvh-64px)] max-w-[1360px] flex-col justify-between px-4 pb-8 pt-10 sm:px-8 sm:pb-10 sm:pt-14 lg:px-12">
            <div className="my-auto flex flex-col items-center py-6 text-center sm:py-10">
              {/* Small Metallic Badge */}
              <div className="cg-enter inline-flex items-center gap-2 rounded-[5px] border border-white/15 bg-[linear-gradient(90deg,#595e6a_0%,#242832_54%,#0c0e13_100%)] px-3.5 py-2 text-[12.5px] font-medium tracking-[-0.01em] text-[#f1f4fa] shadow-[inset_0_1px_0_rgba(255,255,255,0.22)]">
                <svg
                  viewBox="0 0 24 24"
                  className="h-4 w-4 shrink-0 fill-white"
                  aria-hidden="true"
                >
                  <path d="M12 2.6C12.55 2.6 12.88 3.15 13.08 4.7c.62 4.7 1.52 5.6 6.22 6.22 1.55.2 2.1.53 2.1 1.08s-.55.88-2.1 1.08c-4.7.62-5.6 1.52-6.22 6.22-.2 1.55-.53 2.1-1.08 2.1s-.88-.55-1.08-2.1c-.62-4.7-1.52-5.6-6.22-6.22C3.15 12.88 2.6 12.55 2.6 12s.55-.88 2.1-1.08c4.7-.62 5.6-1.52 6.22-6.22C11.12 3.15 11.45 2.6 12 2.6Z" />
                </svg>
                <span>KLE College of BCA · Gokak</span>
              </div>

              {/* Headline */}
              <h1
                className="cg-enter mt-6 max-w-[920px] font-semibold tracking-[-0.035em] text-white"
                style={{
                  fontSize: 'clamp(2.15rem, 4.4vw, 3.85rem)',
                  lineHeight: 1.12,
                  textWrap: 'balance',
                }}
              >
                <span className="block">Your Campus Knowledge,</span>
                <span className="mt-1 block">
                  One{' '}
                  <em className="font-display font-medium italic tracking-[-0.02em] text-[#b9c2d3]">
                    Intelligent
                  </em>{' '}
                  Assistant.
                </span>
              </h1>

              {/* Subtitle / Description */}
              <p className="cg-enter mt-5 max-w-[560px] text-[15.5px] leading-[1.65] tracking-[-0.01em] text-[#a7b0c0] sm:text-[16.5px]">
                Explore verified college information, understand academic documents, and organize
                your studies with an AI assistant grounded in official campus sources.
              </p>

              {/* Hero CTAs */}
              <div className="cg-enter mt-7 flex w-full max-w-[440px] flex-col items-stretch justify-center gap-2.5 sm:w-auto sm:max-w-none sm:flex-row sm:items-center sm:gap-3">
                <button
                  type="button"
                  onClick={onOpenWorkspace}
                  className="cg-btn h-11.5 border border-white bg-[linear-gradient(180deg,#ffffff_0%,#e8ebf2_52%,#ced4e0_100%)] px-6 text-[14.5px] font-semibold text-[#0d1017] shadow-[inset_0_1px_0_rgba(255,255,255,0.95),0_0_24px_rgba(200,218,255,0.16)] hover:bg-[linear-gradient(180deg,#ffffff_0%,#f4f7ff_44%,#d8e1f4_100%)]"
                >
                  <span>Open CampusGenie</span>
                  <ArrowRight className="h-4 w-4 shrink-0" />
                </button>
                <button
                  type="button"
                  onClick={() => onOpenAuth('login')}
                  className="cg-btn h-11.5 border border-white/35 bg-[linear-gradient(135deg,rgba(255,255,255,0.12),rgba(8,10,16,0.68)_50%,rgba(160,180,210,0.1))] px-6 text-[14.5px] font-medium text-white backdrop-blur-md hover:border-white/70 hover:shadow-[0_0_22px_rgba(180,205,245,0.2)]"
                >
                  <span>Sign In</span>
                </button>
              </div>
            </div>

            {/* Bottom Hero Capability Strip (truthful, zero fabricated metrics) */}
            <div className="grid grid-cols-1 gap-4 border-t border-white/12 pt-5 text-[13.5px] text-[#dce2ed] md:grid-cols-3 md:gap-6">
              <div className="flex items-center gap-3.5 md:justify-start">
                <svg viewBox="0 0 24 24" className="h-5 w-5 shrink-0" fill="none" aria-hidden="true">
                  <rect x="3" y="3" width="18" height="18" rx="5" stroke="#e2e7f0" strokeWidth="1.5" />
                  <path d="M8 12h8M12 8v8" stroke="#ffffff" strokeWidth="1.6" strokeLinecap="round" />
                </svg>
                <span className="tracking-[-0.01em]">College-grounded answers</span>
              </div>

              <div className="flex items-center gap-3.5 md:justify-center">
                <svg viewBox="0 0 24 24" className="h-5 w-5 shrink-0" fill="none" aria-hidden="true">
                  <path
                    d="M6.5 4.5h8l3.5 3.5V19.5a1 1 0 0 1-1 1h-10.5a1 1 0 0 1-1-1v-14a1 1 0 0 1 1-1Z"
                    stroke="#e2e7f0"
                    strokeWidth="1.5"
                  />
                  <path d="M9 12h6M9 15.5h4.5" stroke="#ffffff" strokeWidth="1.5" strokeLinecap="round" />
                </svg>
                <span className="tracking-[-0.01em]">Source-linked document information</span>
              </div>

              <div className="flex items-center gap-3.5 md:justify-end">
                <svg viewBox="0 0 24 24" className="h-5 w-5 shrink-0" fill="none" aria-hidden="true">
                  <rect x="3.5" y="4.5" width="17" height="16" rx="3" stroke="#e2e7f0" strokeWidth="1.5" />
                  <path d="M3.5 9.5h17M8.5 3v3M15.5 3v3" stroke="#ffffff" strokeWidth="1.5" strokeLinecap="round" />
                </svg>
                <span className="tracking-[-0.01em]">Structured study planning</span>
              </div>
            </div>
          </section>

          {/* Features Section */}
          <section
            id="features"
            className="border-t border-white/12 bg-black/82 backdrop-blur-[2px]"
          >
            <div className="mx-auto max-w-[1360px] px-4 py-16 sm:px-8 sm:py-22 lg:px-12">
              <div className="max-w-[640px]">
                <p className="text-[12.5px] font-medium text-[#9ea8ba]">
                  Core Capabilities
                </p>
                <h2
                  className="font-display mt-2.5 text-[28px] font-semibold leading-[1.18] tracking-[-0.025em] text-white sm:text-[36px]"
                  style={{ textWrap: 'balance' }}
                >
                  Built around official campus life, study planning, and clear academic recall.
                </h2>
              </div>

              <div className="mt-10 grid grid-cols-1 gap-4 md:grid-cols-2 lg:gap-5">
                {FEATURES.map((feat) => (
                  <article
                    key={feat.index}
                    className="flex flex-col justify-between rounded-[12px] border border-white/12 bg-[linear-gradient(155deg,rgba(255,255,255,0.04)_0%,rgba(10,12,18,0.86)_100%)] p-6 transition-colors hover:border-white/28 sm:p-7"
                  >
                    <div>
                      <div className="font-mono-tabular text-[12.5px] text-[#9ea8ba]">
                        {feat.index}.
                      </div>
                      <h3 className="mt-3 text-[19px] font-semibold tracking-[-0.015em] text-white">
                        {feat.title}
                      </h3>
                      <p className="mt-2.5 text-[14.5px] leading-[1.65] text-[#a7b0c0]">
                        {feat.description}
                      </p>
                    </div>
                    <p className="mt-6 border-t border-white/10 pt-3.5 text-[12.5px] text-[#c7cfde]">
                      {feat.meta}
                    </p>
                  </article>
                ))}
              </div>
            </div>
          </section>

          {/* How It Works Section */}
          <section
            id="how-it-works"
            className="border-t border-white/12 bg-black/88"
          >
            <div className="mx-auto max-w-[1360px] px-4 py-16 sm:px-8 sm:py-22 lg:px-12">
              <div className="flex flex-col justify-between gap-6 md:flex-row md:items-end">
                <div className="max-w-[580px]">
                  <p className="text-[12.5px] font-medium text-[#9ea8ba]">How It Works</p>
                  <h2
                    className="font-display mt-2.5 text-[28px] font-semibold leading-[1.18] tracking-[-0.025em] text-white sm:text-[36px]"
                    style={{ textWrap: 'balance' }}
                  >
                    From reviewed faculty PDF to citation-backed student guidance.
                  </h2>
                </div>
                <p className="max-w-[380px] text-[14px] leading-[1.6] text-[#a7b0c0]">
                  Every official notice or syllabus passes quarantine validation and administrative
                  approval before serving answers.
                </p>
              </div>

              <div className="mt-10 grid grid-cols-1 divide-y divide-white/12 rounded-[12px] border border-white/12 bg-white/[0.02] lg:grid-cols-3 lg:divide-x lg:divide-y-0">
                {STEPS.map((item) => (
                  <div key={item.step} className="p-6 sm:p-8">
                    <span className="font-mono-tabular text-[13px] font-medium text-[#c8d1e0]">
                      {item.step}.
                    </span>
                    <h3 className="mt-3 text-[18px] font-semibold tracking-[-0.015em] text-white">
                      {item.title}
                    </h3>
                    <p className="mt-2.5 text-[14.5px] leading-[1.65] text-[#a7b0c0]">
                      {item.description}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          </section>

          {/* Governance Section */}
          <section
            id="governance"
            className="border-t border-white/12 bg-black/84"
          >
            <div className="mx-auto grid max-w-[1360px] grid-cols-1 gap-10 px-4 py-16 sm:px-8 sm:py-22 lg:grid-cols-12 lg:items-start lg:gap-12 lg:px-12">
              <div className="lg:col-span-5">
                <p className="text-[12.5px] font-medium text-[#9ea8ba]">
                  Knowledge Governance
                </p>
                <h2
                  className="font-display mt-2.5 text-[28px] font-semibold leading-[1.18] tracking-[-0.025em] text-white sm:text-[36px]"
                  style={{ textWrap: 'balance' }}
                >
                  Your College. Your Knowledge. Your AI Genie.
                </h2>
                <p className="mt-4 text-[15px] leading-[1.68] text-[#a7b0c0]">
                  Built exclusively for KLE College of BCA, Gokak. Institutional knowledge stays
                  governed by clear role separation, strict PDF validation, and honest fallback
                  notices whenever official records do not cover a question.
                </p>
                <div className="mt-7 flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={onOpenWorkspace}
                    className="cg-btn h-10.5 border border-white bg-[linear-gradient(180deg,#ffffff_0%,#e8ebf2_52%,#ced4e0_100%)] px-5 text-[13.5px] font-semibold text-[#0d1017]"
                  >
                    <span>Explore Workspace Preview</span>
                  </button>
                </div>
              </div>

              <div className="rounded-[12px] border border-white/14 bg-[linear-gradient(160deg,rgba(255,255,255,0.035)_0%,rgba(9,11,16,0.9)_100%)] lg:col-span-7">
                <div className="divide-y divide-white/10">
                  {GOVERNANCE_RULES.map((rule) => (
                    <div
                      key={rule.label}
                      className="flex flex-col justify-between gap-1.5 px-6 py-5 sm:flex-row sm:items-center sm:gap-6"
                    >
                      <span className="text-[13.5px] font-medium text-[#9ea8ba]">
                        {rule.label}
                      </span>
                      <span className="text-[14.5px] font-medium text-white sm:text-right">
                        {rule.value}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </section>

          {/* Frequently Asked Questions */}
          <section
            id="faqs"
            className="border-t border-white/12 bg-black/90"
          >
            <div className="mx-auto max-w-[960px] px-4 py-16 sm:px-8 sm:py-22">
              <div className="text-center">
                <p className="text-[12.5px] font-medium text-[#9ea8ba]">
                  Frequently Asked Questions
                </p>
                <h2
                  className="font-display mt-2.5 text-[28px] font-semibold tracking-[-0.025em] text-white sm:text-[34px]"
                  style={{ textWrap: 'balance' }}
                >
                  Practical details before you start
                </h2>
              </div>

              <div className="mt-10 divide-y divide-white/12 border-y border-white/12">
                {FAQS.map((item, index) => {
                  const isOpen = openFaq === index;
                  return (
                    <div key={item.question}>
                      <button
                        type="button"
                        onClick={() => setOpenFaq(isOpen ? null : index)}
                        aria-expanded={isOpen}
                        className="flex w-full items-center justify-between gap-4 py-5 text-left text-[15.5px] font-medium text-white transition-colors hover:text-[#d8e0ee] sm:text-[16.5px]"
                      >
                        <span>{item.question}</span>
                        <ChevronDown
                          className={`h-4.5 w-4.5 shrink-0 text-[#9ea8ba] transition-transform duration-200 ${
                            isOpen ? 'rotate-180 text-white' : ''
                          }`}
                        />
                      </button>
                      {isOpen && (
                        <p className="pb-5 pr-8 text-[14.5px] leading-[1.68] text-[#a7b0c0]">
                          {item.answer}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </section>
        </main>

        {/* Quiet Editorial Footer */}
        <footer className="border-t border-white/12 bg-black/95">
          <div className="mx-auto flex max-w-[1360px] flex-col justify-between gap-6 px-4 py-10 sm:px-8 md:flex-row md:items-center lg:px-12">
            <div>
              <div className="font-display text-[17px] font-semibold tracking-[-0.02em] text-white">
                CampusGenie
              </div>
              <p className="mt-1 text-[13px] text-[#9ea8ba]">
                Your College. Your Knowledge. Your AI Genie. · KLE College of BCA, Gokak
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-[13.5px] text-[#b4bdce]">
              {NAV_LINKS.map((item) => (
                <a
                  key={item.href}
                  href={item.href}
                  className="transition-colors hover:text-white"
                >
                  {item.label}
                </a>
              ))}
              <button
                type="button"
                onClick={() => onOpenAuth('login')}
                className="transition-colors hover:text-white"
              >
                Sign In
              </button>
              <button
                type="button"
                onClick={onOpenWorkspace}
                className="font-medium text-white transition-colors hover:text-[#d8e0ee]"
              >
                Open Workspace
              </button>
            </div>
          </div>
        </footer>
      </div>
    </div>
  );
}
