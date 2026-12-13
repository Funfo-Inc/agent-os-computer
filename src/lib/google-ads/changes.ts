import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Changes Google Ads Max may make to an ad account, and the limits on them
 * (docs/integrations/google-ads.md, "Changes"; the plan they come from is
 * docs/plans/google-ads-mutations.md). Pure: no database, no Google. The
 * control plane (src/lib/serverless/google-ads-changes.ts) fetches the current
 * state with the GAQL here, reviews the set against it, and sends Google the
 * operations built here.
 *
 * The shape is the platform's conversational confirmation (#1211: no approval
 * cards): the agent PREVIEWS a set of changes, shows the person each one as
 * before → after, and asks in chat; only after they say yes does it APPLY the
 * same set. The preview hands back a token signed over the set AND the state
 * it was reviewed against, and the apply re-reads the state and re-signs: a
 * set that was never previewed, was edited since, or meets an account someone
 * changed in between is refused, and the agent previews again.
 *
 * The list is short on purpose. Allowed: pause or enable a campaign, ad group,
 * ad or keyword; change a budget; change a manual CPC bid; add keywords
 * (always created paused) and negative keywords; apply or dismiss Google's own
 * recommendations. Never: creating campaigns, ad groups, ads or assets,
 * removing anything, conversion tracking, billing, account settings, manager
 * links. Limits, checked here at preview AND at apply: 25 changes a set, 20 new
 * keywords a set, a budget or bid rises at most 50% a change (cuts are not
 * limited: spending less is the safe direction), shared budgets and bids under
 * automated bidding are refused.
 */

export const MAX_CHANGES_PER_SET = 25;
export const MAX_NEW_KEYWORDS_PER_SET = 20;
/** A budget or a bid may rise by at most this share of its current value in one change. */
export const MAX_RAISE = 0.5;
/** How long a preview may be applied. */
export const PREVIEW_TTL_MS = 60 * 60 * 1000;

export type MatchType = "EXACT" | "PHRASE" | "BROAD";
const MATCH_TYPES: readonly MatchType[] = ["EXACT", "PHRASE", "BROAD"];

export type GoogleAdsChange =
  | { action: "pause" | "enable"; resource: string }
  | { action: "set_budget"; resource: string; amountMicros: number }
  | { action: "set_bid"; resource: string; cpcBidMicros: number }
  | { action: "add_keyword"; adGroup: string; text: string; matchType: MatchType; cpcBidMicros?: number }
  | {
      action: "add_negative_keyword";
      adGroup?: string;
      campaign?: string;
      text: string;
      matchType: MatchType;
    }
  | { action: "apply_recommendation" | "dismiss_recommendation"; resource: string };

export type ChangeAction = GoogleAdsChange["action"];

/** The resource kinds a change can point at, by the collection name in a resource name. */
export type ResourceKind =
  | "campaign"
  | "ad_group"
  | "ad_group_ad"
  | "ad_group_criterion"
  | "campaign_budget"
  | "recommendation";

const KIND_BY_COLLECTION: Record<string, ResourceKind> = {
  campaigns: "campaign",
  adGroups: "ad_group",
  adGroupAds: "ad_group_ad",
  adGroupCriteria: "ad_group_criterion",
  campaignBudgets: "campaign_budget",
  recommendations: "recommendation",
};

/** The kinds each action accepts. */
const TARGET_KINDS: Record<ChangeAction, readonly ResourceKind[]> = {
  pause: ["campaign", "ad_group", "ad_group_ad", "ad_group_criterion"],
  enable: ["campaign", "ad_group", "ad_group_ad", "ad_group_criterion"],
  set_budget: ["campaign_budget"],
  set_bid: ["ad_group", "ad_group_criterion"],
  add_keyword: ["ad_group"],
  add_negative_keyword: ["ad_group", "campaign"],
  apply_recommendation: ["recommendation"],
  dismiss_recommendation: ["recommendation"],
};

/**
 * A resource name in this account, normalized (`customers/123-456-7890/…` →
 * digits), or null. The id part is limited to digits, `~` and a few safe
 * characters, so a name can be quoted into GAQL as is.
 */
