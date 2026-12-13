import "server-only";

import { lookup } from "node:dns/promises";

import { isPrivateAddress } from "./delivery-rules";

/**
 * A name we connect to has to lead somewhere public: a name that looks public
 * can still resolve into a private network. Asked just before connecting, for
 * the address events go to and for a file's download address.
 */
export async function resolvesPublicly(hostname: string): Promise<boolean> {
  try {
    const addresses = await lookup(hostname.replace(/\.+$/, ""), { all: true });
    return addresses.length > 0 && addresses.every((entry) => !isPrivateAddress(entry.address));
  } catch {
    return false;
  }
}
