import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PasswordScreen } from "@/components/password-screen";
import type * as EnvClient from "@/lib/env.client";
import { SCHEMA_VERSION } from "@/lib/migrations";

type Backend = "redis" | "local";
type Derived = { blobId: string; key: CryptoKey; writeToken: string; encKeyBytes: Uint8Array };

const deriveVault = vi.hoisted(() => vi.fn<(username: string, password: string) => Promise<Derived>>());
const decryptJSON = vi.hoisted(() => vi.fn<(key: CryptoKey, ct: string) => Promise<unknown>>());
const generatePassword = vi.hoisted(() => vi.fn<(length?: number) => string>());
const saveSession = vi.hoisted(() =>
  vi.fn<(blobId: string, encKeyBytes: Uint8Array, writeToken: string, backend: Backend) => void>(),
);
const getBlob = vi.hoisted(() =>
  vi.fn<(backend: Backend, id: string) => Promise<{ ciphertext: string; version: number } | null>>(),
);
const loadBackendPreference = vi.hoisted(() => vi.fn<() => Backend | null>());
const saveBackendPreference = vi.hoisted(() => vi.fn<(backend: Backend) => void>());

const toast = vi.hoisted(() =>
  Object.assign(vi.fn<(message: string) => void>(), { error: vi.fn<(message: string) => void>() }),
);

vi.mock("@/lib/crypto", () => ({ deriveVault, decryptJSON, generatePassword, saveSession }));
vi.mock("@/lib/preferences", () => ({ loadBackendPreference, saveBackendPreference }));
vi.mock("@/lib/store", () => ({ getBlob }));
vi.mock("sonner", () => ({ toast }));

// Flipped per test; read through a getter so the component sees the current value.
const passwordManagers = vi.hoisted(() => ({ allowed: false }));
vi.mock("@/lib/env.client", async (importOriginal) => ({
  ...(await importOriginal<typeof EnvClient>()),
  get allowPasswordManagers() {
    return passwordManagers.allowed;
  },
}));

const MINE = {
  title: "Mine",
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
};

const FAKE_VAULT: Derived = {
  blobId: "b".repeat(64),
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- inert placeholder key, only ever handed to mocked crypto
  key: {} as CryptoKey,
  writeToken: "c".repeat(64),
  encKeyBytes: new Uint8Array(32),
};

// Passwords used to drive the unlock flow must clear the 20-char, 8-distinct minimum.
const GOOD_PW = "correct horse battery staple";
const GOOD_USERNAME = "blinks-user";

// Both fields gate the unlock, so every flow test fills the username as well.
function fill(password: string, username = GOOD_USERNAME) {
  fireEvent.change(screen.getByPlaceholderText("Username"), { target: { value: username } });
  fireEvent.change(screen.getByPlaceholderText("Password"), { target: { value: password } });
}

// Captured per-test so assertions reference a bound mock, not navigator's getter.
let clipboardWrite: ReturnType<typeof vi.fn<(text: string) => Promise<void>>>;

function renderScreen(onUnlock = vi.fn<(u: unknown) => void>(), redisAvailable = true) {
  render(<PasswordScreen redisAvailable={redisAvailable} onUnlock={onUnlock} />);
  return { onUnlock, input: screen.getByPlaceholderText("Password") };
}

beforeEach(() => {
  passwordManagers.allowed = false;
  loadBackendPreference.mockReturnValue(null);
  deriveVault.mockResolvedValue(FAKE_VAULT);
  clipboardWrite = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", {
    value: { writeText: clipboardWrite },
    configurable: true,
  });
});

