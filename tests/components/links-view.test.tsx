import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LinksView } from "@/components/links-view";
import type { LinkItem, VaultSettings } from "@/lib/types";

vi.mock("next/image", () => ({
  default: ({ src, alt }: { src: string; alt: string }) => {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={src} alt={alt} />;
  },
}));

type Backend = "redis" | "local";
type Meta = { title: string; description: string; image: string };
type PutResult = { version: number } | { conflict: true; current: { ciphertext: string; version: number } | null };
type PutInput = { blobId: string; ciphertext: string; expectedVersion: number; writeToken: string };

const fetchMetadata = vi.hoisted(() => vi.fn<(url: string) => Promise<Meta>>());
const putBlob = vi.hoisted(() => vi.fn<(backend: Backend, input: PutInput) => Promise<PutResult>>());
vi.mock("@/lib/actions", () => ({}));
// The transport is covered in tests/lib; here only the URL that leaves matters.
vi.mock("@/lib/metadata/client", () => ({
  requestMetadata: (_settings: unknown, url: string) => fetchMetadata(url),
  checkHealth: vi.fn<() => Promise<unknown>>(),
  describeHealth: () => "",
  usesCustomBackend: (s: { metadataEndpoint: string }) => s.metadataEndpoint !== "",
  localBackend: () => null,
}));
vi.mock("@/lib/store", () => ({ putBlob }));

// Make the "ciphertext" a transparent JSON round-trip so a commit's payload can
// be inspected directly, and conflict-rebasing can decrypt it back.
vi.mock("@/lib/crypto", () => ({
  encryptJSON: vi.fn<(key: CryptoKey, value: unknown) => Promise<string>>(async (_key, value) => JSON.stringify(value)),
  decryptJSON: vi.fn<(key: CryptoKey, ct: string) => Promise<unknown>>(async (_key, ct) => JSON.parse(ct)),
}));

// Toasts are a global side effect — assert on the mock rather than the DOM.
const toast = vi.hoisted(() =>
  Object.assign(vi.fn<(message: string) => void>(), { error: vi.fn<(message: string) => void>() }),
);
vi.mock("sonner", () => ({ toast }));

// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- inert placeholder key, only ever handed to mocked crypto
const session = { blobId: "a".repeat(64), key: {} as CryptoKey, writeToken: "c".repeat(64), backend: "redis" as const };

function link(over: Partial<LinkItem> = {}): LinkItem {
  return { id: "seed", url: "https://seed.com", title: "Seed", description: "", image: "", createdAt: 1, ...over };
}

type ViewProps = {
  initialTitle?: string;
  initialLinks?: LinkItem[];
  initialVersion?: number;
  settings?: Partial<VaultSettings>;
};

function renderView(props: ViewProps = {}) {
  const onLogout = vi.fn<() => void>();
  render(
    <LinksView
      session={session}
      initialData={{
        title: props.initialTitle ?? "T",
        links: props.initialLinks ?? [],
        settings: {
          previews: true,
          autoloadImages: true,
          metadataEndpoint: "",
          metadataKey: "",
          localServerEnabled: false,
          localServerPort: 8787,
          localServerKey: "",
          ...props.settings,
        },
      }}
      initialVersion={props.initialVersion ?? 0}
      onLogout={onLogout}
    />,
  );
  return { onLogout, input: screen.getByPlaceholderText(/paste a link/i) };
}

// The last vault payload handed to putBlob, decoded. Arg 0 is the backend; the
// input object (with the ciphertext) is arg 1.
function lastCommitted() {
  const calls = putBlob.mock.calls;
  return JSON.parse(calls[calls.length - 1][1].ciphertext);
}

async function addLink(input: HTMLElement, url: string) {
  fireEvent.change(input, { target: { value: url } });
  await act(async () => {
    fireEvent.submit(input.closest("form")!);
  });
}

beforeEach(() => {
  fetchMetadata.mockResolvedValue({ title: "Fetched Title", description: "Fetched desc", image: "" });
  putBlob.mockResolvedValue({ version: 1 });
});

describe("LinksView — rendering", () => {
  it("shows the empty state with no links", () => {
    renderView();
    expect(screen.getByText(/nothing saved yet/i)).toBeInTheDocument();
  });

  it("renders seeded links", () => {
    renderView({ initialLinks: [link({ id: "1", title: "Hello", url: "https://hello.com" })] });
    expect(screen.getByText("Hello")).toBeInTheDocument();
    expect(screen.queryByText(/nothing saved yet/i)).not.toBeInTheDocument();
  });
});

