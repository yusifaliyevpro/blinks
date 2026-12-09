"use client";

import { useEffect, useRef, useState } from "react";
import { FiCheck, FiEye, FiEyeOff, FiGithub, FiRefreshCw } from "react-icons/fi";
import { toast } from "sonner";
import { graphemes, normalizeUsername, passwordProblem, usernameProblem } from "@/lib/credentials";
import { deriveVault, generatePassword, saveSession, type Session } from "@/lib/crypto";
import { allowPasswordManagers } from "@/lib/env.client";
import { warmKdf } from "@/lib/kdf";
import { loadBackendPreference, saveBackendPreference } from "@/lib/preferences";
import type { StorageBackend, VaultData } from "@/lib/types";
import { Logo } from "./logo";
import { loadVaultWithToasts, toastVaultError } from "./vault-toasts";

// Chromium-only Credential Management API, missing from TypeScript's DOM types.
declare const PasswordCredential: (new (data: { id: string; password: string }) => Credential) | undefined;

// Asks the browser's own password manager to save a new vault's login. Extensions
// like 1Password don't hook this; they rely on seeing the fields fill (see generate).
function offerToSaveLogin(username: string, password: string) {
  if (typeof PasswordCredential === "undefined" || !navigator.credentials) return;
  void navigator.credentials.store(new PasswordCredential({ id: username, password })).catch(() => {});
}

export type Unlocked = {
  session: Session;
  data: VaultData;
  version: number;
};

