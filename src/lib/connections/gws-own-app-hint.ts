/**
 * What a Google Workspace agent is told about the agent computer's own Google
 * Cloud project when its token request finds no connection
 * (`/api/runtime/gws/token`, read by the runtime's `gws_pull_token`), so the
 * agent knows whether there is a setup to walk the person through
 * (docs/integrations/google-own-app.md, "Guided setup in chat").
 *
 * Google Ads and Google Analytics sign in only through that project, so for
 * them "none saved" always means "set one up first" (`ownGoogleAppHint`).
 * Google Workspace differs in the cloud: it signs in through Agent OS's own
 * Google apps, one click, until an owner or admin saves a project. So with
 * none saved the answer there is "optional", and only the Mac app, which
 * carries no Google app of ours, answers "missing".
 *
 * Pure and client-safe: the route supplies what it read.
 */
import {
  GOOGLE_WORKSPACE_APIS,
  googleApisForScopes,
  type GoogleApi,
} from "@/lib/connections/google-own-app";
import { GWS_SCOPE_SETS, isGwsScopeSet } from "@/lib/connections/gws-scope";

/** The other Google lanes' answer (`OwnGoogleAppHint` in src/lib/serverless/google-own-app.ts). */
type SavedProjectHint =
  | { googleApp: "missing" | "multiple" }
  | { googleApp: "saved"; enableApisUrl: string };

export type GwsGoogleAppHint = SavedProjectHint | { googleApp: "optional" };

/**
 * `optional`: the cloud, where a sign-in works without a project of the agent
 * computer's own (`ownGoogleAppIsOptional`).
 */
export function gwsGoogleAppHint(hint: SavedProjectHint, optional: boolean): GwsGoogleAppHint {
  return hint.googleApp === "missing" && optional ? { googleApp: "optional" } : hint;
}

/**
 * The Google APIs an agent's Workspace consent needs turned on in the
 * project: all nine for Google Workspace Sam and custom agents, fewer for a
 * template with a narrower consent (`calendar-docs`, `sheets`). The same list
 * the card shows above its sign-in button while several projects are saved.
 */
export function gwsApisForScopeSet(scopeSet: unknown): GoogleApi[] {
  const apis = googleApisForScopes(GWS_SCOPE_SETS[isGwsScopeSet(scopeSet) ? scopeSet : "workspace"]);
  return apis.length ? apis : [...GOOGLE_WORKSPACE_APIS];
}
