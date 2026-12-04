"use client";

import { useEffect, useState } from "react";
import { clearSession, loadSession } from "@/lib/crypto";
import { LinksView } from "./links-view";
import { PasswordScreen, type Unlocked } from "./password-screen";
import { loadVaultWithToasts, toastVaultError } from "./vault-toasts";

type Phase = { kind: "checking" } | { kind: "locked" } | ({ kind: "unlocked" } & Unlocked);

export function VaultApp({ redisAvailable }: { redisAvailable: boolean }) {
  const [phase, setPhase] = useState<Phase>({ kind: "checking" });

  useEffect(() => {
    let cancelled = false;

    void (async () => {
      const session = await loadSession();
      if (!session) {
        if (!cancelled) setPhase({ kind: "locked" });
        return;
      }
      try {
        const { data, version } = await loadVaultWithToasts(session);
        if (!cancelled) setPhase({ kind: "unlocked", session, data, version });
      } catch (err) {
        if (cancelled) return;
        // A schema problem isn't a bad key: keep the session so a reload can retry.
        if (toastVaultError(err)) return;
        // Stored key no longer decrypts the blob — start over.
        clearSession();
        setPhase({ kind: "locked" });
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  if (phase.kind === "checking") {
    return <div className="min-h-full" aria-hidden="true" />;
  }

  if (phase.kind === "locked") {
    return <PasswordScreen redisAvailable={redisAvailable} onUnlock={(u) => setPhase({ kind: "unlocked", ...u })} />;
  }

  return (
    <LinksView
      session={phase.session}
      initialData={phase.data}
      initialVersion={phase.version}
      onLogout={() => {
        clearSession();
        setPhase({ kind: "locked" });
      }}
    />
  );
}
