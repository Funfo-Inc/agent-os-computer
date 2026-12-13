/**
 * The local edition: the whole app on one person's machine, with no cloud.
 *
 * It has one agent computer, started next to the web app by `local/up.sh`,
 * which hands both sides the same id and secret through the environment.
 *
 * These read `process.env` directly instead of `serverEnv()`: they run in
 * places (who may create an agent computer, the login page) that must not fail
 * because an unrelated cloud setting is missing.
 */
export function isLocalEdition(): boolean {
  // The browser cannot read `RUNTIME_VM_PROVIDER`, so the build writes the same
  // answer into `NEXT_PUBLIC_AGENT_OS_EDITION` (see next.config.ts). Pages that
  // show or hide a control by edition get one answer on the server and in the
  // browser.
  return (
    process.env.RUNTIME_VM_PROVIDER === "local" || process.env.NEXT_PUBLIC_AGENT_OS_EDITION === "local"
  );
}

/**
 * The Mac app's web app, which is served behind the front door: one address
 * (127.0.0.1:3110 on the Mac) that carries the data API and the agent
 * computer's sockets as well as the pages
 * (`local/mac/vm/Sources/agentos-vm/Resources/front-door.conf`). So the
 * browser reaches every one of them at the page's own address, never at the
 * ports behind it, and a browser that can reach only that one address has the
 * whole app.
 *
 * Written into the Mac app's web image when it is built
 * (`local/vm/build-web-image.sh`, `local/vm/web.Dockerfile`), the only build
 * that runs behind it, so the server and the browser give the same answer.
 * The Docker edition (`local/up.sh`) has no front door and answers no.
 */
export function behindFrontDoor(): boolean {
  return process.env.NEXT_PUBLIC_LOCAL_FRONT_DOOR === "1";
}

/** Where the front door carries the agent computer's sockets (front-door.conf). */
export const FRONT_DOOR_AGENT_COMPUTER_PATH = "/_agent-computer";

/** The front door's port on the Mac (`Ports.web` in local/mac/vm/Sources/agentos-vm/Stack.swift). */
export const FRONT_DOOR_PORT = 3110;

/**
 * A link as the page should follow it. Behind the front door, a link to the
 * Mac app's own address (`http://127.0.0.1:3110/…`, what `APP_URL` is there,
 * and so what agents write into their replies: `html_link`, `file_link`)
 * becomes a path, so it opens at the address the page itself was opened on:
 * the same page in the Mac's window, and the page through the tunnel on
 * another device, where `127.0.0.1` would be that device itself. Any other
 * link is returned as it is.
 */
export function frontDoorLink(href: string): string {
  if (!behindFrontDoor()) return href;
  let link: URL;
  try {
    link = new URL(href);
  } catch {
    return href;
  }
  const own = link.protocol === "http:"
    && (link.hostname === "127.0.0.1" || link.hostname === "localhost")
    && link.port === String(FRONT_DOOR_PORT);
  return own ? `${link.pathname}${link.search}${link.hash}` : href;
}

export type LocalRuntimeTarget = {
  /** The id the local agent computer was started with (`TENANT_ID`). */
  tenantId: string;
  /** Where the web app reaches it. No trailing slash. */
  url: string;
  /** The shared secret both sides were given. */
  secret: string;
};

/** The local agent computer, or null when this is not a local edition or it is not configured. */
export function localRuntimeTarget(): LocalRuntimeTarget | null {
  if (!isLocalEdition()) return null;
  const tenantId = process.env.LOCAL_RUNTIME_TENANT_ID?.trim();
  const url = process.env.LOCAL_RUNTIME_URL?.trim().replace(/\/+$/, "");
  const secret = process.env.LOCAL_RUNTIME_SECRET?.trim();
  if (!tenantId || !url || !secret) return null;
  return { tenantId, url, secret };
}

/** The one person a local edition belongs to. They sign in with no email. */
export function localOwnerEmail(): string {
  return process.env.LOCAL_OWNER_EMAIL?.trim().toLowerCase() || "owner@agent-os.local";
}
