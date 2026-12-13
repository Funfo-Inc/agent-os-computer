/**
 * The agent computer's own Google app: how the Mac app signs in to Google, and
 * a choice in the cloud (docs/integrations/google-own-app.md).
 *
 * The Mac app carries no Google app of ours. The person makes a Google Cloud
 * project and a "Desktop app" client once, pastes its two keys on the Google
 * card, and every Google connection on that Mac signs in through it. One-click
 * sign-in through our own apps is the cloud's (2026-11-24), and a cloud
 * agent computer's owner or admin may bring its own app the same way, with a
 * "Web application" client that lists our return address, so its agents use
 * its own project's quota (2026-11-25).
 *
 * Client-safe: the card builds its guide from this, and the server finds the
 * APIs a project has not turned on with it.
 */

const SCOPE = "https://www.googleapis.com/auth/";

export type GoogleApi = {
  /** The id Google's console uses for the API. */
  service: string;
  /** Its name on its page in the Cloud console. */
  name: string;
  /** The scopes (without the common prefix) that need it. */
  scopes: readonly string[];
  /**
   * A read that tells whether the API is on. Several ask for a file that does
   * not exist: Google answers "not found" when the API is on and "disabled"
   * when it is off, so no real data is read.
   */
  probe: string;
};

/** Every API the `gws` lane's scopes reach, in the order the guide lists them. */
export const GOOGLE_WORKSPACE_APIS: readonly GoogleApi[] = [
  {
    service: "gmail.googleapis.com",
    name: "Gmail API",
    scopes: ["gmail.modify"],
    probe: "https://gmail.googleapis.com/gmail/v1/users/me/profile",
  },
  {
    service: "calendar-json.googleapis.com",
    name: "Google Calendar API",
    scopes: ["calendar"],
    probe: "https://www.googleapis.com/calendar/v3/users/me/calendarList?maxResults=1",
  },
  {
    service: "drive.googleapis.com",
    name: "Google Drive API",
    scopes: ["drive", "drive.file"],
    probe: "https://www.googleapis.com/drive/v3/about?fields=kind",
  },
  {
    service: "docs.googleapis.com",
    name: "Google Docs API",
    scopes: ["documents"],
    probe: "https://docs.googleapis.com/v1/documents/agent-os-api-check",
  },
  {
    service: "sheets.googleapis.com",
    name: "Google Sheets API",
    scopes: ["spreadsheets"],
    probe: "https://sheets.googleapis.com/v4/spreadsheets/agent-os-api-check?fields=spreadsheetId",
  },
  {
    service: "slides.googleapis.com",
    name: "Google Slides API",
    scopes: ["presentations"],
    probe: "https://slides.googleapis.com/v1/presentations/agent-os-api-check",
  },
  {
    service: "tasks.googleapis.com",
    name: "Google Tasks API",
    scopes: ["tasks"],
    probe: "https://tasks.googleapis.com/tasks/v1/users/@me/lists?maxResults=1",
  },
  {
    service: "people.googleapis.com",
    name: "People API",
    scopes: ["contacts"],
    probe: "https://people.googleapis.com/v1/people/me/connections?personFields=names&pageSize=1",
  },
  {
    service: "forms.googleapis.com",
    name: "Google Forms API",
    scopes: ["forms.body", "forms.responses.readonly"],
    probe: "https://forms.googleapis.com/v1/forms/agent-os-api-check",
  },
];

/** The APIs a sign-in's granted scopes need (`scope` as Google returns it, space-separated). */
export function googleApisForScopes(granted: string | readonly string[]): GoogleApi[] {
  const list = typeof granted === "string" ? granted.split(/\s+/) : granted;
  const short = new Set(list.map((scope) => (scope.startsWith(SCOPE) ? scope.slice(SCOPE.length) : scope)));
  return GOOGLE_WORKSPACE_APIS.filter((api) => api.scopes.some((scope) => short.has(scope)));
}

/**
 * Whether an API's answer says it is turned off in the project. Google answers
 * 403 with the reason `SERVICE_DISABLED` (older APIs: `accessNotConfigured`).
 * Any other answer, a 404 for the made-up file included, means the API is on.
 */
export function saysApiIsOff(status: number, body: string): boolean {
  if (status !== 403) return false;
  return /SERVICE_DISABLED|accessNotConfigured/.test(body);
}

/**
 * The Cloud project a client belongs to: the number a client id starts with
 * (`<project number>-<hash>.apps.googleusercontent.com`). Null when the id has
 * another shape.
 */
export function googleProjectNumber(clientId: string | null | undefined): string | null {
  return /^(\d+)-[a-z0-9]+\.apps\.googleusercontent\.com$/.exec((clientId ?? "").trim())?.[1] ?? null;
}

const CONSOLE = "https://console.cloud.google.com";

/** One page that turns on several APIs at once, after the person confirms the project. */
export function enableGoogleApisUrl(services: readonly string[], projectNumber?: string | null): string {
  const project = projectNumber ? `&project=${projectNumber}` : "";
  return `${CONSOLE}/flows/enableapi?apiid=${services.join(",")}${project}`;
}

