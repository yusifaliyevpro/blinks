"use client";

import { startTransition, useOptimistic, useRef, useState } from "react";
import { FiSettings, FiX } from "react-icons/fi";
import type { VaultSettings } from "@/lib/types";
import { MetadataServerSettings } from "./metadata-server-settings";

type SettingsDialogProps = {
  settings: VaultSettings;
  // Commits to the encrypted vault; rejects on failure (the caller toasts).
  onSave: (patch: Partial<VaultSettings>) => Promise<void>;
};

export function SettingsDialog({ settings, onSave }: SettingsDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  // Flips instantly and snaps back on its own if the save fails.
  const [current, applyPatch] = useOptimistic(settings, (s: VaultSettings, patch: Partial<VaultSettings>) => ({
    ...s,
    ...patch,
  }));

  function update(patch: Partial<VaultSettings>) {
    startTransition(async () => {
      applyPatch(patch);
      try {
        await onSave(patch);
      } catch {
        // already surfaced by onSave
      }
    });
  }

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setOpen(true);
          dialogRef.current?.showModal();
        }}
        aria-label="Settings"
        title="Settings"
        className="flex items-center rounded-lg border border-border bg-panel/80 px-2.5 py-1.5 text-xs text-muted backdrop-blur transition-colors hover:bg-hover hover:text-text focus:outline-none"
      >
        <FiSettings className="h-4 w-4" />
      </button>

      <dialog
        ref={dialogRef}
        aria-labelledby="settings-title"
        onClose={() => setOpen(false)}
        // Clicking the backdrop (the dialog element itself, outside the panel) closes it.
        onClick={(e) => {
          if (e.target === e.currentTarget) e.currentTarget.close();
        }}
        className="m-auto h-[85dvh] max-h-none w-[calc(100%-2rem)] max-w-none scale-100 overflow-hidden rounded-2xl border border-border bg-panel p-0 text-text opacity-100 transition-[opacity,scale,display,overlay] transition-discrete duration-150 ease-out not-open:scale-[0.98] not-open:opacity-0 backdrop:bg-bg/70 backdrop:opacity-100 backdrop:transition-[opacity,display,overlay] backdrop:transition-discrete backdrop:duration-150 not-open:backdrop:opacity-0 sm:w-[clamp(32rem,48vw,46rem)] starting:open:scale-[0.98] starting:open:opacity-0 starting:open:backdrop:opacity-0"
      >
        <div className="flex h-full flex-col">
          <div className="flex shrink-0 items-start justify-between px-6 pt-6 pb-2 sm:px-8 sm:pt-7">
            <div>
              <h2 id="settings-title" className="text-lg font-medium tracking-tight">
                Settings
              </h2>
              <p className="mt-1 text-xs text-muted">Stored encrypted in your vault, synced wherever you unlock it.</p>
            </div>
            <button
              type="button"
              onClick={() => dialogRef.current?.close()}
              aria-label="Close settings"
              title="Close"
              className="-mt-1 -mr-2 flex h-8 w-8 items-center justify-center rounded-lg text-muted transition-colors hover:bg-hover hover:text-text focus:outline-none"
            >
              <FiX className="h-4 w-4" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto px-6 pt-6 pb-8 sm:px-8">
            <SettingsSection title="Privacy">
              <SettingRow
                label="Link previews"
                description="Fetch the title, description and image for new links. This sends the link to the server. When off, links are saved with their hostname only."
                checked={current.previews}
                onChange={(previews) => update({ previews })}
              />
              <SettingRow
                label="Load images automatically"
                description="Show preview images as soon as the vault opens. Images come from each link's website, which can see your IP address. When off, they stay hidden until you load them with the image button."
                checked={current.autoloadImages}
                onChange={(autoloadImages) => update({ autoloadImages })}
              />
            </SettingsSection>

            {/* Mounted per open so its drafts start from the saved values each time. */}
            {open && (
              <div className="mt-8">
                <SettingsSection title="Metadata server">
                  <MetadataServerSettings settings={settings} onSave={onSave} />
                </SettingsSection>
              </div>
            )}
          </div>
        </div>
      </dialog>
    </>
  );
}

function SettingsSection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section>
      <h3 className="mb-2.5 px-1 text-[11px] font-medium tracking-wider text-muted uppercase">{title}</h3>
      <div className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-bg/40">{children}</div>
    </section>
  );
}

type SettingRowProps = {
  label: string;
  description: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
};

function SettingRow({ label, description, checked, onChange }: SettingRowProps) {
  return (
    <label className="flex cursor-pointer items-start justify-between gap-6 px-4 py-4 transition-colors hover:bg-hover/50">
      <span className="min-w-0">
        <span className="block text-sm text-text">{label}</span>
        <span className="mt-1 block text-xs leading-relaxed text-muted">{description}</span>
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={`relative mt-0.5 h-5 w-9 shrink-0 rounded-full border transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 ${
          checked ? "border-accent bg-accent" : "border-border bg-elevated"
        }`}
      >
        <span
          className={`absolute top-1/2 left-0.5 h-3.5 w-3.5 -translate-y-1/2 rounded-full bg-text transition-transform ${
            checked ? "translate-x-4" : "translate-x-0"
          }`}
        />
      </button>
    </label>
  );
}
