import { MAC_INSTALLER_PATH } from "@/lib/downloads/mac-release";

/**
 * Whether the landing page offers the Mac app, read from the deployment's
 * environment like the contact channels beside it (contact-channels.ts):
 *
 *   LANDING_MAC_DOWNLOAD     `on` shows "Download for Mac": in the hero, in
 *                            the Mac section and in the closing section.
 *                            Unset, or anything else, leaves the page without
 *                            a word about the Mac app.
 *
 * A switch, and not a look into the file store, for two reasons. The button
 * must not appear before the first installer is there
 * (`local/mac/publish.sh --installer`): the address would answer with the
 * store's error page. And taking the download back must not need a file
 * deleted.
 *
 * Returns the installer's address on this site, or null.
 */
export function landingMacDownload(): string | null {
  return process.env.LANDING_MAC_DOWNLOAD?.trim().toLowerCase() === "on" ? MAC_INSTALLER_PATH : null;
}
