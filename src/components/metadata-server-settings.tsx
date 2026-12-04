"use client";

import { useEffect, useRef, useState } from "react";
import { FiCheck, FiCopy, FiEye, FiEyeOff, FiLoader, FiRefreshCw } from "react-icons/fi";
import { checkHealth, describeHealth, normalizeEndpoint, type Health } from "@/lib/metadata/client";
import { decodeMetadataKey, generateMetadataKey } from "@/lib/metadata/protocol";
import type { VaultSettings } from "@/lib/types";
import { SettingsSection } from "./settings-section";

const DOCS_URL = "https://github.com/yusifaliyevpro/blinks/tree/main/metadata-server";

type Props = {
  settings: VaultSettings;
  onSave: (patch: Partial<VaultSettings>) => Promise<void>;
};

// Local checks first, so a typo never costs a network round trip.
function localProblem(endpoint: string, key: string): Health | null {
  if (endpoint === "") return null;
  if (!normalizeEndpoint(endpoint)) return { state: "invalid-url" };
  if (!decodeMetadataKey(key)) return { state: "invalid-key" };
  return null;
}

const inputClass =
  "w-full rounded-lg border border-border bg-bg/40 px-3 py-2 text-sm text-text transition-colors outline-none placeholder:text-muted/70 focus:border-accent/70";

const iconButton =
  "flex h-8 w-8 items-center justify-center rounded-lg text-muted transition-colors hover:bg-hover hover:text-text focus:outline-none";

export function MetadataServerSettings({ settings, onSave }: Props) {
  const [endpoint, setEndpoint] = useState(settings.metadataEndpoint);
  const [key, setKey] = useState(settings.metadataKey);
  const [showKey, setShowKey] = useState(false);
  const [copied, setCopied] = useState(false);
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<{ draft: string; health: Health } | null>(null);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const draftEndpoint = endpoint.trim();
  const draftKey = key.trim();
  const draft = `${draftEndpoint}\n${draftKey}`;
  const custom = draftEndpoint !== "";
  const problem = localProblem(draftEndpoint, draftKey);

  // Debounced health check of what's typed, so the status is right before saving.
  useEffect(() => {
    const [ep, k] = draft.split("\n");
    if (ep === "" || localProblem(ep, k)) return undefined;
    let cancelled = false;
    const timer = setTimeout(() => {
      void checkHealth({ metadataEndpoint: ep, metadataKey: k }).then((health) => {
        if (!cancelled) setResult({ draft, health });
      });
    }, 500);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [draft]);

  useEffect(() => () => clearTimeout(copyTimer.current ?? undefined), []);

  const health = problem ?? (result?.draft === draft ? result.health : null);
  const normalized = custom ? (normalizeEndpoint(draftEndpoint) ?? draftEndpoint) : "";
  const dirty = normalized !== settings.metadataEndpoint || draftKey !== settings.metadataKey;
  const canSave = dirty && !problem && !saving;

  async function save() {
    setSaving(true);
    try {
      await onSave({ metadataEndpoint: normalized, metadataKey: draftKey });
      setEndpoint(normalized);
    } catch {
      // already surfaced by onSave
    } finally {
      setSaving(false);
    }
  }

  function generate() {
    setKey(generateMetadataKey());
    setShowKey(true);
  }

  function copyKey() {
    if (!navigator.clipboard || !draftKey) return;
    void navigator.clipboard
      .writeText(draftKey)
      .then(() => {
        setCopied(true);
        clearTimeout(copyTimer.current ?? undefined);
        copyTimer.current = setTimeout(() => setCopied(false), 1500);
      })
      .catch(() => {});
  }

  return (
    <SettingsSection
      title="Metadata server"
      aside={
        <a
          href={DOCS_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="text-xs text-muted transition-colors hover:text-text"
        >
          Setup guide
        </a>
      }
    >
      <div className="space-y-2.5 py-3.5">
        <input
          type="url"
          inputMode="url"
          autoComplete="off"
          spellCheck={false}
          aria-label="Metadata server URL"
          placeholder="Default Blinks server"
          value={endpoint}
          onChange={(e) => setEndpoint(e.target.value)}
          className={inputClass}
        />

        {custom && (
          <div className="relative">
            <input
              type={showKey ? "text" : "password"}
              autoComplete="off"
              spellCheck={false}
              aria-label="Metadata server key"
              placeholder="Key (METADATA_KEY)"
              value={key}
              onChange={(e) => setKey(e.target.value)}
              className={`${inputClass} pr-28 font-mono placeholder:font-sans`}
            />
            <div className="absolute top-1/2 right-1 flex -translate-y-1/2 items-center">
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => setShowKey((s) => !s)}
                aria-label={showKey ? "Hide key" : "Show key"}
                title={showKey ? "Hide key" : "Show key"}
                className={iconButton}
              >
                {showKey ? <FiEyeOff className="h-4 w-4" /> : <FiEye className="h-4 w-4" />}
              </button>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={copyKey}
                aria-label="Copy key"
                title={copied ? "Copied" : "Copy key"}
                className={iconButton}
              >
                {copied ? <FiCheck className="h-4 w-4 text-accent" /> : <FiCopy className="h-4 w-4" />}
              </button>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={generate}
                aria-label="Generate key"
                title="Generate a new key"
                className={iconButton}
              >
                <FiRefreshCw className="h-4 w-4" />
              </button>
            </div>
          </div>
        )}

        {(custom || dirty) && (
          <div className="flex min-h-8 items-center justify-between gap-4">
            {custom ? <Status health={health} /> : <span />}
            {dirty && (
              <button
                type="button"
                onClick={() => void save()}
                disabled={!canSave}
                className="shrink-0 rounded-lg border border-border px-3 py-1.5 text-xs text-text transition-colors hover:bg-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 disabled:cursor-default disabled:text-muted disabled:hover:bg-transparent"
              >
                {saving ? "Saving" : "Save"}
              </button>
            )}
          </div>
        )}
      </div>
    </SettingsSection>
  );
}

function Status({ health }: { health: Health | null }) {
  if (!health) {
    return (
      <p role="status" className="flex min-w-0 items-center gap-2 text-xs text-muted">
        <FiLoader className="h-3 w-3 shrink-0 animate-spin" />
        Checking
      </p>
    );
  }
  const ok = health.state === "healthy";
  return (
    <p role="status" className={`flex min-w-0 items-center gap-2 text-xs ${ok ? "text-muted" : "text-red-400"}`}>
      <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${ok ? "bg-accent" : "bg-red-500/80"}`} />
      <span className="truncate">{describeHealth(health)}</span>
    </p>
  );
}