export function PasswordScreen({
  redisAvailable,
  onUnlock,
}: {
  redisAvailable: boolean;
  onUnlock: (u: Unlocked) => void;
}) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [shake, setShake] = useState(false);
  const [usernameShake, setUsernameShake] = useState(false);
  const [copied, setCopied] = useState(false);
  const [show, setShow] = useState(false);
  const [backend, setBackend] = useState<StorageBackend>(() =>
    redisAvailable ? (loadBackendPreference() ?? "redis") : "local",
  );
  const inputRef = useRef<HTMLInputElement>(null);

  // Compile the KDF worker while the user types, not after they submit.
  useEffect(warmKdf, []);

  function selectBackend(value: StorageBackend) {
    setBackend(value);
    saveBackendPreference(value);
    inputRef.current?.focus();
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;

    const cleanUsername = normalizeUsername(username);
    if (cleanUsername.length === 0) return;
    const usernameError = usernameProblem(cleanUsername);
    if (usernameError) {
      setUsernameShake(true);
      toast.error(usernameError);
      return;
    }
    // Enter from the username field with nothing typed yet just advances.
    if (!password) {
      inputRef.current?.focus();
      return;
    }
    // The password is the only secret and is offline-crackable. Shake + toast,
    // not native minLength, so no browser bubble shows.
    const passwordError = passwordProblem(password);
    if (passwordError) {
      setShake(true);
      toast.error(passwordError);
      return;
    }
    setBusy(true);
    setShake(false);
    setUsernameShake(false);

    try {
      const vault = await deriveVault(cleanUsername, password);
      const session: Session = { blobId: vault.blobId, key: vault.key, writeToken: vault.writeToken, backend };
      // Throws on a wrong password (AES-GCM auth failure).
      const { data, version, isNew } = await loadVaultWithToasts(session);
      if (isNew) {
        toast("New vault created.");
        if (allowPasswordManagers) offerToSaveLogin(cleanUsername, password);
      }

      saveSession(vault.blobId, vault.encKeyBytes, vault.writeToken, backend);
      onUnlock({ session, data, version });
    } catch (err) {
      setBusy(false);
      if (toastVaultError(err)) return;
      setPassword("");
      setShake(true);
    }
  }

  function toggleShow() {
    setShow((s) => !s);
    inputRef.current?.focus();
  }

  function generate() {
    if (busy) return;
    const pw = generatePassword(200);
    const input = inputRef.current;
    // oxlint-disable-next-line typescript/unbound-method -- the native setter, invoked with .call(input)
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    if (input && setValue) {
      // Set it the way typing does, so password managers (and React's onChange) see the new value.
      setValue.call(input, pw);
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
    } else {
      setPassword(pw);
    }
    setShake(false);
    input?.focus();
    // Copy so it can be saved to a password manager — it's the only key.
    if (navigator.clipboard) {
      void navigator.clipboard
        .writeText(pw)
        .then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        })
        .catch(() => {});
    }
  }

  return (
    <div className="flex min-h-dvh items-center justify-center p-6">
      <a
        href="https://github.com/yusifaliyevpro/blinks"
        target="_blank"
        rel="noreferrer noopener"
        aria-label="View source on GitHub"
        title="View source on GitHub"
        className="absolute top-4 right-4 flex h-9 w-9 items-center justify-center rounded-lg text-muted transition-colors hover:bg-hover hover:text-text focus:outline-none"
      >
        <FiGithub className="h-5 w-5" />
      </a>
      <form onSubmit={submit} className="relative w-full max-w-xs">
        <div className="absolute inset-x-0 bottom-full mb-6 flex flex-col items-center justify-center gap-4">
          <Logo open={!show} className="h-14 w-auto text-text" />
          <h1 className="font-display text-6xl leading-none tracking-tight text-text select-none">Blinks</h1>
        </div>

        <input
          type="text"
          id={allowPasswordManagers ? "username" : undefined}
          name={allowPasswordManagers ? "username" : undefined}
          autoFocus
          autoCapitalize="none"
          autoComplete={allowPasswordManagers ? "username" : "off"}
          spellCheck={false}
          disabled={busy}
          value={username}
          placeholder="Username"
          data-1p-ignore={allowPasswordManagers ? undefined : true}
          data-lpignore={allowPasswordManagers ? undefined : "true"}
          data-bwignore={allowPasswordManagers ? undefined : "true"}
          data-form-type={allowPasswordManagers ? undefined : "other"}
          onChange={(e) => setUsername(e.target.value)}
          onAnimationEnd={() => setUsernameShake(false)}
          aria-invalid={usernameShake}
          className={`mb-2 w-full rounded-xl border bg-panel px-3.5 py-2.5 text-sm text-text transition-colors outline-none placeholder:text-muted focus:border-accent/70 disabled:opacity-60 ${
            usernameShake ? "animate-shake border-red-500/70" : "border-border"
          }`}
        />

        <div className="relative">
          <input
            ref={inputRef}
            type={show ? "text" : "password"}
            id={allowPasswordManagers ? "password" : undefined}
            name={allowPasswordManagers ? "password" : undefined}
            autoComplete={allowPasswordManagers ? "current-password" : "off"}
            spellCheck={false}
            disabled={busy}
            value={password}
            placeholder="Password"
            // Discourage password managers unless NEXT_PUBLIC_ALLOW_PASSWORD_MANAGERS is set.
            data-1p-ignore={allowPasswordManagers ? undefined : true}
            data-lpignore={allowPasswordManagers ? undefined : "true"}
            data-bwignore={allowPasswordManagers ? undefined : "true"}
            data-form-type={allowPasswordManagers ? undefined : "other"}
            onChange={(e) => setPassword(e.target.value)}
            onAnimationEnd={() => setShake(false)}
            aria-invalid={shake}
            className={`w-full rounded-xl border bg-panel py-2.5 pr-18 pl-3.5 text-sm text-text transition-colors outline-none placeholder:text-muted focus:border-accent/70 disabled:opacity-60 ${
              shake ? "animate-shake border-red-500/70" : "border-border"
            }`}
          />
          <div className="absolute top-1/2 right-1 flex -translate-y-1/2 items-center gap-0.5">
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={toggleShow}
              aria-label={show ? "Hide password" : "Show password"}
              title={show ? "Hide password" : "Show password"}
              aria-pressed={show}
              className="flex h-8 w-8 items-center justify-center rounded-lg text-muted transition-colors hover:bg-hover hover:text-text focus:outline-none"
            >
              {show ? <FiEyeOff className="h-4 w-4" /> : <FiEye className="h-4 w-4" />}
            </button>
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={generate}
              disabled={busy}
              aria-label="Generate a strong random password"
              title="Generate a strong random password"
              className="flex h-8 w-8 items-center justify-center rounded-lg text-muted transition-colors hover:bg-hover hover:text-text focus:outline-none disabled:opacity-60"
            >
              {copied ? <FiCheck className="h-4 w-4 text-accent" /> : <FiRefreshCw className="h-4 w-4" />}
            </button>
          </div>
        </div>

        {/* Two text inputs kill implicit submission, so the form needs a real submit button. */}
        <button type="submit" disabled={busy} className="sr-only">
          Unlock
        </button>

        {password.length > 0 && (
          <p className="absolute top-full left-0 mt-2 text-xs text-muted tabular-nums select-none">
            {graphemes(password).length}
          </p>
        )}

        {redisAvailable && (
          <div
            role="radiogroup"
            aria-label="Storage backend"
            className="absolute top-full left-1/2 mt-7 flex w-36 -translate-x-1/2 rounded-lg border border-border bg-panel p-0.5 text-xs"
          >
            {/* Bordered chip that slides under the active segment (CSS transform). */}
            <span
              aria-hidden
              className={`pointer-events-none absolute inset-y-0.5 left-0.5 w-[calc(50%-0.125rem)] rounded-md border border-border bg-elevated transition-transform duration-200 ease-out ${
                backend === "local" ? "translate-x-full" : "translate-x-0"
              }`}
            />
            {(
              [
                ["redis", "Redis"],
                ["local", "Local"],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                role="radio"
                aria-checked={backend === value}
                disabled={busy}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => selectBackend(value)}
                className={`relative z-10 flex-1 py-1.5 text-center transition-colors focus:outline-none disabled:opacity-60 ${
                  backend === value ? "text-text" : "text-muted hover:text-text"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        )}
      </form>
    </div>
  );
}
