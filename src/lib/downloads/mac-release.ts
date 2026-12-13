/**
 * The Mac app's download, kept in the file store and handed out by
 * `GET /api/downloads/mac/...` (see `local/mac/vm/README.md`, "A release").
 *
 * A release is `release.json` plus `blobs/sha256/<hash>`, every file named by
 * the hash of its contents, the list's signature (`release.json.sig`, which a
 * Mac checks before it uses the list), the licences of the software inside
 * (`NOTICES.txt`), the installer people download from the landing page, and
 * `appcast.xml`, where each Mac's app (Sparkle) looks for a newer app.
 * `local/mac/publish.sh` puts them under this prefix. No job that lists the
 * file store looks here, so nothing deletes them.
 */
export const MAC_DOWNLOAD_PREFIX = "mac-downloads/";

/**
 * The newest installer's address on this site: what the landing page's
 * "Download for Mac" and the Mac app's "a newer app is needed" link open.
 */
export const MAC_INSTALLER_PATH = "/api/downloads/mac/Agent-OS.dmg";

const BLOB = /^blobs\/sha256\/[0-9a-f]{64}$/;
/** `Agent-OS.dmg`, the newest, and `Agent-OS-<version>.dmg`, one that stays. */
const INSTALLER = /^Agent-OS(-\d+\.\d+\.\d+)?\.dmg$/;

export type MacDownload = {
  /** Where the file is in the file store. */
  key: string;
  /** The name a browser saves it under, for the installer only. */
  saveAs?: string;
};

/**
 * The stored file a request path names, or null. Only the shapes a release
 * has: nothing else under the prefix, and nothing outside it, can be asked
 * for.
 */
export function macDownload(path: readonly string[] | undefined): MacDownload | null {
  const name = (path ?? []).join("/");
  if (
    name === "release.json" ||
    name === "release.json.sig" ||
    name === "NOTICES.txt" ||
    name === "appcast.xml" ||
    BLOB.test(name)
  ) {
    return { key: `${MAC_DOWNLOAD_PREFIX}${name}` };
  }
  if (INSTALLER.test(name)) return { key: `${MAC_DOWNLOAD_PREFIX}${name}`, saveAs: name };
  return null;
}
