import { BookOpen, Calendar, FileCheck2, MapPin } from 'lucide-react';

interface WelcomeScreenProps {
  onSendPrompt: (prompt: string) => void;
}

const SUGGESTION_CARDS = [
  {
    id: '01',
    kind: 'rag',
    title: 'Attendance Rules',
    prompt: 'Attendance rule kya hai handbook ke hisaab se?',
    meta: 'Knowledge / RAG · Verified citations',
    icon: FileCheck2,
    iconBg: 'bg-[var(--accent-soft)] text-[var(--accent)]',
  },
  {
    id: '02',
    kind: 'planner',
    title: 'AI Study Planner',
    prompt: 'Mere liye 7 din ka study plan banao, Maths weak hai.',
    meta: 'Smart Feature · 7-day timetable',
    icon: Calendar,
    iconBg: 'bg-[var(--teal-soft)] text-[var(--teal)]',
  },
  {
    id: '03',
    kind: 'events',
    title: 'Campus Events',
    prompt: 'Is week campus me kya events hain?',
    meta: 'Function Calling · Read-only lookup',
    icon: MapPin,
    iconBg: 'bg-[var(--amber-soft)] text-[var(--amber)]',
  },
  {
    id: '04',
    kind: 'academic',
    title: 'Academic Explanation',
    prompt: 'DBMS ka Unit 3 simple language me samjhao.',
    meta: 'Conversational Chat · English / Hinglish',
    icon: BookOpen,
    iconBg: 'bg-[var(--surface-subtle)] text-[var(--ink-secondary)]',
  },
] as const;

export function WelcomeScreen({ onSendPrompt }: WelcomeScreenProps) {
  return (
    <div className="my-auto py-1 sm:py-2">
      <div className="grid grid-cols-1 items-center gap-4 border-b border-[var(--line)] pb-4 sm:grid-cols-[1fr_auto] sm:gap-6 sm:pb-5">
        <div>
          <p className="mb-1.5 text-[12.5px] font-medium text-[var(--accent)]">
            KLE College of BCA, Gokak
          </p>
          <h1 className="font-display max-w-[20ch] text-[clamp(1.75rem,3vw,2.5rem)] font-semibold leading-[1.12] tracking-[-0.025em] text-[var(--ink)] [text-wrap:balance]">
            Hi, I&apos;m Genie. How can I help you today?
          </h1>
          <p className="mt-2 max-w-[56ch] text-[14px] leading-relaxed text-[var(--muted)]">
            Your College. Your Knowledge. Your AI Genie. Ask about verified college documents, plan your week, explore approved events, or understand BCA subjects in English or Hinglish.
          </p>
        </div>

        <div
          aria-hidden="true"
          className="hidden h-24 w-24 shrink-0 place-items-center rounded-2xl border border-[var(--line)] bg-[var(--surface)] text-[var(--accent)] sm:grid"
        >
          <svg
            width="52"
            height="52"
            viewBox="0 0 80 80"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="h-13 w-13"
          >
            <rect x="10" y="10" width="60" height="60" rx="12" opacity="0.25" />
            <path d="M22 52V28a4 4 0 0 1 4-4h14v32H26a4 4 0 0 0-4 4" />
            <path d="M58 52V28a4 4 0 0 0-4-4H40v32h14a4 4 0 0 1 4 4" />
            <circle cx="40" cy="18" r="2.2" fill="currentColor" stroke="none" />
            <path d="M28 33h7M28 39h7M45 33h7M45 39h7" opacity="0.65" />
          </svg>
        </div>
      </div>

      <div className="mb-2.5 mt-4 flex items-baseline justify-between gap-3">
        <h2 className="text-[13.5px] font-semibold text-[var(--ink)]">
          Start with a campus question
        </h2>
        <span className="text-[12px] text-[var(--muted)]">
          Local preview · Not connected to live AI
        </span>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {SUGGESTION_CARDS.map((card) => {
          const Icon = card.icon;
          return (
            <button
              key={card.id}
              type="button"
              onClick={() => onSendPrompt(card.prompt)}
              className="flex flex-col items-start rounded-xl border border-[var(--line)] bg-[var(--surface)] p-4 text-left transition-all duration-150 hover:-translate-y-0.5 hover:border-[var(--accent)]"
              style={{ boxShadow: 'var(--shadow-sm)' }}
            >
              <div className="mb-2.5 flex w-full items-center justify-between">
                <span className={`grid h-8 w-8 place-items-center rounded-lg ${card.iconBg}`}>
                  <Icon className="h-[17px] w-[17px]" strokeWidth={1.8} />
                </span>
                <span className="font-mono-tabular text-[11.5px] text-[var(--muted)]">{card.id}</span>
              </div>
              <h3 className="text-[14.5px] font-semibold text-[var(--ink)]">{card.title}</h3>
              <p className="mt-1 flex-1 text-[13px] leading-snug text-[var(--muted)]">
                &ldquo;{card.prompt}&rdquo;
              </p>
              <span className="mt-2 text-[11.5px] text-[var(--muted)]">{card.meta}</span>
            </button>
          );
        })}
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--line)] pt-3 text-[12px]">
        <span className="text-[var(--muted)]">
          Verify the strict campus-only policy with an unrelated question.
        </span>
        <button
          type="button"
          onClick={() => onSendPrompt("Who won yesterday's cricket match?")}
          className="font-semibold text-[var(--accent)] underline-offset-4 hover:underline"
        >
          Test out-of-scope refusal
        </button>
      </div>
    </div>
  );
}
