import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { SettingsDialog } from "@/components/settings-dialog";
import type { VaultSettings } from "@/lib/types";

vi.mock("@/lib/actions", () => ({}));

type OnSave = (patch: Partial<VaultSettings>) => Promise<void>;

function renderDialog(settings: Partial<VaultSettings> = {}, onSave = vi.fn<OnSave>().mockResolvedValue(undefined)) {
  render(
    <SettingsDialog
      settings={{
        previews: true,
        autoloadImages: true,
        metadataEndpoint: "",
        metadataKey: "",
        localServerEnabled: false,
        localServerPort: 8787,
        localServerKey: "",
        ...settings,
      }}
      onSave={onSave}
      onDeleteVault={vi.fn<() => Promise<void>>().mockResolvedValue(undefined)}
    />,
  );
  return { onSave };
}

describe("SettingsDialog", () => {
  it("opens from the icon-only settings button", () => {
    renderDialog();
    const button = screen.getByRole("button", { name: "Settings" });
    expect(button).not.toHaveTextContent(/\w/);
    fireEvent.click(button);
    expect(document.querySelector("dialog")).toHaveAttribute("open");
  });

  it("reflects the vault's settings in its switches", () => {
    renderDialog({
      previews: false,
      autoloadImages: true,
      metadataEndpoint: "",
      metadataKey: "",
      localServerEnabled: false,
      localServerPort: 8787,
      localServerKey: "",
    });
    expect(screen.getByRole("switch", { name: /link previews/i, hidden: true })).toHaveAttribute(
      "aria-checked",
      "false",
    );
    expect(screen.getByRole("switch", { name: /load images on open/i, hidden: true })).toHaveAttribute(
      "aria-checked",
      "true",
    );
  });

  it("saves only the changed setting", async () => {
    const { onSave } = renderDialog();
    await act(async () => {
      fireEvent.click(screen.getByRole("switch", { name: /load images on open/i, hidden: true }));
    });
    expect(onSave).toHaveBeenCalledWith({ autoloadImages: false });
  });

  it("flips back when saving fails", async () => {
    let fail!: (err: Error) => void;
    const onSave = vi.fn<OnSave>(() => new Promise((_resolve, reject) => (fail = reject)));
    renderDialog({}, onSave);
    const sw = screen.getByRole("switch", { name: /link previews/i, hidden: true });

    act(() => {
      fireEvent.click(sw);
    });
    expect(sw).toHaveAttribute("aria-checked", "false");

    await act(async () => {
      fail(new Error("nope"));
    });
    await waitFor(() => expect(sw).toHaveAttribute("aria-checked", "true"));
  });
});
