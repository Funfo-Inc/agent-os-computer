const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * The Drive file a stored attachment link points at, read from the storage
 * path in it, or null for any other link.
 *
 * `tenants/<tenant>/drive/<id>` is the stored file.
 * `tenants/<tenant>/drive-renditions/<id>/model.<ext>` is the smaller copy a
 * model reads of an image over a provider's limits (drive/model-rendition.ts):
 * with no proxy in front of storage (the local edition), that is the link a
 * message keeps for such an image, and its chip is still that Drive file's.
 */
export function driveObjectIdFromUrl(url: string): string | null {
  try {
    const segments = new URL(url).pathname.split("/").filter(Boolean);
    const tenantIndex = segments.lastIndexOf("tenants");
    const driveIndex =
      tenantIndex >= 0
        ? segments.findIndex(
            (segment, index) =>
              index >= tenantIndex + 2 && (segment === "drive" || segment === "drive-renditions"),
          )
        : -1;
    const maybeId = driveIndex >= 0 ? segments[driveIndex + 1] : null;
    return maybeId && UUID_RE.test(maybeId) ? maybeId : null;
  } catch {
    return null;
  }
}
