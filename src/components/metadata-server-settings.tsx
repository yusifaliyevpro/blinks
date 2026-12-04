"use client";

import { useEffect, useRef, useState } from "react";
import { FiCheck, FiCopy, FiEye, FiEyeOff, FiLoader, FiRefreshCw } from "react-icons/fi";
import {
  checkHealth,
  describeHealth,
  isValidPort,
  localBackend,
  normalizeEndpoint,
  type Health,
} from "@/lib/metadata/client";
import { decodeMetadataKey, generateMetadataKey } from "@/lib/metadata/protocol";
import type { VaultSettings } from "@/lib/types";
import { SettingsSection, SwitchRow } from "./settings-section";

const DOCS_URL = "https://github.com/yusifaliyevpro/blinks/tree/main/metadata-server";

type Props = {
  settings: VaultSettings;
  onSave: (patch: Partial<VaultSettings>) => Promise<void>;
};

type Backend = { metadataEndpoint: string; metadataKey: string };
type Tone = "muted" | "ok" | "error";
type StatusLine = { text: string; tone: Tone } | null;

const inputClass =
  "rounded-lg border border-border bg-bg/40 px-3 py-2 text-sm text-text transition-colors outline-none placeholder:text-muted/70 focus:border-accent/70";

const iconButton =
  "flex h-8 w-8 items-center justify-center rounded-lg text-muted transition-colors hover:bg-hover hover:text-text focus:outline-none";

// Debounced health check of a backend that already passed local validation.
// Returns null while a check for the current input is pending.
function useHealth(backend: Backend | null): Health | null {
  const id = backend ? `${backend.metadataEndpoint}\n${backend.metadataKey}` : "";
  const [result, setResult] = useState<{ id: string; health: Health } | null>(null);

  useEffect(() => {
    if (id === "") return undefined;
    const [metadataEndpoint, metadataKey] = id.split("\n");
    let cancelled = false;
    const timer = setTimeout(() => {
      void checkHealth({ metadataEndpoint, metadataKey }).then((health) => {
        if (!cancelled) setResult({ id, health });
      });
    }, 500);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [id]);

  return result?.id === id ? result.health : null;
}

export function MetadataServerSettings({ settings, onSave }: Props) {
  const [endpoint, setEndpoint] = useState(settings.metadataEndpoint);
  const [key, setKey] = useState(settings.metadataKey);
  const [localEnabled, setLocalEnabled] = useState(settings.localServerEnabled);
  const [localPort, setLocalPort] = useState(String(settings.localServerPort));
  const [localKey, setLocalKey] = useState(settings.localServerKey);
  const [saving, setSaving] = useState(false);

  // Configured server.
  const draftEndpoint = endpoint.trim();
  const draftKey = key.trim();
  const custom = draftEndpoint !== "";
  const normalized = custom ? (normalizeEndpoint(draftEndpoint) ?? draftEndpoint) : "";
  const customProblem: Health | null = !custom
    ? null
    : !normalizeEndpoint(draftEndpoint)
      ? { state: "invalid-url" }
      : !decodeMetadataKey(draftKey)
        ? { state: "invalid-key" }
        : null;
  const customHealth = useHealth(
    custom && !customProblem ? { metadataEndpoint: normalized, metadataKey: draftKey } : null,
  );

  // Local server.
  const port = Number(localPort.trim());
  const draftLocalKey = localKey.trim();
  const local = localBackend({
    localServerEnabled: localEnabled,
    localServerPort: port,
    localServerKey: draftLocalKey,
  });
  const localProblem: string | null = !localEnabled
    ? null
    : !isValidPort(port)
      ? "Port must be between 1 and 65535"
      : !local
        ? `This deployment doesn't allow localhost:${port}`
        : !decodeMetadataKey(draftLocalKey)
          ? describeHealth({ state: "invalid-key" })
          : null;
  const localHealth = useHealth(localEnabled && !localProblem ? local : null);

  const dirty =
    normalized !== settings.metadataEndpoint ||
    draftKey !== settings.metadataKey ||
    localEnabled !== settings.localServerEnabled ||
    (localEnabled && port !== settings.localServerPort) ||
    draftLocalKey !== settings.localServerKey;
  const canSave = dirty && !customProblem && !localProblem && !saving;

  async function save() {
    setSaving(true);
    try {
      await onSave({
        metadataEndpoint: normalized,
        metadataKey: draftKey,
        localServerEnabled: localEnabled,
        localServerPort: isValidPort(port) ? port : settings.localServerPort,
        localServerKey: draftLocalKey,
      });
      setEndpoint(normalized);
    } catch {
      // already surfaced by onSave
    } finally {
      setSaving(false);
    }
  }

  const customStatus: StatusLine = !custom
    ? null
    : customProblem
      ? { text: describeHealth(customProblem), tone: "error" }
      : customHealth
        ? { text: describeHealth(customHealth), tone: customHealth.state === "healthy" ? "ok" : "error" }
        : { text: "Checking", tone: "muted" };

  // A local server that isn't running is normal, not an error.
  const localStatus: StatusLine = !localEnabled
    ? null
    : localProblem
      ? { text: localProblem, tone: "error" }
      : !localHealth
        ? { text: "Checking", tone: "muted" }
        : localHealth.state === "healthy"
          ? { text: `Running, server v${localHealth.version ?? "?"}`, tone: "ok" }
          : localHealth.state === "unreachable"
            ? { text: `Not running on port ${port}`, tone: "muted" }
            : localHealth.state === "bad-key"
              ? { text: "The local server rejected this key", tone: "error" }
              : { text: describeHealth(localHealth), tone: "error" };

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
          className={`${inputClass} w-full`}
        />
        {custom && <KeyInput label="Metadata server key" value={key} onChange={setKey} />}
        {customStatus && <Status line={customStatus} />}
      </div>

      <div className="pb-3.5">
        <SwitchRow
          label="Prefer local server"
          description="Use a server on this computer when it's running, else the one above."
          checked={localEnabled}
          onChange={setLocalEnabled}
        />
        {localEnabled && (
          <div className="space-y-2.5">
            <div className="flex gap-2.5">
              <input
                type="text"
                inputMode="numeric"
                autoComplete="off"
                aria-label="Local server port"
                placeholder="8787"
                value={localPort}
                onChange={(e) => setLocalPort(e.target.value.replace(/\D/g, "").slice(0, 5))}
                className={`${inputClass} w-24 shrink-0 font-mono`}
              />
              <div className="min-w-0 flex-1">
                <KeyInput label="Local server key" value={localKey} onChange={setLocalKey} />
              </div>
            </div>
            {localStatus && <Status line={localStatus} />}
          </div>
        )}

        {dirty && (
          <div className="mt-3.5 flex justify-end">
            <button
              type="button"
              onClick={() => void save()}
              disabled={!canSave}
              className="shrink-0 rounded-lg border border-border px-3 py-1.5 text-xs text-text transition-colors hover:bg-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 disabled:cursor-default disabled:text-muted disabled:hover:bg-transparent"
            >
              {saving ? "Saving" : "Save"}
            </button>
          </div>
        )}
      </div>
    </SettingsSection>
  );
}

