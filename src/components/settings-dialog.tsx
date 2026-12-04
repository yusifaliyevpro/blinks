"use client";

import { startTransition, useOptimistic, useRef } from "react";
import { FiSettings, FiX } from "react-icons/fi";
import type { VaultSettings } from "@/lib/types";

type SettingsDialogProps = {
  settings: VaultSettings;
  // Commits to the encrypted vault; rejects on failure (the caller toasts).
  onSave: (patch: Partial<VaultSettings>) => Promise<void>;
};

export function SettingsDialog({ settings, onSave }: SettingsDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  // Flips instantly and snaps back on its own if the save fails.
  const [previews, setPreviews] = useOptimistic(settings.previews);

  function toggle() {
    const next = !previews;
    startTransition(async () => {
      setPreviews(next);
      try {
        await onSave({ previews: next });
      } catch {
        // already surfaced by onSave
      }
    });
  }

  return (
    <>
      <button
        type="button"
        onClick={() => dialogRef.current?.showModal()}
        aria-label="Settings"
        title="Settings"
        className="flex items-center rounded-lg border border-border bg-panel/80 px-2.5 py-1.5 text-xs text-muted backdrop-blur transition-colors hover:bg-hover hover:text-text focus:outline-none"
      >
        <FiSettings className="h-4 w-4" />
      </button>

      <dialog
        ref={dialogRef}
        aria-labelledby="settings-title"
        // Clicking the backdrop (the dialog element itself, outside the panel) closes it.
        onClick={(e) => {
          if (e.target === e.currentTarget) e.currentTarget.close();
        }}
        className="m-auto h-[85dvh] max-h-none w-[calc(100%-2rem)] max-w-none scale-100 overflow-hidden rounded-xl border border-border bg-panel p-0 text-text opacity-100 transition-[opacity,scale,display,overlay] transition-discrete duration-150 ease-out not-open:scale-[0.98] not-open:opacity-0 backdrop:bg-bg/70 backdrop:opacity-100 backdrop:transition-[opacity,display,overlay] backdrop:transition-discrete backdrop:duration-150 not-open:backdrop:opacity-0 sm:w-[max(26rem,33vw)] starting:open:scale-[0.98] starting:open:opacity-0 starting:open:backdrop:opacity-0"
      >
        <div className="flex h-full flex-col">
          <div className="flex shrink-0 items-center justify-between border-b border-border px-5 py-4">
            <h2 id="settings-title" className="text-sm font-medium">
              Settings
            </h2>
            <button
              type="button"
              onClick={() => dialogRef.current?.close()}
              aria-label="Close settings"
              title="Close"
              className="-mr-1.5 flex h-7 w-7 items-center justify-center rounded-lg text-muted transition-colors hover:bg-hover hover:text-text focus:outline-none"
            >
              <FiX className="h-4 w-4" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto px-5 py-5">
            <label className="flex cursor-pointer items-start justify-between gap-4">
              <span>
                <span className="block text-sm">Link previews</span>
                <span className="mt-1 block text-xs leading-relaxed text-muted">
                  Fetch the title, description and image for new links. This sends the link to the server. When off,
                  links are saved with their hostname only.
                </span>
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={previews}
                onClick={toggle}
                className={`relative mt-0.5 h-5 w-9 shrink-0 rounded-full border transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 ${
                  previews ? "border-accent bg-accent" : "border-border bg-elevated"
                }`}
              >
                <span
                  className={`absolute top-1/2 left-0.5 h-3.5 w-3.5 -translate-y-1/2 rounded-full bg-text transition-transform ${
                    previews ? "translate-x-4" : "translate-x-0"
                  }`}
                />
              </button>
            </label>
          </div>
        </div>
      </dialog>
    </>
  );
}
