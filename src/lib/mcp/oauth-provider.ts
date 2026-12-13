import { MCPOAuthClientProvider, type OAuthStorage } from "@mastra/mcp";

import { announcedResourceValidator, type ValidateResourceUrl } from "./announced-resource";

/**
 * The `OAuthClientProvider` every control-plane MCP OAuth leg hands the SDK's
 * `auth()` (and an invoke-time `MCPClient`), built over a connection row's
 * key/value storage (`client_info`, `tokens`, `code_verifier`, plus our own
 * `preregistered_client`, `scope`, `redirect_url`).
 *
 * Why the pre-registered client needs its own care (GHSA-6qxp-vccf-f47h):
 * since SDK 1.31 `auth()` stamps the authorization server's URL as `issuer`
 * on everything it saves and never presents a stamped credential to a
 * different server, so a compromised MCP server can no longer name its own
 * authorization server and collect our refresh token or client secret. Tokens
 * and dynamic registrations get that for free: Mastra's provider stores what
 * the SDK hands it verbatim. A pre-registered client does not. It is passed
 * to the constructor from `preregistered_client` on every leg, so the stamp
 * the SDK saves after the first server accepts it would be lost, and the
 * tenant's client secret would keep going to whichever server is named. This
 * provider writes that first stamp back onto `preregistered_client`.
 */

/** Storage key for a client the tenant registered with the provider themselves. */
export const PREREGISTERED_CLIENT_KEY = "preregistered_client";

type PreregisteredClient = { client_id: string; client_secret?: string; issuer?: string };

export type McpOAuthProviderInput = {
  storage: OAuthStorage;
  redirectUrl: string;
  /** Fixed `state` for the start leg (persisted on the row for callback lookup). */
  state?: string;
  /**
   * `token_endpoint_auth_method` to request at DCR (catalog
   * `dcrClientAuthMethod`) — "none" registers a public PKCE-only client. Only
   * the registration leg needs it: later legs authenticate with whatever the
   * stored registration says.
   */
  clientAuthMethod?: "none";
  onRedirect?: (url: URL) => void | Promise<void>;
  /**
   * The MCP server this provider signs in to. Only a server listed in
   * `./announced-resource` changes anything: its provider gets the SDK's
   * `validateResourceURL` hook. Omitted, or any other server, keeps the SDK's
   * own resource check untouched.
   */
  serverUrl?: string;
};

class McpOAuthProvider extends MCPOAuthClientProvider {
  /** Set only for a server with an announced-resource entry; see the input's `serverUrl`. */
  declare validateResourceURL?: ValidateResourceUrl;

  constructor(
    options: ConstructorParameters<typeof MCPOAuthClientProvider>[0],
    private readonly rowStorage: OAuthStorage,
    private preregistered: PreregisteredClient | undefined,
    validateResource: ValidateResourceUrl | undefined,
  ) {
    super(options);
    if (validateResource) this.validateResourceURL = validateResource;
  }

  override async saveClientInformation(
    clientInformation: Parameters<MCPOAuthClientProvider["saveClientInformation"]>[0],
  ): Promise<void> {
    const pre = this.preregistered;
    if (
      pre &&
      !pre.issuer &&
      typeof clientInformation.issuer === "string" &&
      clientInformation.client_id === pre.client_id &&
      clientInformation.client_secret === pre.client_secret
    ) {
      // The SDK binding our unstamped client to the server that just accepted
      // it. Only ever the FIRST binding, and only for these exact
      // credentials: a registration response is the authorization server's
      // to write, and one that echoed our client_id must never re-bind it.
      this.preregistered = { ...pre, issuer: clientInformation.issuer };
      await this.rowStorage.set(PREREGISTERED_CLIENT_KEY, JSON.stringify(this.preregistered));
      return;
    }
    await super.saveClientInformation(clientInformation);
  }
}

function readPreregistered(raw: string | undefined): PreregisteredClient | undefined {
  if (!raw) return undefined;
  try {
    const parsed = JSON.parse(raw) as PreregisteredClient;
    return typeof parsed?.client_id === "string" ? parsed : undefined;
  } catch {
    return undefined;
  }
}

export async function buildMcpOAuthProvider(input: McpOAuthProviderInput): Promise<MCPOAuthClientProvider> {
  // Passed via the constructor on every leg because the provider only
  // persists *dynamically* registered clients.
  const preregistered = readPreregistered(await input.storage.get(PREREGISTERED_CLIENT_KEY));
  return new McpOAuthProvider(
    {
      redirectUrl: input.redirectUrl,
      clientMetadata: {
        client_name: "Agent OS",
        redirect_uris: [input.redirectUrl],
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        ...(input.clientAuthMethod ? { token_endpoint_auth_method: input.clientAuthMethod } : {}),
      },
      clientInformation: preregistered,
      storage: input.storage,
      stateGenerator: input.state ? () => input.state as string : undefined,
      onRedirectToAuthorization: input.onRedirect,
    },
    input.storage,
    preregistered,
    announcedResourceValidator(input.serverUrl),
  );
}
