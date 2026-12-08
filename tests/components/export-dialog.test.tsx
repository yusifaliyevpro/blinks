import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ExportDialog } from "@/components/export-dialog";
import { parseExport, unlockExport } from "@/lib/export";
import { emptyVault, type VaultData } from "@/lib/types";

const toast = vi.hoisted(() =>
  Object.assign(vi.fn<(message: string) => void>(), { error: vi.fn<(message: string) => void>() }),
);
vi.mock("sonner", () => ({ toast }));

const vault: VaultData = {
  ...emptyVault(),
  title: "Reading",
  links: [{ id: "1", url: "https://a.com", title: "A", description: "", image: "", createdAt: 1 }],
};

let downloads: { name: string; blob: Blob }[];
let clickSpy: ReturnType<typeof vi.spyOn>;
let writeText: ReturnType<typeof vi.fn<(text: string) => Promise<void>>>;

beforeEach(() => {
  downloads = [];
  let pending: Blob | null = null;
  URL.createObjectURL = vi.fn<(blob: Blob) => string>((blob) => {
    pending = blob;
    return "blob:mock";
  });
  URL.revokeObjectURL = vi.fn<(url: string) => void>();
  clickSpy = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
    downloads.push({ name: this.download, blob: pending! });
  });
  writeText = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
});

afterEach(() => {
  clickSpy.mockRestore();
  vi.clearAllMocks();
});

function open(data: VaultData = vault) {
  render(<ExportDialog getVault={() => data} triggerClass="" />);
  fireEvent.click(screen.getByRole("button", { name: "Export" }));
  return document.querySelector("dialog")!;
}

async function submit() {
  await act(async () => {
    fireEvent.submit(document.querySelector("dialog form")!);
  });
}

async function downloaded() {
  await waitFor(() => expect(downloads).toHaveLength(1));
  return { name: downloads[0].name, text: await downloads[0].blob.text() };
}

describe("ExportDialog", () => {
  it("opens a modal with links only and encryption selected", () => {
    const dialog = open();
    expect(dialog).toHaveAttribute("open");
    expect(screen.getByRole("radio", { name: "Links only" })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByRole("switch")).toHaveAttribute("aria-checked", "true");
    expect(downloads).toHaveLength(0);
  });

  it("downloads an encrypted file and then shows the password that opens it", async () => {
    open();
    await submit();
    const { name, text } = await downloaded();
    expect(name).toMatch(/^reading-\d{4}-\d{2}-\d{2}\.json$/);

    const field = await screen.findByLabelText<HTMLInputElement>("Export password");
    expect(field).toHaveAttribute("readonly");
    const file = parseExport(text);
    if (!file.encrypted) throw new Error("expected an encrypted file");
    expect(await unlockExport(file, field.value)).toEqual({ kind: "links", links: vault.links });
  });

  it("copies the password", async () => {
    open();
    await submit();
    const field = await screen.findByLabelText<HTMLInputElement>("Export password");
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Copy password" }));
    });
    expect(writeText).toHaveBeenCalledWith(field.value);
  });

  it("forgets the password once closed", async () => {
    const dialog = open();
    await submit();
    await screen.findByLabelText("Export password");
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(dialog).not.toHaveAttribute("open");
    expect(screen.queryByLabelText("Export password")).toBeNull();
  });

  it("exports the whole account unencrypted and closes", async () => {
    const dialog = open();
    fireEvent.click(screen.getByRole("radio", { name: "Whole account" }));
    fireEvent.click(screen.getByRole("switch"));
    await submit();
    const { name, text } = await downloaded();
    expect(name).toMatch(/^reading-account-/);
    expect(parseExport(text)).toEqual({ encrypted: false, payload: { kind: "account", vault } });
    expect(dialog).not.toHaveAttribute("open");
  });

  it("refuses a links export with no links", async () => {
    open({ ...vault, links: [] });
    await submit();
    expect(toast).toHaveBeenCalledWith("No links to export yet.");
    expect(downloads).toHaveLength(0);
  });

  it("still exports an account with no links", async () => {
    open({ ...vault, links: [] });
    fireEvent.click(screen.getByRole("radio", { name: "Whole account" }));
    await submit();
    expect(parseExport((await downloaded()).text).encrypted).toBe(true);
  });
});
