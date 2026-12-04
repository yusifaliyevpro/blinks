import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { VaultApp } from "@/components/vault-app";
import { VaultError } from "@/lib/migrations";
import type { VaultData } from "@/lib/types";

type Backend = "redis" | "local";
type Session = { blobId: string; key: CryptoKey; writeToken: string; backend: Backend };
type Loaded = {
  data: VaultData;
  version: number;
  isNew: boolean;
  upgrade: { from: number; to: number } | null;
};

const loadSession = vi.hoisted(() => vi.fn<() => Promise<Session | null>>());
const clearSession = vi.hoisted(() => vi.fn<() => void>());
const loadVault = vi.hoisted(() => vi.fn<(session: Session) => Promise<Loaded>>());

vi.mock("@/lib/crypto", () => ({ loadSession, clearSession }));
vi.mock("@/lib/vault", () => ({ loadVault }));

// Replace the heavy children with markers so this suite exercises only the
// phase machine (checking → locked → unlocked) and its wiring.
vi.mock("@/components/password-screen", () => ({
  PasswordScreen: ({ onUnlock }: { onUnlock: (u: unknown) => void }) => (
    <button
      type="button"
      onClick={() =>
        onUnlock({
          session: { blobId: "x", key: {}, writeToken: "y", backend: "redis" },
          data: {
            title: "Unlocked!",
            links: [],
            settings: {
              previews: true,
              autoloadImages: true,
              metadataEndpoint: "",
              metadataKey: "",
              localServerEnabled: false,
              localServerPort: 8787,
              localServerKey: "",
            },
          },
          version: 0,
        })
      }
    >
      password-screen
    </button>
  ),
}));
vi.mock("@/components/links-view", () => ({
  LinksView: ({ initialData, onLogout }: { initialData: VaultData; onLogout: () => void }) => (
    <div>
      <span>links-view: {initialData.title}</span>
      <button type="button" onClick={onLogout}>
        logout
      </button>
    </div>
  ),
}));

const fakeSession: Session = {
  blobId: "b".repeat(64),
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- inert placeholder key, only ever handed to mocked crypto
  key: {} as CryptoKey,
  writeToken: "c".repeat(64),
  backend: "redis",
};

function loaded(title: string, over: Partial<Loaded> = {}): Loaded {
  return {
    data: {
      title,
      links: [],
      settings: {
        previews: true,
        autoloadImages: true,
        metadataEndpoint: "",
        metadataKey: "",
        localServerEnabled: false,
        localServerPort: 8787,
        localServerKey: "",
      },
    },
    version: 1,
    isNew: false,
    upgrade: null,
    ...over,
  };
}

describe("VaultApp — phase machine", () => {
  it("falls back to the locked screen when there is no stored session", async () => {
    loadSession.mockResolvedValue(null);
    render(<VaultApp redisAvailable={true} />);
    expect(await screen.findByText("password-screen")).toBeInTheDocument();
    expect(loadVault).not.toHaveBeenCalled();
  });

  it("auto-unlocks from a stored session and loads the vault", async () => {
    loadSession.mockResolvedValue(fakeSession);
    loadVault.mockResolvedValue(loaded("Restored"));

    render(<VaultApp redisAvailable={true} />);
    expect(await screen.findByText("links-view: Restored")).toBeInTheDocument();
    expect(loadVault).toHaveBeenCalledWith(fakeSession, expect.any(Function));
  });

  it("unlocks to an empty vault when the stored session has no blob yet", async () => {
    loadSession.mockResolvedValue(fakeSession);
    loadVault.mockResolvedValue(loaded("", { version: 0, isNew: true }));

    render(<VaultApp redisAvailable={true} />);
    expect(await screen.findByText(/^links-view:/)).toBeInTheDocument();
  });

  it("clears the session and locks when the stored key no longer decrypts", async () => {
    loadSession.mockResolvedValue(fakeSession);
    loadVault.mockRejectedValue(new Error("stale key"));

    render(<VaultApp redisAvailable={true} />);
    expect(await screen.findByText("password-screen")).toBeInTheDocument();
    expect(clearSession).toHaveBeenCalledOnce();
  });

  it("keeps the session when the vault is newer than this code", async () => {
    clearSession.mockClear();
    loadSession.mockResolvedValue(fakeSession);
    loadVault.mockRejectedValue(new VaultError("Blinks was updated.", "too-new"));

    render(<VaultApp redisAvailable={true} />);
    await waitFor(() => expect(loadVault).toHaveBeenCalled());
    expect(clearSession).not.toHaveBeenCalled();
    expect(screen.queryByText("password-screen")).not.toBeInTheDocument();
  });

  it("transitions to the vault after a manual unlock", async () => {
    loadSession.mockResolvedValue(null);
    render(<VaultApp redisAvailable={true} />);

    fireEvent.click(await screen.findByText("password-screen"));
    expect(await screen.findByText("links-view: Unlocked!")).toBeInTheDocument();
  });

  it("logs out back to the password screen, clearing the session", async () => {
    clearSession.mockClear();
    loadSession.mockResolvedValue(fakeSession);
    loadVault.mockResolvedValue(loaded("Any"));
    render(<VaultApp redisAvailable={true} />);

    fireEvent.click(await screen.findByText("logout"));
    await waitFor(() => expect(screen.getByText("password-screen")).toBeInTheDocument());
    expect(clearSession).toHaveBeenCalledOnce();
  });
});
