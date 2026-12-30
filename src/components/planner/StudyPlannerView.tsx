import { FolderOpen, Plus, Save, X } from 'lucide-react';
import { FormEvent, useState } from 'react';
import { apiClient, ApiError } from '../../utils/apiClient';
import { DAYS_ORDER } from '../../data/previewData';
import { DayOfWeek, StudyPlan, StudySession } from '../../types/campusgenie';
import { hasOverlapInDay, validateTimeRange } from '../../utils/demoRouter';
import { TimetableCard } from './TimetableCard';

interface StudyPlannerViewProps {
  activePlan: StudyPlan;
  savedPlans: StudyPlan[];
  onUpdatePlan: (plan: StudyPlan) => void;
  onSavePlanCopy: (plan: StudyPlan) => void;
  onReopenPlan: (planId: string) => void;
  onNotify: (msg: string) => void;
}

type PlanLayout = 'timetable' | 'table' | 'json';

interface SessionDraft {
  dayIndex: number;
  sessionId: string | null;
  subject: string;
  topic: string;
  start: string;
  end: string;
  activity: string;
  goal: string;
  isBreak: boolean;
}

export function StudyPlannerView({
  activePlan,
  savedPlans,
  onUpdatePlan,
  onSavePlanCopy,
  onReopenPlan,
  onNotify,
}: StudyPlannerViewProps) {
  const [layout, setLayout] = useState<PlanLayout>('timetable');
  const [draft, setDraft] = useState<SessionDraft | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [planTitle, setPlanTitle] = useState(activePlan.title);
  const [subjectsInput, setSubjectsInput] = useState('');
  const [availableHoursInput, setAvailableHoursInput] = useState('');
  const [prioritiesInput, setPrioritiesInput] = useState('');
  const [isGenerating, setIsGenerating] = useState(false);
  const [plannerQuestion, setPlannerQuestion] = useState<string | null>(null);

  const handleGenerateWithAi = async () => {
    const subjects = subjectsInput.split(',').map((item) => item.trim()).filter(Boolean);
    if (subjects.length === 0 || !availableHoursInput.trim()) {
      setPlannerQuestion('Enter your subjects and the time you are available each day.');
      return;
    }
    if (subjects.length > 12) {
      setPlannerQuestion('Please enter no more than 12 subjects.');
      return;
    }

    const allText = [subjectsInput, availableHoursInput, prioritiesInput].join(' ');
    const language = /[\\u0900-\\u097F]/.test(allText)
    const language = /[\u0900-\u097F]/.test(allText)
      : /\\b(hai|hain|kya|mujhe|kaise|nahi|chahiye|batao)\\b/i.test(allText)
      : /\b(hai|hain|kya|mujhe|kaise|nahi|chahiye|batao)\b/i.test(allText)
        : 'en';

    setIsGenerating(true);
    setPlannerQuestion(null);
    try {
      const result = await apiClient.post<{
        needsClarification: boolean;
        question?: string;
        plan?: { title: string; days: StudyPlan['days'] };
        model: string;
      }>('/study-plans/generate', {
        subjects,
        availableHours: availableHoursInput.trim(),
        priorities: prioritiesInput.trim(),
        language,
      });
      if (result.needsClarification || !result.plan) {
        setPlannerQuestion(result.question || 'Please share a little more detail about your available study time.');
        return;
      }

      const updated: StudyPlan = {
        ...activePlan,
        title: result.plan.title,
        days: result.plan.days,
        updatedAt: Date.now(),
        isPreview: true,
      };
      setPlanTitle(result.plan.title);
      onUpdatePlan(updated);
      setLayout('timetable');
      onNotify('AI created your 7-day timetable. Review it and save a copy when ready.');
    } catch (error) {
      setPlannerQuestion(
        error instanceof ApiError
          ? error.message
          : 'Could not generate your timetable. Please try again.',
      );
    } finally {
      setIsGenerating(false);
    }
  };

  const openAddSession = () => {
    setFormError(null);
    setDraft({
      dayIndex: 0,
      sessionId: null,
      subject: '',
      topic: '',
      start: '17:00',
      end: '17:45',
      activity: 'Focused study',
      goal: '',
      isBreak: false,
    });
  };

  const openEditSession = (dayIndex: number, session: StudySession) => {
    setFormError(null);
    setDraft({
      dayIndex,
      sessionId: session.id,
      subject: session.subject,
      topic: session.topic,
      start: session.start,
      end: session.end,
      activity: session.activity,
      goal: session.goal,
      isBreak: Boolean(session.isBreak),
    });
  };

  const handleSaveSession = (e: FormEvent) => {
    e.preventDefault();
    if (!draft) return;

    const subject = draft.subject.trim() || (draft.isBreak ? 'Break' : '');
    if (!subject || !draft.topic.trim()) {
      setFormError('Enter both subject and topic.');
      return;
    }

    const timeErr = validateTimeRange(draft.start, draft.end);
    if (timeErr) {
      setFormError(timeErr);
      return;
    }

    const targetDay = activePlan.days[draft.dayIndex];
    const otherSessions = targetDay.sessions.filter((s) => s.id !== draft.sessionId);
    if (hasOverlapInDay(otherSessions, { id: draft.sessionId ?? undefined, start: draft.start, end: draft.end })) {
      setFormError(`Time overlaps an existing session on ${targetDay.day}.`);
      return;
    }

    const updatedSession: StudySession = {
      id: draft.sessionId || `sess-${Date.now()}`,
      subject,
      topic: draft.topic.trim(),
      start: draft.start,
      end: draft.end,
      activity: draft.activity.trim() || (draft.isBreak ? 'Rest' : 'Study'),
      goal: draft.goal.trim() || 'Complete planned block',
      isBreak: draft.isBreak,
    };

    const nextDays = activePlan.days.map((d, idx) => {
      const cleaned = d.sessions.filter((s) => s.id !== draft.sessionId);
      if (idx !== draft.dayIndex) return { ...d, sessions: cleaned };
      const sorted = [...cleaned, updatedSession].sort((a, b) => a.start.localeCompare(b.start));
      return { ...d, sessions: sorted };
    });

    onUpdatePlan({
      ...activePlan,
      title: planTitle.trim() || activePlan.title,
      updatedAt: Date.now(),
      days: nextDays,
    });
    setDraft(null);
    onNotify(draft.sessionId ? 'Session updated in local preview.' : 'Session added to local preview.');
  };

  const handleRemoveSession = (dayIndex: number, sessionId: string) => {
    const nextDays = activePlan.days.map((d, idx) =>
      idx === dayIndex ? { ...d, sessions: d.sessions.filter((s) => s.id !== sessionId) } : d,
    );
    onUpdatePlan({ ...activePlan, updatedAt: Date.now(), days: nextDays });
    onNotify('Session removed from local preview.');
  };

  const handleSaveCopy = () => {
    onSavePlanCopy({
      ...activePlan,
      title: planTitle.trim() || activePlan.title,
      updatedAt: Date.now(),
    });
  };

  return (
    <div className="mx-auto w-full max-w-[1100px] flex-1 px-4 py-7 sm:px-8 sm:py-9">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4 border-b border-[var(--line)] pb-5">
        <div>
          <p className="mb-1 text-xs font-medium text-[var(--muted)]">
            Smart Feature · Local preview timetable
          </p>
          <h1 className="font-display text-[clamp(1.75rem,2.8vw,2.3rem)] font-semibold leading-tight tracking-[-0.02em]">
            7-Day Study Planner
          </h1>
          <p className="mt-1 max-w-[60ch] text-sm text-[var(--muted)]">
            Edit sessions in 24-hour format with overlap checks. Preview changes stay in browser storage only and are not saved to MongoDB Atlas.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            role="tablist"
            aria-label="Planner display mode"
            className="inline-flex rounded-lg border border-[var(--line)] bg-[var(--surface-subtle)] p-0.5"
          >
            {([
              { id: 'timetable', label: 'Timetable' },
              { id: 'table', label: 'Table' },
              { id: 'json', label: 'JSON' },
            ] as const).map((tab) => (
              <button
                key={tab.id}
                role="tab"
                aria-selected={layout === tab.id}
                type="button"
                onClick={() => setLayout(tab.id)}
                className={`h-8 whitespace-nowrap rounded-md px-3 text-xs font-medium transition-colors ${
                  layout === tab.id
                    ? 'bg-[var(--surface)] text-[var(--ink)] shadow-sm'
                    : 'text-[var(--muted)] hover:text-[var(--ink)]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={openAddSession}
            className="inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-lg bg-[var(--accent)] px-3.5 text-[13px] font-semibold text-white hover:bg-[var(--accent-hover)]"
          >
            <Plus className="h-4 w-4" />
            <span>Add session</span>
          </button>
        </div>
      </div>

      {/* Plan title & saved preview plans toolbar */}
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--line)] bg-[var(--surface)] p-3.5">
        <div className="flex min-w-[220px] flex-1 items-center gap-2">
          <label htmlFor="plan-title-input" className="sr-only">
            Study plan title
          </label>
          <input
            id="plan-title-input"
            type="text"
            value={planTitle}
            onChange={(e) => setPlanTitle(e.target.value)}
            maxLength={80}
            className="h-9 flex-1 rounded-lg border border-[var(--line)] bg-[var(--bg)] px-3 text-sm font-medium text-[var(--ink)] focus:border-[var(--accent)] focus:outline-none"
          />
          <button
            type="button"
            onClick={handleSaveCopy}
            className="inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-[var(--line-strong)] bg-[var(--surface)] px-3 text-xs font-semibold text-[var(--ink)] hover:bg-[var(--surface-subtle)]"
          >
            <Save className="h-3.5 w-3.5" />
            <span>Save preview</span>
          </button>
        </div>

        <div className="flex items-center gap-2 text-xs">
          <FolderOpen className="h-3.5 w-3.5 text-[var(--muted)]" />
          <label htmlFor="saved-plan-select" className="whitespace-nowrap text-[var(--muted)]">
            Saved previews:
          </label>
          <select
            id="saved-plan-select"
            value={activePlan.id}
            onChange={(e) => {
              const found = savedPlans.find((p) => p.id === e.target.value);
              if (found) {
                setPlanTitle(found.title);
                onReopenPlan(found.id);
              }
            }}
            className="h-8 max-w-[220px] rounded-lg border border-[var(--line)] bg-[var(--bg)] px-2 text-xs text-[var(--ink)] focus:border-[var(--accent)] focus:outline-none"
          >
            {savedPlans.map((p) => (
              <option key={p.id} value={p.id}>
                {p.title}
              </option>
            ))}
          </select>
        </div>
      </div>

      <section className="mb-6 rounded-xl border border-[var(--line)] bg-[var(--surface)] p-4 sm:p-5">
        <div className="mb-3">
          <p className="text-xs font-semibold uppercase tracking-wide text-[var(--accent)]">AI study planner</p>
          <h2 className="mt-1 text-lg font-semibold">Create your weekly timetable</h2>
          <p className="mt-1 text-sm text-[var(--muted)]">Enter your subjects and real available study time. AI returns a structured 7-day plan with no overlapping sessions.</p>
        </div>
        <div className="grid gap-3 md:grid-cols-2">
          <label className="text-xs font-semibold text-[var(--ink-secondary)]">
            Subjects (separate with commas)
            <input value={subjectsInput} onChange={(event) => setSubjectsInput(event.target.value)} placeholder="Java, Operating Systems, Python" className="mt-1 h-10 w-full rounded-lg border border-[var(--line-strong)] bg-[var(--bg)] px-3 text-sm font-normal text-[var(--ink)]" />
          </label>
          <label className="text-xs font-semibold text-[var(--ink-secondary)]">
            Available time each day
            <input value={availableHoursInput} onChange={(event) => setAvailableHoursInput(event.target.value)} placeholder="Monday-Friday 6 PM to 9 PM; weekends 10 AM to 1 PM" className="mt-1 h-10 w-full rounded-lg border border-[var(--line-strong)] bg-[var(--bg)] px-3 text-sm font-normal text-[var(--ink)]" />
          </label>
          <label className="text-xs font-semibold text-[var(--ink-secondary)] md:col-span-2">
            Priorities (optional)
            <textarea value={prioritiesInput} onChange={(event) => setPrioritiesInput(event.target.value)} rows={2} placeholder="Give extra time to difficult subjects or an upcoming exam (do not enter unconfirmed exam dates)." className="mt-1 w-full rounded-lg border border-[var(--line-strong)] bg-[var(--bg)] px-3 py-2 text-sm font-normal text-[var(--ink)]" />
          </label>
        </div>
        {plannerQuestion && <p role="status" className="mt-3 rounded-lg bg-[var(--surface-subtle)] px-3 py-2 text-sm text-[var(--ink-secondary)]">{plannerQuestion}</p>}
        <button type="button" disabled={isGenerating} onClick={() => void handleGenerateWithAi()} className="mt-3 inline-flex h-10 items-center rounded-lg bg-[var(--accent)] px-4 text-sm font-semibold text-white disabled:cursor-wait disabled:opacity-60">
          {isGenerating ? 'Generating timetable…' : 'Generate with AI'}
        </button>
      </section>

      {/* Layout Views */}
      {layout === 'timetable' && (
        <TimetableCard
          plan={activePlan}
          onEditSession={openEditSession}
          onRemoveSession={handleRemoveSession}
        />
      )}

      {layout === 'table' && (
        <div className="overflow-x-auto rounded-xl border border-[var(--line)] bg-[var(--surface)]">
          <table className="w-full min-w-[680px] border-collapse text-left text-[13px]">
            <thead>
              <tr className="border-b border-[var(--line)] bg-[var(--surface-subtle)] text-[var(--ink-secondary)]">
                <th className="px-4 py-3 font-semibold">Day</th>
                <th className="px-4 py-3 font-semibold">Time (24h)</th>
                <th className="px-4 py-3 font-semibold">Subject</th>
                <th className="px-4 py-3 font-semibold">Topic & activity</th>
                <th className="px-4 py-3 font-semibold">Goal</th>
              </tr>
            </thead>
            <tbody>
              {activePlan.days.flatMap((day) =>
                day.sessions.map((session) => (
                  <tr
                    key={session.id}
                    className="border-b border-[var(--line)] last:border-b-0 hover:bg-[var(--bg)]"
                  >
                    <td className="px-4 py-3 font-medium">{day.day}</td>
                    <td className="font-mono-tabular whitespace-nowrap px-4 py-3 text-xs text-[var(--accent)]">
                      {session.start}–{session.end}
                    </td>
                    <td className="px-4 py-3 font-medium">
                      {session.isBreak ? (
                        <span className="text-[var(--amber)]">{session.subject}</span>
                      ) : (
                        session.subject
                      )}
                    </td>
                    <td className="px-4 py-3 text-[var(--ink-secondary)]">
                      {session.topic} · <span className="text-[var(--muted)]">{session.activity}</span>
                    </td>
                    <td className="px-4 py-3 text-[var(--muted)]">{session.goal}</td>
                  </tr>
                )),
              )}
            </tbody>
          </table>
        </div>
      )}

      {layout === 'json' && (
        <pre className="font-mono-tabular max-h-[560px] overflow-auto rounded-xl border border-[var(--line)] bg-[var(--surface)] p-5 text-xs leading-relaxed text-[var(--ink-secondary)]">
          {JSON.stringify(activePlan, null, 2)}
        </pre>
      )}

      {/* Add / Edit Session Modal */}
      {draft && (
        <div
          className="fixed inset-0 z-[70] grid place-items-center bg-black/55 p-5"
          role="dialog"
          aria-modal="true"
          aria-labelledby="session-modal-title"
          onClick={() => setDraft(null)}
        >
          <form
            onSubmit={handleSaveSession}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-6 shadow-2xl"
          >
            <div className="mb-4 flex items-center justify-between">
              <h2 id="session-modal-title" className="font-display text-xl font-semibold">
                {draft.sessionId ? 'Edit study session' : 'Add study session'}
              </h2>
              <button
                type="button"
                onClick={() => setDraft(null)}
                aria-label="Close session editor"
                className="grid h-8 w-8 place-items-center rounded-lg text-[var(--muted)] hover:bg-[var(--surface-subtle)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {formError && (
              <div className="mb-3 rounded-lg bg-[var(--danger-soft)] px-3 py-2 text-xs font-medium text-[var(--danger)]">
                {formError}
              </div>
            )}

            <div className="space-y-3 text-sm">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="sess-day" className="mb-1 block text-xs font-semibold text-[var(--ink-secondary)]">
                    Day
                  </label>
                  <select
                    id="sess-day"
                    value={draft.dayIndex}
                    onChange={(e) => setDraft({ ...draft, dayIndex: Number(e.target.value) })}
                    className="h-9 w-full rounded-lg border border-[var(--line-strong)] bg-[var(--bg)] px-2.5 text-sm"
                  >
                    {DAYS_ORDER.map((d: DayOfWeek, i) => (
                      <option key={d} value={i}>
                        {d}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="flex items-end pb-1.5">
                  <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-[var(--ink-secondary)]">
                    <input
                      type="checkbox"
                      checked={draft.isBreak}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          isBreak: e.target.checked,
                          subject: e.target.checked && !draft.subject ? 'Break' : draft.subject,
                        })
                      }
                    />
                    Mark as break
                  </label>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="sess-start" className="mb-1 block text-xs font-semibold text-[var(--ink-secondary)]">
                    Start (24h HH:mm)
                  </label>
                  <input
                    id="sess-start"
                    type="time"
                    value={draft.start}
                    onChange={(e) => setDraft({ ...draft, start: e.target.value })}
                    className="font-mono-tabular h-9 w-full rounded-lg border border-[var(--line-strong)] bg-[var(--bg)] px-2.5 text-sm"
                  />
                </div>
                <div>
                  <label htmlFor="sess-end" className="mb-1 block text-xs font-semibold text-[var(--ink-secondary)]">
                    End (24h HH:mm)
                  </label>
                  <input
                    id="sess-end"
                    type="time"
                    value={draft.end}
                    onChange={(e) => setDraft({ ...draft, end: e.target.value })}
                    className="font-mono-tabular h-9 w-full rounded-lg border border-[var(--line-strong)] bg-[var(--bg)] px-2.5 text-sm"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="sess-subject" className="mb-1 block text-xs font-semibold text-[var(--ink-secondary)]">
                  Subject
                </label>
                <input
                  id="sess-subject"
                  type="text"
                  value={draft.subject}
                  onChange={(e) => setDraft({ ...draft, subject: e.target.value })}
                  placeholder="e.g., Mathematics"
                  className="h-9 w-full rounded-lg border border-[var(--line-strong)] bg-[var(--bg)] px-3 text-sm"
                />
              </div>

              <div>
                <label htmlFor="sess-topic" className="mb-1 block text-xs font-semibold text-[var(--ink-secondary)]">
                  Topic
                </label>
                <input
                  id="sess-topic"
                  type="text"
                  value={draft.topic}
                  onChange={(e) => setDraft({ ...draft, topic: e.target.value })}
                  placeholder="e.g., Matrices practice"
                  className="h-9 w-full rounded-lg border border-[var(--line-strong)] bg-[var(--bg)] px-3 text-sm"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="sess-activity" className="mb-1 block text-xs font-semibold text-[var(--ink-secondary)]">
                    Activity
                  </label>
                  <input
                    id="sess-activity"
                    type="text"
                    value={draft.activity}
                    onChange={(e) => setDraft({ ...draft, activity: e.target.value })}
                    className="h-9 w-full rounded-lg border border-[var(--line-strong)] bg-[var(--bg)] px-3 text-sm"
                  />
                </div>
                <div>
                  <label htmlFor="sess-goal" className="mb-1 block text-xs font-semibold text-[var(--ink-secondary)]">
                    Goal
                  </label>
                  <input
                    id="sess-goal"
                    type="text"
                    value={draft.goal}
                    onChange={(e) => setDraft({ ...draft, goal: e.target.value })}
                    placeholder="e.g., Solve 5 exercises"
                    className="h-9 w-full rounded-lg border border-[var(--line-strong)] bg-[var(--bg)] px-3 text-sm"
                  />
                </div>
              </div>
            </div>

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDraft(null)}
                className="h-9 rounded-lg border border-[var(--line-strong)] px-4 text-sm font-medium hover:bg-[var(--surface-subtle)]"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="h-9 rounded-lg bg-[var(--accent)] px-4 text-sm font-semibold text-white hover:bg-[var(--accent-hover)]"
              >
                Save session
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
