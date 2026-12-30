import {
  Copy,
  FileText,
  RefreshCw,
  ThumbsDown,
  ThumbsUp,
} from 'lucide-react';
import { Fragment, ReactNode, useState } from 'react';
import { Citation, Message, StudyPlan } from '../../types/campusgenie';
import { TimetableCard } from '../planner/TimetableCard';

interface MessageBubbleProps {
  message: Message;
  samplePlan: StudyPlan;
  onCopy: (text: string) => void;
  onRegenerate: (messageId: string) => void;
  onFeedback: (messageId: string, feedback: 'like' | 'dislike') => void;
  onOpenCitation: (citation: Citation) => void;
  onOpenPlannerView: () => void;
  onOpenEventsView: () => void;
}

/**
 * Safely renders **bold** text and bullet lines in React JSX (no raw HTML injection).
 */
function renderInlineBold(text: string): ReactNode[] {
  const parts = text.split(/(\*\*[^*]+\*\*)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={idx} className="font-semibold">
          {part.slice(2, -2)}
        </strong>
      );
    }
    return <Fragment key={idx}>{part}</Fragment>;
  });
}

function SafeMessageText({ content }: { content: string }) {
  const blocks = content.split(/\n\n+/);
  return (
    <div className="space-y-2.5 text-[14.5px] leading-[1.65]">
      {blocks.map((block, bIdx) => {
        const lines = block.split('\n');
        const isBullets = lines.every((l) => l.trim().startsWith('• '));
        if (isBullets) {
          return (
            <ul key={bIdx} className="list-disc space-y-1 pl-5">
              {lines.map((line, lIdx) => (
                <li key={lIdx}>{renderInlineBold(line.trim().slice(2))}</li>
              ))}
            </ul>
          );
        }
        return (
          <p key={bIdx}>
            {lines.map((line, lIdx) => (
              <Fragment key={lIdx}>
                {renderInlineBold(line)}
                {lIdx < lines.length - 1 && <br />}
              </Fragment>
            ))}
          </p>
        );
      })}
    </div>
  );
}

