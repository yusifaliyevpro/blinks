"use client";

import { AnimatePresence, domAnimation, LazyMotion } from "motion/react";
import { startTransition, useEffect, useOptimistic, useRef, useState } from "react";
import { FiCornerDownLeft, FiImage, FiLogOut } from "react-icons/fi";
import { toast } from "sonner";
import type { Session } from "@/lib/crypto";
import { checkHealth, describeHealth, usesCustomBackend } from "@/lib/metadata/client";
import { createMetadataRouter } from "@/lib/metadata/router";
import { deleteBlob, putBlob } from "@/lib/store";
import { emptyVault, type LinkItem, type VaultData, type VaultSettings } from "@/lib/types";
import { canonicalKey, hostOf, isValidLink, normalizeUrl, stripFragment } from "@/lib/url-utils";
import { openVault, sealVault } from "@/lib/vault";
import { LinkCard, type DisplayLink } from "./link-card";
import { SettingsDialog } from "./settings-dialog";
import { VaultIO, type ImportChanges } from "./vault-io";
import { VaultTitle } from "./vault-title";
import { toastVaultError } from "./vault-toasts";

function reportError(err: unknown, fallback: string) {
  if (toastVaultError(err)) return;
  toast.error(err instanceof Error ? err.message : fallback);
}

type OptimisticAction = { type: "add"; item: DisplayLink } | { type: "remove"; id: string };

function reducer(state: DisplayLink[], action: OptimisticAction): DisplayLink[] {
  if (action.type === "add") return [action.item, ...state];
  return state.filter((l) => l.id !== action.id);
}

type LinksViewProps = {
  session: Session;
  initialData: VaultData;
  initialVersion: number;
  onLogout: () => void;
};