export function parseResourceName(
  customerId: string,
  raw: unknown,
): { kind: ResourceKind; name: string } | null {
  if (typeof raw !== "string") return null;
  const match = /^customers\/([\d-]{10,12})\/([A-Za-z]+)\/([A-Za-z0-9~_-]{1,120})$/.exec(raw.trim());
  if (!match) return null;
  const owner = match[1]!.replace(/-/g, "");
  const kind = KIND_BY_COLLECTION[match[2]!];
  if (owner !== customerId || !kind) return null;
  return { kind, name: `customers/${owner}/${match[2]}/${match[3]}` };
}

function positiveMicros(value: unknown): number | null {
  const n = typeof value === "string" && /^\d+$/.test(value.trim()) ? Number(value) : value;
  return typeof n === "number" && Number.isSafeInteger(n) && n > 0 ? n : null;
}

function keywordText(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim().replace(/\s+/g, " ");
  // Google's own limits: 80 characters, 10 words.
  if (!text || text.length > 80 || text.split(" ").length > 10) return null;
  return text;
}

function matchType(value: unknown): MatchType | null {
  const upper = typeof value === "string" ? value.trim().toUpperCase() : "";
  return (MATCH_TYPES as readonly string[]).includes(upper) ? (upper as MatchType) : null;
}

export type ParsedChanges = { ok: true; changes: GoogleAdsChange[] } | { ok: false; error: string };

/**
 * Check a set of changes as the runtime sends it (snake_case or camelCase
 * field names), before anything is read from Google: the actions, the
 * resource names (in THIS account, of a kind the action takes), the amounts,
 * the keyword text, the per-set limits, and no resource twice.
 */
export function parseGoogleAdsChanges(customerId: string, raw: unknown): ParsedChanges {
  if (!Array.isArray(raw) || raw.length === 0) return { ok: false, error: "changes must be a non-empty list" };
  if (raw.length > MAX_CHANGES_PER_SET) {
    return { ok: false, error: `at most ${MAX_CHANGES_PER_SET} changes in one set; split it into several` };
  }
  const changes: GoogleAdsChange[] = [];
  const seen = new Set<string>();
  let newKeywords = 0;
  for (const [i, item] of raw.entries()) {
    const n = i + 1;
    if (!item || typeof item !== "object") return { ok: false, error: `change ${n} is not an object` };
    const c = item as Record<string, unknown>;
    const action = c.action as ChangeAction;
    if (!(action in TARGET_KINDS)) {
      return {
        ok: false,
        error: `change ${n}: action must be one of ${Object.keys(TARGET_KINDS).join(", ")} (got ${JSON.stringify(c.action)})`,
      };
    }
    const target = (value: unknown, label: string) => {
      const parsed = parseResourceName(customerId, value);
      if (!parsed) return `change ${n}: ${label} must be a resource name in account ${customerId}, e.g. customers/${customerId}/campaigns/123 (take it from a query's resource_name)`;
      if (!TARGET_KINDS[action].includes(parsed.kind)) {
        return `change ${n}: ${action} can't target a ${parsed.kind} (${parsed.name})`;
      }
      return parsed;
    };
    const claim = (name: string) => {
      if (seen.has(name)) return `change ${n}: ${name} appears twice in the set; make one change per resource`;
      seen.add(name);
      return null;
    };
    if (action === "add_keyword" || action === "add_negative_keyword") {
      const text = keywordText(c.text);
      if (!text) return { ok: false, error: `change ${n}: text must be a keyword of 1–80 characters and at most 10 words` };
      const type = matchType(c.match_type ?? c.matchType);
      if (!type) return { ok: false, error: `change ${n}: match_type must be EXACT, PHRASE or BROAD` };
      if (action === "add_keyword") {
        const adGroup = target(c.ad_group ?? c.adGroup, "ad_group");
        if (typeof adGroup === "string") return { ok: false, error: adGroup };
        const bidRaw = c.cpc_bid_micros ?? c.cpcBidMicros;
        const bid = bidRaw === undefined || bidRaw === null ? undefined : positiveMicros(bidRaw);
        if (bid === null) return { ok: false, error: `change ${n}: cpc_bid_micros must be a positive whole number of micros` };
        newKeywords += 1;
        if (newKeywords > MAX_NEW_KEYWORDS_PER_SET) {
          return { ok: false, error: `at most ${MAX_NEW_KEYWORDS_PER_SET} new keywords in one set` };
        }
        changes.push({ action, adGroup: adGroup.name, text, matchType: type, ...(bid ? { cpcBidMicros: bid } : {}) });
      } else {
        const rawAdGroup = c.ad_group ?? c.adGroup;
        const rawCampaign = c.campaign;
        if ((rawAdGroup === undefined) === (rawCampaign === undefined)) {
          return { ok: false, error: `change ${n}: give either ad_group or campaign for a negative keyword` };
        }
        const parent = target(rawAdGroup ?? rawCampaign, rawAdGroup !== undefined ? "ad_group" : "campaign");
        if (typeof parent === "string") return { ok: false, error: parent };
        changes.push({
          action,
          ...(parent.kind === "ad_group" ? { adGroup: parent.name } : { campaign: parent.name }),
          text,
          matchType: type,
        });
      }
      continue;
    }
    const resource = target(c.resource, "resource");
    if (typeof resource === "string") return { ok: false, error: resource };
    const duplicate = claim(resource.name);
    if (duplicate) return { ok: false, error: duplicate };
    if (action === "set_budget") {
      const amount = positiveMicros(c.amount_micros ?? c.amountMicros);
      if (!amount) return { ok: false, error: `change ${n}: amount_micros must be a positive whole number (1.00 = 1000000)` };
      changes.push({ action, resource: resource.name, amountMicros: amount });
    } else if (action === "set_bid") {
      const bid = positiveMicros(c.cpc_bid_micros ?? c.cpcBidMicros);
      if (!bid) return { ok: false, error: `change ${n}: cpc_bid_micros must be a positive whole number (1.00 = 1000000)` };
      changes.push({ action, resource: resource.name, cpcBidMicros: bid });
    } else {
      changes.push({ action, resource: resource.name });
    }
  }
  return { ok: true, changes };
}

