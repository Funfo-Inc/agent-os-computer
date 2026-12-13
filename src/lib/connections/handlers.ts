import "server-only";

import { NextResponse } from "next/server";

import {
  callerCanViewAgentConnections,
  canAccessAgentSignIns,
  canManageAgentConnection,
  resolveConnectionAgent,
  type ConnectionAgent,
} from "@/lib/agents/connection-scope";
import { NO_STORE_HEADERS, jsonError, requireTenantMember } from "@/lib/api/tenant-route-guard";
import {
  AI_TRAINING_CONFIRM_MISSING,
  aiTrainingConfirmed,
  needsAiTrainingConfirm,
} from "@/lib/connections/ai-training-confirm";
import { readClaudeCodeApiKey, withClaudeCodeApiKey } from "@/lib/connections/claude-code-api-key";
import { GITHUB_SCOPE_SETS, isGithubScopeSet } from "@/lib/connections/github-scope";
import {
  connectionLaneById,
  resolveTemplateLaneScope,
  type ConnectionLaneId,
} from "@/lib/connections/lanes";
import {
  connectExaKey,
  disconnectExaKey,
  getExaKeyStatus,
} from "@/lib/connections/exa-key";
import { connectAwsAuth, disconnectAwsAuth, getAwsAuthStatus } from "@/lib/connections/aws-auth";
import {
  connectFacebookAuth,
  disconnectFacebookAuth,
  getFacebookAuthStatus,
} from "@/lib/connections/facebook-auth";
import {
  connectInstagramAuth,
  disconnectInstagramAuth,
  getInstagramAuthStatus,
} from "@/lib/connections/instagram-auth";
import {
  connectMetaAdsAuth,
  disconnectMetaAdsAuth,
  getMetaAdsAuthStatus,
} from "@/lib/connections/meta-ads-auth";
import { connectXAuth, disconnectXAuth, getXAuthStatus } from "@/lib/connections/x-auth";
import {
  connectLineChannel,
  disconnectLineChannel,
  getLineChannelStatus,
} from "@/lib/channels/line-connect";
import {
  connectCliToken,
  disconnectCliToken,
  getCliTokenStatus,
} from "@/lib/connections/cli-token-auth";
import type { CliTokenLaneId } from "@/lib/connections/cli-token-auth-parse";
import {
  connectSalesforceAuth,
  disconnectSalesforceAuth,
  getSalesforceAuthStatus,
} from "@/lib/connections/salesforce-auth";
import {
  deleteBrowserCredential,
  getBrowserCredentialStatus,
  saveBrowserCredential,
} from "@/lib/connections/browser-credentials";
import {
  connectFunfoPos,
  disconnectFunfoPos,
  getFunfoPosStatus,
} from "@/lib/funfo-pos/connection";
import { RuntimeHttpError, runtimeExec, tenantRuntimeApi } from "@/lib/runtime/client";
import {
  COMPUTER_SIGN_IN_ACTIONS,
  SIGN_OUT_DID_NOT_HAPPEN,
  computerSignIn,
  signInLanePayload,
  signsInOnComputer,
  type ComputerSignInKind,
} from "@/lib/connections/computer-sign-in";
import {
  connectClaudeCode,
  disconnectClaudeCode,
  getClaudeCodeStatus,
} from "@/lib/serverless/claude-code-connection";
import { disconnectFreee, getFreeeStatus, startFreeeConnect } from "@/lib/serverless/freee-oauth";
import { disconnectGbp, getGbpStatus, startGbpConnect } from "@/lib/serverless/gbp-oauth";
import {
  availableGithubScopeSets,
  disconnectGithub,
  getGithubStatus,
  startGithubConnect,
} from "@/lib/serverless/github-oauth";
import {
  GOOGLE_ADS_NEEDS_OWN_APP,
  disconnectGoogleAds,
  getGoogleAdsStatus,
  googleAdsApiTurnedOff,
  googleAdsOauthConfigured,
  startGoogleAdsConnect,
} from "@/lib/serverless/google-ads-oauth";
import {
  disconnectGoogleAnalytics,
  getGoogleAnalyticsStatus,
  GOOGLE_ANALYTICS_NEEDS_OWN_APP,
  googleAnalyticsApisTurnedOff,
  googleAnalyticsOauthConfigured,
  startGoogleAnalyticsConnect,
} from "@/lib/serverless/google-analytics-oauth";
import { gwsOauthAppForScope, isGwsScopeSet, type GwsScopeSet } from "@/lib/connections/gws-scope";
import {
  disconnectGws,
  getGwsStatus,
  gwsApisTurnedOff,
  gwsOauthConfigured,
  gwsOauthRedirectUri,
  startGwsConnect,
} from "@/lib/serverless/gws-oauth";
import {
  disconnectLinkedin,
  getLinkedinStatus,
  linkedinOauthConfigured,
  startLinkedinConnect,
} from "@/lib/serverless/linkedin-oauth";
import {
  disconnectMfExpense,
  getMfExpenseStatus,
  startMfExpenseConnect,
} from "@/lib/serverless/mf-expense-oauth";
import {
  disconnectYoutube,
  getYoutubeStatus,
  startYoutubeConnect,
  youtubeOauthConfigured,
} from "@/lib/serverless/youtube-oauth";
import {
  disconnectTiktok,
  getTiktokStatus,
  startTiktokConnect,
  tiktokConfigured,
} from "@/lib/serverless/tiktok-oauth";
import { isLocalEdition } from "@/lib/local-edition";
import {
  ownGoogleApp,
  ownGoogleAppRecords,
  ownGoogleAppIsOptional,
  usesOwnGoogleApp,
} from "@/lib/serverless/google-own-app";
import { saveAgentComputerGoogleApp } from "@/lib/serverless/google-own-app-lanes";
import { supabaseAdmin } from "@/lib/supabase/server";

import {
  GOOGLE_ADS_API,
  GOOGLE_ANALYTICS_APIS,
  GOOGLE_WORKSPACE_APIS,
  enableGoogleApisUrl,
  googleLaneApis,
  googleProjectNumber,
  type GoogleOwnAppView,
} from "./google-own-app";

/**
 * Connection-lane route handlers (docs/plans/connection-lanes.md) — the ONE
 * implementation behind `/api/admin/tenants/{id}/connections/{lane}` and the
 * legacy per-provider routes (`gbp-oauth`, `gws-oauth`, `freee-oauth`,
 * `funfo-pos`, `lark-auth`), which delegate here.
 *
 * The shared skeleton (`connectionLaneRoute`) owns everything the five routes
 * used to copy-paste: the tenant-member guard, agent resolution, the
 * connection rules (a private agent's status reaches its owner and the people
 * it is shared with; only its owner manages it), `shared` stamping for
 * workspace-public agents, no-store headers, and error mapping. A lane
 * implements only its status/connect/disconnect against its own storage.
 *
 * Route shape, uniform across lanes:
 *   GET    ?agent=<slug>   -> lane status (+ canManage/shared)
 *   POST   {agentSlug, …}  -> connect: OAuth start ({url}) / credential
 *                             verify / device-flow action — lane-defined body
 *   DELETE ?agent=<slug>   -> disconnect
 *
 * OAuth lanes keep their legacy agent-less mode (the caller's own member
 * connection) via `allowMemberFallback`; the newer lanes require an agent.
 */

/** Typed handler failure — mapped to `jsonError(message, status)`. */
export class LaneError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export type LaneContext = {
  tenantId: string;
  /** The signed-in caller. */
  userId: string;
  role: string;
  /** Resolved agent, or null in a member-fallback (agent-less) call. */
  agent: ConnectionAgent | null;
  /** May the caller connect/disconnect (true in member-fallback mode). */
  canManage: boolean;
  /** Workspace-public agent — its connection acts for every member. */
  shared: boolean;
};

type LanePayload = Record<string, unknown>;

export type ConnectionLaneHandler = {
  /** Permit the legacy agent-less member mode (OAuth lanes only). */
  allowMemberFallback: boolean;
  status(ctx: LaneContext): Promise<LanePayload>;
  connect(ctx: LaneContext, body: LanePayload): Promise<LanePayload>;
  disconnect(ctx: LaneContext): Promise<LanePayload>;
};

/**
 * Stamp the scope fields every status payload carries. `ownerOnly` (a private
 * agent: only its owner manages it) lets a card that can't manage name the
 * right person to ask.
 */
