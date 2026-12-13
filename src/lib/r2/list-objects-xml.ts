/**
 * Minimal parser for an S3 `ListObjectsV2` response body. Kept free of
 * `server-only` so it can be unit-tested; the R2 client wraps it.
 *
 * R2 returns the standard S3 XML: one `<Contents>` block per object with
 * `<Key>`, `<LastModified>`, `<ETag>`, `<Size>`, plus `<IsTruncated>` and
 * `<NextContinuationToken>` for paging. Keys are XML-escaped in the document,
 * so entities are decoded before the key is handed back.
 */
export type R2ListedObject = {
  key: string;
  lastModified: Date;
  size: number;
  etag: string | null;
};

export type R2ListPage = {
  objects: R2ListedObject[];
  isTruncated: boolean;
  nextContinuationToken: string | null;
};

function decodeXmlEntities(value: string): string {
  return value
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) =>
      String.fromCodePoint(parseInt(hex, 16)),
    )
    .replace(/&amp;/g, "&");
}

function tagText(block: string, tag: string): string | null {
  const match = block.match(new RegExp(`<${tag}>([^<]*)</${tag}>`));
  return match ? match[1] : null;
}

export function parseListObjectsV2(xml: string): R2ListPage {
  const objects: R2ListedObject[] = [];
  const blocks = xml.match(/<Contents>[\s\S]*?<\/Contents>/g) ?? [];
  for (const block of blocks) {
    const rawKey = tagText(block, "Key");
    if (rawKey === null) continue;
    const lastModifiedRaw = tagText(block, "LastModified");
    const lastModified = lastModifiedRaw ? new Date(lastModifiedRaw) : new Date(NaN);
    const size = Number(tagText(block, "Size") ?? "0");
    const etagRaw = tagText(block, "ETag");
    objects.push({
      key: decodeXmlEntities(rawKey),
      lastModified,
      size: Number.isFinite(size) ? size : 0,
      etag: etagRaw ? decodeXmlEntities(etagRaw).replace(/"/g, "") : null,
    });
  }
  const isTruncated = tagText(xml, "IsTruncated") === "true";
  const tokenRaw = tagText(xml, "NextContinuationToken");
  return {
    objects,
    isTruncated,
    nextContinuationToken: tokenRaw ? decodeXmlEntities(tokenRaw) : null,
  };
}