describe("PasswordScreen — presentation", () => {
  it("renders the wordmark and a password field", () => {
    renderScreen();
    expect(screen.getByRole("heading", { name: "Blinks" })).toBeInTheDocument();
    expect(screen.getByPlaceholderText("Password")).toHaveAttribute("type", "password");
  });

  it("shows a character counter only once something is typed", () => {
    const { input } = renderScreen();
    expect(screen.queryByText("5")).not.toBeInTheDocument();
    fireEvent.change(input, { target: { value: "hello" } });
    expect(screen.getByText("5")).toBeInTheDocument();
  });

  it("toggles password visibility", () => {
    const { input } = renderScreen();
    const toggle = screen.getByRole("button", { name: /show password/i });
    fireEvent.click(toggle);
    expect(input).toHaveAttribute("type", "text");
    expect(screen.getByRole("button", { name: /hide password/i })).toHaveAttribute("aria-pressed", "true");
  });

  it("disables password-manager autocomplete by default", () => {
    const { input } = renderScreen();
    expect(input).toHaveAttribute("autocomplete", "off");
    expect(input).toHaveAttribute("data-lpignore", "true");
  });
});

describe("PasswordScreen — generate", () => {
  it("fills a generated password and copies it to the clipboard", async () => {
    generatePassword.mockReturnValue("GENERATED-PASSWORD");
    const { input } = renderScreen();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /generate a strong random password/i }));
    });

    expect(generatePassword).toHaveBeenCalledWith(200);
    expect(input).toHaveValue("GENERATED-PASSWORD");
    expect(clipboardWrite).toHaveBeenCalledWith("GENERATED-PASSWORD");
  });

  // Password managers only notice values that arrive through real input events.
  it("fills the field through input events a password manager can see", async () => {
    generatePassword.mockReturnValue("GENERATED-PASSWORD");
    renderScreen();
    const input = screen.getByPlaceholderText<HTMLInputElement>("Password");
    const seen: string[] = [];
    input.addEventListener("input", () => seen.push(input.value));

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /generate a strong random password/i }));
    });

    expect(seen).toEqual(["GENERATED-PASSWORD"]);
  });
});

async function submitAs(username: string) {
  const { input } = renderScreen();
  fill(GOOD_PW, username);
  await act(async () => {
    fireEvent.submit(input.closest("form")!);
  });
}

describe("PasswordScreen — saving to a password manager", () => {
  let store: ReturnType<typeof vi.fn<(credential: unknown) => Promise<void>>>;

  beforeEach(() => {
    getBlob.mockResolvedValue(null);
    store = vi.fn<(credential: unknown) => Promise<void>>().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "credentials", { value: { store }, configurable: true });
    vi.stubGlobal(
      "PasswordCredential",
      class {
        constructor(readonly data: { id: string; password: string }) {}
      },
    );
    return () => vi.unstubAllGlobals();
  });

  it("names the fields so password managers recognise a login form", () => {
    passwordManagers.allowed = true;
    renderScreen();
    expect(screen.getByPlaceholderText("Username")).toHaveAttribute("name", "username");
    expect(screen.getByPlaceholderText("Password")).toHaveAttribute("name", "password");
  });

  it("offers to save the login when a new vault is created", async () => {
    passwordManagers.allowed = true;
    await submitAs("  Blinks-User ");
    await waitFor(() => expect(store).toHaveBeenCalledOnce());
    expect(store.mock.calls[0][0]).toMatchObject({ data: { id: "blinks-user", password: GOOD_PW } });
  });

  it("doesn't offer it when opening an existing vault", async () => {
    passwordManagers.allowed = true;
    getBlob.mockResolvedValue({ ciphertext: "ct", version: 1 });
    decryptJSON.mockResolvedValue({ ...MINE, schema: SCHEMA_VERSION });
    await submitAs("  Blinks-User ");
    await waitFor(() => expect(saveSession).toHaveBeenCalled());
    expect(store).not.toHaveBeenCalled();
  });

  it("doesn't offer it when password managers are turned off", async () => {
    await submitAs("  Blinks-User ");
    await waitFor(() => expect(saveSession).toHaveBeenCalled());
    expect(store).not.toHaveBeenCalled();
  });
});

