import { ArrowUp, Paperclip, Square } from 'lucide-react';
import { KeyboardEvent, useRef, useState } from 'react';

interface InputBoxProps {
  isStreaming: boolean;
  onSend: (text: string) => void;
  onStop: () => void;
  onAttachClick: () => void;
}

export function InputBox({ isStreaming, onSend, onStop, onAttachClick }: InputBoxProps) {
  const [value, setValue] = useState('');
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const resize = () => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 140)}px`;
  };

  const handleSubmit = () => {
    if (isStreaming) {
      onStop();
      return;
    }
    const trimmed = value.trim();
    if (!trimmed) return;
    onSend(trimmed);
    setValue('');
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
    }
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSubmit();
    }
  };

  return (
    <div className="shrink-0 border-t border-[var(--line)] bg-[var(--bg)]/72 px-3 pb-3 pt-2.5 backdrop-blur-md dark:bg-[#07090e]/74 sm:px-7 sm:pb-3.5 sm:pt-3">
      <div
        className="mx-auto flex w-full max-w-[864px] items-end gap-2 rounded-2xl border border-[var(--line-strong)] bg-[var(--surface)] p-1.5 sm:p-2 transition-colors focus-within:border-[var(--accent)]"
        style={{ boxShadow: 'var(--shadow-composer)' }}
      >
        <button
          type="button"
          onClick={onAttachClick}
          aria-label="Open PDF upload validation"
          title="PDF upload preview (max 20 MB)"
          className="grid h-10 w-10 shrink-0 place-items-center rounded-lg text-[var(--muted)] transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--ink)]"
        >
          <Paperclip className="h-[18px] w-[18px]" />
        </button>

        <textarea
          ref={textareaRef}
          rows={1}
          value={value}
          onChange={(e) => {
            setValue(e.target.value);
            resize();
          }}
          onKeyDown={handleKeyDown}
          placeholder="Ask Genie about college rules, syllabus, study plan, or events..."
          aria-label="Message Genie"
          className="max-h-[120px] min-h-[40px] flex-1 resize-none bg-transparent px-1 py-2 text-[14px] leading-snug text-[var(--ink)] placeholder:text-[var(--muted)] focus:outline-none"
        />

        <button
          type="button"
          onClick={handleSubmit}
          aria-label={isStreaming ? 'Stop generating' : 'Send message'}
          className={`inline-flex h-10 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[10px] px-4 text-[13px] font-semibold text-white transition-colors ${
            isStreaming
              ? 'bg-[var(--danger)] hover:opacity-90'
              : 'bg-[var(--accent)] hover:bg-[var(--accent-hover)]'
          }`}
        >
          {isStreaming ? (
            <>
              <Square className="h-3.5 w-3.5 fill-current" />
              <span>Stop</span>
            </>
          ) : (
            <>
              <span>Send</span>
              <ArrowUp className="h-4 w-4" />
            </>
          )}
        </button>
      </div>
      <p className="mt-1.5 text-center text-[11px] text-[var(--muted)]">
        Stage 3 preview · Local demo responses only · Live Gemini AI, official PDFs, and MongoDB Atlas are not connected
      </p>
    </div>
  );
}
