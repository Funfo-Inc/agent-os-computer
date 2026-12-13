import { gwsOauthAppForScope, isGwsScopeSet } from "@/lib/connections/gws-scope";
import { connectionLaneById, connectionLanesForTools, type ConnectionLane } from "@/lib/connections/lanes";
import { isLocalEdition } from "@/lib/local-edition";

import { SPECIALIST_TEMPLATES } from "./templates";
import type { SpecialistTemplate } from "./types";

/**
 * Which specialists work in the Mac app (the local edition), and why the
 * others do not. The owner's rule (2026-11-24): the Mac app shows the ones
 * that work there.
 *
 * A specialist works on a Mac when it can be added and then signed in without
 * anything only the cloud has, and is not there only to fit an app of ours
 * (Gina, below). Two things only the cloud has:
 *
 * - **A sign-in app registered for Agent OS Cloud.** freee, LinkedIn, TikTok,
 *   YouTube and Google Business Profile hand an account over
 *   through an app registered with them, with its keys in the cloud's settings
 *   and its return address on the cloud's domain. The Mac app has neither (its
 *   web app is started with none of those keys:
 *   `local/mac/vm/Sources/agentos-vm/Stack.swift`). One-click sign-in through
 *   our apps is the cloud's (2026-11-24).
 * - **A public address.** LINE and a phone number call the agent computer,
 *   and Instagram downloads every photo and video it posts from a public link
 *   (it takes no upload: `apps/mastra-runtime/src/tools/instagram.ts`); a Mac
 *   behind a home router can be neither called nor fetched from.
 *
 * Everything else signs in with something the person brings (a pasted key or
 * token, their own app's keys, a QR scan, a remote MCP server's own sign-in;
 * Google Workspace and Google Ads through the person's own Google app,
 * `BRINGS_ITS_OWN_APP`)
 * or with a sign-in made on the agent computer itself (GitHub and Claude Code
 * in the Mac app: docs/coding-tool-sign-in.md).
 *
 * Checked on a Mac on 2026-11-24: every specialist that installs a tool can be
 * added (Claude Code, Lark, Salesforce, AWS, Supabase, Vercel, Google
 * Workspace, Codex); Sentry's and Money Forward's MCP servers hand out a
 * sign-in address. Not checked: finishing any sign-in with a real account.
 */
export type LocalEditionBlocker =
  /** Its account is handed over through a sign-in app registered for the cloud. */
  | "cloud-sign-in"
  /** Its service calls the agent computer or fetches files from it, which needs a public address. */
  | "public-address"
  /** It exists to fit an app of ours that Google verifies, and only the cloud signs in through that app. */
  | "made-for-our-app";

/**
 * Browser sign-ins (`oauth-popup` lanes) that the Mac app makes another way:
 * on the agent computer itself, with the tool's own sign-in.
 */
const SIGNS_IN_ON_THE_COMPUTER: ReadonlySet<string> = new Set(["github"]);

/**
 * Browser sign-ins the Mac app makes through an app the person registers
 * themselves, with no app of ours: Google Workspace, for Sam and any agent
 * with the Google tools, Google Ads (since 2026-11-25 it signs in only
 * through the agent computer's own Google app, in the cloud too) and Google
 * Analytics & Search Console (the same, since 2026-12-04). The person makes a
 * Google Cloud project and a "Desktop app" client once and pastes its keys on
 * the Google card (`src/lib/connections/google-own-app.ts`).
 */
const BRINGS_ITS_OWN_APP: ReadonlySet<string> = new Set(["gws", "google-ads", "google-analytics"]);

/** Whether the Mac app makes this lane's browser sign-in itself, with no app registered for the cloud. */
function signsInOnTheMac(lane: ConnectionLane): boolean {
  return SIGNS_IN_ON_THE_COMPUTER.has(lane.id) || BRINGS_ITS_OWN_APP.has(lane.id);
}

/**
 * Whether a specialist's Google consent is one cut to fit an app of ours:
 * Gina's `calendar-docs`, trimmed to what Google verifies so a personal
 * account signs in to the cloud with one click and no warning, where Sam's
 * unverified app needs an admin's trust. On a Mac the person's own Google app
 * serves a personal account and an organization's alike, and Sam does
 * everything that consent allows, so such a specialist is left out rather
 * than offered as a second, narrower Sam (2026-11-24). The sign-in
 * itself would work there.
 */