describe("PasswordScreen — unlock flow", () => {
  it("does nothing when submitted empty", async () => {
    const { onUnlock } = renderScreen();
    await act(async () => {
      fireEvent.submit(screen.getByPlaceholderText("Password").closest("form")!);
    });
    expect(deriveVault).not.toHaveBeenCalled();
    expect(onUnlock).not.toHaveBeenCalled();
  });

  it("unlocks an empty vault when no blob exists yet", async () => {
    getBlob.mockResolvedValue(null);
    const { onUnlock, input } = renderScreen();

    fill(GOOD_PW);
    await act(async () => {
      fireEvent.submit(input.closest("form")!);
    });

    expect(saveSession).toHaveBeenCalledWith(FAKE_VAULT.blobId, FAKE_VAULT.encKeyBytes, FAKE_VAULT.writeToken, "redis");
    expect(onUnlock).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          title: "",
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
        session: {
          blobId: FAKE_VAULT.blobId,
          key: FAKE_VAULT.key,
          writeToken: FAKE_VAULT.writeToken,
          backend: "redis",
        },
      }),
    );
    expect(decryptJSON).not.toHaveBeenCalled();
  });

  it("decrypts and unlocks an existing vault", async () => {
    getBlob.mockResolvedValue({ ciphertext: "ct", version: 4 });
    decryptJSON.mockResolvedValue({ schema: SCHEMA_VERSION, ...MINE });
    const { onUnlock, input } = renderScreen();

    fill(GOOD_PW);
    await act(async () => {
      fireEvent.submit(input.closest("form")!);
    });

    expect(decryptJSON).toHaveBeenCalledWith(FAKE_VAULT.key, "ct");
    expect(onUnlock).toHaveBeenCalledWith(expect.objectContaining({ data: MINE, version: 4 }));
  });

  it("shakes and clears the field on a wrong password (decrypt throws)", async () => {
    getBlob.mockResolvedValue({ ciphertext: "ct", version: 1 });
    decryptJSON.mockRejectedValue(new Error("auth failure"));
    const { onUnlock, input } = renderScreen();

    fill("a wrong but long enough password");
    await act(async () => {
      fireEvent.submit(input.closest("form")!);
    });

    await waitFor(() => expect(input).toHaveValue(""));
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(onUnlock).not.toHaveBeenCalled();
    expect(saveSession).not.toHaveBeenCalled();
  });

  it("ignores a second submit while a derive is in flight and disables the controls", async () => {
    // Hold deriveVault pending so the form stays busy between the two submits.
    let release!: (v: Derived) => void;
    deriveVault.mockReturnValue(new Promise<Derived>((r) => (release = r)));
    getBlob.mockResolvedValue(null);
    const { input } = renderScreen();

    fill(GOOD_PW);
    await act(async () => {
      fireEvent.submit(input.closest("form")!);
    });

    // Busy now: the field and generate button are disabled, and a repeat submit is a no-op.
    expect(input).toBeDisabled();
    expect(screen.getByRole("button", { name: /generate a strong random password/i })).toBeDisabled();
    await act(async () => {
      fireEvent.submit(input.closest("form")!);
    });
    expect(deriveVault).toHaveBeenCalledTimes(1);

    // Let the in-flight unlock finish so nothing dangles.
    await act(async () => {
      release(FAKE_VAULT);
    });
  });

  it("rejects a too-short password with a toast, not the browser bubble (min 20 chars)", async () => {
    const { onUnlock, input } = renderScreen();
    // No native constraint validation — our handler owns the feedback.
    expect(input).not.toHaveAttribute("minlength");

    fill("short");
    await act(async () => {
      fireEvent.submit(input.closest("form")!);
    });

    expect(deriveVault).not.toHaveBeenCalled();
    expect(onUnlock).not.toHaveBeenCalled();
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(toast.error).toHaveBeenCalledWith("Password must be at least 20 characters.");
  });

  it("rejects a long but low-variety password", async () => {
    const { onUnlock, input } = renderScreen();
    fill("aaaaaaaaaabbbbbbbbbbcc");
    await act(async () => {
      fireEvent.submit(input.closest("form")!);
    });

    expect(deriveVault).not.toHaveBeenCalled();
    expect(onUnlock).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledWith("Password must use at least 8 different characters.");
  });

  it("rejects a username under 8 characters and accepts any non-email username", async () => {
    const { input } = renderScreen();
    const username = screen.getByPlaceholderText("Username");
    expect(username).not.toHaveAttribute("inputmode", "email");

    fill(GOOD_PW, "short");
    await act(async () => {
      fireEvent.submit(input.closest("form")!);
    });
    expect(deriveVault).not.toHaveBeenCalled();
    expect(username).toHaveAttribute("aria-invalid", "true");
    expect(toast.error).toHaveBeenCalledWith("Username must be at least 8 characters.");

    getBlob.mockResolvedValue(null);
    fill(GOOD_PW, "  No-Email-Here ");
    await act(async () => {
      fireEvent.submit(input.closest("form")!);
    });
    expect(deriveVault).toHaveBeenCalledWith("no-email-here", GOOD_PW);
  });
});