/** The Audience page (Internal or External, and Publish app) of a client's own project. */
export function googleAudienceUrl(projectNumber?: string | null): string {
  return `${CONSOLE}/auth/audience${projectNumber ? `?project=${projectNumber}` : ""}`;
}

/**
 * The Google Ads API, which the `google-ads` lane needs and Google Workspace
 * does not: kept out of `GOOGLE_WORKSPACE_APIS` so a Workspace-only project is
 * never asked to turn it on. Its probe needs no customer: Google answers the
 * list of accounts the signed-in person can open, or "disabled".
 */
export const GOOGLE_ADS_API: GoogleApi = {
  service: "googleads.googleapis.com",
  name: "Google Ads API",
  scopes: ["adwords"],
  probe: "https://googleads.googleapis.com/v25/customers:listAccessibleCustomers",
};

/**
 * The project's Google Ads API Overview page, where its access level is shown
 * and raised ("Upgrade access level" → "Apply for access", Test → Explorer): a
 * new project reaches test accounts only until Google grants Explorer. Not the
 * API's generic page under /apis/api/…, which this pointed at until
 * 2026-11-26: Google's access-levels guide names this one
 * (developers.google.com/google-ads/api/docs/access-levels).
 */
export function googleAdsApiPageUrl(projectNumber?: string | null): string {
  return `${CONSOLE}/google/ads-apis/overview${projectNumber ? `?project=${projectNumber}` : ""}`;
}

/**
 * The three APIs the `google-analytics` lane reads with: Google Analytics'
 * Admin API (accounts, properties, streams, key events), its Data API
 * (reports, real time, field lists) and the Search Console API. Kept out of
 * `GOOGLE_WORKSPACE_APIS` like the Google Ads API, so a Workspace-only project
 * is never asked to turn them on. Each probe reads nothing the person would
 * mind: the first page of account names, the list of fields every property
 * shares (Google keeps property `0` for that), and the list of sites.
 */
export const GOOGLE_ANALYTICS_APIS: readonly GoogleApi[] = [
  {
    service: "analyticsadmin.googleapis.com",
    name: "Google Analytics Admin API",
    scopes: ["analytics.readonly"],
    probe: "https://analyticsadmin.googleapis.com/v1beta/accountSummaries?pageSize=1",
  },
  {
    service: "analyticsdata.googleapis.com",
    name: "Google Analytics Data API",
    scopes: ["analytics.readonly"],
    probe: "https://analyticsdata.googleapis.com/v1beta/properties/0/metadata",
  },
  {
    service: "searchconsole.googleapis.com",
    name: "Google Search Console API",
    scopes: ["webmasters.readonly"],
    probe: "https://searchconsole.googleapis.com/webmasters/v3/sites",
  },
];

/** The Analytics and Search Console APIs a sign-in's granted scopes need. */
export function googleAnalyticsApisForScopes(granted: string | readonly string[]): GoogleApi[] {
  const list = typeof granted === "string" ? granted.split(/\s+/) : granted;
  const short = new Set(list.map((scope) => (scope.startsWith(SCOPE) ? scope.slice(SCOPE.length) : scope)));
  return GOOGLE_ANALYTICS_APIS.filter((api) => api.scopes.some((scope) => short.has(scope)));
}

/** Where each step of the guide happens in the Cloud console. */
export const GOOGLE_OWN_APP_LINKS = {
  createProject: `${CONSOLE}/projectcreate`,
  enableApis: enableGoogleApisUrl(GOOGLE_WORKSPACE_APIS.map((api) => api.service)),
  enableAdsApi: enableGoogleApisUrl([GOOGLE_ADS_API.service]),
  enableAnalyticsApis: enableGoogleApisUrl(GOOGLE_ANALYTICS_APIS.map((api) => api.service)),
  adsApiPage: googleAdsApiPageUrl(),
  signInScreen: `${CONSOLE}/auth/overview`,
  audience: googleAudienceUrl(),
  createClient: `${CONSOLE}/auth/clients/create`,
} as const;

/**
 * A saved Google Cloud project as the card and Keychain are told about it. A
 * project saved with no name answers its client id as `name`
 * (`ownGoogleAppRecords`), so `name === clientId` means "no name yet".
 */
export type GoogleAppChoice = { clientId: string; name: string };

/** Whether the owner gave this saved project a name of its own. */
export function googleAppIsNamed(app: GoogleAppChoice): boolean {
  return Boolean(app.name.trim()) && app.name !== app.clientId;
}

/** The app's `t`, so this stays a plain module the server can read too. */
type Translate = (key: string, values?: Record<string, string>) => string;

/**
 * The part of a client id that tells two clients of one project apart: the
 * start of what follows the project number, as Google's own client list cuts
 * it (`a1b2c3d4…`). Null when the id has another shape.
 */
function googleClientHint(clientId: string): string | null {
  const own = /^\d+-([a-z0-9]+)\.apps\.googleusercontent\.com$/.exec(clientId.trim())?.[1];
  return own ? `${own.slice(0, 8)}…` : null;
}

