"use client";

type ModalProps = {
  ref: React.RefObject<HTMLDialogElement | null>;
  labelledBy: string;
  describedBy?: string;
  // While busy, Escape and backdrop clicks can't close it.
  busy?: boolean;
  onClose?: () => void;
  children: React.ReactNode;
};

// The small confirm-style modal shared by delete, export and import.
export function Modal({ ref, labelledBy, describedBy, busy = false, onClose, children }: ModalProps) {
  return (
    <dialog
      ref={ref}
      aria-labelledby={labelledBy}
      aria-describedby={describedBy}
      onClose={onClose}
      onCancel={(e) => {
        if (busy) e.preventDefault();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) e.currentTarget.close();
      }}
      // Visible, so a browser extension's inline menu can't make the modal scroll.
      className="m-auto w-[calc(100%-2rem)] max-w-sm scale-100 overflow-visible rounded-2xl border border-border bg-panel p-0 text-text opacity-100 transition-[opacity,scale,display,overlay] transition-discrete duration-150 ease-out not-open:scale-[0.98] not-open:opacity-0 backdrop:bg-bg/70 backdrop:opacity-100 backdrop:transition-[opacity,display,overlay] backdrop:transition-discrete backdrop:duration-150 not-open:backdrop:opacity-0 starting:open:scale-[0.98] starting:open:opacity-0 starting:open:backdrop:opacity-0"
    >
      {children}
    </dialog>
  );
}

export const primaryButtonClass =
  "rounded-lg border border-accent/60 bg-accent/15 px-3 py-1.5 text-xs text-text transition-colors hover:bg-accent/25 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 disabled:cursor-default disabled:border-border disabled:bg-transparent disabled:text-muted";