function stampScope(payload: LanePayload, ctx: LaneContext): LanePayload {
  return {
    ...payload,
    canManage: ctx.canManage,
    shared: ctx.shared,
    ownerOnly: ctx.agent?.run_visibility === "private",
  };
}

function requireAgent(ctx: LaneContext): ConnectionAgent {
  // The skeleton rejects agent-less calls for lanes without member fallback,
  // so this only guards handler misuse.
  if (!ctx.agent) throw new LaneError("agent is required", 400);
  return ctx.agent;
}

async function viewerEmail(userId: string): Promise<string | null> {
  const { data } = await supabaseAdmin().auth.admin.getUserById(userId);
  return data?.user?.email ?? null;
}

// --- OAuth-popup lanes (gbp / freee / gws) -----------------------------------

/**
 * `Scope` is the lane's own consent-preset union (gws: `"sheets"`, github:
 * `"read"`), so `resolveScopeSet` and the lib's `startConnect` are checked
 * against the SAME preset names — a typo'd preset fails to compile instead of
 * silently falling back to the full scope. Lanes with a single scope leave it
 * at `never` and omit both.
 */
type OauthLaneLib<Scope extends string = never> = {
  getStatus: (
    tenantId: string,
    scope: { agentId?: string; ownerUserId: string },
  ) => Promise<object>;
  startConnect: (input: {
    tenantId: string;
    ownerUserId: string;
    agentId?: string;
    connectedBy?: string;
    scopeSet?: Scope | null;
    googleAppId?: string;
  }) => Promise<object>;
  disconnect: (
    tenantId: string,
    scope: { agentId?: string; ownerUserId: string },
  ) => Promise<unknown>;
  /** Narrow the consent to the agent's template-declared scope preset. */
  resolveScopeSet?: (agent: ConnectionAgent) => Scope | null;
  /**
   * Presets the connect card may ask for by name (`scope` in the POST body)
   * — the person's choice, which wins over the template default. Lanes that
   * leave this unset take only the template-derived preset.
   */
  chooseableScopeSets?: readonly Scope[];
};

function oauthLaneHandler<Scope extends string = never>(
  lib: OauthLaneLib<Scope>,
): ConnectionLaneHandler {
  const templateScope = (ctx: LaneContext): Scope | null =>
    ctx.agent && lib.resolveScopeSet ? lib.resolveScopeSet(ctx.agent) : null;
  return {
    allowMemberFallback: true,
    async status(ctx) {
      const status = await lib.getStatus(ctx.tenantId, {
        ...(ctx.agent ? { agentId: ctx.agent.id } : {}),
        ownerUserId: ctx.userId,
      });
      // The template-declared preset rides along so the card can start its
      // chooser there (null ⇒ the lane's own default).
      return stampScope(
        { ...(status as LanePayload), defaultScope: templateScope(ctx) },
        ctx,
      );
    },
    async connect(ctx, body) {
      const requested =
        typeof body.scope === "string" &&
        (lib.chooseableScopeSets as readonly string[] | undefined)?.includes(body.scope)
          ? (body.scope as Scope)
          : null;
      const scopeSet = requested ?? templateScope(ctx);
      return (await lib.startConnect({
        tenantId: ctx.tenantId,
        ownerUserId: ctx.userId,
        ...(ctx.agent ? { agentId: ctx.agent.id, connectedBy: ctx.userId } : {}),
        ...(scopeSet ? { scopeSet } : {}),
        ...(typeof body.googleAppId === "string" ? { googleAppId: body.googleAppId } : {}),
      })) as LanePayload;
    },
    async disconnect(ctx) {
      await lib.disconnect(ctx.tenantId, {
        ...(ctx.agent ? { agentId: ctx.agent.id } : {}),
        ownerUserId: ctx.userId,
      });
      return { ok: true };
    },
  };
}

// --- LinkedIn (oauth popup, per agent only) --------------------------------------

/**
 * The `linkedin` lane: the agent posts AS the person who signs in, so there is
 * no member-row mode (`oauthLaneHandler`'s legacy fallback) — always an agent.
 * Signing in is an edit of the agent; the skeleton has already refused callers
 * who can't manage it.
 */
const linkedinHandler: ConnectionLaneHandler = {
  allowMemberFallback: false,
  async status(ctx) {
    const agent = requireAgent(ctx);
    return stampScope({ ...(await getLinkedinStatus(ctx.tenantId, agent.id)) }, ctx);
  },
  async connect(ctx) {
    const agent = requireAgent(ctx);
    if (!linkedinOauthConfigured()) {
      throw new LaneError(
        "LinkedIn isn't set up on this Agent OS deployment yet. Ask the Agent OS team to finish the LinkedIn app setup.",
        412,
      );
    }
    return startLinkedinConnect({
      tenantId: ctx.tenantId,
      agentId: agent.id,
      connectedBy: ctx.userId,
    });
  },
  async disconnect(ctx) {
    const agent = requireAgent(ctx);
    await disconnectLinkedin(ctx.tenantId, agent.id);
    return { ok: true };
  },
};

// --- YouTube (oauth popup, per agent only) ---------------------------------------

/**
 * The `youtube` lane: the agent runs the channel picked at Google sign-in, so
 * like LinkedIn there is no member-row mode — always an agent. Signing in is an
 * edit of the agent; the skeleton has already refused callers who can't manage it.
 */
const youtubeHandler: ConnectionLaneHandler = {
  allowMemberFallback: false,
  async status(ctx) {
    const agent = requireAgent(ctx);
    return stampScope({ ...(await getYoutubeStatus(ctx.tenantId, agent.id)) }, ctx);
  },
  async connect(ctx) {
    const agent = requireAgent(ctx);
    if (!youtubeOauthConfigured()) {
      throw new LaneError(
        "YouTube isn't set up on this Agent OS deployment yet. Ask the Agent OS team to finish the Google app setup.",
        412,
      );
    }
    return startYoutubeConnect({
      tenantId: ctx.tenantId,
      agentId: agent.id,
      connectedBy: ctx.userId,
    });
  },
  async disconnect(ctx) {
    const agent = requireAgent(ctx);
    // Also records the removal of what the agent stored from YouTube
    // (docs/data-deletion.md).
    await disconnectYoutube(ctx.tenantId, agent.id, { requestedBy: ctx.userId });
    return { ok: true };
  },
};

/**
 * The `tiktok` lane: the agent posts to the account that signed in with
 * TikTok, so there is no member row and no agent computer-wide fallback.
 */
const tiktokHandler: ConnectionLaneHandler = {
  allowMemberFallback: false,
  async status(ctx) {
    const agent = requireAgent(ctx);
    return stampScope({ ...(await getTiktokStatus(ctx.tenantId, agent.id)) }, ctx);
  },
  async connect(ctx) {
    const agent = requireAgent(ctx);
    if (!tiktokConfigured()) {
      throw new LaneError(
        "TikTok isn't set up on this Agent OS deployment yet. Ask the Agent OS team to finish the TikTok app setup.",
        412,
      );
    }
    return startTiktokConnect({ tenantId: ctx.tenantId, agentId: agent.id, connectedBy: ctx.userId });
  },
  async disconnect(ctx) {
    const agent = requireAgent(ctx);
    // Also revokes at TikTok and records the removal of what the agent stored
    // from TikTok (docs/data-deletion.md).
    await disconnectTiktok(ctx.tenantId, agent.id, { requestedBy: ctx.userId });
    return { ok: true };
  },
};

// --- funfo POS (credential paste) --------------------------------------------

const funfoPosHandler: ConnectionLaneHandler = {
  allowMemberFallback: false,
  async status(ctx) {
    const agent = requireAgent(ctx);
    const status = await getFunfoPosStatus(ctx.tenantId, agent.id, await viewerEmail(ctx.userId));
    return stampScope(status as unknown as LanePayload, ctx);
  },
  async connect(ctx, body) {
    const agent = requireAgent(ctx);
    const clientId =
      typeof body.clientId === "string" && body.clientId.trim() ? body.clientId.trim() : null;
    const clientSecret =
      typeof body.clientSecret === "string" && body.clientSecret.trim()
        ? body.clientSecret.trim()
        : null;
    if (!clientId || !clientSecret) {
      throw new LaneError("clientId and clientSecret are required", 400);
    }
    const result = await connectFunfoPos({
      tenantId: ctx.tenantId,
      agentId: agent.id,
      connectedBy: ctx.userId,
      clientId,
      clientSecret,
    });
    if (!result.ok) throw new LaneError(result.error, result.status);
    const status = await getFunfoPosStatus(ctx.tenantId, agent.id, await viewerEmail(ctx.userId));
    return stampScope(status as unknown as LanePayload, ctx);
  },
  async disconnect(ctx) {
    await disconnectFunfoPos(ctx.tenantId, requireAgent(ctx).id);
    return { ok: true };
  },
};