describe("LinksView — adding", () => {
  it("adds a valid link, fetches metadata, and commits the vault", async () => {
    const { input } = renderView();
    await addLink(input, "https://new.com");

    await waitFor(() => expect(putBlob).toHaveBeenCalled());
    expect(fetchMetadata).toHaveBeenCalledWith("https://new.com");

    const committed = lastCommitted();
    expect(committed.links).toHaveLength(1);
    expect(committed.links[0]).toMatchObject({
      url: "https://new.com",
      title: "Fetched Title",
      description: "Fetched desc",
    });
    // The write token from the session must accompany every commit (arg 1).
    expect(putBlob.mock.calls[0][1]).toMatchObject({ writeToken: "c".repeat(64) });
    expect(input).toHaveValue("");
  });

  it("prepends https:// to a bare domain before saving", async () => {
    const { input } = renderView();
    await addLink(input, "example.org");
    await waitFor(() => expect(putBlob).toHaveBeenCalled());
    expect(fetchMetadata).toHaveBeenCalledWith("https://example.org");
  });

  it("rejects a bare word (no TLD) — shakes and does not commit", async () => {
    const { input } = renderView();
    await addLink(input, "hello");
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(putBlob).not.toHaveBeenCalled();
    expect(fetchMetadata).not.toHaveBeenCalled();
  });

  it("falls back to the URL as the title when metadata has none", async () => {
    fetchMetadata.mockResolvedValue({ title: "", description: "", image: "" });
    const { input } = renderView();
    await addLink(input, "https://notitle.com");
    await waitFor(() => expect(putBlob).toHaveBeenCalled());
    expect(lastCommitted().links[0].title).toBe("https://notitle.com");
  });

  it("still commits (with fallbacks) when metadata fetch throws", async () => {
    fetchMetadata.mockRejectedValue(new Error("network"));
    const { input } = renderView();
    await addLink(input, "https://flaky.com");
    await waitFor(() => expect(putBlob).toHaveBeenCalled());
    expect(lastCommitted().links[0]).toMatchObject({ url: "https://flaky.com", title: "https://flaky.com" });
  });
});

describe("LinksView — duplicates", () => {
  it("does not add a link that is already saved (ignoring trailing slash/case)", async () => {
    const { input } = renderView({
      initialLinks: [link({ id: "1", url: "https://dup.com/page", title: "Dup" })],
    });
    await addLink(input, "https://DUP.com/page/");

    expect(putBlob).not.toHaveBeenCalled();
    expect(fetchMetadata).not.toHaveBeenCalled();
    // Still exactly one matching card.
    expect(screen.getAllByText("Dup")).toHaveLength(1);
  });
});

describe("LinksView — deleting", () => {
  it("removes a link and commits the shortened vault", async () => {
    const { input: _input } = renderView({
      initialLinks: [link({ id: "1", url: "https://gone.com", title: "Gone" })],
    });

    // Two-step delete: arm, then confirm.
    fireEvent.click(screen.getByRole("button", { name: /delete link/i }));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /confirm delete/i }));
    });

    await waitFor(() => expect(putBlob).toHaveBeenCalled());
    expect(lastCommitted().links).toHaveLength(0);
  });
});

function linksExport(url: string): string {
  const links = [{ id: "x", url, title: "", description: "", image: "", createdAt: 1 }];
  return JSON.stringify({ format: "blinks-export", version: 1, encrypted: false, payload: { kind: "links", links } });
}

describe("LinksView — importing", () => {
  it("imports links from a file (via VaultIO) and commits them", async () => {
    renderView();
    const fileInput = document.querySelector<HTMLInputElement>('input[type="file"]')!;
    const file = new File([linksExport("https://imported.com")], "x.json", {
      type: "application/json",
    });

    await act(async () => {
      fireEvent.change(fileInput, { target: { files: [file] } });
    });

    await waitFor(() => expect(putBlob).toHaveBeenCalled());
    // Import uses the metadata from the file, never re-fetches.
    expect(fetchMetadata).not.toHaveBeenCalled();
    expect(lastCommitted().links.map((l: LinkItem) => l.url)).toContain("https://imported.com");
  });

  it("merges imported links on top of the existing ones", async () => {
    renderView({ initialLinks: [link({ id: "1", url: "https://old.com", title: "Old" })] });
    const fileInput = document.querySelector<HTMLInputElement>('input[type="file"]')!;
    const file = new File([linksExport("https://added.com")], "x.json", {
      type: "application/json",
    });

    await act(async () => {
      fireEvent.change(fileInput, { target: { files: [file] } });
    });

    await waitFor(() => expect(putBlob).toHaveBeenCalled());
    const urls = lastCommitted().links.map((l: LinkItem) => l.url);
    expect(urls).toContain("https://old.com");
    expect(urls).toContain("https://added.com");
  });
});