// --- the current state ------------------------------------------------------------

/** What the review needs to know about one resource, read from Google. */
export type ResourceState = {
  kind: ResourceKind;
  name: string;
  /** A readable name: "Campaign › Ad group › keyword (PHRASE)". */
  label: string;
  /** ENABLED / PAUSED / REMOVED, where the resource has one. */
  status: string | null;
  /** campaign_budget.amount_micros. */
  amountMicros: number | null;
  /** campaign_budget.explicitly_shared. */
  shared: boolean;
  /** The resource's own cpc_bid_micros (ad group or keyword), 0/null when it has none. */
  cpcBidMicros: number | null;
  /** A keyword's ad group's cpc_bid_micros: what it bids when it has no bid of its own. */
  inheritedBidMicros: number | null;
  /** campaign.bidding_strategy_type of the campaign above it. */
  biddingStrategy: string | null;
  /** ad_group_criterion.negative. */
  negative: boolean;
  /** recommendation.dismissed. */
  dismissed: boolean;
};

/** The resource each change reads its current state from. */
export function stateTarget(change: GoogleAdsChange): string {
  if (change.action === "add_keyword") return change.adGroup;
  if (change.action === "add_negative_keyword") return change.adGroup ?? change.campaign!;
  return change.resource;
}

function kindOf(name: string): ResourceKind {
  const collection = name.split("/")[2] ?? "";
  return KIND_BY_COLLECTION[collection]!;
}

