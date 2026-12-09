"use client";

import { useRef, useState } from "react";
import { FiUpload } from "react-icons/fi";
import { toast } from "sonner";
import { ExportError, parseExport, unlockExport, type ExportPayload } from "@/lib/export";
import type { LinkItem, VaultData, VaultSettings } from "@/lib/types";
import { canonicalKey, isValidLink, normalizeUrl } from "@/lib/url-utils";
import { ExportDialog } from "./export-dialog";
import { Modal, primaryButtonClass } from "./modal";
import { inputClass, secondaryButtonClass, SwitchRow } from "./settings-section";

export type ImportChanges = {
  links: LinkItem[];
  title?: string;
  settings?: VaultSettings;
};

type VaultIOProps = {
  // A getter so we read the freshest committed state, not a render-time snapshot.
  getVault: () => VaultData;
  onImport: (changes: ImportChanges) => void;
};

// Links not already saved, de-duped within the file too, with fresh ids so
// re-importing can't collide with existing ones.
function newLinks(incoming: LinkItem[], existing: LinkItem[]): LinkItem[] {
  const seen = new Set(existing.map((l) => canonicalKey(l.url)));
  const out: LinkItem[] = [];
  for (const entry of incoming) {
    const url = normalizeUrl(entry.url);
    if (!isValidLink(url)) continue;
    const key = canonicalKey(url);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ ...entry, id: crypto.randomUUID(), url, title: entry.title || url });
  }
  return out;
}

function sameSettings(a: VaultSettings, b: VaultSettings): boolean {
  // Both come out of the same zod schema, so key order matches.
  return JSON.stringify(a) === JSON.stringify(b);
}

// What an account file would change, worked out once when it's opened.
type IncomingAccount = {
  vault: VaultData;
  linkCount: number;
  titleDiffers: boolean;
  settingsDiffer: boolean;
};

const buttonClass =
  "flex items-center gap-1.5 rounded-lg border border-border bg-panel/80 px-2.5 py-1.5 text-xs text-muted backdrop-blur transition-colors hover:bg-hover hover:text-text focus:outline-none";