async function unlock(input: HTMLElement) {
  getBlob.mockResolvedValue(null);
  fill(GOOD_PW);
  await act(async () => {
    fireEvent.submit(input.closest("form")!);
  });
}

describe("PasswordScreen — backend selection", () => {
  it("shows the Redis/Local toggle when Redis is available", () => {
    renderScreen(undefined, true);
    expect(screen.getByRole("radiogroup", { name: /storage backend/i })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Redis" })).toBeChecked();
    expect(screen.getByRole("radio", { name: "Local" })).not.toBeChecked();
  });

  it("hides the toggle and defaults to local when Redis is unavailable", async () => {
    const { input } = renderScreen(undefined, false);
    expect(screen.queryByRole("radiogroup")).not.toBeInTheDocument();

    await unlock(input);
    expect(getBlob).toHaveBeenCalledWith("local", FAKE_VAULT.blobId);
    expect(saveSession).toHaveBeenCalledWith(FAKE_VAULT.blobId, FAKE_VAULT.encKeyBytes, FAKE_VAULT.writeToken, "local");
  });

  it("routes the read and session to the chosen backend when Local is picked", async () => {
    const onUnlock = vi.fn<(u: unknown) => void>();
    const { input } = renderScreen(onUnlock, true);

    fireEvent.click(screen.getByRole("radio", { name: "Local" }));
    expect(screen.getByRole("radio", { name: "Local" })).toBeChecked();

    await unlock(input);

    expect(getBlob).toHaveBeenCalledWith("local", FAKE_VAULT.blobId);
    expect(saveSession).toHaveBeenCalledWith(FAKE_VAULT.blobId, FAKE_VAULT.encKeyBytes, FAKE_VAULT.writeToken, "local");
    expect(onUnlock).toHaveBeenCalledWith(
      expect.objectContaining({ session: expect.objectContaining({ backend: "local" }) }),
    );
  });

  it("defaults to the redis backend when available", async () => {
    const { input } = renderScreen(undefined, true);
    await unlock(input);
    expect(getBlob).toHaveBeenCalledWith("redis", FAKE_VAULT.blobId);
  });

  it("persists the selection when a backend is picked", () => {
    renderScreen(undefined, true);
    fireEvent.click(screen.getByRole("radio", { name: "Local" }));
    expect(saveBackendPreference).toHaveBeenCalledWith("local");
  });

  it("preselects the remembered backend on mount", () => {
    loadBackendPreference.mockReturnValue("local");
    renderScreen(undefined, true);
    expect(screen.getByRole("radio", { name: "Local" })).toBeChecked();
    expect(screen.getByRole("radio", { name: "Redis" })).not.toBeChecked();
  });

  it("ignores a remembered preference when Redis is unavailable", () => {
    loadBackendPreference.mockReturnValue("redis");
    renderScreen(undefined, false);
    // No toggle at all — local is forced.
    expect(screen.queryByRole("radiogroup")).not.toBeInTheDocument();
  });
});
