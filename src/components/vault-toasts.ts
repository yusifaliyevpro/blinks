import { toast } from "sonner";
import type { Session } from "@/lib/crypto";
import { VaultError } from "@/lib/migrations";
import { loadVault, type LoadedVault } from "@/lib/vault";

// Surfaces a VaultError and returns true; returns false for any other error.
export function toastVaultError(err: unknown): boolean {
  if (!(err instanceof VaultError)) return false;
  if (err.reason === "too-new") {
    toast(err.message, {
      duration: Infinity,
      action: { label: "Reload", onClick: () => location.reload() },
    });
  } else {
    toast.error(err.message);
  }
  return true;
}

// loadVault, with a loading toast while a schema upgrade is saved and refetched.
export async function loadVaultWithToasts(session: Session): Promise<LoadedVault> {
  let toastId: string | number | undefined;
  try {
    const loaded = await loadVault(session, ({ from, to }) => {
      toastId = toast.loading(`Applying migrations (v${from} to v${to})...`);
    });
    if (loaded.upgrade) {
      toast.success(`Schema updated from v${loaded.upgrade.from} to v${loaded.upgrade.to}.`, { id: toastId });
    }
    return loaded;
  } catch (err) {
    if (toastId !== undefined) toast.dismiss(toastId);
    throw err;
  }
}
