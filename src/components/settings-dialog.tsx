"use client";

import { startTransition, useOptimistic, useRef, useState } from "react";
import { FiSettings, FiX } from "react-icons/fi";
import type { VaultSettings } from "@/lib/types";
import { DeleteVaultRow } from "./delete-vault-dialog";
import { MetadataServerSettings } from "./metadata-server-settings";
import { SettingsSection, SwitchRow } from "./settings-section";

type SettingsDialogProps = {
  settings: VaultSettings;
  // Commits to the encrypted vault; rejects on failure (the caller toasts).
  onSave: (patch: Partial<VaultSettings>) => Promise<void>;
  // Deletes the stored blob and locks; rejects on failure (the caller toasts).
  onDeleteVault: () => Promise<void>;
};

export function SettingsDialog({ settings, onSave, onDeleteVault }: SettingsDialogProps) {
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
        // The nested delete dialog's close bubbles here through React; ignore it.
        onClose={(e) => {
          if (e.target === e.currentTarget) setOpen(false);
        }}
        // Clicking the backdrop (the dialog element itself, outside the panel) closes it.
        onClick={(e) => {
          if (e.target === e.currentTarget) e.currentTarget.close();
        }}
        className="m-auto h-[85dvh] max-h-none w-[calc(100%-2rem)] max-w-none scale-100 overflow-hidden rounded-2xl border border-border bg-panel p-0 text-text opacity-100 transition-[opacity,scale,display,overlay] transition-discrete duration-150 ease-out not-open:scale-[0.98] not-open:opacity-0 backdrop:bg-bg/70 backdrop:opacity-100 backdrop:transition-[opacity,display,overlay] backdrop:transition-discrete backdrop:duration-150 not-open:backdrop:opacity-0 sm:w-[clamp(32rem,48vw,46rem)] starting:open:scale-[0.98] starting:open:opacity-0 starting:open:backdrop:opacity-0"
      >
        <div className="flex h-full flex-col">
          <div className="flex shrink-0 items-center justify-between px-6 pt-5 pb-3 sm:px-8 sm:pt-6">
            <h2 id="settings-title" className="text-base font-medium tracking-tight">
              Settings
            </h2>
            <button
              type="button"
              onClick={() => dialogRef.current?.close()}
              aria-label="Close settings"
              title="Close"
              className="-mr-2 flex h-8 w-8 items-center justify-center rounded-lg text-muted transition-colors hover:bg-hover hover:text-text focus:outline-none"
            >
              <FiX className="h-4 w-4" />
            </button>
          </div>

          <div className="themed-scroll flex-1 overflow-x-hidden overflow-y-auto overscroll-contain px-6 pt-3 pb-8 sm:px-8">
            <SettingsSection title="Privacy">
              <SwitchRow
                label="Link previews"
                description="Fetch the title and image when you add a link."
                checked={current.previews}
                onChange={(previews) => update({ previews })}
              />
              <SwitchRow
                label="Load images on open"
                description="Image hosts can see your IP. Off keeps them hidden until you ask."
                checked={current.autoloadImages}
                onChange={(autoloadImages) => update({ autoloadImages })}
              />
            </SettingsSection>

            {/* Mounted per open so its drafts start from the saved values each time. */}
            {open && <MetadataServerSettings settings={settings} onSave={onSave} />}

            <SettingsSection title="Danger zone">
              <DeleteVaultRow onDelete={onDeleteVault} />
            </SettingsSection>
          </div>
        </div>
      </dialog>
    </>
  );
}
