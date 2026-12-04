import { beforeEach, describe, expect, it, vi } from "vitest";

const getLinkPreview = vi.hoisted(() => vi.fn<(url: string, opts?: unknown) => Promise<unknown>>());
vi.mock("link-preview-js", () => ({ getLinkPreview }));

const { getMetadata, isFetchableUrl } = await import("@/lib/metadata/core");

beforeEach(() => {
  getLinkPreview.mockReset();
});

describe("getMetadata", () => {
  it("returns title, description, and first image from the preview", async () => {
    getLinkPreview.mockResolvedValue({
      title: "Real Title",
      description: "A description",
      images: ["https://cdn.example/a.png", "https://cdn.example/b.png"],
    });
    expect(await getMetadata("https://example.com/post")).toEqual({
      title: "Real Title",
      description: "A description",
      image: "https://cdn.example/a.png",
    });
  });

  it("passes the SSRF resolver to link-preview-js", async () => {
    getLinkPreview.mockResolvedValue({ title: "t", description: "", images: [] });
    await getMetadata("https://example.com");
    expect(getLinkPreview).toHaveBeenCalledWith(
      "https://example.com",
      expect.objectContaining({ resolveDNSHost: expect.any(Function) }),
    );
  });

  it("uses manual redirects so every hop is re-validated by the SSRF gate", async () => {
    getLinkPreview.mockResolvedValue({ title: "t", description: "", images: [] });
    await getMetadata("https://example.com");
    expect(getLinkPreview).toHaveBeenCalledWith(
      "https://example.com",
      expect.objectContaining({ followRedirects: "manual", handleRedirects: expect.any(Function) }),
    );
  });

  it("falls back to the hostname on a bot-challenge interstitial title", async () => {
    getLinkPreview.mockResolvedValue({ title: "Just a moment...", description: "x", images: ["https://i/x"] });
    expect(await getMetadata("https://www.protected.com/x")).toEqual({
      title: "protected.com",
      description: "",
      image: "",
    });
  });

  it("falls back to the hostname when there is no title", async () => {
    getLinkPreview.mockResolvedValue({ description: "", images: [] });
    expect(await getMetadata("https://www.example.com/x")).toEqual({
      title: "example.com",
      description: "",
      image: "",
    });
  });

  it("degrades to the hostname when the fetch throws (blocked/timeout)", async () => {
    getLinkPreview.mockRejectedValue(new Error("blocked"));
    expect(await getMetadata("https://example.org/page")).toEqual({ title: "example.org", description: "", image: "" });
  });
});

describe("isFetchableUrl", () => {
  it("accepts http(s) URLs only", () => {
    expect(isFetchableUrl("https://a.com/x")).toBe(true);
    expect(isFetchableUrl("http://a.com")).toBe(true);
    expect(isFetchableUrl("javascript:alert(1)")).toBe(false);
    expect(isFetchableUrl("file:///etc/passwd")).toBe(false);
    expect(isFetchableUrl("not a url")).toBe(false);
  });

  it("rejects overly long URLs", () => {
    expect(isFetchableUrl(`https://a.com/${"x".repeat(2100)}`)).toBe(false);
  });
});