describe("LinksView — Enter-to-refocus", () => {
  it("focuses the link input when Enter is pressed with nothing interactive focused", () => {
    const { input } = renderView();
    input.blur();
    expect(input).not.toHaveFocus();

    fireEvent.keyDown(document.body, { key: "Enter" });
    expect(input).toHaveFocus();
  });

  it("does not steal focus when a button is focused", () => {
    const { input } = renderView();
    const logout = screen.getByRole("button", { name: /log out/i });
    logout.focus();

    fireEvent.keyDown(logout, { key: "Enter" });
    expect(input).not.toHaveFocus();
  });
});

describe("LinksView — logout", () => {
  it("invokes onLogout when the log-out button is clicked", () => {
    const { onLogout } = renderView();
    fireEvent.click(screen.getByRole("button", { name: /log out/i }));
    expect(onLogout).toHaveBeenCalledOnce();
  });
});

describe("LinksView — optimistic concurrency", () => {
  it("re-fetches, rebases, and retries on a version conflict", async () => {
    // First write conflicts against a newer server state holding one link;
    // the retry must merge the new link on top of it.
    putBlob
      .mockResolvedValueOnce({
        conflict: true,
        current: {
          ciphertext: JSON.stringify({ title: "T", links: [link({ id: "srv", url: "https://server.com" })] }),
          version: 5,
        },
      })
      .mockResolvedValueOnce({ version: 6 });

    const { input } = renderView();
    await addLink(input, "https://mine.com");

    await waitFor(() => expect(putBlob).toHaveBeenCalledTimes(2));
    // Second attempt was guarded against the server's version (input is arg 1).
    expect(putBlob.mock.calls[1][1].expectedVersion).toBe(5);

    const committed = lastCommitted();
    const urls = committed.links.map((l: LinkItem) => l.url);
    expect(urls).toContain("https://mine.com");
    expect(urls).toContain("https://server.com");
  });

  it("raises an error toast when every retry conflicts", async () => {
    putBlob.mockResolvedValue({ conflict: true, current: null });
    const { input } = renderView();
    await addLink(input, "https://loop.com");

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(/could not save after several attempts/i)),
    );
  });
});

describe("LinksView — link previews setting", () => {
  it("never sends the #fragment to the metadata fetcher, but saves the full URL", async () => {
    const { input } = renderView();
    await addLink(input, "https://frag.com/page?x=1#secret-token");
    await waitFor(() => expect(putBlob).toHaveBeenCalled());
    expect(fetchMetadata).toHaveBeenCalledWith("https://frag.com/page?x=1");
    expect(lastCommitted().links[0].url).toBe("https://frag.com/page?x=1#secret-token");
  });

  it("with previews off, sends nothing to the server and titles the link by hostname", async () => {
    const { input } = renderView({ settings: { previews: false } });
    await addLink(input, "https://www.private.com/doc");
    await waitFor(() => expect(putBlob).toHaveBeenCalled());
    expect(fetchMetadata).not.toHaveBeenCalled();
    expect(lastCommitted().links[0]).toMatchObject({ title: "private.com", description: "", image: "" });
  });

  it("saves a settings change into the vault, keeping links and title", async () => {
    renderView({ initialLinks: [link({ id: "1" })] });
    fireEvent.click(screen.getByRole("switch", { name: /link previews/i, hidden: true }));
    await waitFor(() => expect(putBlob).toHaveBeenCalled());
    expect(lastCommitted()).toMatchObject({
      title: "T",
      links: [expect.objectContaining({ id: "1" })],
      settings: {
        previews: false,
        autoloadImages: true,
        metadataEndpoint: "",
        metadataKey: "",
        localServerEnabled: false,
        localServerPort: 8787,
        localServerKey: "",
      },
    });
  });
});

describe("LinksView — preview images", () => {
  const withImage = link({ id: "1", title: "Pic", image: "https://img.example.com/og.png" });

  it("loads images on open when autoload is on, and the button hides them", () => {
    renderView({ initialLinks: [withImage] });
    expect(document.querySelector("li img")).not.toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Hide preview images" }));
    expect(document.querySelector("li img")).toBeNull();
    expect(screen.getByRole("button", { name: "Load preview images" })).toHaveAttribute("aria-pressed", "false");
  });

  it("opens with images hidden when autoload is off, until the button loads them", () => {
    renderView({
      initialLinks: [withImage],
      settings: {
        autoloadImages: false,
        metadataEndpoint: "",
        metadataKey: "",
        localServerEnabled: false,
        localServerPort: 8787,
        localServerKey: "",
      },
    });
    expect(document.querySelector("li img")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Load preview images" }));
    expect(document.querySelector("li img")).toHaveAttribute("src", "https://img.example.com/og.png");
  });

  it("toggling images is per visit and never writes to the vault", () => {
    renderView({ initialLinks: [withImage] });
    fireEvent.click(screen.getByRole("button", { name: "Hide preview images" }));
    expect(putBlob).not.toHaveBeenCalled();
  });
});
