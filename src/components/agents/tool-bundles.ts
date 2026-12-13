import type { CatalogTool, ToolBundleInfo } from "./types";

/**
 * How the Tools screen reads the agent computer's tool bundles
 * (apps/mastra-runtime/src/bundles.ts, docs/tool-bundles.md): holding any tool
 * of a bundle gives the agent all of it, so a bundle is attached, shown and
 * removed as one item. The runtime makes the saved lists whole on every save;
 * these helpers make the screen's optimistic state match what that save will
 * return. Pure, so the rules are tested without rendering.
 */

/** The bundle each catalog tool travels in, by tool id. */
export function bundleIdsByTool(catalog: readonly CatalogTool[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const tool of catalog) if (tool.bundle) map.set(tool.id, tool.bundle);
  return map;
}

/** A bundle's own tools: the catalog tools that name it. */
export function ownBundleTools(bundleId: string, bundleOfTool: ReadonlyMap<string, string>): string[] {
  return [...bundleOfTool].filter(([, id]) => id === bundleId).map(([toolId]) => toolId);
}

/**
 * The bundles a tool list activates: any own tool held, plus what those bring
 * along (`includes`), in catalog order.
 */
export function activeBundleIds(
  toolIds: readonly string[],
  bundles: readonly ToolBundleInfo[],
  bundleOfTool: ReadonlyMap<string, string>,
): string[] {
  const byId = new Map(bundles.map((bundle) => [bundle.id, bundle]));
  const active = new Set<string>();
  const activate = (id: string) => {
    if (active.has(id) || !byId.has(id)) return;
    active.add(id);
    for (const next of byId.get(id)!.includes) activate(next);
  };
  for (const toolId of toolIds) {
    const id = bundleOfTool.get(toolId);
    if (id) activate(id);
  }
  return bundles.filter((bundle) => active.has(bundle.id)).map((bundle) => bundle.id);
}

/** A tool list with every bundle it touches made whole, the way the runtime saves it. Order-stable. */
export function withWholeBundles(
  toolIds: readonly string[],
  bundles: readonly ToolBundleInfo[],
  bundleOfTool: ReadonlyMap<string, string>,
): string[] {
  const next = [...toolIds];
  const held = new Set(next);
  const byId = new Map(bundles.map((bundle) => [bundle.id, bundle]));
  for (const id of activeBundleIds(toolIds, bundles, bundleOfTool)) {
    for (const toolId of byId.get(id)!.tools) {
      if (held.has(toolId)) continue;
      held.add(toolId);
      next.push(toolId);
    }
  }
  return next;
}

/** A tool list with one bundle attached. */
export function withBundle(
  toolIds: readonly string[],
  bundle: ToolBundleInfo,
  bundles: readonly ToolBundleInfo[],
  bundleOfTool: ReadonlyMap<string, string>,
): string[] {
  const held = new Set(toolIds);
  return withWholeBundles([...toolIds, ...bundle.tools.filter((id) => !held.has(id))], bundles, bundleOfTool);
}

/**
 * A tool list with one bundle taken off: everything it brings goes, then what
 * the agent's other bundles still need comes back (the save would put it back
 * anyway).
 */
export function withoutBundle(
  toolIds: readonly string[],
  bundle: ToolBundleInfo,
  bundles: readonly ToolBundleInfo[],
  bundleOfTool: ReadonlyMap<string, string>,
): string[] {
  const drop = new Set(bundle.tools);
  return withWholeBundles(
    toolIds.filter((id) => !drop.has(id)),
    bundles,
    bundleOfTool,
  );
}

export type AttachedToolGroups = {
  /** One card per active bundle, in catalog order. */
  bundles: Array<{
    bundle: ToolBundleInfo;
    /** Its own tools on the agent. */
    toolIds: string[];
    /** Active bundles that bring this one along: it can't be removed on its own. */
    keptBy: string[];
  }>;
  /** Tools outside every active bundle's own set, in the agent's order. */
  tools: Array<{
    id: string;
    /** Active bundles that bring this helper along: it can't be removed on its own. */
    comesWith: string[];
  }>;
};

/** The agent's tool list as the Tools screen shows it: bundles as cards, the rest one by one. */
export function groupAttachedTools(
  toolIds: readonly string[],
  bundles: readonly ToolBundleInfo[],
  bundleOfTool: ReadonlyMap<string, string>,
): AttachedToolGroups {
  const active = activeBundleIds(toolIds, bundles, bundleOfTool);
  const activeSet = new Set(active);
  const byId = new Map(bundles.map((bundle) => [bundle.id, bundle]));
  const groups: AttachedToolGroups = { bundles: [], tools: [] };
  for (const id of active) {
    const bundle = byId.get(id)!;
    const own = toolIds.filter((toolId) => bundleOfTool.get(toolId) === id);
    // A skill-only bundle (Office documents) has no tools for this screen.
    if (own.length === 0) continue;
    groups.bundles.push({
      bundle,
      toolIds: own,
      keptBy: active.filter((other) => other !== id && byId.get(other)!.includes.includes(id)),
    });
  }
  for (const toolId of toolIds) {
    const own = bundleOfTool.get(toolId);
    if (own && activeSet.has(own)) continue;
    groups.tools.push({
      id: toolId,
      comesWith: active.filter((id) => byId.get(id)!.tools.includes(toolId)),
    });
  }
  return groups;
}

/**
 * The bundles the Add tool dialog offers: not active yet, carrying tools of
 * their own (a skill-only bundle is attached from Skills), matching `query`.
 */
export function bundlesToOffer(
  toolIds: readonly string[],
  bundles: readonly ToolBundleInfo[],
  bundleOfTool: ReadonlyMap<string, string>,
  matches: (bundle: ToolBundleInfo) => boolean = () => true,
): ToolBundleInfo[] {
  const active = new Set(activeBundleIds(toolIds, bundles, bundleOfTool));
  return bundles.filter(
    (bundle) => !active.has(bundle.id) && ownBundleTools(bundle.id, bundleOfTool).length > 0 && matches(bundle),
  );
}