export function LinksView({ session, initialData, initialVersion, onLogout }: LinksViewProps) {
  // Bumping `n` remounts the title and settings so imported values show up.
  const [shownTitle, setShownTitle] = useState({ value: initialData.title, n: 0 });
  const [links, setLinks] = useState<LinkItem[]>(initialData.links);
  const [settings, setSettings] = useState<VaultSettings>(initialData.settings);
  const settingsRef = useRef(initialData.settings);
  const [metadata] = useState(createMetadataRouter);
  // Per visit, not saved: the setting only decides the state the vault opens in.
  const [imagesVisible, setImagesVisible] = useState(initialData.settings.autoloadImages);
  const [optimistic, applyOptimistic] = useOptimistic<DisplayLink[], OptimisticAction>(links, reducer);
  const [input, setInput] = useState("");
  const [invalid, setInvalid] = useState(false);
  const [pulse, setPulse] = useState<{ id: string; n: number } | null>(null);

  const linksRef = useRef(links);
  const versionRef = useRef(initialVersion);
  const titleRef = useRef(initialData.title); // last persisted title (base for commits)
  const inputRef = useRef<HTMLInputElement>(null);
  // Set before the delete request so an in-flight commit can't recreate the blob.
  const deletedRef = useRef(false);

  // Mirror latest links into a ref so handlers/commit avoid stale closures.
  useEffect(() => {
    linksRef.current = links;
  }, [links]);

  // Look for the local server on open and whenever its settings change, so the
  // first link added already knows where to go.
  useEffect(() => {
    if (settings.previews) metadata.probe(settings);
  }, [metadata, settings]);

  // Once per visit: warn early if the self-hosted metadata server isn't usable.
  useEffect(() => {
    const backend = settingsRef.current;
    if (!usesCustomBackend(backend) || !backend.previews) return;
    void checkHealth(backend).then((health) => {
      if (health.state === "healthy") return;
      toast.warning(`${describeHealth(health)}. New links will be saved without previews.`, {
        id: "metadata-health",
      });
    });
  }, []);

  // Enter with nothing interactive focused jumps back to the link input.
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key !== "Enter") return;
      const el = document.activeElement;
      if (el === inputRef.current) return;
      const tag = el?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "BUTTON" || tag === "A") return;
      if (el instanceof HTMLElement && el.isContentEditable) return;
      e.preventDefault();
      inputRef.current?.focus();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  // Encrypt and write the whole vault under optimistic concurrency. On a version
  // conflict, re-fetch, re-apply the same mutation, and retry so a second tab
  // can't clobber data.
  async function commit(mutate: (current: VaultData) => VaultData): Promise<void> {
    let base: VaultData = { title: titleRef.current, links: linksRef.current, settings: settingsRef.current };
    let expected = versionRef.current;

    for (let attempt = 0; attempt < 6; attempt++) {
      const next = mutate(base);
      const ciphertext = await sealVault(session.key, next);
      if (deletedRef.current) throw new Error("This vault was deleted.");
      const res = await putBlob(session.backend, {
        blobId: session.blobId,
        ciphertext,
        expectedVersion: expected,
        writeToken: session.writeToken,
      });

      if ("version" in res) {
        versionRef.current = res.version;
        linksRef.current = next.links;
        titleRef.current = next.title;
        settingsRef.current = next.settings;
        setLinks(next.links);
        setSettings(next.settings);
        return;
      }

      if (res.current) {
        // Migrated in memory; this commit then writes it back at the current schema.
        base = (await openVault(session.key, res.current.ciphertext)).data;
        expected = res.current.version;
      } else {
        base = emptyVault();
        expected = 0;
      }
    }
    throw new Error("Could not save after several attempts — please retry.");
  }

  async function saveTitle(value: string) {
    try {
      await commit((d) => ({ ...d, title: value }));
    } catch (err) {
      reportError(err, "Failed to save.");
      throw err;
    }
  }

  async function saveSettings(patch: Partial<VaultSettings>) {
    try {
      await commit((d) => ({ ...d, settings: { ...d.settings, ...patch } }));
    } catch (err) {
      reportError(err, "Failed to save settings.");
      throw err;
    }
  }

  async function deleteVault() {
    deletedRef.current = true;
    try {
      await deleteBlob(session.backend, { blobId: session.blobId, writeToken: session.writeToken });
    } catch (err) {
      deletedRef.current = false;
      reportError(err, "Failed to delete the vault.");
      throw err;
    }
    toast("Vault deleted.");
    onLogout();
  }

  function handleAdd(event: React.FormEvent) {
    event.preventDefault();
    const url = normalizeUrl(input);
    if (!url) return;
    if (!isValidLink(url)) {
      setInvalid(true);
      return;
    }
    setInput("");
    setInvalid(false);

    // Already saved? Don't add again — pulse the existing card instead.
    const key = canonicalKey(url);
    const existing = linksRef.current.find((l) => canonicalKey(l.url) === key);
    if (existing) {
      setPulse((p) => ({ id: existing.id, n: (p?.n ?? 0) + 1 }));
      return;
    }

    startTransition(async () => {
      const placeholder: DisplayLink = {
        id: `pending-${crypto.randomUUID()}`,
        url,
        title: "",
        description: "",
        image: "",
        createdAt: Date.now(),
        pending: true,
      };
      applyOptimistic({ type: "add", item: placeholder });

      let meta = { title: "", description: "", image: "" };
      if (settingsRef.current.previews) {
        try {
          meta = await metadata.fetch(settingsRef.current, stripFragment(url));
        } catch {
          // Backend down or rejected; the link is still saved, just without a preview.
        }
      } else {
        meta.title = hostOf(url);
      }

      const item: LinkItem = {
        id: crypto.randomUUID(),
        url,
        title: meta.title || url,
        description: meta.description,
        image: meta.image,
        createdAt: Date.now(),
      };

      try {
        await commit((d) => ({ ...d, links: [item, ...d.links] }));
      } catch (err) {
        reportError(err, "Failed to save.");
      }
    });
  }

  // Links arrive validated and de-duped. Shown in reverse to match the prepended
  // commit order; placeholders get a `pending-` id so they can't collide with
  // committed items mid-transition.
  function handleImport({ links: newLinks, title, settings: importedSettings }: ImportChanges) {
    startTransition(async () => {
      for (let i = newLinks.length - 1; i >= 0; i--) {
        applyOptimistic({ type: "add", item: { ...newLinks[i], id: `pending-${newLinks[i].id}` } });
      }
      try {
        await commit((d) => ({
          title: title ?? d.title,
          links: [...newLinks, ...d.links],
          settings: importedSettings ?? d.settings,
        }));
        if (title !== undefined || importedSettings) {
          setShownTitle((t) => ({ value: title ?? t.value, n: t.n + 1 }));
        }
        toast("Import complete.");
      } catch (err) {
        reportError(err, "Failed to import.");
      }
    });
  }

  function handleDelete(id: string) {
    startTransition(async () => {
      applyOptimistic({ type: "remove", id });
      try {
        await commit((d) => ({ ...d, links: d.links.filter((l) => l.id !== id) }));
      } catch (err) {
        reportError(err, "Failed to delete.");
      }
    });
  }

  return (
    <div className="mx-auto w-full max-w-2xl px-4 pt-6 pb-16 sm:pt-3 sm:pb-20">
      <div className="fixed top-4 left-4 z-10 flex items-center gap-2">
        <VaultIO
          getVault={() => ({ title: titleRef.current, links: linksRef.current, settings: settingsRef.current })}
          onImport={handleImport}
        />
        <SettingsDialog key={shownTitle.n} settings={settings} onSave={saveSettings} onDeleteVault={deleteVault} />
        <button
          type="button"
          onClick={() => setImagesVisible((v) => !v)}
          aria-pressed={imagesVisible}
          aria-label={imagesVisible ? "Hide preview images" : "Load preview images"}
          title={imagesVisible ? "Hide preview images" : "Load preview images"}
          className="relative flex items-center rounded-lg border border-border bg-panel/80 px-2.5 py-1.5 text-xs text-muted backdrop-blur transition-colors hover:bg-hover hover:text-text focus:outline-none"
        >
          <FiImage className="h-4 w-4" />
          {!imagesVisible && (
            <span
              aria-hidden="true"
              className="absolute top-1/2 left-1/2 h-[1.5px] w-5 -translate-x-1/2 -translate-y-1/2 -rotate-45 rounded-full bg-current"
            />
          )}
        </button>
      </div>

      <button
        type="button"
        onClick={onLogout}
        aria-label="Log out"
        title="Log out"
        className="fixed top-4 right-4 z-10 flex items-center gap-1.5 rounded-lg border border-border bg-panel/80 px-2.5 py-1.5 text-xs text-muted backdrop-blur transition-colors hover:bg-hover hover:text-text focus:outline-none"
      >
        <FiLogOut className="h-4 w-4" />
        Log out
      </button>

      <div className="mb-5">
        <VaultTitle key={shownTitle.n} initialTitle={shownTitle.value} onSave={saveTitle} />
      </div>

      <form onSubmit={handleAdd} className="relative">
        <input
          ref={inputRef}
          type="text"
          inputMode="url"
          autoComplete="off"
          spellCheck={false}
          placeholder="Paste a link"
          value={input}
          onChange={(e) => {
            setInput(e.target.value);
            setInvalid(false);
          }}
          onAnimationEnd={() => setInvalid(false)}
          aria-invalid={invalid}
          className={`w-full rounded-xl border bg-panel py-3 pr-14 pl-4 text-text transition-colors outline-none placeholder:text-muted placeholder:select-none focus:border-accent/70 ${
            invalid ? "animate-shake border-red-500/70" : "border-border"
          }`}
        />
        <button
          type="submit"
          // Trailing icon button — preventDefault on mousedown so clicking it
          // never steals focus from the input.
          onMouseDown={(e) => e.preventDefault()}
          aria-label="Add link"
          title="Add link"
          className="absolute top-1/2 right-2 flex h-8 w-9 -translate-y-1/2 items-center justify-center rounded-lg border border-border bg-panel text-muted transition-colors hover:bg-hover hover:text-text focus:outline-none"
        >
          <FiCornerDownLeft className="h-4 w-4" />
        </button>
      </form>

      {optimistic.length === 0 ? (
        <p className="mt-16 text-center text-sm text-muted">Nothing saved yet.</p>
      ) : (
        <LazyMotion features={domAnimation}>
          <ul className="mt-6 space-y-2">
            <AnimatePresence initial={false} mode="popLayout">
              {optimistic.map((link, index) => (
                <LinkCard
                  key={link.id}
                  link={link}
                  index={index}
                  onDelete={handleDelete}
                  pulse={pulse && pulse.id === link.id ? pulse.n : 0}
                  imagesVisible={imagesVisible}
                />
              ))}
            </AnimatePresence>
          </ul>
        </LazyMotion>
      )}
    </div>
  );
}
