// Shapes preview metadata for storage, on both the server and the browser (which
// can't trust a self-hosted server). Erasable TS, no imports: Node runs it as is.

const MAX_TITLE = 300;
const MAX_DESCRIPTION = 1000;
const MAX_IMAGE_URL = 2048;

type Metadata = { title: string; description: string; image: string };

// Only real http(s) image URLs; pages sometimes offer embedded data: images.
function isImageUrl(value: unknown): value is string {
  if (typeof value !== "string" || value.length > MAX_IMAGE_URL) return false;
  try {
    const { protocol } = new URL(value);
    return protocol === "https:" || protocol === "http:";
  } catch {
    return false;
  }
}

export function firstImageUrl(images: readonly unknown[]): string {
  return images.find(isImageUrl) ?? "";
}

export function sanitizeMetadata({ title, description, image }: Metadata): Metadata {
  return {
    title: title.trim().slice(0, MAX_TITLE),
    description: description.trim().slice(0, MAX_DESCRIPTION),
    image: isImageUrl(image) ? image : "",
  };
}