function isMadeForOurVerifiedApp(template: Pick<SpecialistTemplate, "lanes">): boolean {
  return (template.lanes ?? [])
    .filter((ref) => ref.lane === "gws")
    .flatMap((ref) => (ref.scope === undefined ? [] : Array.isArray(ref.scope) ? ref.scope : [ref.scope]))
    .filter(isGwsScopeSet)
    .some((scope) => gwsOauthAppForScope(scope) === "calendar-docs");
}

/** These account connections require a callback. The Slack account lane is separate from a Slack bot channel. */
const LANES_THAT_ARE_CALLED: ReadonlySet<string> = new Set(["line", "slack"]);

/**
 * Lanes whose service fetches what the agent sends from a public link instead
 * of taking an upload: Instagram, whose posts are made from a link to each
 * photo or video (docs/plans/social-media-talents.md, "Instagram: what's built").
 */
const LANES_THAT_FETCH_FROM_IT: ReadonlySet<string> = new Set(["instagram"]);

/** Specialists that are called with no lane of their own to say so: the phone. */
const TEMPLATES_THAT_ARE_CALLED: ReadonlySet<string> = new Set(["receptionist"]);

/** Every lane a specialist connects through: the ones its tools imply and the ones it declares. */
function lanesOf(template: Pick<SpecialistTemplate, "toolNames" | "lanes">): ConnectionLane[] {
  const lanes = new Map<string, ConnectionLane>();
  for (const lane of connectionLanesForTools(template.toolNames)) lanes.set(lane.id, lane);
  for (const ref of template.lanes ?? []) {
    const lane = connectionLaneById(ref.lane);
    if (lane) lanes.set(lane.id, lane);
  }
  return [...lanes.values()];
}

/** Why a specialist cannot work in the Mac app, or null when it can. */
export function specialistLocalBlocker(
  template: Pick<SpecialistTemplate, "slug" | "toolNames" | "lanes" | "connections">,
): LocalEditionBlocker | null {
  const lanes = lanesOf(template);
  if (
    TEMPLATES_THAT_ARE_CALLED.has(template.slug) ||
    lanes.some((lane) => LANES_THAT_ARE_CALLED.has(lane.id) || LANES_THAT_FETCH_FROM_IT.has(lane.id))
  ) {
    return "public-address";
  }
  if (lanes.some((lane) => lane.flow === "oauth-popup" && !signsInOnTheMac(lane))) {
    return "cloud-sign-in";
  }
  // freee's receipts sign in through the same registered app as its lane.
  if ((template.connections ?? []).some((connection) => connection.kind === "rest" && connection.provider === "freee")) {
    return "cloud-sign-in";
  }
  if (isMadeForOurVerifiedApp(template)) return "made-for-our-app";
  return null;
}

/** The specialists this edition offers: all of them in the cloud, the ones that work on a Mac in the Mac app. */
export function specialistsOfferedIn(
  edition: "cloud" | "local",
  templates: readonly SpecialistTemplate[] = SPECIALIST_TEMPLATES,
): SpecialistTemplate[] {
  return edition === "local" ? templates.filter((template) => specialistLocalBlocker(template) === null) : [...templates];
}

/**
 * Templates shown where a specialist is picked to be added: the Talent page
 * and its sidebar counts, the Mac app's welcome, and the list the Agent
 * Manager scouts from. A specialist a person already has is still theirs to
 * open and update whatever this says: lists of what is already added read the
 * whole catalog (`SPECIALIST_TEMPLATES` / `HUB_SPECIALIST_TEMPLATES`).
 */
export const OFFERED_SPECIALIST_TEMPLATES: SpecialistTemplate[] = specialistsOfferedIn(
  isLocalEdition() ? "local" : "cloud",
);

const OFFERED_SLUGS: ReadonlySet<string> = new Set(OFFERED_SPECIALIST_TEMPLATES.map((template) => template.slug));

/** Whether this edition offers the specialist with this template slug. */
export function isSpecialistOfferedHere(slug: string): boolean {
  return OFFERED_SLUGS.has(slug);
}