const STATE_SELECT: Record<ResourceKind, { from: string; fields: string[] }> = {
  campaign: {
    from: "campaign",
    fields: ["campaign.resource_name", "campaign.name", "campaign.status", "campaign.bidding_strategy_type"],
  },
  ad_group: {
    from: "ad_group",
    fields: [
      "ad_group.resource_name",
      "ad_group.name",
      "ad_group.status",
      "ad_group.cpc_bid_micros",
      "campaign.name",
      "campaign.bidding_strategy_type",
    ],
  },
  ad_group_ad: {
    from: "ad_group_ad",
    fields: ["ad_group_ad.resource_name", "ad_group_ad.status", "ad_group_ad.ad.id", "ad_group.name", "campaign.name"],
  },
  ad_group_criterion: {
    from: "ad_group_criterion",
    fields: [
      "ad_group_criterion.resource_name",
      "ad_group_criterion.status",
      "ad_group_criterion.negative",
      "ad_group_criterion.cpc_bid_micros",
      "ad_group_criterion.keyword.text",
      "ad_group_criterion.keyword.match_type",
      "ad_group.name",
      "ad_group.cpc_bid_micros",
      "campaign.name",
      "campaign.bidding_strategy_type",
    ],
  },
  campaign_budget: {
    from: "campaign_budget",
    fields: [
      "campaign_budget.resource_name",
      "campaign_budget.name",
      "campaign_budget.amount_micros",
      "campaign_budget.explicitly_shared",
      "campaign_budget.status",
    ],
  },
  recommendation: {
    from: "recommendation",
    fields: ["recommendation.resource_name", "recommendation.type", "recommendation.dismissed"],
  },
};

/** One GAQL query per kind that reads the current state of every resource the set touches. */
export function stateQueries(changes: GoogleAdsChange[]): { kind: ResourceKind; query: string }[] {
  const byKind = new Map<ResourceKind, Set<string>>();
  for (const change of changes) {
    const name = stateTarget(change);
    const kind = kindOf(name);
    if (!byKind.has(kind)) byKind.set(kind, new Set());
    byKind.get(kind)!.add(name);
  }
  return [...byKind.entries()].map(([kind, names]) => {
    const { from, fields } = STATE_SELECT[kind];
    const list = [...names].map((name) => `'${name}'`).join(", ");
    return {
      kind,
      query: `SELECT ${fields.join(", ")} FROM ${from} WHERE ${from}.resource_name IN (${list}) LIMIT ${names.size}`,
    };
  });
}

type Json = Record<string, unknown>;

function obj(value: unknown): Json {
  return value && typeof value === "object" ? (value as Json) : {};
}
function str(value: unknown): string | null {
  return typeof value === "string" ? value : typeof value === "number" ? String(value) : null;
}
function micros(value: unknown): number | null {
  const n = typeof value === "string" ? Number(value) : value;
  return typeof n === "number" && Number.isFinite(n) ? n : null;
}

