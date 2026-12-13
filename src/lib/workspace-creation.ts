import { isLocalEdition } from "@/lib/local-edition";

/** Opens the creation form on the cloud origin when leaving this Mac. */
export const NEW_CLOUD_COMPUTER_PATH = "/app/computers/new";

/**
 * Who may create an agent computer in the cloud: the addresses in
 * `WORKSPACE_CREATOR_EMAILS`, separated by commas. It is the operator's
 * setting, so no address lives in the code (which also ships inside the Mac
 * app's download). With nothing set, nobody may: an install that forgot the
 * setting must not be open to everyone who can sign in.
 */
export function workspaceCreatorEmails(value: string | undefined = process.env.WORKSPACE_CREATOR_EMAILS): Set<string> {
  return new Set(
    (value ?? "")
      .split(",")
      .map((address) => address.trim().toLowerCase())
      .filter((address) => address.length > 0),
  );
}

export function canCreateWorkspace(email?: string | null): boolean {
  // A local edition has one person on their own machine, and they create its
  // one agent computer.
  if (isLocalEdition()) return true;
  const address = (email ?? "").trim().toLowerCase();
  return address.length > 0 && workspaceCreatorEmails().has(address);
}
