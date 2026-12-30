import {
  ArrowRight,
  BookOpen,
  Calendar,
  Clock,
  FileText,
  MessageSquare,
  NotebookPen,
  Sparkles,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  AppView,
  CampusEvent,
  Conversation,
  DocumentRecord,
  PersonalNote,
  StudyPlan,
  UsageCounters,
  UsageLimits,
} from '../../types/campusgenie';
import { apiClient, ApiError, PublicUser } from '../../utils/apiClient';
import { formatFileSize } from '../../utils/pdfValidation';

interface LiveEventRecord {
  id: string;
  title: string;
  description: string;
  startDate: string;
  endDate: string;
  startTime: string;
  endTime: string;
  venue: string;
  organizer: string;
  status: string;
}

interface StudentDashboardProps {
  authenticatedUser: PublicUser | null;
  previewUserName: string;
  activePlan: StudyPlan;
  notes: PersonalNote[];
  conversations: Conversation[];
  documents: DocumentRecord[];
  previewEvents: CampusEvent[];
  usageLimits: UsageLimits;
  usageCounters: UsageCounters;
  onOpenView: (view: AppView) => void;
  onAskQuestion: (prompt: string) => void;
  onOpenAuth: () => void;
}

const STUDENT_QUICK_PROMPTS = [
  {
    title: 'Explain DBMS Normalization',
    prompt: 'DBMS ka Unit 3 simple language me samjhao.',
    context: 'Academic revision · English / Hinglish',
  },
  {
    title: 'Check Attendance Policy',
    prompt: 'Attendance rule kya hai handbook ke hisaab se?',
    context: 'Official college lookup · Grounded citations',
  },
  {
    title: 'Build 7-Day Study Timetable',
    prompt: 'Mere liye 7 din ka study plan banao, Maths weak hai.',
    context: '24-hour structured timetable',
  },
] as const;

const WEEKDAY_NAMES = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
] as const;

