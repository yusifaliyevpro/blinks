import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LinkCard, type DisplayLink } from "@/components/link-card";

// next/image pulls in the Next runtime; a plain <img> is all these tests need.
vi.mock("next/image", () => ({
  default: ({ src, alt, onError }: { src: string; alt: string; onError?: () => void }) => {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={src} alt={alt} data-testid="og-image" onError={onError} />;
  },
}));

function makeLink(over: Partial<DisplayLink> = {}): DisplayLink {
  return {
    id: "1",
    url: "https://www.example.com/article/",
    title: "Example Article",
    description: "A short description",
    image: "",
    createdAt: 1,
    ...over,
  };
}

function renderCard(over: Partial<DisplayLink> = {}, onDelete = vi.fn<(id: string) => void>()) {
  const link = makeLink(over);
  render(<LinkCard link={link} index={0} onDelete={onDelete} />);
  return { link, onDelete };
}

describe("LinkCard — content", () => {
  it("renders title, description, and the prettified URL", () => {
    renderCard();
    expect(screen.getByText("Example Article")).toBeInTheDocument();
    expect(screen.getByText("A short description")).toBeInTheDocument();
    // prettyUrl strips protocol, www., and the trailing slash.
    expect(screen.getByText("example.com/article")).toBeInTheDocument();
  });

  it("links out safely in a new tab", () => {
    renderCard();
    const anchor = screen.getByRole("link");
    expect(anchor).toHaveAttribute("href", "https://www.example.com/article/");
    expect(anchor).toHaveAttribute("target", "_blank");
    expect(anchor).toHaveAttribute("rel", "noopener noreferrer");
  });

  it("omits the description paragraph when there is none", () => {
    renderCard({ description: "" });
    expect(screen.queryByText("A short description")).not.toBeInTheDocument();
  });

  it("shows a loading state (spinner + host) while pending with no title", () => {
    renderCard({ pending: true, title: "", url: "https://www.pending.dev/x" });
    expect(screen.getByText("pending.dev")).toBeInTheDocument();
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
  });
});

function renderHidden(over: Partial<DisplayLink> = {}) {
  render(<LinkCard link={makeLink(over)} index={0} onDelete={vi.fn<(id: string) => void>()} imagesVisible={false} />);
}

describe("LinkCard — hidden images", () => {
  it("shows a placeholder instead of the image, so the image host is never contacted", () => {
    renderHidden({ image: "https://img.example.com/og.png" });
    expect(screen.queryByTestId("og-image")).not.toBeInTheDocument();
    expect(document.querySelector("img")).toBeNull();
    expect(document.querySelector(".aspect-1200\\/630[aria-hidden='true']")).not.toBeNull();
  });

  it("shows no placeholder for a link that has no image", () => {
    renderHidden({ image: "" });
    expect(document.querySelector(".aspect-1200\\/630")).toBeNull();
  });
});

describe("LinkCard — image", () => {
  it("renders the OG image when present", () => {
    renderCard({ image: "https://cdn.example/og.png" });
    expect(screen.getByTestId("og-image")).toHaveAttribute("src", "https://cdn.example/og.png");
  });

  it("hides the image after a load error", () => {
    renderCard({ image: "https://cdn.example/broken.png" });
    const img = screen.getByTestId("og-image");
    fireEvent.error(img);
    expect(screen.queryByTestId("og-image")).not.toBeInTheDocument();
  });

  it("shows no image when the link has none", () => {
    renderCard({ image: "" });
    expect(screen.queryByTestId("og-image")).not.toBeInTheDocument();
  });
});

describe("LinkCard — two-step delete", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.runOnlyPendingTimers();
    vi.useRealTimers();
  });

  it("arms on the first click and deletes on the second", () => {
    const onDelete = vi.fn<(id: string) => void>();
    render(<LinkCard link={makeLink()} index={0} onDelete={onDelete} />);

    const btn = screen.getByRole("button", { name: /delete link/i });
    fireEvent.click(btn);
    expect(onDelete).not.toHaveBeenCalled();
    // Now armed: the accessible name flips to the confirm state.
    const confirm = screen.getByRole("button", { name: /confirm delete/i });
    fireEvent.click(confirm);
    expect(onDelete).toHaveBeenCalledExactlyOnceWith("1");
  });

  it("disarms itself after 3s without a second click", () => {
    const onDelete = vi.fn<(id: string) => void>();
    render(<LinkCard link={makeLink()} index={0} onDelete={onDelete} />);

    fireEvent.click(screen.getByRole("button", { name: /delete link/i }));
    expect(screen.getByRole("button", { name: /confirm delete/i })).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(3000);
    });
    expect(screen.getByRole("button", { name: /^delete link$/i })).toBeInTheDocument();
    expect(onDelete).not.toHaveBeenCalled();
  });

  it("keeps the delete button out of the tab order (safety trade-off)", () => {
    render(<LinkCard link={makeLink()} index={0} onDelete={vi.fn<(id: string) => void>()} />);
    expect(screen.getByRole("button", { name: /delete link/i })).toHaveAttribute("tabindex", "-1");
  });
});