// --- Sign-ins made on the agent computer itself ------------------------------

/**
 * One step of a coding tool's own sign-in on the Mac app's agent computer
 * (`computer-sign-in.ts`): the POST body carries `action` ("start", "input"
 * with `text`, "cancel"). Returns the lane's status payload.
 */
async function computerSignInStep(
  ctx: LaneContext,
  kind: ComputerSignInKind,
  body: LanePayload,
): Promise<LanePayload> {
  const agent = requireAgent(ctx);
  const action = COMPUTER_SIGN_IN_ACTIONS.find((candidate) => candidate === body.action);
  if (!action || action === "status" || action === "signout") {
    throw new LaneError("action must be start, input or cancel", 400);
  }
  const text = typeof body.text === "string" ? body.text : undefined;
  if (action === "input" && (!text?.trim() || text.length > 2_000 || /[\r\n]/.test(text.trim()))) {
    throw new LaneError("That is not a code.", 400);
  }
  const result = await computerSignIn(ctx.tenantId, {
    kind,
    agentSlug: agent.slug,
    action,
    ...(action === "input" ? { text } : {}),
  });
  if (!result.ok) throw new LaneError(result.error, result.status);
  return stampScope(signInLanePayload(result), ctx);
}

async function computerSignInStatus(ctx: LaneContext, kind: ComputerSignInKind): Promise<LanePayload> {
  const result = await computerSignIn(ctx.tenantId, {
    kind,
    agentSlug: requireAgent(ctx).slug,
    action: "status",
  });
  return stampScope(signInLanePayload(result), ctx);
}

async function computerSignOut(ctx: LaneContext, kind: ComputerSignInKind): Promise<LanePayload> {
  const result = await computerSignIn(ctx.tenantId, {
    kind,
    agentSlug: requireAgent(ctx).slug,
    action: "signout",
  });
  if (!result.ok) throw new LaneError(result.error, result.status);
  if ("view" in result && result.view.signedIn === true) throw new LaneError(SIGN_OUT_DID_NOT_HAPPEN, 502);
  return { ok: true };
}

// --- Claude Code -------------------------------------------------------------
// In the cloud: credential paste (the official `claude setup-token` output,
// stored encrypted per agent). In the Mac app: Claude Code's own sign-in, made
// on the Mac's agent computer and kept only there. Beside it, where the agent
// computer's Anthropic API key stands for this agent, for the API key switch
// in the model picker (claude-code-api-key.ts): it changes no status.

const claudeCodeHandler: ConnectionLaneHandler = {
  allowMemberFallback: false,
  async status(ctx) {
    const agent = requireAgent(ctx);
    const plan = signsInOnComputer()
      ? await computerSignInStatus(ctx, "claude-code")
      : stampScope(
          { ...((await getClaudeCodeStatus(ctx.tenantId, agent.id)) as unknown as LanePayload), mode: "token" },
          ctx,
        );
    return withClaudeCodeApiKey(plan, await readClaudeCodeApiKey(ctx.tenantId, agent.slug));
  },
  async connect(ctx, body) {
    const agent = requireAgent(ctx);
    if (signsInOnComputer()) return computerSignInStep(ctx, "claude-code", body);
    const token = typeof body.token === "string" && body.token.trim() ? body.token.trim() : null;
    if (!token) throw new LaneError("token is required", 400);
    const result = await connectClaudeCode({
      tenantId: ctx.tenantId,
      agentId: agent.id,
      connectedBy: ctx.userId,
      token,
    });
    if (!result.ok) throw new LaneError(result.error, result.status);
    const status = await getClaudeCodeStatus(ctx.tenantId, agent.id);
    return stampScope({ ...(status as unknown as LanePayload), mode: "token" }, ctx);
  },
  async disconnect(ctx) {
    if (signsInOnComputer()) {
      const signedOut = await computerSignOut(ctx, "claude-code");
      // A token pasted in an earlier version of the Mac app: the sign-out
      // removed its copy there, and this removes the stored one.
      await disconnectClaudeCode(ctx.tenantId, requireAgent(ctx).id);
      return signedOut;
    }
    await disconnectClaudeCode(ctx.tenantId, requireAgent(ctx).id);
    return { ok: true };
  },
};

// --- GitHub ------------------------------------------------------------------

const githubOauthHandler = oauthLaneHandler({
  getStatus: getGithubStatus,
  startConnect: startGithubConnect,
  disconnect: disconnectGithub,
  // A template can start the card on read-only (review/triage duties) or on
  // read & write in the repositories picked on GitHub (Lea); everything else
  // defaults to the full `repo` preset. The person picks the final preset on
  // the card — `read` and `write` are served by separate GitHub Apps, so the
  // choice is a real permission boundary, not a hint. A template preset whose
  // app isn't registered counts as none, so a connect that sends no choice
  // gets the full `repo` preset instead of a "not configured" error.
  resolveScopeSet: (agent) => {
    const scope = resolveTemplateLaneScope(agent.slug, agent.template_id, "github");
    return isGithubScopeSet(scope) && availableGithubScopeSets().includes(scope) ? scope : null;
  },
  chooseableScopeSets: GITHUB_SCOPE_SETS,
});

/**
 * GitHub. In the cloud: our GitHub apps, the connection stored per agent. In
 * the Mac app there is no GitHub app of ours to send the person through, so an
 * agent signs in with GitHub's own device code, on the agent computer
 * (`computer-sign-in.ts`); nothing is stored here.
 */
const githubHandler: ConnectionLaneHandler = {
  allowMemberFallback: true,
  async status(ctx) {
    if (isLocalEdition() && ctx.agent) return computerSignInStatus(ctx, "github");
    return githubOauthHandler.status(ctx);
  },
  async connect(ctx, body) {
    if (isLocalEdition() && ctx.agent) return computerSignInStep(ctx, "github", body);
    return githubOauthHandler.connect(ctx, body);
  },
  async disconnect(ctx) {
    if (isLocalEdition() && ctx.agent) return computerSignOut(ctx, "github");
    return githubOauthHandler.disconnect(ctx);
  },
};

// --- Exa (credential paste: the agent's own web-research key) ----------------

const exaHandler: ConnectionLaneHandler = {
  allowMemberFallback: false,
  async status(ctx) {
    const agent = requireAgent(ctx);
    const status = await getExaKeyStatus(ctx.tenantId, agent.slug);
    return stampScope(status as unknown as LanePayload, ctx);
  },
  async connect(ctx, body) {
    const agent = requireAgent(ctx);
    const apiKey =
      typeof body.apiKey === "string" && body.apiKey.trim() ? body.apiKey : null;
    if (!apiKey) throw new LaneError("apiKey is required", 400);
    const result = await connectExaKey({
      tenantId: ctx.tenantId,
      agentSlug: agent.slug,
      apiKey,
      connectedBy: ctx.userId,
    });
    if (!result.ok) throw new LaneError(result.error, result.status);
    const status = await getExaKeyStatus(ctx.tenantId, agent.slug);
    return stampScope(status as unknown as LanePayload, ctx);
  },
  async disconnect(ctx) {
    const agent = requireAgent(ctx);
    await disconnectExaKey(ctx.tenantId, agent.slug);
    return { ok: true };
  },
};

// --- X (credential paste: the agent's own developer app, four keys) ----------

