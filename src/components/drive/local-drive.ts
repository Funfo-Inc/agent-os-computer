import type { DriveSubview } from "@/components/shell/types";
import { isLocalEdition } from "@/lib/local-edition";

/** Uploaded and attached files live on disk in the Mac edition and in cloud storage otherwise. */
export const DRIVE_FILES_LABEL = isLocalEdition() ? "Saved files" : "Cloud files";

/** The Drive pages that only make sense with other people: shown under the sign-in notice. */
export function localDriveNeedsCloud(subview: DriveSubview): boolean {
  return subview === "shared";
}

/**
 * Uploads are filed under a folder named after the person's address
 * (`<address>/Chat uploads/<date>/<file>`), which tells members' folders apart
 * in the cloud. A personal edition's address is made up for sign-in and is
 * never shown, so its folder is shown as "Uploads".
 */
export const LOCAL_UPLOADS_FOLDER_LABEL = "Uploads";

export function isLocalOwnerFolder(name: string, ownerEmail: string): boolean {
  const owner = ownerEmail.trim().toLowerCase();
  return owner.length > 0 && name.trim().toLowerCase() === owner;
}