function KeyInput({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  const [show, setShow] = useState(false);
  const [copied, setCopied] = useState(false);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => clearTimeout(copyTimer.current ?? undefined), []);

  function copy() {
    const text = value.trim();
    if (!navigator.clipboard || !text) return;
    void navigator.clipboard
      .writeText(text)
      .then(() => {
        setCopied(true);
        clearTimeout(copyTimer.current ?? undefined);
        copyTimer.current = setTimeout(() => setCopied(false), 1500);
      })
      .catch(() => {});
  }

  return (
    <div className="relative">
      <input
        type={show ? "text" : "password"}
        autoComplete="off"
        spellCheck={false}
        aria-label={label}
        placeholder="Key (METADATA_KEY)"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={`${inputClass} w-full pr-28 font-mono placeholder:font-sans`}
      />
      <div className="absolute top-1/2 right-1 flex -translate-y-1/2 items-center">
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => setShow((s) => !s)}
          aria-label={show ? "Hide key" : "Show key"}
          title={show ? "Hide key" : "Show key"}
          className={iconButton}
        >
          {show ? <FiEyeOff className="h-4 w-4" /> : <FiEye className="h-4 w-4" />}
        </button>
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={copy}
          aria-label="Copy key"
          title={copied ? "Copied" : "Copy key"}
          className={iconButton}
        >
          {copied ? <FiCheck className="h-4 w-4 text-accent" /> : <FiCopy className="h-4 w-4" />}
        </button>
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            onChange(generateMetadataKey());
            setShow(true);
          }}
          aria-label="Generate key"
          title="Generate a new key"
          className={iconButton}
        >
          <FiRefreshCw className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}

const TONE: Record<Tone, { text: string; dot: string }> = {
  muted: { text: "text-muted", dot: "bg-muted/60" },
  ok: { text: "text-muted", dot: "bg-accent" },
  error: { text: "text-red-400", dot: "bg-red-500/80" },
};

function Status({ line }: { line: { text: string; tone: Tone } }) {
  const checking = line.text === "Checking";
  return (
    <p role="status" className={`flex min-w-0 items-center gap-2 text-xs ${TONE[line.tone].text}`}>
      {checking ? (
        <FiLoader className="h-3 w-3 shrink-0 animate-spin" />
      ) : (
        <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${TONE[line.tone].dot}`} />
      )}
      <span className="truncate">{line.text}</span>
    </p>
  );
}
