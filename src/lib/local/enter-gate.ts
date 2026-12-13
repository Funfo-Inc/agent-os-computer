import { timingSafeEqual } from "node:crypto";

/**
 * The header the Mac app's front door adds to a request that came from the Mac
 * itself, or from a browser the remote entrance let through
 * (local/mac/vm/Sources/agentos-vm/Resources/front-door.conf).
 */
export const LOCAL_ENTER_HEADER = "x-agent-os-enter";

/**
 * Whether `/api/local/enter` may sign this request in as the Mac's owner.
 *
 * In the Mac app's VM every container shares one network, so the agent
 * computer, and any command an agent runs there, reaches the web app at
 * 127.0.0.1 like the front door does. "Whoever reaches it is the person at the
 * Mac" would make every such command the owner. The front door knows a
 * connection from the Mac from one made inside the VM, and only the former
 * carries the secret the VM tool makes at each start and gives to the front
 * door and this app alone (`LOCAL_ENTER_SECRET`, never the agent computer).
 *
 * With no secret set there is nothing to check, as before: the Docker edition
 * (`local/up.sh`), and a Mac app from before the front door sent it.
 */
export function localEnterAllowed(
  headers: Headers,
  secret: string | undefined = process.env.LOCAL_ENTER_SECRET,
): boolean {
  const wanted = secret?.trim();
  if (!wanted) return true;
  const given = Buffer.from(headers.get(LOCAL_ENTER_HEADER)?.trim() ?? "");
  const expected = Buffer.from(wanted);
  return given.length === expected.length && timingSafeEqual(given, expected);
}
