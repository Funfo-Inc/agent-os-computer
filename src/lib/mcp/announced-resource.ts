import { checkResourceAllowed } from "@modelcontextprotocol/sdk/shared/auth-utils.js";

/**
 * MCP servers whose RFC 9728 metadata names a `resource` that isn't their own
 * address, each mapped to the address to request instead.
 *
 * The MCP SDK refuses a sign-in when the server's metadata names a `resource`
 * outside the server's own address (another origin, or a path the server URL
 * isn't under): the spec's guard against a server collecting a token meant for
 * another one. A server whose front proxy starts forwarding its own host name
 * trips that guard for every client, with nothing wrong on our side, and every
 * sign-in and every token renewal for it fails ("Protected resource … does not
 * match expected …").
 *
 * An entry lets that one server through without loosening the check anywhere
 * else: it applies only to a sign-in for a server URL on `serverOrigin` whose
 * metadata names exactly `announced`, and the address it requests instead must
 * still pass the SDK's own check against the server URL. Delete the entry once
 * the server names its real address again; until then the entry is inert.
 */
type AnnouncedResourceAlias = {
  /** Origin of the MCP server URL the entry applies to. */
  serverOrigin: string;
  /** The `resource` the server's metadata names. */
  announced: string;
  /** The `resource` to request instead, sent verbatim. */
  request: string;
};

export const ANNOUNCED_RESOURCE_ALIASES: readonly AnnouncedResourceAlias[] = [
  {
    // DataForSEO (AI Visibility Ivy), since 2026-12-08. Their server builds
    // `resource` from the request's Host header, and their front proxy now
    // forwards its own name: an internal host that answers 403 from outside.
    // "https://mcp.dataforseo.com" is what the metadata named when Ivy's
    // sign-ins worked (2026-12-04). Their server never checks a token's
    // resource, it only passes the token on to the DataForSEO API.
    serverOrigin: "https://mcp.dataforseo.com",
    announced: "https://mcp-proxy.dataforseo.com",
    request: "https://mcp.dataforseo.com",
  },
];

/** The SDK's `OAuthClientProvider.validateResourceURL` hook. */
export type ValidateResourceUrl = (serverUrl: string | URL, resource?: string) => Promise<URL | undefined>;

function sameAddress(a: string, b: string): boolean {
  try {
    return new URL(a).href === new URL(b).href;
  } catch {
    return false;
  }
}

/**
 * The `validateResourceURL` hook for a server with an entry above, or
 * `undefined` for every other server.
 *
 * Every other server must get no hook at all, not one that defers: once a
 * provider defines it, the SDK sends whatever the hook returns instead of the
 * metadata's string verbatim. Without an entry the SDK keeps its own path.
 */
export function announcedResourceValidator(serverUrl: string | URL | undefined): ValidateResourceUrl | undefined {
  if (!serverUrl) return undefined;
  let origin: string;
  try {
    origin = new URL(String(serverUrl)).origin;
  } catch {
    return undefined;
  }
  const entries = ANNOUNCED_RESOURCE_ALIASES.filter((entry) => entry.serverOrigin === origin);
  if (entries.length === 0) return undefined;

  return async (defaultResource, announced) => {
    // No metadata: the SDK sends no `resource` either.
    if (announced === undefined) return undefined;
    const requested = entries.find((entry) => sameAddress(entry.announced, announced))?.request ?? announced;
    if (!checkResourceAllowed({ requestedResource: defaultResource, configuredResource: requested })) {
      // The SDK's own words, so the error reads the same as without a hook.
      throw new Error(`Protected resource ${announced} does not match expected ${String(defaultResource)} (or origin)`);
    }
    // Returned as the string, like the SDK's own path sends the metadata's
    // string: a pathless `URL`'s href gains a "/", and authorization servers
    // that match `resource` exactly refuse that (SDK #1968). Every place the
    // SDK sends `resource` accepts a string, since its own path passes one.
    return requested as unknown as URL;
  };
}
