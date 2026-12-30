interface ToastProps {
  message: string | null;
}

export function Toast({ message }: ToastProps) {
  if (!message) return null;
  return (
    <div
      role="status"
      aria-live="polite"
      className="cg-enter fixed bottom-24 left-1/2 z-[80] max-w-[min(92vw,440px)] -translate-x-1/2 rounded-[7px] border border-[var(--nav-line)] bg-[var(--nav-bg)]/95 px-4 py-2.5 text-center text-[13px] font-medium text-[var(--nav-ink)] shadow-xl backdrop-blur-md"
    >
      {message}
    </div>
  );
}
