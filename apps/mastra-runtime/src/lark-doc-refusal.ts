/**
 * Explains a Lark document refusal to an agent's bot, in the command's output.
 *
 * An agent's `lark-cli … --as bot` commands act as the Lark app its lark-cli
 * is set up for. Lark lets that app into a document only once the document is
 * shared with it (Share → add the app), and refuses it otherwise. Seen on
 * a live agent computer, 10–12/2026:
 *   - a sheet: `[code=601124003] no permission, user: …, action: Edit, code: DENY`
 *   - a Base: 91403 "you don't have permission" / "Forbidden"
 *   - a doc: 3380004 "No permission to operate on this document"
 *   - Drive: 1061004, subtype `permission_denied`
 * A missing scope (99991672, `app_scope_not_applied`) is a different fix, in
 * the developer console, and is left alone.
 *
 * Every agent that sets up Lark makes its own app, and Lark's setup page names
 * it after the person: "<name>'s Lark CLI". So a person with two such agents
 * has two apps with one name, and a document's share list can't tell them
 * apart. On 2026-12-08 a member's sheet was shared with her Google Ads agent's
 * app. Her Lark agent's app was refused four times over two hours, and its
 * reply sent her to an admin and to Lark support, while the share list showed
 * "can edit".
 *
 * So after a command whose output carries such a refusal for the bot, a line
 * names the app, any other agent here whose app has the same name, and the
 * agent's personal sign-in with when it may be offered instead. App names are
 * the ones lark-auth.ts kept in `app-name.json` when the app was set up. They
 * are not looked up again here, so an app renamed in Lark later still goes by
 * its old name in the line. Its app id is always given.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { agentLarkConfigHome } from "./config.js";
import { listedSignIn } from "./lark-signin-guard.js";

/** What a refusal says about itself: the action Lark refused, when it names one. */
export type LarkBotRefusal = { action: string | null };

/** Lark's codes for "this identity may not open or change this document". */
const REFUSAL_CODES = new Set(["91403", "1061004", "3380004"]);
/** Only so much of a big output is read: a refusal is printed last, or nearly. */
const MAX_SCAN = 1_000_000;
const SAFE_SLUG = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

/**
 * The first refusal for the bot in a command's output, or null. lark-cli
 * prints one JSON envelope per failure, `"identity": "bot"` before its
 * `"error"`; a script may print the same as a Python dict, in single quotes.
 * Exported for tests.
 */