export function VaultIO({ getVault, onImport }: VaultIOProps) {
  const fileRef = useRef<HTMLInputElement>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const [locked, setLocked] = useState<{ salt: string; data: string } | null>(null);
  const [account, setAccount] = useState<IncomingAccount | null>(null);
  const [password, setPassword] = useState("");
  const [wrong, setWrong] = useState(false);
  const [busy, setBusy] = useState(false);
  const [withTitle, setWithTitle] = useState(false);
  const [withSettings, setWithSettings] = useState(false);

  function finish(changes: ImportChanges) {
    if (changes.links.length === 0 && changes.title === undefined && !changes.settings) {
      toast("Nothing to import. Everything is already here.");
      return;
    }
    onImport(changes);
  }

  // Links import at once; an account asks what else to bring over first.
  function apply(payload: ExportPayload) {
    if (payload.kind === "links") {
      dialogRef.current?.close();
      finish({ links: newLinks(payload.links, getVault().links) });
      return;
    }
    const current = getVault();
    const { vault } = payload;
    setLocked(null);
    setAccount({
      vault,
      linkCount: newLinks(vault.links, current.links).length,
      titleDiffers: vault.title.trim() !== "" && vault.title !== current.title,
      settingsDiffer: !sameSettings(vault.settings, current.settings),
    });
    if (!dialogRef.current?.open) dialogRef.current?.showModal();
  }

  async function handleFile(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    // Reset so picking the same file again re-fires onChange.
    event.target.value = "";
    if (!file) return;

    try {
      const parsed = parseExport(await file.text());
      if (!parsed.encrypted) {
        apply(parsed.payload);
        return;
      }
      setLocked(parsed);
      dialogRef.current?.showModal();
      passwordRef.current?.focus();
    } catch (err) {
      toast.error(err instanceof ExportError ? err.message : "Import failed.");
    }
  }

  async function unlock(event: React.FormEvent) {
    event.preventDefault();
    if (!locked || busy || !password.trim()) return;
    setBusy(true);
    try {
      apply(await unlockExport(locked, password));
    } catch (err) {
      setWrong(true);
      toast.error(err instanceof ExportError ? err.message : "Import failed.");
      passwordRef.current?.focus();
    } finally {
      setBusy(false);
    }
  }

  function confirmAccount(event: React.FormEvent) {
    event.preventDefault();
    if (!account) return;
    const { vault, titleDiffers, settingsDiffer } = account;
    dialogRef.current?.close();
    finish({
      links: newLinks(vault.links, getVault().links),
      title: withTitle && titleDiffers ? vault.title : undefined,
      settings: withSettings && settingsDiffer ? vault.settings : undefined,
    });
  }

  function reset() {
    setLocked(null);
    setAccount(null);
    setPassword("");
    setWrong(false);
    setWithTitle(false);
    setWithSettings(false);
  }

  return (
    <>
      <ExportDialog getVault={getVault} triggerClass={buttonClass} />
      <button
        type="button"
        onClick={() => fileRef.current?.click()}
        aria-label="Import"
        title="Import"
        className={buttonClass}
      >
        <FiUpload className="h-4 w-4" />
        <span className="hidden sm:flex">Import</span>
      </button>
      <input ref={fileRef} type="file" accept="application/json,.json" onChange={handleFile} className="hidden" />

      <Modal ref={dialogRef} labelledBy="import-title" describedBy="import-description" busy={busy} onClose={reset}>
        {account ? (
          <form onSubmit={confirmAccount} className="p-6">
            <h2 id="import-title" className="text-base font-medium tracking-tight">
              Import account
            </h2>
            <p id="import-description" className="mt-1.5 text-sm text-muted">
              {account.linkCount === 0
                ? "Every link in this file is already saved."
                : `${account.linkCount} new ${account.linkCount === 1 ? "link" : "links"} will be added.`}
            </p>

            {(account.titleDiffers || account.settingsDiffer) && (
              <div className="mt-3 divide-y divide-border/70 border-t border-border/70">
                {account.titleDiffers && (
                  <SwitchRow
                    label="Also import the title"
                    description={`Replaces the current title with “${account.vault.title}”.`}
                    checked={withTitle}
                    onChange={setWithTitle}
                  />
                )}
                {account.settingsDiffer && (
                  <SwitchRow
                    label="Also import preferences"
                    description="Replaces your preferences, including metadata server settings."
                    checked={withSettings}
                    onChange={setWithSettings}
                  />
                )}
              </div>
            )}

            <div className="mt-6 flex justify-end gap-2">
              <button type="button" onClick={() => dialogRef.current?.close()} className={secondaryButtonClass}>
                Cancel
              </button>
              <button type="submit" className={primaryButtonClass}>
                Import
              </button>
            </div>
          </form>
        ) : (
          <form onSubmit={unlock} className="p-6">
            <h2 id="import-title" className="text-base font-medium tracking-tight">
              Unlock export
            </h2>
            <p id="import-description" className="mt-1.5 text-sm text-muted">
              This file is encrypted. Enter the password shown when it was exported.
            </p>
            <input
              ref={passwordRef}
              type="password"
              value={password}
              disabled={busy}
              aria-label="Export password"
              aria-invalid={wrong}
              autoComplete="off"
              // A one-time file password: never offer to save it as this site's login.
              data-1p-ignore
              data-lpignore="true"
              data-bwignore="true"
              data-form-type="other"
              spellCheck={false}
              onChange={(e) => {
                setPassword(e.target.value);
                setWrong(false);
              }}
              onAnimationEnd={() => setWrong(false)}
              className={`${wrong ? `${inputClass.replace("border-border", "border-red-500/70")} animate-shake` : inputClass} mt-5 w-full font-mono disabled:opacity-60`}
            />
            <div className="mt-6 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => dialogRef.current?.close()}
                disabled={busy}
                className={secondaryButtonClass}
              >
                Cancel
              </button>
              <button type="submit" disabled={busy || !password.trim()} className={primaryButtonClass}>
                {busy ? "Unlocking" : "Unlock"}
              </button>
            </div>
          </form>
        )}
      </Modal>
    </>
  );
}
