import type { CatalogTool, ToolBundleInfo } from "../types";

export const TOOL_CATALOG_CATEGORIES = [
  { id: "all", label: "Browse all" },
  { id: "work", label: "Work & business" },
  { id: "research", label: "Research & browsing" },
  { id: "create", label: "Create & publish" },
  { id: "developer", label: "Developer tools" },
  { id: "other", label: "Agent tools" },
  { id: "mcp", label: "MCP servers" },
] as const;

export type ToolCatalogCategory = (typeof TOOL_CATALOG_CATEGORIES)[number]["id"];
type ItemCategory = Exclude<ToolCatalogCategory, "all" | "mcp">;

// Presentation only: the agent computer still owns bundle membership.
const BUNDLE_PRESENTATION: Record<string, { category: ItemCategory; logo?: string }> = {
  browser: { category: "research" },
  note: { category: "create" },
  "google-workspace": { category: "work", logo: "/logo/google.jpg" },
  lark: { category: "work", logo: "/logo/lark.png" },
  github: { category: "developer", logo: "/logo/github.svg" },
  "claude-code": { category: "developer", logo: "/logo/claude.svg" },
  codex: { category: "developer", logo: "/logo/chatgpt.webp" },
  salesforce: { category: "work", logo: "/logo/salesforce.png" },
  aws: { category: "developer", logo: "/logo/aws.svg" },
  supabase: { category: "developer", logo: "/logo/supabase.svg" },
  vercel: { category: "developer", logo: "/logo/vercel.svg" },
  cloudflare: { category: "developer", logo: "/logo/cloudflare.svg" },
  freee: { category: "work", logo: "/logo/freee.png" },
  "mf-expense": { category: "work", logo: "/logo/moneyforward.png" },
  "google-ads": { category: "work", logo: "/logo/googleads.svg" },
  "google-analytics": { category: "work", logo: "/logo/googleanalytics.svg" },
  "google-app-setup": { category: "work", logo: "/logo/google.jpg" },
  "web-search": { category: "research", logo: "/logo/exa.svg" },
  "deep-research": { category: "research" },
  zengin: { category: "work" },
  "meeting-minutes": { category: "work" },
  "video-editing": { category: "create" },
  "video-generation": { category: "create" },
  "voice-production": { category: "create" },
  office: { category: "work", logo: "/logo/office.png" },
  x: { category: "create", logo: "/logo/x.svg" },
  facebook: { category: "create", logo: "/logo/facebook.svg" },
  instagram: { category: "create", logo: "/logo/instagram.svg" },
  "meta-ads": { category: "work", logo: "/logo/meta.svg" },
  linkedin: { category: "create", logo: "/logo/linkedin.svg" },
  youtube: { category: "create", logo: "/logo/youtube.svg" },
  tiktok: { category: "create", logo: "/logo/tiktok.svg" },
  slack: { category: "work", logo: "/logo/slack.jpg" },
  line: { category: "work", logo: "/logo/line.jpg" },
  "google-business-profile": { category: "work", logo: "/logo/google.jpg" },
};

export function bundlePresentation(id: string) {
  return BUNDLE_PRESENTATION[id] ?? { category: "other" as const };
}

const TOOL_CATEGORIES: Record<string, ItemCategory> = {
  "Document processing": "work",
  "Web research": "research",
  "Business data": "work",
  Communication: "work",
  Lark: "work",
  "Google Business Profile": "work",
};

export function catalogToolCategory(tool: CatalogTool): ItemCategory {
  // Also gives older agent computers, which list individual tools, the same
  // platform categories when they report a known bundle id.
  return (tool.bundle && BUNDLE_PRESENTATION[tool.bundle]?.category) || TOOL_CATEGORIES[tool.category] || "other";
}

export function matchesCatalogSearch(query: string, values: readonly (string | undefined)[]) {
  const normalized = query.trim().toLocaleLowerCase();
  return !normalized || values.some((value) => value?.toLocaleLowerCase().includes(normalized));
}

export function matchesBundleSearch(
  bundle: ToolBundleInfo,
  query: string,
  catalog: ReadonlyMap<string, CatalogTool>,
) {
  return matchesCatalogSearch(query, [
    bundle.id, bundle.label, bundle.description, ...bundle.skills,
    ...bundle.tools.flatMap((id) => [id, catalog.get(id)?.label, catalog.get(id)?.description]),
  ]);
}