const xHandler: ConnectionLaneHandler = {
  allowMemberFallback: false,
  async status(ctx) {
    const agent = requireAgent(ctx);
    const status = await getXAuthStatus(ctx.tenantId, agent.slug);
    return stampScope(status as unknown as LanePayload, ctx);
  },
  async connect(ctx, body) {
    const agent = requireAgent(ctx);
    const result = await connectXAuth({
      tenantId: ctx.tenantId,
      agentSlug: agent.slug,
      apiKey: body.apiKey,
      apiSecret: body.apiSecret,
      accessToken: body.accessToken,
      accessTokenSecret: body.accessTokenSecret,
      connectedBy: ctx.userId,
    });
    if (!result.ok) throw new LaneError(result.error, result.status);
    const status = await getXAuthStatus(ctx.tenantId, agent.slug);
    return stampScope(status as unknown as LanePayload, ctx);
  },
  async disconnect(ctx) {
    const agent = requireAgent(ctx);
    await disconnectXAuth(ctx.tenantId, agent.slug);
    return { ok: true };
  },
};

// --- Facebook (credential paste: the Page the agent posts on) ----------------

/**
 * The customer's own Meta app: App ID, App Secret and a Graph API Explorer
 * token, swapped on connect for a Page token that doesn't expire. A token that
 * manages several Pages comes back with `pages` (status still disconnected)
 * and the card connects again with the chosen `pageId`.
 */
const facebookHandler: ConnectionLaneHandler = {
  allowMemberFallback: false,
  async status(ctx) {
    const agent = requireAgent(ctx);
    const status = await getFacebookAuthStatus(ctx.tenantId, agent.slug);
    return stampScope(status as unknown as LanePayload, ctx);
  },
  async connect(ctx, body) {
    const agent = requireAgent(ctx);
    const result = await connectFacebookAuth({
      tenantId: ctx.tenantId,
      agentSlug: agent.slug,
      appId: body.appId,
      appSecret: body.appSecret,
      userToken: body.userToken,
      pageId: body.pageId,
      connectedBy: ctx.userId,
    });
    if (result.ok === false) throw new LaneError(result.error, result.status);
    const status = await getFacebookAuthStatus(ctx.tenantId, agent.slug);
    const payload = result.ok === "choose" ? { ...status, pages: result.pages } : status;
    return stampScope(payload as unknown as LanePayload, ctx);
  },
  async disconnect(ctx) {
    const agent = requireAgent(ctx);
    await disconnectFacebookAuth(ctx.tenantId, agent.slug);
    return { ok: true };
  },
};

// --- Instagram (credential paste: the account the agent posts as) -------------

/**
 * The customer's own Meta app on the Instagram Login route: one token from
 * the App Dashboard's Generate token, checked on connect and renewed by the
 * agent computer (src/lib/connections/instagram-auth.ts).
 */
const instagramHandler: ConnectionLaneHandler = {
  allowMemberFallback: false,
  async status(ctx) {
    const agent = requireAgent(ctx);
    const status = await getInstagramAuthStatus(ctx.tenantId, agent.slug);
    return stampScope(status as unknown as LanePayload, ctx);
  },
  async connect(ctx, body) {
    const agent = requireAgent(ctx);
    const result = await connectInstagramAuth({
      tenantId: ctx.tenantId,
      agentSlug: agent.slug,
      accessToken: body.accessToken,
      connectedBy: ctx.userId,
    });
    if (!result.ok) throw new LaneError(result.error, result.status);
    const status = await getInstagramAuthStatus(ctx.tenantId, agent.slug);
    return stampScope(status as unknown as LanePayload, ctx);
  },
  async disconnect(ctx) {
    const agent = requireAgent(ctx);
    await disconnectInstagramAuth(ctx.tenantId, agent.slug);
    return { ok: true };
  },
};

// --- Meta Ads (credential paste: the token Meta's own ads server takes) -------

/**
 * One access token from the customer's own Meta app. Connect tries it on
 * Meta's ads server before saving, so a refused token never reads as
 * connected (src/lib/connections/meta-ads-auth.ts).
 */
const metaAdsHandler: ConnectionLaneHandler = {
  allowMemberFallback: false,
  async status(ctx) {
    const agent = requireAgent(ctx);
    const status = await getMetaAdsAuthStatus(ctx.tenantId, agent.slug);
    return stampScope(status as unknown as LanePayload, ctx);
  },
  async connect(ctx, body) {
    const agent = requireAgent(ctx);
    const result = await connectMetaAdsAuth({
      tenantId: ctx.tenantId,
      agentSlug: agent.slug,
      token: body.token,
      connectedBy: ctx.userId,
    });
    if (!result.ok) throw new LaneError(result.error, result.status);
    const status = await getMetaAdsAuthStatus(ctx.tenantId, agent.slug);
    return stampScope(status as unknown as LanePayload, ctx);
  },
  async disconnect(ctx) {
    const agent = requireAgent(ctx);
    await disconnectMetaAdsAuth(ctx.tenantId, agent.slug);
    return { ok: true };
  },
};

// --- LINE (credential paste: the Official Account the agent runs) -------------

/**
 * The LINE lane IS the agent's LINE channel: its line_* tools act through the
 * channel's token, so connecting the account here also makes the agent
 * reachable on it. Same row and same register call as the Channels tab
 * (src/lib/channels/line-connect.ts), so either place shows the other's work.
 */
const lineHandler: ConnectionLaneHandler = {
  allowMemberFallback: false,
  async status(ctx) {
    const agent = requireAgent(ctx);
    const status = await getLineChannelStatus(ctx.tenantId, agent.slug);
    return stampScope(status as unknown as LanePayload, ctx);
  },
  async connect(ctx, body) {
    const agent = requireAgent(ctx);
    const result = await connectLineChannel({
      tenantId: ctx.tenantId,
      agentSlug: agent.slug,
      channelSecret: body.channelSecret,
      channelAccessToken: body.channelAccessToken,
      dmPolicy: body.dmPolicy,
      connectedByEmail: await viewerEmail(ctx.userId),
      connectedByUserId: ctx.userId,
    });
    if (!result.ok) throw new LaneError(result.error, result.status);
    const status = await getLineChannelStatus(ctx.tenantId, agent.slug);
    return stampScope(status as unknown as LanePayload, ctx);
  },
  async disconnect(ctx) {
    const agent = requireAgent(ctx);
    await disconnectLineChannel(ctx.tenantId, agent.slug);
    return { ok: true };
  },
};

// --- Salesforce (credential paste: the agent's own org auth URL) -------------

const salesforceHandler: ConnectionLaneHandler = {
  allowMemberFallback: false,
  async status(ctx) {
    const agent = requireAgent(ctx);
    const status = await getSalesforceAuthStatus(ctx.tenantId, agent.slug);
    return stampScope(status as unknown as LanePayload, ctx);
  },
  async connect(ctx, body) {
    const agent = requireAgent(ctx);
    const authUrl =
      typeof body.authUrl === "string" && body.authUrl.trim() ? body.authUrl : null;
    if (!authUrl) throw new LaneError("authUrl is required", 400);
    const result = await connectSalesforceAuth({
      tenantId: ctx.tenantId,
      agentSlug: agent.slug,
      authUrl,
      connectedBy: ctx.userId,
    });
    if (!result.ok) throw new LaneError(result.error, result.status);
    const status = await getSalesforceAuthStatus(ctx.tenantId, agent.slug);
    return stampScope(status as unknown as LanePayload, ctx);
  },
  async disconnect(ctx) {
    const agent = requireAgent(ctx);
    await disconnectSalesforceAuth(ctx.tenantId, agent.slug);
    return { ok: true };
  },
};

// --- AWS (credential paste: the agent's own IAM access key) ------------------

const awsHandler: ConnectionLaneHandler = {
  allowMemberFallback: false,
  async status(ctx) {
    const agent = requireAgent(ctx);
    const status = await getAwsAuthStatus(ctx.tenantId, agent.slug);
    return stampScope(status as unknown as LanePayload, ctx);
  },
  async connect(ctx, body) {
    const agent = requireAgent(ctx);
    const accessKeyId = typeof body.accessKeyId === "string" ? body.accessKeyId : "";
    const secretAccessKey = typeof body.secretAccessKey === "string" ? body.secretAccessKey : "";
    if (!accessKeyId.trim() || !secretAccessKey.trim()) {
      throw new LaneError("accessKeyId and secretAccessKey are required", 400);
    }
    const result = await connectAwsAuth({
      tenantId: ctx.tenantId,
      agentSlug: agent.slug,
      accessKeyId,
      secretAccessKey,
      region: typeof body.region === "string" ? body.region : null,
      connectedBy: ctx.userId,
    });
    if (!result.ok) throw new LaneError(result.error, result.status);
    const status = await getAwsAuthStatus(ctx.tenantId, agent.slug);
    return stampScope(status as unknown as LanePayload, ctx);
  },
  async disconnect(ctx) {
    const agent = requireAgent(ctx);
    await disconnectAwsAuth(ctx.tenantId, agent.slug);
    return { ok: true };
  },
};

