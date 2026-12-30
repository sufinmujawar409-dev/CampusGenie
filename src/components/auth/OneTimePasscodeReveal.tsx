import { AlertTriangle, Check, Copy, ShieldCheck } from 'lucide-react';
import { useState } from 'react';

interface OneTimePasscodeRevealProps {
  passcode: string;
  title?: string;
  subtitle?: string;
  confirmLabel?: string;
  onConfirmAndClear: () => void;
}

function formatGroupedDigits(raw: string): string {
  return raw.replace(/(\d{5})(?=\d)/g, '$1 ');
}

/**
 * Displays a newly generated 10-digit numeric Admin passcode EXACTLY ONCE.
 * Preserves leading zeroes, never writes to localStorage/sessionStorage/logs,
 * and requires explicit confirmation before leaving.
 */
export function OneTimePasscodeReveal({
  passcode,
  title = 'Save your 10-digit Admin passcode',
  subtitle = 'This passcode is unique to your Administrator account and will never be shown again.',
  confirmLabel = 'Continue',
  onConfirmAndClear,
}: OneTimePasscodeRevealProps) {
  const [copied, setCopied] = useState(false);
  const [acknowledged, setAcknowledged] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(passcode);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard API may be blocked in restricted iframes; user can still select manually.
      setCopied(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-start gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] border border-[#3ad1bc]/40 bg-[#3ad1bc]/12 text-[#3ad1bc]">
          <ShieldCheck className="h-5 w-5" />
        </div>
        <div>
          <h2 className="font-display text-lg font-semibold text-white">{title}</h2>
          <p className="mt-1 text-xs leading-relaxed text-[#b2bccd]">{subtitle}</p>
        </div>
      </div>

      <div className="rounded-[10px] border border-amber-400/40 bg-amber-400/10 p-3.5 text-xs leading-relaxed text-amber-100">
        <div className="flex items-start gap-2">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
          <p>
            Store this passcode in a secure password manager right now. It is stored only as a
            salted cryptographic hash on the server, is never emailed, and cannot be recovered if
            lost (you will need a passcode reset from an authorized Admin).
          </p>
        </div>
      </div>

      <div className="rounded-[10px] border border-white/20 bg-[#06080d] p-4">
        <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-[0.14em] text-[#95a0b3]">
          Individual 10-digit Admin passcode (leading zeroes included)
        </p>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <code
            data-testid="one-time-admin-passcode"
            className="font-mono-tabular select-all text-2xl font-bold tracking-[0.16em] text-white"
          >
            {formatGroupedDigits(passcode)}
          </code>
          <button
            type="button"
            onClick={() => void handleCopy()}
            className="cg-btn h-9 border border-white/25 bg-white/[0.06] px-3 text-xs font-semibold text-white hover:border-white/55"
          >
            {copied ? (
              <>
                <Check className="h-3.5 w-3.5 text-[#3ad1bc]" />
                <span>Copied</span>
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5" />
                <span>Copy passcode</span>
              </>
            )}
          </button>
        </div>
      </div>

      <label className="flex cursor-pointer items-start gap-2.5 rounded-[8px] border border-white/15 bg-white/[0.04] p-3 text-xs leading-relaxed text-[#dbe2ef]">
        <input
          type="checkbox"
          checked={acknowledged}
          onChange={(e) => setAcknowledged(e.target.checked)}
          className="mt-0.5 h-4 w-4 accent-[#3ad1bc]"
        />
        <span>
          I have saved this 10-digit numeric passcode securely and understand it will not be
          displayed again after I leave this screen.
        </span>
      </label>

      <button
        type="button"
        disabled={!acknowledged}
        onClick={onConfirmAndClear}
        className="cg-btn h-11 w-full border border-white bg-[linear-gradient(180deg,#ffffff_0%,#e8ebf2_52%,#ced4e0_100%)] text-sm font-semibold text-[#0d1017] disabled:cursor-not-allowed disabled:opacity-40"
      >
        {confirmLabel}
      </button>
    </div>
  );
}
