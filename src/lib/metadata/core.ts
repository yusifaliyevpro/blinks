// Fetches a page's OG metadata. Framework-free (no Next imports) so the Vercel
// action and the self-hosted metadata server run the exact same code.

import { getLinkPreview } from "link-preview-js";
import { resolvePublicHost, USER_AGENT } from "../net.ts";
import type { LinkMetadata } from "../types.ts";
import { firstImageUrl, sanitizeMetadata } from "./sanitize.ts";

export function isFetchableUrl(url: string): boolean {
  if (url.length > 2048) return false;
  try {
    const { protocol } = new URL(url);
    return protocol === "http:" || protocol === "https:";
  } catch {
    return false;
  }
}

function fallbackTitle(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

// Bot-protection interstitials (Cloudflare, DDoS-Guard, …) serve junk titles
// like "Just a moment…" to datacenter IPs — detect so we don't store them.
const CHALLENGE_TITLE =
  /^(just a moment|attention required|access denied|checking your browser|verifying you are human|please wait|security check|are you a robot|ddos-guard|один момент)/i;

function looksLikeBotChallenge(title: string): boolean {
  return CHALLENGE_TITLE.test(title.trim());
}

export async function getMetadata(url: string): Promise<LinkMetadata> {
  try {
    // resolveDNSHost is the SSRF gate (rejects private/loopback hosts before fetch).
    // followRedirects "manual" + handleRedirects re-runs the gate on every hop; the
    // "follow" path skips re-validation, so an http 302 could reach the private net.
    const preview = await getLinkPreview(url, {
      timeout: 5_000,
      followRedirects: "manual",
      handleRedirects: () => true,
      headers: { "user-agent": USER_AGENT, "accept-language": "en-US,en;q=0.9" },
      resolveDNSHost: resolvePublicHost,
    });

    const rawTitle = "title" in preview ? (preview.title ?? "") : "";
    if (looksLikeBotChallenge(rawTitle)) {
      return { title: fallbackTitle(url), description: "", image: "" };
    }

    const title = rawTitle || fallbackTitle(url);
    const description = "description" in preview ? (preview.description ?? "") : "";
    const image = "images" in preview ? firstImageUrl(preview.images) : "";

    return sanitizeMetadata({ title, description, image });
  } catch {
    // Unreachable / blocked / timed out — degrade gracefully, never leak why.
    return { title: fallbackTitle(url), description: "", image: "" };
  }
}