// --- Supabase / Vercel / Cloudflare (credential paste: the agent's own CLI token)

function cliTokenHandler(lane: CliTokenLaneId): ConnectionLaneHandler {
  return {
    allowMemberFallback: false,
    async status(ctx) {
      const agent = requireAgent(ctx);
      const status = await getCliTokenStatus(ctx.tenantId, lane, agent.slug);
      return stampScope(status as unknown as LanePayload, ctx);
    },
    async connect(ctx, body) {
      const agent = requireAgent(ctx);
      const token = typeof body.token === "string" && body.token.trim() ? body.token : null;
      if (!token) throw new LaneError("token is required", 400);
      const result = await connectCliToken({
        tenantId: ctx.tenantId,
        lane,
        agentSlug: agent.slug,
        token,
        connectedBy: ctx.userId,
      });
      if (!result.ok) throw new LaneError(result.error, result.status);
      const status = await getCliTokenStatus(ctx.tenantId, lane, agent.slug);
      return stampScope(status as unknown as LanePayload, ctx);
    },
    async disconnect(ctx) {
      const agent = requireAgent(ctx);
      await disconnectCliToken(ctx.tenantId, lane, agent.slug);
      return { ok: true };
    },
  };
}

// --- Browser sign-ins (credential paste, many per agent) ---------------------

/**
 * Unlike every other credential-paste lane this holds a LIST, so connect takes
 * an `action`: `save` writes one label, `remove` deletes one. DELETE has no
 * body in the route skeleton, so it can only mean "remove them all" — which is
 * what disconnecting the lane should do anyway.
 */
const browserCredentialHandler: ConnectionLaneHandler = {
  allowMemberFallback: false,
  async status(ctx) {
    const agent = requireAgent(ctx);
    const status = await getBrowserCredentialStatus(ctx.tenantId, agent.slug);
    if (!ctx.canManage) {
      // Sign-ins are private even in metadata (username/site/hint reveal
      // which accounts the owner handed over) — a non-owner of any role gets
      // the shape without the rows. The count alone keeps the card's status
      // line honest.
      return stampScope(
        {
          status: status.status,
          credentials: [],
          count: status.credentials.length,
          error: null,
          restricted: true,
        },
        ctx,
      );
    }
    return stampScope(status as unknown as LanePayload, ctx);
  },
  async connect(ctx, body) {
    const agent = requireAgent(ctx);
    const action = body.action === "remove" ? "remove" : "save";
    const label = typeof body.label === "string" ? body.label : "";
    if (!label.trim()) throw new LaneError("label is required", 400);

    if (action === "remove") {
      await deleteBrowserCredential({ tenantId: ctx.tenantId, agentSlug: agent.slug, label });
    } else {
      const value = typeof body.value === "string" ? body.value : "";
      const result = await saveBrowserCredential({
        tenantId: ctx.tenantId,
        agentSlug: agent.slug,
        label,
        value,
        username: typeof body.username === "string" ? body.username : undefined,
        site: typeof body.site === "string" ? body.site : undefined,
        connectedBy: ctx.userId,
      });
      if (!result.ok) throw new LaneError(result.error, result.status);
    }
    const status = await getBrowserCredentialStatus(ctx.tenantId, agent.slug);
    return stampScope(status as unknown as LanePayload, ctx);
  },
  async disconnect(ctx) {
    const agent = requireAgent(ctx);
    const current = await getBrowserCredentialStatus(ctx.tenantId, agent.slug);
    for (const credential of current.credentials) {
      await deleteBrowserCredential({
        tenantId: ctx.tenantId,
        agentSlug: agent.slug,
        label: credential.label,
      });
    }
    return { ok: true };
  },
};

// --- Lark (device-QR wizard on the runtime's lark-cli state machine) ---------

const larkHandler: ConnectionLaneHandler = {
  allowMemberFallback: false,
  async status(ctx) {
    const agent = requireAgent(ctx);
    const status = await tenantRuntimeApi<Record<string, unknown>>(
      ctx.tenantId,
      `/admin/lark/auth?agent=${encodeURIComponent(agent.slug)}`,
    );
    return stampScope(status, ctx);
  },
  async connect(ctx, body) {
    const agent = requireAgent(ctx);
    const action =
      body.action === "confirm" ? "confirm" : body.action === "start" ? "start" : null;
    if (!action) throw new LaneError('action must be "start" or "confirm"', 400);
    const strings = (value: unknown): string[] | undefined =>
      Array.isArray(value)
        ? value.filter((item): item is string => typeof item === "string")
        : undefined;
    if (action === "start") {
      return await tenantRuntimeApi<Record<string, unknown>>(
        ctx.tenantId,
        "/admin/lark/auth/start",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            agentSlug: agent.slug,
            brand: typeof body.brand === "string" ? body.brand : undefined,
            domains: strings(body.domains),
            scopes: strings(body.scopes),
          }),
        },
      );
    }
    const stage = typeof body.stage === "string" ? body.stage : null;
    if (!stage) throw new LaneError("stage is required for confirm", 400);
    return await tenantRuntimeApi<Record<string, unknown>>(
      ctx.tenantId,
      "/admin/lark/auth/confirm",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ agentSlug: agent.slug, stage }),
      },
    );
  },
  async disconnect(ctx) {
    const agent = requireAgent(ctx);
    // The slug is interpolated into a shell script below — reject anything
    // outside the slug alphabet outright (defense in depth on top of the DB
    // resolution the skeleton already did).
    if (!/^[a-z0-9][a-z0-9_-]*$/i.test(agent.slug)) {
      throw new LaneError("invalid agent slug", 400);
    }
    // Disconnect undoes the topmost connected layer. With a user signed in
    // (stage "ready") it signs the user out and KEEPS the app config —
    // reconnecting should reuse the existing Lark app, not mint another one
    // in the tenant's org. With only the app bound it unbinds the app —
    // removes the agent's lark-cli config home — so the card returns to
    // "not connected" (the app itself keeps existing in the Lark org and is
    // offered for reuse on the next connect scan). The sign-ins themselves are
    // in the agent's own keyring (runtime 0.178.0+, lark-store.ts); an older
    // agent computer has no such link, and lark-cli uses its shared default.
    // Since 0.263.0 the agent computer also keeps a copy of a signed-in
    // keyring so it can undo a deletion lark-cli makes over a 429
    // (lark-signin-guard.ts). Signing out removes that copy here, right away;
    // the agent computer's hourly sweep would only get to it later.
    const status = await tenantRuntimeApi<{ stage?: string }>(
      ctx.tenantId,
      `/admin/lark/auth?agent=${encodeURIComponent(agent.slug)}`,
    );
    const unbind = status.stage !== "ready";
    const script = `set -u
ROOT="\${MASTRA_ROOT:-/home/mastra}"
CFG="$ROOT/agents/${agent.slug}/.config/lark"
export LARKSUITE_CLI_CONFIG_DIR="$CFG"
export LARK_CONFIG_HOME="$CFG"
DATA="$ROOT/.lark-data/by-agent/${agent.slug}"
if [ -e "$DATA" ]; then export LARKSUITE_CLI_DATA_DIR="$DATA"; fi
BIN="$ROOT/bin/lark-cli"
if [ -x "$BIN" ]; then "$BIN" auth logout >/dev/null 2>&1 || true; fi
STORE="$(basename "$(readlink "$DATA" 2>/dev/null)" 2>/dev/null || true)"
case "$STORE" in ""|.|..|*/*) ;; *) rm -rf "$ROOT/.lark-data/signin-backup/$STORE" 2>/dev/null || true ;; esac
${unbind ? `rm -rf "$CFG" 2>/dev/null || true` : `rm -f "$CFG/run/"lark-* 2>/dev/null || true`}
rm -f "$ROOT/agents/${agent.slug}/run/"lark-* 2>/dev/null || true
echo LARK_DISCONNECT_OK`;
    const result = await runtimeExec(ctx.tenantId, script, { timeoutSeconds: 60 });
    if (!result.stdout.includes("LARK_DISCONNECT_OK")) {
      throw new LaneError(result.stderr || result.stdout || "disconnect failed", 502);
    }
    return { ok: true };
  },
};

