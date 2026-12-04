import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MetadataServerSettings } from "@/components/metadata-server-settings";
import type * as ClientModule from "@/lib/metadata/client";
import { generateMetadataKey } from "@/lib/metadata/protocol";
import type { VaultSettings } from "@/lib/types";

type Health = { state: string; version?: string };
type OnSave = (patch: Partial<VaultSettings>) => Promise<void>;

const checkHealth = vi.hoisted(() => vi.fn<(b: { metadataEndpoint: string }) => Promise<Health>>());
vi.mock("@/lib/actions", () => ({}));
vi.mock("@/lib/metadata/client", async (importOriginal) => ({
  ...(await importOriginal<typeof ClientModule>()),
  checkHealth,
}));

const KEY = generateMetadataKey();

function renderSettings(over: Partial<VaultSettings> = {}) {
  const onSave = vi.fn<OnSave>().mockResolvedValue(undefined);
  render(
    <MetadataServerSettings
      settings={{
        previews: true,
        autoloadImages: true,
        metadataEndpoint: "",
        metadataKey: "",
        localServerEnabled: false,
        localServerPort: 8787,
        localServerKey: "",
        ...over,
      }}
      onSave={onSave}
    />,
  );
  return { onSave };
}

const localSwitch = () => screen.getByRole("switch", { name: /prefer local server/i });
const statuses = () => screen.queryAllByRole("status").map((s) => s.textContent);

// Health checks are debounced by 500 ms.
async function settle() {
  await act(async () => {
    vi.advanceTimersByTime(600);
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  checkHealth.mockReset().mockResolvedValue({ state: "healthy", version: "1.0.1" });
});

describe("MetadataServerSettings — local server", () => {
  it("hides the port and key until the switch is on, with port 8787 by default", () => {
    renderSettings();
    expect(screen.queryByRole("textbox", { name: /local server port/i })).not.toBeInTheDocument();

    fireEvent.click(localSwitch());
    expect(screen.getByRole("textbox", { name: /local server port/i })).toHaveValue("8787");
    expect(screen.getByLabelText(/local server key/i)).toBeInTheDocument();
  });

  it("checks the local server with its own key and shows it running", async () => {
    renderSettings({ localServerEnabled: true, localServerKey: KEY });
    await settle();
    expect(checkHealth).toHaveBeenCalledWith({ metadataEndpoint: "http://localhost:8787", metadataKey: KEY });
    expect(statuses()).toContain("Running, server v1.0.1");
  });

  it("shows a server that isn't running as a neutral status, not an error", async () => {
    checkHealth.mockResolvedValue({ state: "unreachable" });
    renderSettings({ localServerEnabled: true, localServerKey: KEY });
    await settle();
    const status = screen.getByRole("status");
    expect(status).toHaveTextContent("Not running on port 8787");
    expect(status).not.toHaveClass("text-red-400");
  });

  it("rejects an out-of-range port without checking, and blocks saving", async () => {
    renderSettings({ localServerEnabled: true, localServerKey: KEY });
    fireEvent.change(screen.getByRole("textbox", { name: /local server port/i }), { target: { value: "70000" } });
    await settle();
    expect(statuses()).toContain("Port must be between 1 and 65535");
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    expect(checkHealth).not.toHaveBeenCalledWith(
      expect.objectContaining({ metadataEndpoint: expect.stringContaining("70000") }),
    );
  });

  it("keeps the port field narrow so the key field beside it fits (no w-full fighting w-24)", () => {
    renderSettings({ localServerEnabled: true });
    const port = screen.getByRole("textbox", { name: /local server port/i });
    expect(port).toHaveClass("w-24");
    expect(port).not.toHaveClass("w-full");
  });

  it("keeps only digits in the port field", () => {
    renderSettings({ localServerEnabled: true });
    const port = screen.getByRole("textbox", { name: /local server port/i });
    fireEvent.change(port, { target: { value: "90a0x" } });
    expect(port).toHaveValue("900");
  });

  it("saves the local server settings together with the configured server", async () => {
    const { onSave } = renderSettings();
    fireEvent.click(localSwitch());
    fireEvent.change(screen.getByRole("textbox", { name: /local server port/i }), { target: { value: "9000" } });
    fireEvent.change(screen.getByLabelText(/local server key/i), { target: { value: KEY } });
    await settle();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
    });
    expect(onSave).toHaveBeenCalledWith({
      metadataEndpoint: "",
      metadataKey: "",
      localServerEnabled: true,
      localServerPort: 9000,
      localServerKey: KEY,
    });
  });

  it("shows Save only once something changed", () => {
    renderSettings();
    expect(screen.queryByRole("button", { name: "Save" })).not.toBeInTheDocument();
    fireEvent.click(localSwitch());
    expect(screen.getByRole("button", { name: "Save" })).toBeInTheDocument();
  });
});