describe("LinkCard — pulse (re-paste highlight)", () => {
  let scrollIntoView: ReturnType<typeof vi.fn<() => void>>;
  beforeEach(() => {
    // happy-dom has no layout, so scrollIntoView isn't implemented — stub it.
    scrollIntoView = vi.fn<() => void>();
    Element.prototype.scrollIntoView = scrollIntoView;
  });

  it("does nothing when pulse is 0", () => {
    render(<LinkCard link={makeLink()} index={0} onDelete={vi.fn<(id: string) => void>()} pulse={0} />);
    expect(screen.getByRole("link")).not.toHaveClass("pulse-highlight");
    expect(scrollIntoView).not.toHaveBeenCalled();
  });

  it("flashes the card and scrolls it into view when pulsed", () => {
    const { rerender } = render(
      <LinkCard link={makeLink()} index={0} onDelete={vi.fn<(id: string) => void>()} pulse={0} />,
    );
    rerender(<LinkCard link={makeLink()} index={0} onDelete={vi.fn<(id: string) => void>()} pulse={1} />);

    expect(screen.getByRole("link")).toHaveClass("pulse-highlight");
    expect(scrollIntoView).toHaveBeenCalled();
  });

  it("restarts the animation on a repeated pulse (new nonce)", () => {
    const { rerender } = render(
      <LinkCard link={makeLink()} index={0} onDelete={vi.fn<(id: string) => void>()} pulse={1} />,
    );
    const anchor = screen.getByRole("link");
    // The class clears when the animation finishes...
    fireEvent.animationEnd(anchor);
    expect(anchor).not.toHaveClass("pulse-highlight");
    // ...and a fresh pulse nonce re-applies it.
    rerender(<LinkCard link={makeLink()} index={0} onDelete={vi.fn<(id: string) => void>()} pulse={2} />);
    expect(anchor).toHaveClass("pulse-highlight");
  });
});

function stubClipboard(writeText = vi.fn<(text: string) => Promise<void>>(() => Promise.resolve())) {
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  return writeText;
}

describe("LinkCard — copy link", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.runOnlyPendingTimers();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("copies the raw URL without navigating", async () => {
    const writeText = stubClipboard();
    render(<LinkCard link={makeLink()} index={0} onDelete={vi.fn<(id: string) => void>()} />);

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /copy link/i }));
    });
    expect(writeText).toHaveBeenCalledExactlyOnceWith("https://www.example.com/article/");
    // Copy must never delete.
    expect(screen.getByRole("button", { name: /^delete link$/i })).toBeInTheDocument();
  });

  it("flashes a 'Copied' state then reverts after 1.5s", async () => {
    stubClipboard();
    render(<LinkCard link={makeLink()} index={0} onDelete={vi.fn<(id: string) => void>()} />);

    const copy = screen.getByRole("button", { name: /copy link/i });
    expect(copy).toHaveAttribute("title", "Copy link");

    await act(async () => {
      fireEvent.click(copy);
    });
    expect(copy).toHaveAttribute("title", "Copied");

    act(() => {
      vi.advanceTimersByTime(1500);
    });
    expect(copy).toHaveAttribute("title", "Copy link");
  });

  it("keeps the copy button keyboard-reachable (unlike delete)", () => {
    render(<LinkCard link={makeLink()} index={0} onDelete={vi.fn<(id: string) => void>()} />);
    expect(screen.getByRole("button", { name: /copy link/i })).not.toHaveAttribute("tabindex", "-1");
  });

  it("does nothing when the clipboard API is unavailable", () => {
    vi.stubGlobal("navigator", { clipboard: undefined });
    render(<LinkCard link={makeLink()} index={0} onDelete={vi.fn<(id: string) => void>()} />);
    // Should not throw.
    fireEvent.click(screen.getByRole("button", { name: /copy link/i }));
    expect(screen.getByRole("button", { name: /copy link/i })).toHaveAttribute("title", "Copy link");
  });
});