/**
 * What tells a saved project apart from another that reads the same, shortest
 * first. A name says nothing of the project, so its number comes first. A
 * project number already is one, so only the client's own part adds anything.
 * The whole client id comes last: it is never shared.
 */
function googleAppDistinctions(app: GoogleAppChoice): string[] {
  const number = googleProjectNumber(app.clientId);
  const hint = googleClientHint(app.clientId);
  const short = googleAppIsNamed(app) ? [number, number && hint ? `${number}-${hint}` : null] : [hint];
  return [...short.filter((part): part is string => Boolean(part)), app.clientId];
}

/**
 * What a saved project is called wherever it is listed: on a Google card, in
 * its picker and in Keychain (docs/integrations/google-own-app.md, "Names").
 *
 * - Its name, when the owner gave it one.
 * - Without one, its Cloud project number ("Project number 123456789012"),
 *   which is the start of the client id and is what Google Cloud shows for the
 *   project. Until 2026-12-06 the whole client id stood in as the name: about
 *   seventy characters that end in `.apps.googleusercontent.com` and read as a
 *   web address. Google's own name for the project can't be read without
 *   asking every sign-in for access to Google Cloud itself, so it is not used.
 * - When two saved projects would read the same (the same name twice, or two
 *   unnamed clients of one project), each also carries what tells them apart:
 *   the project number after a name, the start of the client's own part after
 *   a project number. The whole client id is the last resort, and is always
 *   in Keychain.
 */
export function googleAppLabel(app: GoogleAppChoice, apps: readonly GoogleAppChoice[], t: Translate): string {
  const base = (item: GoogleAppChoice) => {
    if (googleAppIsNamed(item)) return item.name;
    const number = googleProjectNumber(item.clientId);
    return number ? t("Project number {number}", { number }) : item.clientId;
  };
  const label = base(app);
  const twins = apps.filter((other) => other.clientId !== app.clientId && base(other) === label);
  if (twins.length === 0) return label;
  // A part none of the twins could carry, so the two never read the same.
  const taken = new Set(twins.flatMap(googleAppDistinctions));
  const part = googleAppDistinctions(app).find((candidate) => !taken.has(candidate)) ?? app.clientId;
  return `${label} · ${part}`;
}

/** What the Google card is told about the agent computer's own Google app. */
export type GoogleOwnAppView = {
  apps?: GoogleAppChoice[];
  connectedClientId?: string | null;
  /**
   * The saved client's id (not a secret), or null while there is none. In the
   * cloud a saved app is also the switch: new connections sign in through it.
   */
  clientId: string | null;
  /** APIs the connected account's project still has turned off. */
  apisOff: { service: string; name: string }[];
  /** The page that turns those on, in the client's own project. */
  enableUrl: string | null;
  /** The cloud: our one-click apps are the default and the own app is a choice. False in the Mac app. */
  optional: boolean;
  /** Whether the viewer may save, replace or remove it (an owner or admin). */
  canChange: boolean;
  /** The return address a cloud app's Web application client must list. Null in the Mac app. */
  callbackUrl: string | null;
  /**
   * Which lane's card shows it. Google Ads signs in only through the agent
   * computer's own app (we have no Google Ads access to share), so its guide
   * turns on the Google Ads API and asks for Explorer access instead of the
   * Workspace APIs. Google Analytics & Search Console signs in only through it
   * too, and its guide turns on its three APIs. Absent ⇒ Google Workspace.
   */
  purpose?: GoogleOwnAppPurpose;
  /**
   * The APIs this lane needs, with one link that turns them on in the saved
   * app's own project. Set for Google Ads and Google Analytics & Search
   * Console while an app is saved: the app is often one made for another
   * Google agent, whose project never turned these on, so the card asks before
   * the sign-in (and `apisOff` checks after it). Absent for Google Workspace,
   * whose APIs are the guide's own step 2.
   */
  laneApis?: GoogleLaneApis | null;
};

/** The APIs a lane needs, by name, and the page that turns them all on. */
export type GoogleLaneApis = { names: string[]; enableUrl: string };

/**
 * The APIs a lane needs, with the page that turns them on in the saved app's
 * own project (its number is in the client id). Null while no app is saved:
 * the guide's step 2 covers a new one.
 */
export function googleLaneApis(
  apis: readonly GoogleApi[],
  clientId: string | null | undefined,
): GoogleLaneApis | null {
  if (!clientId) return null;
  return {
    names: apis.map((api) => api.name),
    enableUrl: enableGoogleApisUrl(
      apis.map((api) => api.service),
      googleProjectNumber(clientId),
    ),
  };
}

/**
 * The lane a Google own-app guide is for.
 *
 * In every lane the agent walks the person through making the app in chat, one
 * step per message (a runtime skill: `google-ads-setup` for Google Ads,
 * `google-app-setup` for Google Analytics & Search Console and, since
 * 2026-12-06, for Google Workspace). So every Google card offers "Set it up in
 * chat" on the agent's page, leads with the client step alone in a chat, and
 * hands a refused save to the agent (`MemberOAuthConnectionCard`).
 */
export type GoogleOwnAppPurpose = "workspace" | "ads" | "analytics";