export function MessageBubble({
  message,
  samplePlan,
  onCopy,
  onRegenerate,
  onFeedback,
  onOpenCitation,
  onOpenPlannerView,
  onOpenEventsView,
}: MessageBubbleProps) {
  const [showJson, setShowJson] = useState(false);
  const isUser = message.role === 'user';

  return (
    <div className={`flex flex-col gap-1.5 ${isUser ? 'items-end' : 'items-start'}`}>
      <span className="px-0.5 text-xs font-semibold text-[var(--muted)]">
        {isUser ? 'You' : message.isLive ? 'Genie' : 'Genie · Local preview'}
      </span>

      {isUser ? (
        <div className="max-w-[min(76ch,88%)] rounded-[16px_16px_4px_16px] bg-[var(--user-bubble-bg)] px-4 py-3 text-[14.5px] leading-relaxed text-[var(--user-bubble-ink)]">
          <p className="whitespace-pre-wrap">{message.content}</p>
        </div>
      ) : (
        <div
          className="w-full rounded-[4px_16px_16px_16px] border border-[var(--line)] bg-[var(--surface)] px-5 py-4 text-[var(--ink)]"
          style={{ boxShadow: 'var(--shadow-sm)' }}
        >
          {message.pending ? (
            <div className="flex items-center gap-2.5 py-1 text-[13.5px] text-[var(--muted)]">
              <span className="inline-flex items-center gap-1">
                <span className="typing-dot h-1.5 w-1.5 rounded-full bg-[var(--muted)]" />
                <span className="typing-dot h-1.5 w-1.5 rounded-full bg-[var(--muted)]" />
                <span className="typing-dot h-1.5 w-1.5 rounded-full bg-[var(--muted)]" />
              </span>
              <span>
                {message.isLive
                  ? 'Searching verified college knowledge...'
                  : 'Genie is preparing a preview response...'}
              </span>
            </div>
          ) : (
            <>
              <SafeMessageText content={message.content} />

              {message.showMissingDocNotice && (
                <div className="mt-3.5 rounded-lg bg-[var(--surface-subtle)] p-3 text-[12.5px] leading-relaxed text-[var(--ink-secondary)]">
                  No matching approved KLE College of BCA, Gokak knowledge source was found for this question yet. Teachers and Admins can publish verified records or official PDFs in the College Knowledge Center.
                </div>
              )}

              {message.citations && message.citations.length > 0 && (
                <div className="mt-3.5 flex flex-wrap items-center gap-3 border-t border-[var(--line)] pt-2.5 text-xs text-[var(--muted)]">
                  <strong className="text-[var(--teal)]">Sources:</strong>
                  {message.citations.map((cit, idx) => (
                    <button
                      key={`${cit.sourceId}-${cit.pageNumber ?? 'p'}-${idx}`}
                      type="button"
                      onClick={() => onOpenCitation(cit)}
                      className="inline-flex items-center gap-1 font-medium text-[var(--ink-secondary)] underline-offset-4 hover:text-[var(--accent)] hover:underline"
                    >
                      <FileText className="h-3 w-3" />
                      <span>
                        {cit.documentTitle}
                        {cit.pageNumber ? `, p. ${cit.pageNumber}` : ''}
                      </span>
                    </button>
                  ))}
                </div>
              )}

              {message.showPlannerCard && (
                <div className="mt-4 border-t border-[var(--line)] pt-4">
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="text-[13.5px] font-semibold text-[var(--ink)]">
                        {samplePlan.title}
                      </p>
                      <p className="text-xs text-[var(--muted)]">
                        Demo structure · 24-hour format · Not saved to a database
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setShowJson((prev) => !prev)}
                        className="h-8 rounded-lg border border-[var(--line-strong)] bg-[var(--surface)] px-3 text-xs font-medium text-[var(--ink)] hover:bg-[var(--surface-subtle)]"
                      >
                        {showJson ? 'Hide JSON' : 'View JSON'}
                      </button>
                      <button
                        type="button"
                        onClick={onOpenPlannerView}
                        className="h-8 rounded-lg bg-[var(--accent)] px-3 text-xs font-semibold text-white hover:bg-[var(--accent-hover)]"
                      >
                        Open full planner
                      </button>
                    </div>
                  </div>
                  <TimetableCard plan={samplePlan} compact />
                  {showJson && (
                    <pre className="font-mono-tabular mt-3 max-h-60 overflow-auto rounded-lg border border-[var(--line)] bg-[var(--surface-subtle)] p-3 text-[11.5px] leading-relaxed text-[var(--ink-secondary)]">
                      {JSON.stringify(samplePlan, null, 2)}
                    </pre>
                  )}
                </div>
              )}

              {message.showEventsNotice && (
                <div className="mt-3.5 rounded-lg bg-[var(--surface-subtle)] p-3 text-[12.5px] leading-relaxed text-[var(--ink-secondary)]">
                  Read-only event lookup preview: No verified campus events are loaded. Students cannot create, update, or delete events through chat.
                  <div className="mt-1.5">
                    <button
                      type="button"
                      onClick={onOpenEventsView}
                      className="font-semibold text-[var(--accent)] underline-offset-4 hover:underline"
                    >
                      Open Campus Events view
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {!isUser && !message.pending && !message.streaming && (
        <div className="flex flex-wrap items-center gap-1 pt-0.5">
          <button
            type="button"
            onClick={() => onCopy(message.content)}
            className="inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-xs font-medium text-[var(--muted)] transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--ink)]"
          >
            <Copy className="h-3.5 w-3.5" />
            <span>Copy</span>
          </button>
          <button
            type="button"
            onClick={() => onRegenerate(message.id)}
            className="inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-xs font-medium text-[var(--muted)] transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--ink)]"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>Regenerate</span>
          </button>
          <button
            type="button"
            onClick={() => onFeedback(message.id, 'like')}
            aria-label="Mark response helpful"
            className={`inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs font-medium transition-colors ${
              message.feedback === 'like'
                ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                : 'text-[var(--muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--ink)]'
            }`}
          >
            <ThumbsUp className="h-3.5 w-3.5" />
            <span>Helpful</span>
          </button>
          <button
            type="button"
            onClick={() => onFeedback(message.id, 'dislike')}
            aria-label="Mark response needs improvement"
            className={`inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs font-medium transition-colors ${
              message.feedback === 'dislike'
                ? 'bg-[var(--danger-soft)] text-[var(--danger)]'
                : 'text-[var(--muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--ink)]'
            }`}
          >
            <ThumbsDown className="h-3.5 w-3.5" />
            <span>Needs work</span>
          </button>
        </div>
      )}
    </div>
  );
}