// --- Slack (the agent signed in to a person's own Slack) ----------------------

/** Runtime images older than this have no Slack access routes. */
const SLACK_ACCESS_MIN_RUNTIME = "0.181.0";
const SLACK_ACCESS_UPDATE_MESSAGE = `Connecting Slack needs agent computer version ${SLACK_ACCESS_MIN_RUNTIME} or newer. Update it under Settings → Overview, then try again.`;

function runtimeErrorMessage(err: RuntimeHttpError): string {
  try {
    const parsed = JSON.parse(err.bodyText) as { error?: unknown };
    if (typeof parsed.error === "string" && parsed.error.trim()) return parsed.error;
  } catch {
    // not JSON
  }
  return err.bodyText.slice(0, 300) || err.message;
}

/**
 * The `slack` lane: the agent's ACCESS app on the runtime
 * (apps/mastra-runtime/src/slack-access.ts) — a second, user-scoped Slack app
 * the agent works through as the person who connects it. Not the Slack channel
 * (the agent's bot), which the Channels tab manages.
 *
 * The app is minted with the same Slack App-Configuration token the channel
 * uses, saved through the existing channel routes
 * (`/api/agents/{slug}/channels/slack-config`, or the agent computer default).
 * When none is available, connect answers `needsSetup` instead of failing, and
 * the card opens the token form.
 *
 * The connecting user is recorded with the token: it reads THEIR private
 * messages, so the slack_* tools work only on that person's turns (their
 * chats, their HQ mentions, their own agent's scheduled work) — never for a
 * teammate on a shared agent or a stranger messaging its bot.
 */
const slackHandler: ConnectionLaneHandler = {
  allowMemberFallback: false,
  async status(ctx) {
    const agent = requireAgent(ctx);
    try {
      const status = await tenantRuntimeApi<Record<string, unknown>>(
        ctx.tenantId,
        `/admin/connections/slack/status?agentSlug=${encodeURIComponent(agent.slug)}`,
      );
      return stampScope(status, ctx);
    } catch (err) {
      if (err instanceof RuntimeHttpError && err.status === 404) {
        return stampScope(
          { status: "disconnected", unsupported: true, error: SLACK_ACCESS_UPDATE_MESSAGE },
          ctx,
        );
      }
      throw err;
    }
  },
  async connect(ctx, body) {
    const agent = requireAgent(ctx);
    const returnUrl =
      typeof body.returnUrl === "string" && /^https?:\/\//.test(body.returnUrl)
        ? body.returnUrl
        : null;
    try {
      return await tenantRuntimeApi<Record<string, unknown>>(
        ctx.tenantId,
        "/admin/connections/slack/register",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          // The person connecting: the token reads their DMs, so the runtime
          // lets the slack_* tools act only on turns that are theirs.
          body: JSON.stringify({ agentSlug: agent.slug, returnUrl, connectedBy: ctx.userId }),
        },
      );
    } catch (err) {
      if (!(err instanceof RuntimeHttpError)) throw err;
      if (err.status === 404) throw new LaneError(SLACK_ACCESS_UPDATE_MESSAGE, 409);
      if (err.status === 409 && err.bodyText.includes("slack_not_configured")) {
        return { needsSetup: true, error: runtimeErrorMessage(err) };
      }
      throw new LaneError(runtimeErrorMessage(err), err.status >= 500 ? 502 : err.status);
    }
  },
  async disconnect(ctx) {
    const agent = requireAgent(ctx);
    try {
      return await tenantRuntimeApi<Record<string, unknown>>(
        ctx.tenantId,
        "/admin/connections/slack/disconnect",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ agentSlug: agent.slug }),
        },
      );
    } catch (err) {
      if (err instanceof RuntimeHttpError) {
        throw new LaneError(runtimeErrorMessage(err), err.status >= 500 ? 502 : err.status);
      }
      throw err;
    }
  },
};

// --- Money Forward クラウド経費 (paste the app's keys, then sign in; per agent) ---

/**
 * The `mf-expense` lane: the customer's own Cloud Expense app (Client ID +
 * Secret pasted on the card) plus the sign-in of the person whose expenses the
 * agent handles. Connect saves the keys when given and returns the consent URL
 * for the popup; with no keys in the body it reuses the saved ones (Sign in
 * again). Always an agent — there is no member-row mode.
 */
const mfExpenseHandler: ConnectionLaneHandler = {
  allowMemberFallback: false,
  async status(ctx) {
    const agent = requireAgent(ctx);
    return stampScope({ ...(await getMfExpenseStatus(ctx.tenantId, agent.id)) }, ctx);
  },
  async connect(ctx, body) {
    const agent = requireAgent(ctx);
    const result = await startMfExpenseConnect({
      tenantId: ctx.tenantId,
      agentId: agent.id,
      connectedBy: ctx.userId,
      clientId: typeof body.clientId === "string" ? body.clientId : null,
      clientSecret: typeof body.clientSecret === "string" ? body.clientSecret : null,
    });
    if (!result.ok) throw new LaneError(result.error, result.status);
    return { authUrl: result.authUrl };
  },
  async disconnect(ctx) {
    const agent = requireAgent(ctx);
    await disconnectMfExpense(ctx.tenantId, agent.id);
    return { ok: true };
  },
};

// --- Google Workspace (oauth popup; an agent computer may bring its own Google app) ---

const gwsOauthHandler = oauthLaneHandler<GwsScopeSet>({
  getStatus: getGwsStatus,
  // Gina's `calendar-docs` consent goes through her own Google app, which a
  // deployment may not have yet; refuse before Google does, in words the
  // connect card can show. An agent computer with its own Google app (always
  // the Mac app) signs every preset in through it, so it has nothing of ours
  // to miss.
  startConnect: async (input) => {
    const app = gwsOauthAppForScope(input.scopeSet ?? "workspace");
    if (
      app === "calendar-docs" &&
      !gwsOauthConfigured(app) &&
      !(await usesOwnGoogleApp(input.tenantId))
    ) {
      throw new LaneError(
        "Google Calendar & Docs isn't set up on this Agent OS deployment yet. Ask the Agent OS team to finish the Google app setup.",
        412,
      );
    }
    return startGwsConnect(input);
  },
  disconnect: disconnectGws,
  // Template-seeded specialists narrow the consent (Google Calendar & Docs
  // Gina asks only for the verified `calendar-docs` set, through her own
  // Google app; a spreadsheet-only agent for `sheets`); custom agents get
  // the full workspace scope (the resolver's lane default).
  resolveScopeSet: (agent) => {
    const scope = resolveTemplateLaneScope(agent.slug, agent.template_id, "gws");
    return isGwsScopeSet(scope) && scope !== "workspace" ? scope : null;
  },
});

/** Saved Google apps are shared configuration managed by owners and admins. */
function canChangeGoogleApp(ctx: LaneContext): boolean {
  return ctx.role === "owner" || ctx.role === "admin";
}

async function googleAppChoices(tenantId: string, issuedBy: unknown) {
  const records = await ownGoogleAppRecords(tenantId);
  const apps = records.map(({ clientId, name }) => ({ clientId, name }));
  const connectedClientId = typeof issuedBy === "string" ? issuedBy : null;
  const current = apps.find((app) => app.clientId === connectedClientId);
  return { apps, connectedClientId, clientId: (current ?? apps[0])?.clientId ?? null };
}

/**
 * What the card shows about the agent computer's own Google app: its client,
 * the APIs its project still lacks, and in the cloud, where it is optional,
 * whether the viewer may set one up and the return address it must list.
 */
async function googleOwnAppView(ctx: LaneContext, issuedByClient: unknown): Promise<GoogleOwnAppView> {
  const choices = await googleAppChoices(ctx.tenantId, issuedByClient);
  const optional = ownGoogleAppIsOptional();
  let off: string[] = [];
  if (choices.clientId) {
    try {
      off = await gwsApisTurnedOff(ctx.tenantId, {
        ...(ctx.agent ? { agentId: ctx.agent.id } : {}),
        ownerUserId: ctx.userId,
      });
    } catch {
      // The check is a courtesy; a status read must not fail on it.
    }
  }
  const apisOff = GOOGLE_WORKSPACE_APIS.filter((api) => off.includes(api.service)).map(
    ({ service, name }) => ({ service, name }),
  );
  return {
    ...choices,
    apisOff,
    enableUrl: apisOff.length
      ? enableGoogleApisUrl(apisOff.map((api) => api.service), googleProjectNumber(choices.connectedClientId))
      : null,
    optional,
    canChange: canChangeGoogleApp(ctx),
    callbackUrl: optional ? gwsOauthRedirectUri() : null,
  };
}