export function larkBotDocRefusal(output: string): LarkBotRefusal | null {
  const text = output.length > MAX_SCAN ? output.slice(-MAX_SCAN) : output;
  const identity = /["']identity["']\s*:\s*["'](\w+)["']/g;
  const marks = [...text.matchAll(identity)];
  for (const [index, mark] of marks.entries()) {
    if (mark[1] !== "bot") continue;
    const start = mark.index ?? 0;
    const end = marks[index + 1]?.index ?? Math.min(text.length, start + 2000);
    const envelope = text.slice(start, end);
    const deny = /action: (\w+), code: DENY\b/.exec(envelope);
    if (deny) return { action: deny[1] ?? null };
    const code = /["']code["']\s*:\s*(\d+)/.exec(envelope)?.[1];
    if (/\[code=601124003\]/.test(envelope) || (code && REFUSAL_CODES.has(code))) return { action: null };
    if (/["']subtype["']\s*:\s*["']permission_denied["']/.test(envelope)) return { action: null };
  }
  return null;
}

type AgentLarkApp = { appId: string; name: string | null };

/** The one app an agent's lark-cli is set up for, with the name kept when it was set up. */
function agentLarkApp(root: string, slug: string): AgentLarkApp | null {
  const home = agentLarkConfigHome(root, slug);
  try {
    const parsed = JSON.parse(readFileSync(join(home, "config.json"), "utf8")) as {
      apps?: Array<{ appId?: unknown }>;
    };
    const apps = Array.isArray(parsed.apps) ? parsed.apps : [];
    const appId = apps.length === 1 && typeof apps[0]?.appId === "string" ? apps[0].appId : null;
    if (!appId) return null;
    return { appId, name: keptAppName(home, appId) };
  } catch {
    return null;
  }
}

function keptAppName(home: string, appId: string): string | null {
  try {
    const kept = JSON.parse(readFileSync(join(home, "app-name.json"), "utf8")) as { appId?: unknown; name?: unknown };
    return kept.appId === appId && typeof kept.name === "string" && kept.name.trim() ? kept.name.trim() : null;
  } catch {
    return null;
  }
}

/** The other agents here whose lark-cli app is a different app with the same kept name. */
function sameNameAgents(root: string, slug: string, app: AgentLarkApp): string[] {
  if (!app.name) return [];
  let slugs: string[];
  try {
    slugs = readdirSync(join(root, "agents"), { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && SAFE_SLUG.test(entry.name) && entry.name !== slug)
      .map((entry) => entry.name)
      .sort();
  } catch {
    return [];
  }
  return slugs.filter((other) => {
    const theirs = agentLarkApp(root, other);
    return theirs !== null && theirs.appId !== app.appId && theirs.name === app.name;
  });
}

/** The line added to a command's output. Exported for tests. */
export function larkBotRefusalNote(input: {
  app: AgentLarkApp;
  action: string | null;
  /** Display names of the other agents whose app has the same name. */
  sameName: string[];
  /** Who holds the agent's personal sign-in, when there is one. */
  signedIn: string | null;
}): string {
  const { app, action, sameName, signedIn } = input;
  const edit = action !== null && /^edit$/i.test(action);
  const label = app.name ? `"${app.name}" (${app.appId})` : app.appId;
  const lines = [
    `[Agent OS] Lark refused this document to the bot: the Lark app this agent works through, ${label}, ` +
      `has not been given ${edit ? "edit access" : "access"} to it. Lark lets an app into a document only when the ` +
      "document is shared with that app, so this is fixed in the document's Share settings, not by an admin or by " +
      `Lark support: someone who manages the document adds this app there${edit ? " with edit access" : ""}.`,
  ];
  if (app.name && sameName.length > 0) {
    const one = sameName.length === 1;
    lines.push(
      `${sameName.join(", ")} on this agent computer ${one ? "works through a different Lark app" : "work through different Lark apps"} ` +
        `with the same name, so the share list can show "${app.name}" as having access while this agent's app ` +
        "still has none. Tell the person to give that access to every entry with that name.",
    );
  }
  if (edit) {
    lines.push("If this app already has edit access, a protected range or sheet in the document is refusing it.");
  }
  if (signedIn) {
    lines.push(
      `${signedIn} has a personal Lark sign-in on this agent. Only when ${signedIn} is the person asking, ` +
        "you may offer to make this change as them (`--as user`; Lark records it as theirs). Ask first.",
    );
  }
  lines.push("Tell the person plainly what refused and how to fix it, and don't send the same request again until they have.");
  return lines.join(" ");
}

export type LarkBotRefusalDeps = {
  /** An agent's display name by slug; null when unknown (agent-names.ts). */
  agentName?: (slug: string) => string | null;
};

/**
 * After an agent command: the note for its output when the output carries a
 * Lark document refusal for the agent's bot, else null. Never throws.
 */
export function noteLarkBotRefusal(
  root: string,
  slug: string,
  result: { stdout?: string; stderr?: string },
  deps: LarkBotRefusalDeps = {},
): string | null {
  try {
    const refusal = larkBotDocRefusal(`${result.stdout ?? ""}\n${result.stderr ?? ""}`);
    if (!refusal) return null;
    const app = agentLarkApp(root, slug);
    if (!app) return null;
    const names = sameNameAgents(root, slug, app).map(
      (other) => deps.agentName?.(other) ?? "Another agent",
    );
    const listed = listedSignIn(root, slug);
    return larkBotRefusalNote({
      app,
      action: refusal.action,
      sameName: [...new Set(names)],
      signedIn: listed && listed.appId === app.appId ? listed.userName || null : null,
    });
  } catch {
    return null;
  }
}
