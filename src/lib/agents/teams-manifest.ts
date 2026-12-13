// Teams app package (manifest zip) for a BYO-bot agent.
//
// The highest-friction step of the manual Teams connect path is authoring
// `manifest.json` + two exactly-sized icons by hand, so the connected panel
// offers the finished package as a download: manifest.json naming the app
// after the agent, the agent's avatar as the 192×192 color icon, and a
// generic 32×32 white outline icon. The operator uploads the zip in Teams
// ("Upload a custom app") or serves it to their org admin.
//
// Limits here are CHARACTER-based (Teams validates lengths in characters —
// unlike Slack's byte-based manifest limits, so no `slack-manifest.ts`-style
// byte clamping).

import { zipSync } from "fflate";

import { agentAvatarPng, encodePng } from "@/lib/agents/avatar-png";

/** Teams manifest character limits (schema v1.17). */
const NAME_SHORT_MAX = 30;
const NAME_FULL_MAX = 100;
const DESCRIPTION_SHORT_MAX = 80;
const DESCRIPTION_FULL_MAX = 4000;
const DEVELOPER_NAME_MAX = 32;

const COLOR_ICON_SIZE = 192;
const OUTLINE_ICON_SIZE = 32;

function clamp(value: string, max: number): string {
  const trimmed = value.trim();
  if (trimmed.length <= max) return trimmed;
  return `${trimmed.slice(0, max - 1).trimEnd()}…`;
}

/** `packageName` allows letters, digits, dots and dashes (reverse-domain style). */
function packageNameForSlug(slug: string): string {
  const safe = slug
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return `app.funfo.agents.${safe || "agent"}`;
}

export type TeamsManifestInput = {
  /** Entra app (client) id — the manifest's `id` and the bot's `botId`. */
  appId: string;
  agentSlug: string;
  agentName: string;
  agentDescription: string | null;
  /** Shown as the app's developer; falls back to the product name. */
  developerName?: string | null;
  /** HTTPS origin used for the developer's website/privacy/terms links. */
  baseUrl: string;
};

/** The manifest.json object — pure and deterministic, exported for tests. */
export function buildTeamsManifest(input: TeamsManifestInput): Record<string, unknown> {
  const name = clamp(input.agentName || input.agentSlug, NAME_SHORT_MAX);
  const description = input.agentDescription?.trim() || `${input.agentName} on Agent OS.`;
  const origin = input.baseUrl.replace(/\/$/, "");
  return {
    $schema:
      "https://developer.microsoft.com/en-us/json-schemas/teams/v1.17/MicrosoftTeams.schema.json",
    manifestVersion: "1.17",
    version: "1.0.0",
    id: input.appId,
    packageName: packageNameForSlug(input.agentSlug),
    developer: {
      name: clamp(input.developerName?.trim() || "Agent OS", DEVELOPER_NAME_MAX),
      websiteUrl: origin,
      privacyUrl: `${origin}/privacy`,
      termsOfUseUrl: `${origin}/terms`,
    },
    name: {
      short: name,
      full: clamp(input.agentName || input.agentSlug, NAME_FULL_MAX),
    },
    description: {
      short: clamp(description, DESCRIPTION_SHORT_MAX),
      full: clamp(description, DESCRIPTION_FULL_MAX),
    },
    icons: { color: "color.png", outline: "outline.png" },
    accentColor: "#FFFFFF",
    bots: [
      {
        botId: input.appId,
        scopes: ["personal", "team", "groupChat"],
        supportsFiles: true,
        isNotificationOnly: false,
      },
    ],
    permissions: ["identity", "messageTeamMembers"],
    validDomains: [],
  };
}

/**
 * The 32×32 outline icon: a white ring on a transparent background. Teams
 * renders it monochrome in the app bar; deriving an outline from the agent's
 * pixel-art avatar isn't worth it, and a neutral ring passes validation
 * (white + transparent only, exact size).
 */
export function teamsOutlineIconPng(): Buffer {
  const size = OUTLINE_ICON_SIZE;
  const rgba = Buffer.alloc(size * size * 4);
  const center = (size - 1) / 2;
  const outer = size / 2 - 1;
  const inner = outer - 3.5;
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const distance = Math.hypot(x - center, y - center);
      // Soft edges: fade alpha over ~1px so the ring doesn't alias badly.
      const outerCoverage = Math.min(1, Math.max(0, outer - distance + 0.5));
      const innerCoverage = Math.min(1, Math.max(0, distance - inner + 0.5));
      const alpha = Math.round(255 * Math.min(outerCoverage, innerCoverage));
      if (alpha <= 0) continue;
      const i = (y * size + x) * 4;
      rgba[i] = 255;
      rgba[i + 1] = 255;
      rgba[i + 2] = 255;
      rgba[i + 3] = alpha;
    }
  }
  return encodePng(rgba, size, size);
}

/** The finished, uploadable app package. */
export function buildTeamsAppPackage(input: TeamsManifestInput): Buffer {
  const manifest = buildTeamsManifest(input);
  const zipped = zipSync(
    {
      "manifest.json": new Uint8Array(
        Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`, "utf8"),
      ),
      "color.png": new Uint8Array(
        agentAvatarPng({ slug: input.agentSlug, name: input.agentName, size: COLOR_ICON_SIZE }),
      ),
      "outline.png": new Uint8Array(teamsOutlineIconPng()),
    },
    // Icons are already-deflated PNG data; store-level compression is plenty.
    { level: 6 },
  );
  return Buffer.from(zipped);
}