/**
 * The `gws` lane. In the cloud it is the plain OAuth lane above, through our
 * two Google apps, one click, unless an owner or admin gives the agent
 * computer its own Google app (Client ID and secret pasted on any agent's
 * Google card, as on the `mf-expense` lane): every new Google connection on
 * that agent computer then signs in through it, with its own project's quota.
 * The Mac app carries no Google app of ours, so there the person's own is the
 * only way in (docs/integrations/google-own-app.md; 2026-11-24 and
 * 2026-11-25).
 *
 * The connect body may carry `clientId` + `clientSecret`, and a name for the
 * saved project in `googleAppName`: save that app, then sign in through it,
 * the card's first-time setup. Replacing or removing a saved app is
 * Settings → Keychain's (`/api/admin/tenants/:id/google-app`).
 */
const gwsHandler: ConnectionLaneHandler = {
  ...gwsOauthHandler,
  async status(ctx) {
    const payload = await gwsOauthHandler.status(ctx);
    return { ...payload, googleApp: await googleOwnAppView(ctx, payload.connectedGoogleAppId) };
  },
  async connect(ctx, body) {
    const selected = await googleConnectBody(ctx, body, gwsOauthHandler);
    if (!selected.googleAppId && !ownGoogleAppIsOptional()) {
      throw new LaneError(
        "Add your own Google Cloud project first: its Client ID and secret go on this agent's Google card.",
        412,
      );
    }
    return gwsOauthHandler.connect(ctx, selected);
  },
};

/** Keep existing callers on their issuer and validate an explicit selection against the tenant's saved apps. */
async function googleConnectBody(ctx: LaneContext, body: LanePayload, lane: ConnectionLaneHandler) {
  const clientId = typeof body.clientId === "string" ? body.clientId.trim() : "";
  const clientSecret = typeof body.clientSecret === "string" ? body.clientSecret.trim() : "";
  if (clientId || clientSecret) {
    if (!canChangeGoogleApp(ctx)) throw new LaneError("Only an agent computer owner or admin can add a Google Cloud project.", 403);
    const saved = await saveAgentComputerGoogleApp({
      tenantId: ctx.tenantId, userId: ctx.userId, clientId, clientSecret, mode: "add",
      // The name typed on the card's setup form (optional).
      name: typeof body.googleAppName === "string" ? body.googleAppName : undefined,
    });
    if (!saved.ok) throw new LaneError(saved.error, saved.status);
    return { ...body, googleAppId: saved.clientId };
  }
  if (body.googleAppId !== undefined) {
    if (typeof body.googleAppId !== "string" || !body.googleAppId || !(await ownGoogleApp(ctx.tenantId, body.googleAppId))) {
      throw new LaneError("This Google Cloud project is no longer saved. Choose another project.", 409);
    }
    return body;
  }
  const current = await lane.status(ctx);
  const choices = await googleAppChoices(ctx.tenantId, current.connectedGoogleAppId);
  return { ...body, googleAppId: choices.clientId ?? undefined };
}

// --- Google Ads (oauth popup, only through the agent computer's own Google app) ---

const googleAdsOauthHandler = oauthLaneHandler({
  getStatus: getGoogleAdsStatus,
  // One scope (`adwords`), no presets. With no Google app saved, refuse before
  // Google does, in words the connect card can show (it shows the guide).
  startConnect: async (input) => {
    if (!(await googleAdsOauthConfigured(input.tenantId))) {
      throw new LaneError(GOOGLE_ADS_NEEDS_OWN_APP, 412);
    }
    return startGoogleAdsConnect(input);
  },
  disconnect: disconnectGoogleAds,
});

/**
 * What the Google Ads card shows about the agent computer's own Google app:
 * the same app Google Workspace uses, never optional here (there is no app of
 * ours for Google Ads), and whether the connected account's project still has
 * the Google Ads API turned off.
 */
async function googleAdsOwnAppView(ctx: LaneContext, issuedByClient: unknown): Promise<GoogleOwnAppView> {
  const choices = await googleAppChoices(ctx.tenantId, issuedByClient);
  let off = false;
  let issuedBy: string | null = null;
  try {
    const found = await googleAdsApiTurnedOff(ctx.tenantId, {
      ...(ctx.agent ? { agentId: ctx.agent.id } : {}),
      ownerUserId: ctx.userId,
    });
    off = found.off;
    issuedBy = found.clientId;
  } catch {
    // The check is a courtesy; a status read must not fail on it.
  }
  const apisOff = off ? [{ service: GOOGLE_ADS_API.service, name: GOOGLE_ADS_API.name }] : [];
  return {
    ...choices,
    apisOff,
    enableUrl: off
      ? enableGoogleApisUrl([GOOGLE_ADS_API.service], googleProjectNumber(issuedBy ?? choices.connectedClientId))
      : null,
    optional: false,
    canChange: canChangeGoogleApp(ctx),
    callbackUrl: ownGoogleAppIsOptional() ? gwsOauthRedirectUri() : null,
    purpose: "ads",
    laneApis: googleLaneApis([GOOGLE_ADS_API], choices.clientId),
  };
}

/**
 * The `google-ads` lane: signs in only through the agent computer's own Google
 * app, like X's agents bring their own X app (docs/integrations/google-ads.md;
 * 2026-11-25). The card's first-time setup saves the app, the same one
 * Google Workspace uses, then signs in through it.
 */
const googleAdsHandler: ConnectionLaneHandler = {
  ...googleAdsOauthHandler,
  async status(ctx) {
    const payload = await googleAdsOauthHandler.status(ctx);
    return { ...payload, googleApp: await googleAdsOwnAppView(ctx, payload.connectedGoogleAppId) };
  },
  async connect(ctx, body) {
    const selected = await googleConnectBody(ctx, body, googleAdsOauthHandler);
    return googleAdsOauthHandler.connect(ctx, selected);
  },
};

// --- Google Analytics & Search Console (oauth popup, only through the agent computer's own Google app) ---

const googleAnalyticsOauthHandler = oauthLaneHandler({
  getStatus: getGoogleAnalyticsStatus,
  // One read-only consent for both products, no presets. With no Google app
  // saved, refuse before Google does, in words the card can show (it shows
  // the guide).
  startConnect: async (input) => {
    if (!(await googleAnalyticsOauthConfigured(input.tenantId))) {
      throw new LaneError(GOOGLE_ANALYTICS_NEEDS_OWN_APP, 412);
    }
    return startGoogleAnalyticsConnect(input);
  },
  disconnect: disconnectGoogleAnalytics,
});

/**
 * What the Google Analytics card shows about the agent computer's own Google
 * app: the same app the other Google lanes use, never optional here, and which
 * of the three APIs the connected account's project still has turned off.
 */
async function googleAnalyticsOwnAppView(ctx: LaneContext, issuedByClient: unknown): Promise<GoogleOwnAppView> {
  const choices = await googleAppChoices(ctx.tenantId, issuedByClient);
  let off: string[] = [];
  let issuedBy: string | null = null;
  if (ctx.agent) {
    try {
      const found = await googleAnalyticsApisTurnedOff(ctx.tenantId, ctx.agent.id);
      off = found.off;
      issuedBy = found.clientId;
    } catch {
      // The check is a courtesy; a status read must not fail on it.
    }
  }
  const apisOff = GOOGLE_ANALYTICS_APIS.filter((api) => off.includes(api.service)).map(({ service, name }) => ({
    service,
    name,
  }));
  return {
    ...choices,
    apisOff,
    enableUrl: apisOff.length
      ? enableGoogleApisUrl(
          apisOff.map((api) => api.service),
          googleProjectNumber(issuedBy ?? choices.connectedClientId),
        )
      : null,
    optional: false,
    canChange: canChangeGoogleApp(ctx),
    callbackUrl: ownGoogleAppIsOptional() ? gwsOauthRedirectUri() : null,
    purpose: "analytics",
    laneApis: googleLaneApis(GOOGLE_ANALYTICS_APIS, choices.clientId),
  };
}

