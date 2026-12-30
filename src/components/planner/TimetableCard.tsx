import { Coffee, Pencil, Trash2 } from 'lucide-react';
import { StudyPlan, StudySession } from '../../types/campusgenie';

interface TimetableCardProps {
  plan: StudyPlan;
  compact?: boolean;
  onEditSession?: (dayIndex: number, session: StudySession) => void;
  onRemoveSession?: (dayIndex: number, sessionId: string) => void;
}

export function TimetableCard({
  plan,
  compact = false,
  onEditSession,
  onRemoveSession,
}: TimetableCardProps) {
  return (
    <div
      className={`grid gap-3 ${
        compact
          ? 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3'
          : 'grid-cols-1 md:grid-cols-2 xl:grid-cols-3'
      }`}
    >
      {plan.days.map((day, dayIndex) => (
        <section
          key={day.day}
          className="flex flex-col rounded-xl border border-[var(--line)] bg-[var(--surface)] p-4"
        >
          <div className="mb-3 flex items-baseline justify-between gap-2 border-b border-[var(--line)] pb-2.5">
            <h3 className="text-[14px] font-semibold text-[var(--ink)]">{day.day}</h3>
            <span className="truncate text-[11.5px] text-[var(--muted)]">{day.dailyGoal}</span>
          </div>

          {day.sessions.length === 0 ? (
            <p className="py-4 text-xs text-[var(--muted)]">No sessions scheduled.</p>
          ) : (
            <div className="flex flex-col gap-2.5">
              {day.sessions.map((session) => (
                <div
                  key={session.id}
                  className={`rounded-lg border p-2.5 text-[12.5px] ${
                    session.isBreak
                      ? 'border-[var(--line)] bg-[var(--amber-soft)] text-[var(--amber)]'
                      : 'border-[var(--line)] bg-[var(--bg)] text-[var(--ink)]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="font-mono-tabular text-[11px] font-medium text-[var(--accent)]">
                      {session.isBreak ? (
                        <span className="inline-flex items-center gap-1 text-[var(--amber)]">
                          <Coffee className="h-3 w-3" />
                          {session.start} – {session.end}
                        </span>
                      ) : (
                        `${session.start} – ${session.end}`
                      )}
                    </span>

                    {(onEditSession || onRemoveSession) && (
                      <div className="flex items-center gap-0.5">
                        {onEditSession && (
                          <button
                            type="button"
                            onClick={() => onEditSession(dayIndex, session)}
                            aria-label={`Edit ${session.subject} on ${day.day}`}
                            className="grid h-6 w-6 place-items-center rounded text-[var(--muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--ink)]"
                          >
                            <Pencil className="h-3 w-3" />
                          </button>
                        )}
                        {onRemoveSession && (
                          <button
                            type="button"
                            onClick={() => onRemoveSession(dayIndex, session.id)}
                            aria-label={`Remove ${session.subject} on ${day.day}`}
                            className="grid h-6 w-6 place-items-center rounded text-[var(--muted)] hover:bg-[var(--danger-soft)] hover:text-[var(--danger)]"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  <p className="mt-1 font-semibold leading-snug">{session.subject}</p>
                  <p
                    className={`mt-0.5 leading-snug ${
                      session.isBreak ? 'opacity-90' : 'text-[var(--ink-secondary)]'
                    }`}
                  >
                    {session.topic}
                  </p>
                  {!compact && !session.isBreak && (
                    <p className="mt-1 text-[11.5px] text-[var(--muted)]">
                      {session.activity} · Goal: {session.goal}
                    </p>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      ))}
    </div>
  );
}