/** Turn the rows of one state query (camelCase JSON, as Google sends them) into states by resource name. */
export function readStateRows(kind: ResourceKind, rows: unknown[]): Map<string, ResourceState> {
  const out = new Map<string, ResourceState>();
  for (const raw of rows) {
    const row = obj(raw);
    const campaign = obj(row.campaign);
    const adGroup = obj(row.adGroup);
    const base = {
      kind,
      status: null as string | null,
      amountMicros: null as number | null,
      shared: false,
      cpcBidMicros: null as number | null,
      inheritedBidMicros: null as number | null,
      biddingStrategy: str(campaign.biddingStrategyType),
      negative: false,
      dismissed: false,
    };
    let state: ResourceState | null = null;
    if (kind === "campaign") {
      state = { ...base, name: str(campaign.resourceName) ?? "", label: `Campaign "${str(campaign.name) ?? "?"}"`, status: str(campaign.status) };
    } else if (kind === "ad_group") {
      state = {
        ...base,
        name: str(adGroup.resourceName) ?? "",
        label: `Campaign "${str(campaign.name) ?? "?"}" › ad group "${str(adGroup.name) ?? "?"}"`,
        status: str(adGroup.status),
        cpcBidMicros: micros(adGroup.cpcBidMicros),
      };
    } else if (kind === "ad_group_ad") {
      const ad = obj(row.adGroupAd);
      state = {
        ...base,
        name: str(ad.resourceName) ?? "",
        label: `Campaign "${str(campaign.name) ?? "?"}" › ad group "${str(adGroup.name) ?? "?"}" › ad ${str(obj(ad.ad).id) ?? "?"}`,
        status: str(ad.status),
      };
    } else if (kind === "ad_group_criterion") {
      const criterion = obj(row.adGroupCriterion);
      const keyword = obj(criterion.keyword);
      const text = str(keyword.text);
      state = {
        ...base,
        name: str(criterion.resourceName) ?? "",
        label: `Campaign "${str(campaign.name) ?? "?"}" › ad group "${str(adGroup.name) ?? "?"}" › ${
          text ? `keyword "${text}" (${str(keyword.matchType) ?? "?"})` : "criterion"
        }`,
        status: str(criterion.status),
        negative: criterion.negative === true,
        cpcBidMicros: micros(criterion.cpcBidMicros),
        inheritedBidMicros: micros(adGroup.cpcBidMicros),
      };
    } else if (kind === "campaign_budget") {
      const budget = obj(row.campaignBudget);
      state = {
        ...base,
        name: str(budget.resourceName) ?? "",
        label: `Budget "${str(budget.name) ?? "?"}"`,
        status: str(budget.status),
        amountMicros: micros(budget.amountMicros),
        shared: budget.explicitlyShared === true,
      };
    } else {
      const rec = obj(row.recommendation);
      state = {
        ...base,
        name: str(rec.resourceName) ?? "",
        label: `Recommendation ${str(rec.type) ?? "?"}`,
        dismissed: rec.dismissed === true,
      };
    }
    if (state.name) out.set(state.name, state);
  }
  return out;
}

// --- the review -----------------------------------------------------------------

/** One change as the person is shown it: what it touches, before → after, and whether it may go ahead. */
export type ReviewedChange = {
  /** 1-based, as the person counts. */
  number: number;
  action: ChangeAction;
  /** The resource it changes, or for an add, the ad group or campaign it adds to. */
  target: string;
  label: string | null;
  /** The value now, in Google's units (status, micros), or null for an add. */
  before: string | null;
  /** The value after. */
  after: string;
  ok: boolean;
  /** Why it may not go ahead. */
  problem: string | null;
};

function money(m: number): string {
  return (m / 1_000_000).toFixed(2);
}

function raiseProblem(what: string, before: number, after: number): string | null {
  if (after <= before) return null;
  const max = Math.floor(before * (1 + MAX_RAISE));
  return after > max
    ? `raises the ${what} more than ${Math.round(MAX_RAISE * 100)}% in one change (${money(before)} → ${money(after)}; at most ${money(max)} now, more in a later change)`
    : null;
}

const MANUAL_BIDDING = new Set(["MANUAL_CPC"]);

