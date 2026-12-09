import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { VaultIO, type ImportChanges } from "@/components/vault-io";
import { buildExport } from "@/lib/export";
import { emptyVault, type LinkItem, type VaultData } from "@/lib/types";

const toast = vi.hoisted(() =>
  Object.assign(vi.fn<(message: string) => void>(), { error: vi.fn<(message: string) => void>() }),
);
vi.mock("sonner", () => ({ toast }));

function link(over: Partial<LinkItem> = {}): LinkItem {
  return { id: "seed", url: "https://seed.com", title: "Seed", description: "", image: "", createdAt: 1, ...over };
}

function vaultWith(over: Partial<VaultData> = {}): VaultData {
  return { ...emptyVault(), ...over };
}

function linksFile(links: Partial<LinkItem>[]): string {
  return JSON.stringify({
    format: "blinks-export",
    version: 1,
    encrypted: false,
    payload: { kind: "links", links: links.map((l) => link(l)) },
  });
}

function renderIO(current: VaultData = vaultWith()) {
  const onImport = vi.fn<(changes: ImportChanges) => void>();
  render(<VaultIO getVault={() => current} onImport={onImport} />);
  return { onImport };
}

async function importFile(contents: string) {
  const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
  await act(async () => {
    fireEvent.change(input, { target: { files: [new File([contents], "x.json", { type: "application/json" })] } });
  });
  return input;
}

function importDialog() {
  return screen.getByRole("heading", { name: /unlock export|import account/i }).closest("dialog")!;
}

async function submitDialog() {
  await act(async () => {
    fireEvent.submit(importDialog().querySelector("form")!);
  });
}

afterEach(() => {
  vi.clearAllMocks();
});

describe("VaultIO: file checks", () => {
  it("rejects a file that isn't JSON", async () => {
    const { onImport } = renderIO();
    await importFile("not json {");
    expect(toast.error).toHaveBeenCalledWith("This file isn't valid JSON.");
    expect(onImport).not.toHaveBeenCalled();
  });

  it("rejects an old plain-array export", async () => {
    const { onImport } = renderIO();
    await importFile(JSON.stringify([{ url: "https://a.com" }]));
    expect(toast.error).toHaveBeenCalledWith("This file isn't a Blinks export.");
    expect(onImport).not.toHaveBeenCalled();
  });

  it("resets the input so the same file can be picked again", async () => {
    renderIO();
    const input = await importFile(linksFile([{ url: "https://x.com" }]));
    expect(input.value).toBe("");
  });
});

describe("VaultIO: links files", () => {
  it("imports right away with fresh ids and the file's metadata", async () => {
    const { onImport } = renderIO();
    await importFile(linksFile([{ id: "old", url: "https://new.com", title: "New", createdAt: 42 }]));
    const { links } = onImport.mock.calls[0][0];
    expect(links).toHaveLength(1);
    expect(links[0]).toMatchObject({ url: "https://new.com", title: "New", createdAt: 42 });
    expect(links[0].id).not.toBe("old");
    expect(document.querySelector("dialog[open]")).toBeNull();
  });

  it("skips saved links, repeats in the file and unsafe URLs", async () => {
    const { onImport } = renderIO(vaultWith({ links: [link({ url: "https://dup.com/page" })] }));
    await importFile(
      linksFile([
        { url: "https://DUP.com/page/" },
        { url: "https://same.com/a" },
        { url: "https://same.com/a/" },
        { url: "javascript:alert(1)" },
        { url: "example.org/x", title: "" },
      ]),
    );
    const { links } = onImport.mock.calls[0][0];
    expect(links.map((l) => l.url)).toEqual(["https://same.com/a", "https://example.org/x"]);
    expect(links[1].title).toBe("https://example.org/x");
  });

  it("says so when everything is already saved", async () => {
    const { onImport } = renderIO(vaultWith({ links: [link({ url: "https://dup.com" })] }));
    await importFile(linksFile([{ url: "https://dup.com" }]));
    expect(toast).toHaveBeenCalledWith("Nothing to import. Everything is already here.");
    expect(onImport).not.toHaveBeenCalled();
  });
});

async function openLocked(current = vaultWith()) {
  const exported = await buildExport("links", vaultWith({ links: [link({ url: "https://secret.com" })] }), true);
  const { onImport } = renderIO(current);
  await importFile(exported.json);
  return {
    onImport,
    password: exported.password!,
    field: screen.getByLabelText<HTMLInputElement>("Export password"),
  };
}

