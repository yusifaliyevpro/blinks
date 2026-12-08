"use client";

import { useRef, useState } from "react";
import { FiCheck, FiCopy, FiDownload } from "react-icons/fi";
import { toast } from "sonner";
import { buildExport, exportFilename, type ExportKind } from "@/lib/export";
import type { VaultData } from "@/lib/types";
import { Modal, primaryButtonClass } from "./modal";
import { inputClass, secondaryButtonClass, SwitchRow } from "./settings-section";

const KINDS = [
  ["links", "Links only"],
  ["account", "Whole account"],
] as const;

const KIND_HINT: Record<ExportKind, string> = {
  links: "Every saved link with its preview.",
  account: "Links, title and preferences, including metadata server keys.",
};

function download(json: string, filename: string) {
  const url = URL.createObjectURL(new Blob([json], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

type ExportDialogProps = {
  getVault: () => VaultData;
  triggerClass: string;
};

export function ExportDialog({ getVault, triggerClass }: ExportDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [kind, setKind] = useState<ExportKind>("links");
  const [encrypt, setEncrypt] = useState(true);
  const [busy, setBusy] = useState(false);
  const [password, setPassword] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    const vault = getVault();
    if (kind === "links" && vault.links.length === 0) {
      toast("No links to export yet.");
      return;
    }
    setBusy(true);
    try {
      const result = await buildExport(kind, vault, encrypt);
      download(result.json, exportFilename(vault.title, kind));
      if (result.password) setPassword(result.password);
      else dialogRef.current?.close();
    } catch {
      toast.error("Export failed.");
    } finally {
      setBusy(false);
    }
  }

  function copy() {
    if (!password || !navigator.clipboard) return;
    void navigator.clipboard
      .writeText(password)
      .then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      })
      .catch(() => toast.error("Couldn't copy. Select the password and copy it by hand."));
  }

  return (
    <>
      <button
        type="button"
        onClick={() => dialogRef.current?.showModal()}
        aria-label="Export"
        title="Export"
        className={triggerClass}
      >
        <FiDownload className="h-4 w-4" />
        <span className="hidden sm:flex">Export</span>
      </button>

      <Modal
        ref={dialogRef}
        labelledBy="export-title"
        describedBy="export-description"
        busy={busy}
        // The password is shown once; closing forgets it.
        onClose={() => {
          setPassword(null);
          setCopied(false);
        }}
      >
        {password ? (
          <div className="p-6">
            <h2 id="export-title" className="text-base font-medium tracking-tight">
              Save this password
            </h2>
            <p id="export-description" className="mt-1.5 text-sm text-muted">
              The file is downloaded. You need this password to import it, and it&apos;s shown only once.
            </p>
            <div className="relative mt-5">
              <input
                type="text"
                readOnly
                value={password}
                aria-label="Export password"
                onFocus={(e) => e.currentTarget.select()}
                className={`${inputClass} w-full pr-11 font-mono text-xs`}
              />
              <button
                type="button"
                onClick={copy}
                onMouseDown={(e) => e.preventDefault()}
                aria-label="Copy password"
                title="Copy password"
                className="absolute top-1/2 right-1 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-lg text-muted transition-colors hover:bg-hover hover:text-text focus:outline-none"
              >
                {copied ? <FiCheck className="h-4 w-4 text-accent" /> : <FiCopy className="h-4 w-4" />}
              </button>
            </div>
            <div className="mt-6 flex justify-end">
              <button type="button" onClick={() => dialogRef.current?.close()} className={primaryButtonClass}>
                Done
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={submit} className="p-6">
            <h2 id="export-title" className="text-base font-medium tracking-tight">
              Export
            </h2>
            <p id="export-description" className="mt-1.5 text-sm text-muted">
              Download a copy you can import into any vault.
            </p>

            <div
              role="radiogroup"
              aria-label="What to export"
              className="relative mt-5 flex rounded-lg border border-border bg-bg/40 p-0.5 text-xs"
            >
              <span
                aria-hidden
                className={`pointer-events-none absolute inset-y-0.5 left-0.5 w-[calc(50%-0.125rem)] rounded-md border border-border bg-elevated transition-transform duration-200 ease-out ${
                  kind === "account" ? "translate-x-full" : "translate-x-0"
                }`}
              />
              {KINDS.map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={kind === value}
                  disabled={busy}
                  onClick={() => setKind(value)}
                  className={`relative z-10 flex-1 py-1.5 text-center transition-colors focus:outline-none ${
                    kind === value ? "text-text" : "text-muted hover:text-text"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <p className="mt-2 text-xs text-muted">{KIND_HINT[kind]}</p>

            <div className="mt-3 border-t border-border/70">
              <SwitchRow
                label="Encrypt"
                description="Locks the file with a generated password, shown after download."
                checked={encrypt}
                onChange={setEncrypt}
              />
            </div>

            <div className="mt-3 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => dialogRef.current?.close()}
                disabled={busy}
                className={secondaryButtonClass}
              >
                Cancel
              </button>
              <button type="submit" disabled={busy} className={primaryButtonClass}>
                {busy ? "Exporting" : "Export"}
              </button>
            </div>
          </form>
        )}
      </Modal>
    </>
  );
}