/**
 * The `google-analytics` lane: read-only Google Analytics and Search Console,
 * signing in only through the agent computer's own Google app, like Google
 * Ads (docs/integrations/google-analytics.md; 2026-12-04). The card's
 * first-time setup saves the app, the same one the other Google lanes use,
 * then signs in through it. A connection belongs to the agent: no member row.
 */
const googleAnalyticsHandler: ConnectionLaneHandler = {
  ...googleAnalyticsOauthHandler,
  allowMemberFallback: false,
  async status(ctx) {
    const payload = await googleAnalyticsOauthHandler.status(ctx);
    return { ...payload, googleApp: await googleAnalyticsOwnAppView(ctx, payload.connectedGoogleAppId) };
  },
  async connect(ctx, body) {
    requireAgent(ctx);
    const selected = await googleConnectBody(ctx, body, googleAnalyticsOauthHandler);
    return googleAnalyticsOauthHandler.connect(ctx, selected);
  },
};

// --- Registry -----------------------------------------------------------------

const CONNECTION_LANE_HANDLERS: Record<ConnectionLaneId, ConnectionLaneHandler> = {
  gbp: oauthLaneHandler({
    getStatus: getGbpStatus,
    startConnect: startGbpConnect,
    disconnect: disconnectGbp,
  }),
  freee: oauthLaneHandler({
    getStatus: getFreeeStatus,
    startConnect: startFreeeConnect,
    disconnect: disconnectFreee,
  }),
  gws: gwsHandler,
  github: githubHandler,
  "google-ads": googleAdsHandler,
  "google-analytics": googleAnalyticsHandler,
  "funfo-pos": funfoPosHandler,
  lark: larkHandler,
  "claude-code": claudeCodeHandler,
  exa: exaHandler,
  salesforce: salesforceHandler,
  aws: awsHandler,
  supabase: cliTokenHandler("supabase"),
  vercel: cliTokenHandler("vercel"),
  cloudflare: cliTokenHandler("cloudflare"),
  "browser-credential": browserCredentialHandler,
  slack: slackHandler,
  x: xHandler,
  facebook: facebookHandler,
  instagram: instagramHandler,
  "meta-ads": metaAdsHandler,
  linkedin: linkedinHandler,
  youtube: youtubeHandler,
  tiktok: tiktokHandler,
  "mf-expense": mfExpenseHandler,
  line: lineHandler,
};

/**
 * A lane's own status / connect / disconnect, for a caller that has decided by
 * itself who is asking and may manage the agent: the client API's connect
 * page, where the person is nobody's member (src/lib/client-api/cards.ts).
 * Everything the route skeleton below checks is that caller's to check.
 */
export function connectionLaneHandler(laneId: string): ConnectionLaneHandler | null {
  const lane = connectionLaneById(laneId);
  return lane ? (CONNECTION_LANE_HANDLERS[lane.id] ?? null) : null;
}

// --- Route skeleton -------------------------------------------------------------

type RouteContext = { params: Promise<{ tenantId: string; lane?: string }> };
type RouteHandler = (req: Request, ctx: RouteContext) => Promise<Response>;

async function handleLaneRequest(
  verb: "GET" | "POST" | "DELETE",
  req: Request,
  routeCtx: RouteContext,
  fixedLaneId?: ConnectionLaneId,
): Promise<Response> {
  const { tenantId, lane: laneParam } = await routeCtx.params;
  const laneId = fixedLaneId ?? laneParam ?? "";
  const lane = connectionLaneById(laneId);
  const handler = lane ? CONNECTION_LANE_HANDLERS[lane.id] : null;
  if (!lane || !handler) return jsonError(`unknown connection lane '${laneId}'`, 404);

  const guard = await requireTenantMember(tenantId, "member");
  if (!guard.ok) return guard.response;

  const body =
    verb === "POST"
      ? ((await req.json().catch(() => null)) as LanePayload | null) ?? {}
      : {};
  const agentSlug =
    verb === "POST"
      ? typeof body.agentSlug === "string" && body.agentSlug.trim()
        ? body.agentSlug.trim()
        : null
      : new URL(req.url).searchParams.get("agent")?.trim() || null;

  if (!agentSlug && !handler.allowMemberFallback) {
    return jsonError(verb === "POST" ? "agentSlug is required" : "agent is required", 400);
  }
  // Embed visitors hold a real member row but are outsiders. They reach the
  // connections of the private copy they own, whose connect flow the embed
  // drives (docs/embed-team.md), and nothing else: not a shared agent's status
  // (account emails, the masked hint of its key), and not a connection that
  // names no agent.
  if (guard.isEmbedViewer && !agentSlug) return jsonError("forbidden", 403);

  try {
    let agent: ConnectionAgent | null = null;
    let canManage = true;
    let shared = false;
    if (agentSlug) {
      agent = await resolveConnectionAgent(tenantId, agentSlug);
      if (!agent) return jsonError("agent not found", 404);
      if (guard.isEmbedViewer && agent.owner_user_id !== guard.userId) {
        return jsonError("agent not found", 404);
      }
      // Website sign-ins are private to the agent's owner — metadata
      // included, agent computer role irrelevant (canAccessAgentSignIns).
      // Other lanes allow admins to manage shared agents, while a private
      // agent's connections are managed by its owner alone.
      canManage =
        lane.id === "browser-credential"
          ? canAccessAgentSignIns(agent, guard.userId)
          : canManageAgentConnection(guard.role, agent, guard.userId);
      // Seeing is wider than managing: a private agent's status also reaches
      // the people it is shared with. Everyone else gets a 404 — connection
      // metadata can identify personal accounts, even without tokens. The
      // browser-credential status handler redacts its own rows for non-owners.
      if (!canManage && !(await callerCanViewAgentConnections(tenantId, agent, guard.userId))) {
        return jsonError("agent not found", 404);
      }
      shared = agent.run_visibility === "public";
      if (verb !== "GET" && !canManage) {
        return jsonError(
          lane.id === "browser-credential"
            ? "sign-ins are private to the agent's owner — only they can manage them"
            : agent.run_visibility === "private"
              ? "only the agent's owner can manage this agent's connections"
              : "only an agent computer owner/admin (or the agent's owner) can manage this agent's connections",
          403,
        );
      }
    }
    const ctx: LaneContext = {
      tenantId,
      userId: guard.userId,
      role: guard.role,
      agent,
      canManage,
      shared,
    };
    // Google data must not reach an AI account that trains on it: an agent on
    // a personal ChatGPT plan connects Google only after the person confirms
    // model training is off (src/lib/connections/ai-training-confirm.ts).
    const trainingConfirm = needsAiTrainingConfirm(lane.id, agent?.model);
    if (verb === "POST" && trainingConfirm && !aiTrainingConfirmed(body)) {
      return jsonError(AI_TRAINING_CONFIRM_MISSING, 412);
    }
    const result =
      verb === "GET"
        ? await handler.status(ctx)
        : verb === "POST"
          ? await handler.connect(ctx, body)
          : await handler.disconnect(ctx);
    return NextResponse.json(
      verb === "GET" && trainingConfirm ? { ...result, aiTrainingConfirm: true } : result,
      { headers: NO_STORE_HEADERS },
    );
  } catch (err) {
    if (err instanceof LaneError) return jsonError(err.message, err.status);
    return jsonError(err instanceof Error ? err.message : String(err), 502);
  }
}

/**
 * Bound GET/POST/DELETE for a lane route file. Pass a lane id for the legacy
 * per-provider delegates; omit it for the generic
 * `/connections/[lane]` route (the id then comes from the path param).
 */
export function connectionLaneRoute(fixedLaneId?: ConnectionLaneId): {
  GET: RouteHandler;
  POST: RouteHandler;
  DELETE: RouteHandler;
} {
  return {
    GET: (req, ctx) => handleLaneRequest("GET", req, ctx, fixedLaneId),
    POST: (req, ctx) => handleLaneRequest("POST", req, ctx, fixedLaneId),
    DELETE: (req, ctx) => handleLaneRequest("DELETE", req, ctx, fixedLaneId),
  };
}