/** Review each change against the current state of what it touches. */
export function reviewChanges(
  changes: GoogleAdsChange[],
  states: Map<string, ResourceState>,
): ReviewedChange[] {
  return changes.map((change, i) => {
    const target = stateTarget(change);
    const state = states.get(target) ?? null;
    const base = { number: i + 1, action: change.action, target, label: state?.label ?? null };
    const refuse = (before: string | null, after: string, problem: string): ReviewedChange => ({
      ...base,
      before,
      after,
      ok: false,
      problem,
    });
    const allow = (before: string | null, after: string): ReviewedChange => ({
      ...base,
      before,
      after,
      ok: true,
      problem: null,
    });
    if (!state) return refuse(null, "—", `not found in this account (${target})`);
    if (state.status === "REMOVED") return refuse(state.status, "—", "it has been removed and can't be changed");

    switch (change.action) {
      case "pause":
      case "enable": {
        const to = change.action === "pause" ? "PAUSED" : "ENABLED";
        if (state.kind === "ad_group_criterion" && state.negative) {
          return refuse(state.status, to, "it is a negative keyword, which has no on/off status to change");
        }
        if (state.status === to) return refuse(state.status, to, `it is already ${to.toLowerCase()}`);
        return allow(state.status, to);
      }
      case "set_budget": {
        const before = state.amountMicros;
        const after = String(change.amountMicros);
        if (state.shared) {
          return refuse(str(before), after, "it is a shared budget, which several campaigns spend from; change it in Google Ads");
        }
        if (before === null) return refuse(null, after, "Google didn't report its current amount");
        if (before === change.amountMicros) return refuse(String(before), after, "it is already that amount");
        const tooMuch = raiseProblem("budget", before, change.amountMicros);
        return tooMuch ? refuse(String(before), after, tooMuch) : allow(String(before), after);
      }
      case "set_bid": {
        const after = String(change.cpcBidMicros);
        if (state.kind === "ad_group_criterion" && state.negative) {
          return refuse(null, after, "it is a negative keyword, which has no bid");
        }
        if (!state.biddingStrategy || !MANUAL_BIDDING.has(state.biddingStrategy)) {
          return refuse(
            str(state.cpcBidMicros),
            after,
            `its campaign uses ${state.biddingStrategy ?? "an unknown"} bidding, where Google sets the bids; only manual CPC bids can be changed`,
          );
        }
        const own = state.cpcBidMicros && state.cpcBidMicros > 0 ? state.cpcBidMicros : null;
        const before = own ?? (state.inheritedBidMicros && state.inheritedBidMicros > 0 ? state.inheritedBidMicros : null);
        if (before === null) return refuse(null, after, "it has no current bid to compare with");
        if (own !== null && own === change.cpcBidMicros) return refuse(String(own), after, "it is already that bid");
        const tooMuch = raiseProblem("bid", before, change.cpcBidMicros);
        return tooMuch ? refuse(String(before), after, tooMuch) : allow(String(before), after);
      }
      case "add_keyword": {
        const after = `"${change.text}" (${change.matchType}), created PAUSED`;
        if (change.cpcBidMicros !== undefined) {
          if (!state.biddingStrategy || !MANUAL_BIDDING.has(state.biddingStrategy)) {
            return refuse(null, after, "its campaign doesn't use manual CPC bidding, so a keyword bid can't be set; leave cpc_bid_micros out");
          }
          const groupBid = state.cpcBidMicros && state.cpcBidMicros > 0 ? state.cpcBidMicros : null;
          if (groupBid !== null) {
            const tooMuch = raiseProblem("bid above the ad group's", groupBid, change.cpcBidMicros);
            if (tooMuch) return refuse(null, after, tooMuch);
          }
        }
        return allow(null, after);
      }
      case "add_negative_keyword":
        return allow(null, `negative "${change.text}" (${change.matchType})`);
      case "apply_recommendation":
      case "dismiss_recommendation": {
        if (state.dismissed) return refuse("DISMISSED", "—", "it has already been dismissed");
        return allow("OPEN", change.action === "apply_recommendation" ? "APPLIED" : "DISMISSED");
      }
    }
  });
}

// --- what Google is sent ----------------------------------------------------------

const OPERATION_KEY: Record<ResourceKind, string> = {
  campaign: "campaignOperation",
  ad_group: "adGroupOperation",
  ad_group_ad: "adGroupAdOperation",
  ad_group_criterion: "adGroupCriterionOperation",
  campaign_budget: "campaignBudgetOperation",
  recommendation: "",
};

/**
 * The `googleAds:mutate` operations for the changes that go through it (all
 * but recommendations, which have their own `recommendations:apply` /
 * `:dismiss`), in order, each with the number of the change it came from.
 * Field masks are lowerCamelCase, as proto3 JSON writes them.
 */
