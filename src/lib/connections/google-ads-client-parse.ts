/**
 * Pure parsing for the workspace-level Google OAuth client that backs the
 * `google-ads` lane (src/lib/serverless/google-ads-client.ts). Client-safe —
 * the settings card validates before it posts, the server validates again.
 *
 * A Google OAuth client id always ends in `.apps.googleusercontent.com`
 * (`<project-number>-<hash>.apps.googleusercontent.com` for web clients);
 * pasting the project number, the project id, or the whole JSON download is
 * the common mistake, and each is caught here with a specific message.
 *
 * The JSON download also carries the Cloud project's id (`project_id`, such as
 * `tokyo-rain-123`), the one thing in it a person would recognise the project
 * by. It is read as a name to suggest for the saved project, never as a key:
 * nothing signs in with it (docs/integrations/google-own-app.md, "Names").
 */

const CLIENT_ID_RE = /^[0-9]+-[a-z0-9]+\.apps\.googleusercontent\.com$/;

/**
 * A Cloud project id as Google makes them: 6 to 30 lowercase letters, digits
 * or hyphens, starting with a letter and not ending in a hyphen, with an
 * organization's domain in front on some old projects (`example.com:my-app`).
 * The file is pasted by hand, so anything else in the field is ignored rather
 * than shown back as a name.
 */
const PROJECT_ID_RE = /^(?:[a-z0-9][a-z0-9.-]{0,40}:)?[a-z][a-z0-9-]{4,28}[a-z0-9]$/;

export type GoogleAdsClientParse =
  | { ok: true; clientId: string; clientSecret: string; projectId?: string }
  | { ok: false; error: string };

type JsonDownload = { clientId?: string; clientSecret?: string; projectId?: string };

/** Pull `client_id` / `client_secret` / `project_id` out of a pasted `client_secret_*.json` download. */
function fromJsonDownload(raw: string): JsonDownload | null {
  const trimmed = raw.trim();
  if (!trimmed.startsWith("{")) return null;
  try {
    type Keys = { client_id?: unknown; client_secret?: unknown; project_id?: unknown };
    const parsed = JSON.parse(trimmed) as Keys & { web?: Keys; installed?: Keys };
    const inner = parsed.web ?? parsed.installed ?? parsed;
    const text = (value: unknown) => (typeof value === "string" ? value : undefined);
    const projectId = text(inner.project_id)?.trim();
    return {
      clientId: text(inner.client_id),
      clientSecret: text(inner.client_secret),
      ...(projectId && PROJECT_ID_RE.test(projectId) ? { projectId } : {}),
    };
  } catch {
    return null;
  }
}

/**
 * The Cloud project id in a JSON download pasted into either field, or null:
 * the two values pasted one by one carry none. Read while the person is still
 * typing, so it does not wait for the keys to be complete.
 */
export function pastedGoogleProjectId(input: { clientId: string; clientSecret: string }): string | null {
  return (fromJsonDownload(input.clientId) ?? fromJsonDownload(input.clientSecret))?.projectId ?? null;
}

export function parseGoogleAdsClient(input: {
  clientId: string;
  clientSecret: string;
}): GoogleAdsClientParse {
  // The whole JSON pasted into either field is accepted: people download the
  // client file and paste it rather than opening it.
  const json = fromJsonDownload(input.clientId) ?? fromJsonDownload(input.clientSecret);
  const clientId = (json?.clientId ?? input.clientId).trim();
  const clientSecret = (json?.clientSecret ?? input.clientSecret).trim();

  if (!clientId) return { ok: false, error: "Client ID is required." };
  if (/^\d+$/.test(clientId)) {
    return {
      ok: false,
      error:
        "That looks like a project number. The client ID is the long value ending in .apps.googleusercontent.com (APIs & Services → Credentials → your OAuth client).",
    };
  }
  if (!CLIENT_ID_RE.test(clientId)) {
    return {
      ok: false,
      error: "Client ID must look like 123456789012-abc…xyz.apps.googleusercontent.com.",
    };
  }
  if (!clientSecret) return { ok: false, error: "Client secret is required." };
  if (/\s/.test(clientSecret)) {
    return { ok: false, error: "Client secret must not contain spaces or line breaks." };
  }
  if (clientSecret.length < 12) {
    return { ok: false, error: "Client secret looks too short — copy the whole value." };
  }
  return { ok: true, clientId, clientSecret, ...(json?.projectId ? { projectId: json.projectId } : {}) };
}

/** The project number a web client id starts with — a handy display label. */
export function googleAdsClientProjectNumber(clientId: string): string | null {
  const match = /^(\d+)-/.exec(clientId);
  return match?.[1] ?? null;
}
