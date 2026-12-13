import { behindFrontDoor } from "@/lib/local-edition";

/**
 * A signed file link as the BROWSER should be handed it, in a JSON answer (an
 * upload address, a download address).
 *
 * Almost everywhere that is the link as it was signed. Behind the Mac app's
 * front door (`behindFrontDoor()` in src/lib/local-edition.ts) a link into the
 * file store names the data API's own address, `127.0.0.1:55331`, which a
 * browser on another device cannot reach. It becomes a path instead, which the
 * browser asks for at the page's own address, and the front door carries it to
 * the file store under the host it was signed for
 * (local/mac/vm/Sources/agentos-vm/Resources/front-door.conf).
 *
 * Only for links the browser follows. The agent computer and the web app's
 * own reads need the full address: a server cannot fetch a path. A redirect to
 * a signed link needs nothing here either, because the front door turns its
 * address into a path on the way out.
 */
export function browserFileUrl(signedUrl: string): string {
  if (!behindFrontDoor()) return signedUrl;
  const endpoint = process.env.STORAGE_S3_ENDPOINT?.trim();
  if (!endpoint) return signedUrl;
  let link: URL;
  try {
    link = new URL(signedUrl);
    if (link.origin !== new URL(endpoint).origin) return signedUrl;
  } catch {
    return signedUrl;
  }
  return `${link.pathname}${link.search}`;
}
