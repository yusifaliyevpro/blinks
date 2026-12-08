"use client";

import { useRef, useState } from "react";
import { FiTrash2 } from "react-icons/fi";
import { inputClass, secondaryButtonClass } from "./settings-section";

export const DELETE_PHRASE = "delete this vault";

export function DeleteVaultRow({ onDelete }: { onDelete: () => Promise<void> }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const matches = typed.trim() === DELETE_PHRASE;

  function open() {
    dialogRef.current?.showModal();
    inputRef.current?.focus();
  }

  function close() {
    dialogRef.current?.close();
  }

  async function confirm(event: React.FormEvent) {
    event.preventDefault();
    if (!matches || busy) return;
    setBusy(true);
    try {
      // On success the vault locks and this whole tree unmounts.
      await onDelete();
    } catch {
      setBusy(false);
    }
  }

  return (
    <div className="flex items-center justify-between gap-6 py-3.5">
      <span className="min-w-0">
        <span className="block text-sm text-text">Delete vault</span>
        <span className="mt-0.5 block text-xs text-muted">
          Erases every link and setting from storage. This can&apos;t be undone.
        </span>
      </span>
      <button
        type="button"
        onClick={open}
        className="flex shrink-0 items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-xs text-red-400 transition-colors hover:border-red-500/40 hover:bg-red-500/10 focus:outline-none focus-visible:ring-2 focus-visible:ring-red-500/40"
      >
        <FiTrash2 className="h-3.5 w-3.5" />
        Delete vault
      </button>

      <dialog
        ref={dialogRef}
        aria-labelledby="delete-vault-title"
        aria-describedby="delete-vault-description"
        onClose={() => setTyped("")}
        onCancel={(e) => {
          if (busy) e.preventDefault();
        }}
        onClick={(e) => {
          if (e.target === e.currentTarget && !busy) e.currentTarget.close();
        }}
        className="m-auto w-[calc(100%-2rem)] max-w-sm scale-100 rounded-2xl border border-border bg-panel p-0 text-text opacity-100 transition-[opacity,scale,display,overlay] transition-discrete duration-150 ease-out not-open:scale-[0.98] not-open:opacity-0 backdrop:bg-bg/70 backdrop:opacity-100 backdrop:transition-[opacity,display,overlay] backdrop:transition-discrete backdrop:duration-150 not-open:backdrop:opacity-0 starting:open:scale-[0.98] starting:open:opacity-0 starting:open:backdrop:opacity-0"
      >
        <form onSubmit={confirm} className="p-6">
          <h2 id="delete-vault-title" className="text-base font-medium tracking-tight">
            Delete this vault?
          </h2>
          <p id="delete-vault-description" className="mt-1.5 text-sm text-muted">
            Every link and setting is erased from storage for good. There is no recovery.
          </p>

          <label htmlFor="delete-vault-confirm" className="mt-5 block text-xs text-muted">
            Type <span className="font-mono text-text select-none">{DELETE_PHRASE}</span> to confirm.
          </label>
          <input
            ref={inputRef}
            id="delete-vault-confirm"
            type="text"
            value={typed}
            disabled={busy}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            onChange={(e) => setTyped(e.target.value)}
            className={`${inputClass} mt-2 w-full font-mono disabled:opacity-60`}
          />

          <div className="mt-6 flex justify-end gap-2">
            <button type="button" onClick={close} disabled={busy} className={secondaryButtonClass}>
              Cancel
            </button>
            <button
              type="submit"
              disabled={!matches || busy}
              className="rounded-lg border border-red-500/50 bg-red-500/10 px-3 py-1.5 text-xs text-red-400 transition-colors hover:bg-red-500/20 focus:outline-none focus-visible:ring-2 focus-visible:ring-red-500/40 disabled:cursor-default disabled:border-border disabled:bg-transparent disabled:text-muted"
            >
              {busy ? "Deleting" : "Delete vault"}
            </button>
          </div>
        </form>
      </dialog>
    </div>
  );
}