export function StudentDashboard({
  authenticatedUser,
  previewUserName,
  activePlan,
  notes,
  conversations,
  documents,
  previewEvents,
  usageLimits,
  usageCounters,
  onOpenView,
  onAskQuestion,
  onOpenAuth,
}: StudentDashboardProps) {
  const isLiveSession = authenticatedUser !== null;
  const displayName = authenticatedUser ? authenticatedUser.name : previewUserName;

  const [liveEvents, setLiveEvents] = useState<LiveEventRecord[]>([]);
  const [liveEventsLoaded, setLiveEventsLoaded] = useState(false);
  const [liveEventsError, setLiveEventsError] = useState<string | null>(null);
  const [liveUsage, setLiveUsage] = useState<{
    limits: UsageLimits;
    usage: UsageCounters;
  } | null>(null);

  useEffect(() => {
    if (!authenticatedUser) {
      setLiveEvents([]);
      setLiveEventsLoaded(false);
      setLiveEventsError(null);
      setLiveUsage(null);
      return;
    }

    let cancelled = false;
    void (async () => {
      try {
        const [eventsRes, usageRes] = await Promise.allSettled([
          apiClient.get<{ events: LiveEventRecord[] }>('/events'),
          apiClient.get<{ limits: UsageLimits; usage: UsageCounters }>('/users/me/usage'),
        ]);

        if (cancelled) return;

        if (eventsRes.status === 'fulfilled') {
          setLiveEvents(Array.isArray(eventsRes.value?.events) ? eventsRes.value.events : []);
          setLiveEventsError(null);
        } else {
          const err = eventsRes.reason;
          setLiveEventsError(
            err instanceof ApiError ? err.message : 'Could not load approved campus events.',
          );
        }
        setLiveEventsLoaded(true);

        if (usageRes.status === 'fulfilled' && usageRes.value?.limits && usageRes.value?.usage) {
          setLiveUsage({ limits: usageRes.value.limits, usage: usageRes.value.usage });
        }
      } catch {
        if (!cancelled) {
          setLiveEventsLoaded(true);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [authenticatedUser]);

  const effectiveUsage = liveUsage ? liveUsage.usage : usageCounters;
  const effectiveLimits = liveUsage ? liveUsage.limits : usageLimits;

  const totalWeeklySessions = activePlan.days.reduce(
    (sum, day) => sum + day.sessions.filter((s) => !s.isBreak).length,
    0,
  );
  const todayName = WEEKDAY_NAMES[new Date().getDay()];
  const todayPlan = activePlan.days.find((d) => d.day === todayName) ?? activePlan.days[0];
  const recentNotes = notes
    .slice()
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, 3);
  const officialDocs = documents.filter((d) => d.collection === 'OFFICIAL');
  const recentDocs = documents.slice(0, 3);

  const displayedEventsCount = isLiveSession ? liveEvents.length : previewEvents.length;

  return (
    <div className="mx-auto w-full max-w-[1160px] flex-1 px-4 py-6 sm:px-8 sm:py-8">
      {/* Mode Notice */}
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3 border-b border-[var(--line)] pb-4">
        <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--muted)]">
          <span className="font-semibold text-[var(--accent)]">
            {isLiveSession ? 'Verified Student Session' : 'Preview Mode — Demo Data'}
          </span>
          <span aria-hidden="true">·</span>
          <span>KLE College of BCA, Gokak</span>
          <span aria-hidden="true">·</span>
          <span>
            {isLiveSession
              ? `Signed in as ${authenticatedUser.email}`
              : 'Local browser workspace preview (not connected to live Gemini RAG)'}
          </span>
        </div>

        {!isLiveSession && (
          <button
            type="button"
            onClick={onOpenAuth}
            className="text-xs font-semibold text-[var(--accent)] underline-offset-4 hover:underline"
          >
            Sign in for live campus session
          </button>
        )}
      </div>

      {/* Student Welcome Hero */}
      <section className="cg-enter mb-6 rounded-[var(--radius-card)] border border-[var(--line)] bg-[var(--surface)]/92 p-6 shadow-[var(--shadow-sm)] backdrop-blur-sm dark:bg-[#0f131b]/90 sm:p-7">
        <div className="flex flex-col justify-between gap-5 lg:flex-row lg:items-center">
          <div className="max-w-[66ch]">
            <p className="text-xs font-medium text-[var(--muted)]">
              Student Academic Hub · Today is {todayName}
            </p>
            <h1 className="font-display mt-1.5 text-[clamp(1.75rem,3vw,2.45rem)] font-semibold leading-[1.15] tracking-[-0.025em] text-[var(--ink)] [text-wrap:balance]">
              Welcome back, {displayName}
            </h1>
            <p className="mt-2 text-[14.5px] leading-relaxed text-[var(--muted)]">
              Keep track of your 7-day BCA study rhythm, review personal revision notes, inspect
              available college circulars, and ask Genie questions grounded in KLE BCA sources.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => onOpenView('chat')}
              className="cg-btn cg-btn-solid h-10 px-4 text-[13.5px] font-semibold"
            >
              <MessageSquare className="h-4 w-4 shrink-0" />
              <span>Ask AI Assistant</span>
            </button>
            <button
              type="button"
              onClick={() => onOpenView('planner')}
              className="cg-btn cg-btn-ghost h-10 px-4 text-[13.5px]"
            >
              <Calendar className="h-4 w-4 shrink-0" />
              <span>Study Planner</span>
            </button>
          </div>
        </div>
      </section>

      {/* Academic Overview Metrics (4-column tabular row) */}
      <section aria-label="Academic overview" className="mb-6 grid grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-[var(--radius-card)] border border-[var(--line)] bg-[var(--surface)]/92 p-4.5 shadow-[var(--shadow-sm)] transition-transform duration-150 hover:-translate-y-0.5 dark:bg-[#0f131b]/90">
          <div className="flex items-center justify-between text-xs font-medium text-[var(--muted)]">
            <span>AI Assistant Usage</span>
            <Sparkles className="h-4 w-4 text-[var(--accent)]" />
          </div>
          <p className="font-mono-tabular mt-2.5 text-2xl font-semibold text-[var(--ink)]">
            {effectiveUsage.chatUsed} / {effectiveLimits.chatDailyLimit}
          </p>
          <p className="mt-1 text-xs text-[var(--muted)]">
            {conversations.length} saved chat threads · Daily limit
          </p>
        </div>

        <div className="rounded-[var(--radius-card)] border border-[var(--line)] bg-[var(--surface)]/92 p-4.5 shadow-[var(--shadow-sm)] transition-transform duration-150 hover:-translate-y-0.5 dark:bg-[#0f131b]/90">
          <div className="flex items-center justify-between text-xs font-medium text-[var(--muted)]">
            <span>Weekly Study Blocks</span>
            <Clock className="h-4 w-4 text-[var(--teal)]" />
          </div>
          <p className="font-mono-tabular mt-2.5 text-2xl font-semibold text-[var(--ink)]">
            {totalWeeklySessions}
          </p>
          <p className="mt-1 text-xs text-[var(--muted)]">
            Scheduled across 7 days · {todayPlan.sessions.filter((s) => !s.isBreak).length} today
          </p>
        </div>

        <div className="rounded-[var(--radius-card)] border border-[var(--line)] bg-[var(--surface)]/92 p-4.5 shadow-[var(--shadow-sm)] transition-transform duration-150 hover:-translate-y-0.5 dark:bg-[#0f131b]/90">
          <div className="flex items-center justify-between text-xs font-medium text-[var(--muted)]">
            <span>Personal Study Notes</span>
            <NotebookPen className="h-4 w-4 text-[var(--accent)]" />
          </div>
          <p className="font-mono-tabular mt-2.5 text-2xl font-semibold text-[var(--ink)]">
            {notes.length}
          </p>
          <p className="mt-1 text-xs text-[var(--muted)]">
            Private revision workspace · Never shared with Admin
          </p>
        </div>

        <div className="rounded-[var(--radius-card)] border border-[var(--line)] bg-[var(--surface)]/92 p-4.5 shadow-[var(--shadow-sm)] transition-transform duration-150 hover:-translate-y-0.5 dark:bg-[#0f131b]/90">
          <div className="flex items-center justify-between text-xs font-medium text-[var(--muted)]">
            <span>Verified Campus Events</span>
            <BookOpen className="h-4 w-4 text-[var(--amber)]" />
          </div>
          <p className="font-mono-tabular mt-2.5 text-2xl font-semibold text-[var(--ink)]">
            {displayedEventsCount}
          </p>
          <p className="mt-1 text-xs text-[var(--muted)]">
            {isLiveSession
              ? liveEventsLoaded
                ? 'Live approved campus schedule'
                : 'Loading live events…'
              : 'No fabricated dates in preview mode'}
          </p>
        </div>
      </section>

      {/* Main Asymmetric Split: Left (Timetable + Quick AI Access) / Right (Notes, Events, Docs) */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Left 7 Columns */}
        <div className="space-y-5 lg:col-span-7">
          {/* AI Study Planner & Weekly Timetable Preview */}
          <section className="rounded-[var(--radius-card)] border border-[var(--line)] bg-[var(--surface)]/92 p-5 shadow-[var(--shadow-sm)] dark:bg-[#0f131b]/90">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--line)] pb-3.5">
              <div>
                <p className="text-xs font-medium text-[var(--muted)]">
                  AI Study Planner · 24-hour timetable
                </p>
                <h2 className="font-display mt-0.5 text-xl font-semibold text-[var(--ink)]">
                  {activePlan.title}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => onOpenView('planner')}
                className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--accent)] underline-offset-4 hover:underline"
              >
                <span>Open full planner</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>

            {/* Today's Focus Sessions */}
            <div className="mt-4">
              <div className="mb-2.5 flex items-center justify-between text-xs">
                <span className="font-semibold text-[var(--ink)]">
                  {todayPlan.day} Focus · {todayPlan.dailyGoal}
                </span>
                <span className="font-mono-tabular text-[var(--muted)]">
                  {todayPlan.sessions.length} blocks
                </span>
              </div>
              <div className="divide-y divide-[var(--line)] border-y border-[var(--line)]">
                {todayPlan.sessions.map((session) => (
                  <div
                    key={session.id}
                    className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-[13px]"
                  >
                    <div className="min-w-0 flex-1">
                      <span
                        className={`font-semibold ${
                          session.isBreak ? 'text-[var(--amber)]' : 'text-[var(--ink)]'
                        }`}
                      >
                        {session.subject}
                      </span>
                      <span className="mx-1.5 text-[var(--muted)]" aria-hidden="true">
                        ·
                      </span>
                      <span className="text-[var(--ink-secondary)]">{session.topic}</span>
                    </div>
                    <span className="font-mono-tabular shrink-0 text-xs font-medium text-[var(--accent)]">
                      {session.start}–{session.end}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            {/* 7-Day Rhythm Strip */}
            <div className="mt-4">
              <p className="mb-2 text-xs font-medium text-[var(--muted)]">Weekly load overview</p>
              <div className="grid grid-cols-7 gap-1.5 text-center">
                {activePlan.days.map((day) => {
                  const studyCount = day.sessions.filter((s) => !s.isBreak).length;
                  const isToday = day.day === todayName;
                  return (
                    <button
                      key={day.day}
                      type="button"
                      onClick={() => onOpenView('planner')}
                      className={`rounded-lg border px-1 py-2 transition-colors ${
                        isToday
                          ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--ink)]'
                          : 'border-[var(--line)] bg-[var(--bg)]/60 text-[var(--ink-secondary)] hover:border-[var(--line-strong)]'
                      }`}
                    >
                      <span className="block text-[11px] font-semibold">
                        {day.day.slice(0, 3)}
                      </span>
                      <span className="font-mono-tabular mt-0.5 block text-xs text-[var(--muted)]">
                        {studyCount} blk
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </section>

          {/* Quick Access to AI Assistant */}
          <section className="rounded-[var(--radius-card)] border border-[var(--line)] bg-[var(--surface)]/92 p-5 shadow-[var(--shadow-sm)] dark:bg-[#0f131b]/90">
            <div className="flex items-center justify-between border-b border-[var(--line)] pb-3.5">
              <div>
                <h2 className="font-display text-xl font-semibold text-[var(--ink)]">
                  Quick Access to AI Genie
                </h2>
                <p className="mt-0.5 text-xs text-[var(--muted)]">
                  Start an academic explanation, timetable request, or campus lookup directly.
                </p>
              </div>
              <button
                type="button"
                onClick={() => onOpenView('chat')}
                className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--accent)] underline-offset-4 hover:underline"
              >
                <span>Open chat</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="mt-3.5 divide-y divide-[var(--line)]">
              {STUDENT_QUICK_PROMPTS.map((item) => (
                <button
                  key={item.title}
                  type="button"
                  onClick={() => onAskQuestion(item.prompt)}
                  className="flex w-full items-center justify-between gap-4 py-3 text-left transition-colors hover:text-[var(--accent)]"
                >
                  <div className="min-w-0">
                    <p className="text-[13.5px] font-semibold text-[var(--ink)]">{item.title}</p>
                    <p className="mt-0.5 truncate text-xs text-[var(--muted)]">{item.context}</p>
                  </div>
                  <ArrowRight className="h-4 w-4 shrink-0 text-[var(--muted)]" />
                </button>
              ))}
            </div>
          </section>
        </div>

        {/* Right 5 Columns */}
        <div className="space-y-5 lg:col-span-5">
          {/* Personal Notes Shortcut */}
          <section className="rounded-[var(--radius-card)] border border-[var(--line)] bg-[var(--surface)]/92 p-5 shadow-[var(--shadow-sm)] dark:bg-[#0f131b]/90">
            <div className="flex items-center justify-between border-b border-[var(--line)] pb-3">
              <h2 className="font-display text-lg font-semibold text-[var(--ink)]">
                Personal Notes
              </h2>
              <button
                type="button"
                onClick={() => onOpenView('notes')}
                className="text-xs font-semibold text-[var(--accent)] underline-offset-4 hover:underline"
              >
                Manage notes
              </button>
            </div>

            {recentNotes.length === 0 ? (
              <div className="py-6 text-center">
                <p className="text-xs text-[var(--muted)]">No personal revision notes saved yet.</p>
                <button
                  type="button"
                  onClick={() => onOpenView('notes')}
                  className="mt-3 h-8 rounded-md bg-[var(--accent)] px-3 text-xs font-semibold text-white"
                >
                  Create first note
                </button>
              </div>
            ) : (
              <div className="mt-2 divide-y divide-[var(--line)]">
                {recentNotes.map((note) => (
                  <button
                    key={note.id}
                    type="button"
                    onClick={() => onOpenView('notes')}
                    className="block w-full py-2.5 text-left transition-colors hover:opacity-80"
                  >
                    <p className="truncate text-[13.5px] font-semibold text-[var(--ink)]">
                      {note.title}
                    </p>
                    <p className="mt-0.5 text-xs text-[var(--muted)]">
                      {note.subject}
                      {note.tags.length > 0 ? ` · ${note.tags.join(', ')}` : ''}
                    </p>
                  </button>
                ))}
              </div>
            )}
          </section>

          {/* Upcoming College Events */}
          <section className="rounded-[var(--radius-card)] border border-[var(--line)] bg-[var(--surface)]/92 p-5 shadow-[var(--shadow-sm)] dark:bg-[#0f131b]/90">
            <div className="flex items-center justify-between border-b border-[var(--line)] pb-3">
              <h2 className="font-display text-lg font-semibold text-[var(--ink)]">
                Upcoming College Events
              </h2>
              <button
                type="button"
                onClick={() => onOpenView('events')}
                className="text-xs font-semibold text-[var(--accent)] underline-offset-4 hover:underline"
              >
                View all
              </button>
            </div>

            {isLiveSession ? (
              liveEventsError ? (
                <p className="py-4 text-xs text-[var(--danger)]">{liveEventsError}</p>
              ) : !liveEventsLoaded ? (
                <p className="py-4 text-xs text-[var(--muted)]">Loading approved events…</p>
              ) : liveEvents.length === 0 ? (
                <p className="py-4 text-xs leading-relaxed text-[var(--muted)]">
                  No approved campus events are currently scheduled. CampusGenie displays only
                  official verified events.
                </p>
              ) : (
                <div className="mt-2 divide-y divide-[var(--line)]">
                  {liveEvents.slice(0, 3).map((ev) => (
                    <div key={ev.id} className="py-2.5">
                      <p className="text-[13.5px] font-semibold text-[var(--ink)]">{ev.title}</p>
                      <p className="font-mono-tabular mt-0.5 text-xs text-[var(--muted)]">
                        {ev.startDate} · {ev.startTime}–{ev.endTime} · {ev.venue}
                      </p>
                    </div>
                  ))}
                </div>
              )
            ) : previewEvents.length === 0 ? (
              <p className="py-4 text-xs leading-relaxed text-[var(--muted)]">
                No verified events are fabricated in Preview Mode. Sign in with a campus account to
                read approved KLE BCA Gokak events, or inspect the events layout view.
              </p>
            ) : (
              <div className="mt-2 divide-y divide-[var(--line)]">
                {previewEvents.slice(0, 3).map((ev) => (
                  <div key={ev.id} className="py-2.5">
                    <p className="text-[13.5px] font-semibold text-[var(--ink)]">{ev.title}</p>
                    <p className="font-mono-tabular mt-0.5 text-xs text-[var(--muted)]">
                      Local draft · {ev.eventDate} · {ev.venue}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Recently Available College Documents */}
          <section className="rounded-[var(--radius-card)] border border-[var(--line)] bg-[var(--surface)]/92 p-5 shadow-[var(--shadow-sm)] dark:bg-[#0f131b]/90">
            <div className="flex items-center justify-between border-b border-[var(--line)] pb-3">
              <h2 className="font-display text-lg font-semibold text-[var(--ink)]">
                College Documents
              </h2>
              <button
                type="button"
                onClick={() => onOpenView('documents')}
                className="text-xs font-semibold text-[var(--accent)] underline-offset-4 hover:underline"
              >
                Open library
              </button>
            </div>

            <p className="mt-2.5 text-xs text-[var(--muted)]">
              Official records require Admin approval before entering RAG retrieval ({officialDocs.length}{' '}
              preview slot).
            </p>

            <div className="mt-2 divide-y divide-[var(--line)]">
              {recentDocs.map((doc) => {
                const latest = doc.versions[0];
                return (
                  <div key={doc.id} className="flex items-start gap-2.5 py-2.5">
                    <FileText className="mt-0.5 h-4 w-4 shrink-0 text-[var(--muted)]" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[13px] font-semibold text-[var(--ink)]">
                        {doc.title}
                      </p>
                      <p className="font-mono-tabular mt-0.5 text-[11.5px] text-[var(--muted)]">
                        {doc.collection === 'OFFICIAL' ? 'Official slot' : 'Private note'} ·{' '}
                        {doc.approvalStatus}
                        {latest ? ` · ${formatFileSize(latest.fileSizeBytes)}` : ''}
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