describe("VaultIO: encrypted files", () => {
  // Extensions inject their inline menus inside the open dialog, which made it scroll.
  it("keeps password managers off the field and never scrolls the modal", async () => {
    const { field } = await openLocked();
    expect(field).toHaveAttribute("autocomplete", "off");
    expect(field).toHaveAttribute("data-1p-ignore");
    expect(field).toHaveAttribute("data-lpignore", "true");
    expect(field).toHaveAttribute("data-bwignore", "true");
    expect(field).toHaveAttribute("data-form-type", "other");
    expect(importDialog().className).toContain("overflow-visible");
  });

  it("asks for the password before importing", async () => {
    const { onImport } = await openLocked();
    expect(importDialog()).toHaveAttribute("open");
    expect(screen.getByRole("heading", { name: "Unlock export" })).toBeInTheDocument();
    expect(onImport).not.toHaveBeenCalled();
  });

  it("shakes and toasts on a wrong password", async () => {
    const { onImport, field } = await openLocked();
    fireEvent.change(field, { target: { value: "not the password" } });
    await submitDialog();
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Wrong password."));
    expect(field).toHaveAttribute("aria-invalid", "true");
    expect(field.className).toContain("animate-shake");
    expect(onImport).not.toHaveBeenCalled();
  });

  it("imports with the right password and closes", async () => {
    const { onImport, field, password } = await openLocked();
    fireEvent.change(field, { target: { value: password } });
    await submitDialog();
    await waitFor(() => expect(onImport).toHaveBeenCalled());
    expect(onImport.mock.calls[0][0].links.map((l) => l.url)).toEqual(["https://secret.com"]);
    expect(document.querySelector("dialog[open]")).toBeNull();
  });
});

describe("VaultIO: account files", () => {
  const incoming = vaultWith({
    title: "Imported",
    links: [link({ url: "https://new.com" }), link({ url: "https://seed.com" })],
    settings: { ...emptyVault().settings, previews: false },
  });
  const current = vaultWith({ title: "Mine", links: [link()] });

  async function openAccount(file = incoming, here = current, encrypt = false) {
    const exported = await buildExport("account", file, encrypt);
    const { onImport } = renderIO(here);
    await importFile(exported.json);
    if (exported.password) {
      fireEvent.change(screen.getByLabelText("Export password"), { target: { value: exported.password } });
      await submitDialog();
      await screen.findByRole("heading", { name: "Import account" });
    }
    return { onImport };
  }

  it("lists new links and asks about the title and preferences", async () => {
    await openAccount();
    expect(screen.getByRole("heading", { name: "Import account" })).toBeInTheDocument();
    expect(screen.getByText("1 new link will be added.")).toBeInTheDocument();
    expect(screen.getByText("Also import the title")).toBeInTheDocument();
    expect(screen.getByText(/“Imported”/)).toBeInTheDocument();
    expect(screen.getByText("Also import preferences")).toBeInTheDocument();
  });

  it("imports only links unless asked for more", async () => {
    const { onImport } = await openAccount();
    await submitDialog();
    expect(onImport).toHaveBeenCalledWith({
      links: [expect.objectContaining({ url: "https://new.com" })],
      title: undefined,
      settings: undefined,
    });
  });

  it("brings over the title and preferences when switched on", async () => {
    const { onImport } = await openAccount();
    for (const s of screen.getAllByRole("switch")) fireEvent.click(s);
    await submitDialog();
    expect(onImport.mock.calls[0][0]).toMatchObject({ title: "Imported", settings: incoming.settings });
  });

  it("hides the switches when nothing differs", async () => {
    await openAccount(vaultWith({ ...current, links: [link({ url: "https://new.com" })] }));
    expect(screen.queryByRole("switch")).toBeNull();
  });

  it("doesn't offer an empty title", async () => {
    await openAccount({ ...incoming, title: "" });
    expect(screen.queryByText("Also import the title")).toBeNull();
  });

  it("goes from the password straight to the account options", async () => {
    await openAccount(incoming, current, true);
    expect(screen.getByText("1 new link will be added.")).toBeInTheDocument();
  });

  it("says so when the account adds nothing", async () => {
    const { onImport } = await openAccount(current, current);
    expect(screen.getByText("Every link in this file is already saved.")).toBeInTheDocument();
    await submitDialog();
    expect(toast).toHaveBeenCalledWith("Nothing to import. Everything is already here.");
    expect(onImport).not.toHaveBeenCalled();
  });
});