export function mutateOperations(changes: GoogleAdsChange[]): { number: number; operation: Json }[] {
  const out: { number: number; operation: Json }[] = [];
  changes.forEach((change, i) => {
    const number = i + 1;
    switch (change.action) {
      case "pause":
      case "enable": {
        const key = OPERATION_KEY[kindOf(change.resource)];
        const status = change.action === "pause" ? "PAUSED" : "ENABLED";
        out.push({ number, operation: { [key]: { update: { resourceName: change.resource, status }, updateMask: "status" } } });
        break;
      }
      case "set_budget":
        out.push({
          number,
          operation: {
            campaignBudgetOperation: {
              update: { resourceName: change.resource, amountMicros: String(change.amountMicros) },
              updateMask: "amountMicros",
            },
          },
        });
        break;
      case "set_bid": {
        const key = OPERATION_KEY[kindOf(change.resource)];
        out.push({
          number,
          operation: {
            [key]: { update: { resourceName: change.resource, cpcBidMicros: String(change.cpcBidMicros) }, updateMask: "cpcBidMicros" },
          },
        });
        break;
      }
      case "add_keyword":
        out.push({
          number,
          operation: {
            adGroupCriterionOperation: {
              create: {
                adGroup: change.adGroup,
                status: "PAUSED",
                keyword: { text: change.text, matchType: change.matchType },
                ...(change.cpcBidMicros ? { cpcBidMicros: String(change.cpcBidMicros) } : {}),
              },
            },
          },
        });
        break;
      case "add_negative_keyword":
        out.push({
          number,
          operation: change.adGroup
            ? {
                adGroupCriterionOperation: {
                  create: { adGroup: change.adGroup, negative: true, keyword: { text: change.text, matchType: change.matchType } },
                },
              }
            : {
                campaignCriterionOperation: {
                  create: { campaign: change.campaign, negative: true, keyword: { text: change.text, matchType: change.matchType } },
                },
              },
        });
        break;
      default:
        break;
    }
  });
  return out;
}

/** The recommendations a set applies and dismisses, each with its change number. */
export function recommendationChanges(changes: GoogleAdsChange[]): {
  apply: { number: number; resource: string }[];
  dismiss: { number: number; resource: string }[];
} {
  const apply: { number: number; resource: string }[] = [];
  const dismiss: { number: number; resource: string }[] = [];
  changes.forEach((change, i) => {
    if (change.action === "apply_recommendation") apply.push({ number: i + 1, resource: change.resource });
    if (change.action === "dismiss_recommendation") dismiss.push({ number: i + 1, resource: change.resource });
  });
  return { apply, dismiss };
}

// --- the preview token --------------------------------------------------------------

/** What a preview binds: who, which account, the exact set, and the state it was reviewed against. */
export type PreviewBinding = {
  tenantId: string;
  agentId: string;
  customerId: string;
  changes: GoogleAdsChange[];
  reviewed: ReviewedChange[];
};

function canonical(binding: PreviewBinding): string {
  return JSON.stringify([
    binding.tenantId,
    binding.agentId,
    binding.customerId,
    binding.changes,
    binding.reviewed.map((r) => [r.number, r.target, r.before, r.after]),
  ]);
}

function sign(secret: string, issuedAt: number, binding: PreviewBinding): string {
  return createHmac("sha256", secret).update(`${issuedAt}.${canonical(binding)}`).digest("base64url");
}

export function signPreview(secret: string, binding: PreviewBinding, now = Date.now()): string {
  return `${now}.${sign(secret, now, binding)}`;
}

export type PreviewCheck = { ok: true } | { ok: false; reason: "malformed" | "expired" | "mismatch" };

/**
 * Whether a token was issued for this exact set against this exact state, in
 * the last hour. "mismatch" covers a set edited since the preview AND an
 * account changed since: the apply re-reads the state, so a budget someone
 * moved in Google Ads in between signs differently.
 */
export function checkPreview(secret: string, token: unknown, binding: PreviewBinding, now = Date.now()): PreviewCheck {
  if (typeof token !== "string") return { ok: false, reason: "malformed" };
  const dot = token.indexOf(".");
  const issuedAt = Number(token.slice(0, dot));
  const sig = token.slice(dot + 1);
  if (dot <= 0 || !Number.isSafeInteger(issuedAt) || !sig) return { ok: false, reason: "malformed" };
  if (now - issuedAt > PREVIEW_TTL_MS || issuedAt > now + 60_000) return { ok: false, reason: "expired" };
  const expected = Buffer.from(sign(secret, issuedAt, binding));
  const given = Buffer.from(sig);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return { ok: false, reason: "mismatch" };
  return { ok: true };
}
