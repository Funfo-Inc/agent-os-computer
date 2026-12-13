"use client";

import * as React from "react";
import { ArrowUpRight, AudioLines, BookOpen, BriefcaseBusiness, Code2, Compass, Film, Globe, Landmark, Layers, LayoutGrid, Palette, Plus, RefreshCw, Search, SearchX, X } from "lucide-react";
import { McpIcon, ToolsIcon } from "@/components/icons/emblems";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import type { CatalogTool, RuntimeMcpClient, ToolBundleInfo } from "../types";
import { AgentEditorError } from "./editor-error";
import { bundlePresentation, catalogToolCategory, matchesBundleSearch, matchesCatalogSearch, TOOL_CATALOG_CATEGORIES, type ToolCatalogCategory } from "./tool-catalog-data";

const CATEGORY_ICONS = {
  all: LayoutGrid,
  work: BriefcaseBusiness,
  research: Compass,
  create: Palette,
  developer: Code2,
  other: ToolsIcon,
  mcp: McpIcon,
};

const BUNDLE_ICONS: Record<string, typeof Globe> = {
  browser: Globe,
  note: BookOpen,
  "deep-research": Compass,
  zengin: Landmark,
  "video-editing": Film,
  "voice-production": AudioLines,
  "video-generation": Film,
};

function CatalogIcon({ bundleId, category }: { bundleId?: string; category: ToolCatalogCategory }) {
  const logo = bundleId ? bundlePresentation(bundleId).logo : undefined;
  const Icon = (bundleId && BUNDLE_ICONS[bundleId]) || CATEGORY_ICONS[category];
  return (
    <div className={cn(
      "flex size-11 shrink-0 items-center justify-center rounded-xl",
      logo ? "border bg-white p-2" : "bg-muted text-foreground/70",
      !logo && category === "research" && "bg-sky-500/10 text-sky-600 dark:text-sky-400",
      !logo && category === "create" && "bg-violet-500/10 text-violet-600 dark:text-violet-400",
      !logo && category === "work" && "bg-amber-500/10 text-amber-700 dark:text-amber-400",
    )}>
      {logo ? (
        // Local, decorative service marks; the adjacent label names the service.
        // eslint-disable-next-line @next/next/no-img-element
        <img src={logo} alt="" className="size-full rounded-sm object-contain" />
      ) : <Icon className="size-5" aria-hidden="true" />}
    </div>
  );
}

function CatalogCard({ name, description, icon, metadata, saving, onAdd }: {
  name: string;
  description: string;
  icon: React.ReactNode;
  metadata: React.ReactNode;
  saving: boolean;
  onAdd: () => void;
}) {
  const t = useT();
  return (
    <article className="group flex min-w-0 flex-col rounded-xl border bg-background p-4 transition-colors hover:border-foreground/20">
      <div className="flex items-center gap-3">
        {icon}
        <h4 className="min-w-0 break-words text-sm font-semibold leading-5">{name}</h4>
      </div>
      <p className="mt-3 mb-4 line-clamp-2 min-h-10 text-xs leading-5 text-muted-foreground" title={description}>
        {description}
      </p>
      <div className="mt-auto flex items-center justify-between gap-3">
        <span className="min-w-0 text-[11px] leading-4 text-muted-foreground">{metadata}</span>
        <Button type="button" variant="outline" className="h-8 gap-1.5 px-3 text-xs" onClick={onAdd} disabled={saving} aria-label={t("Add {name}", { name })}>
          <Plus className="size-3.5" aria-hidden="true" />
          {t("Add")}
        </Button>
      </div>
    </article>
  );
}

export function ToolCatalog({
  bundles, catalog, catalogById, clients, hasMcpClients,
  loading, fetching, sourcesError, outdated, error, saving,
  onRefresh, onConnect, onAddBundle, onAddTool, onAddTools, onAddClient, advanced,
}: {
  bundles: ToolBundleInfo[];
  catalog: CatalogTool[];
  catalogById: ReadonlyMap<string, CatalogTool>;
  clients: RuntimeMcpClient[];
  hasMcpClients: boolean;
  loading: boolean;
  fetching: boolean;
  sourcesError: string | null;
  outdated: boolean;
  error: string | null;
  saving: boolean;
  onRefresh: () => void;
  onConnect: () => void;
  onAddBundle: (bundle: ToolBundleInfo) => void;
  onAddTool: (id: string) => void;
  onAddTools: (ids: string[]) => void;
  onAddClient: (id: string) => void;
  advanced: React.ReactNode;
}) {
  const t = useT();
  const [category, setCategory] = React.useState<ToolCatalogCategory>("all");
  const [search, setSearch] = React.useState("");
  const scrollRef = React.useRef<HTMLDivElement>(null);
  const searchRef = React.useRef<HTMLInputElement>(null);
  React.useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0 });
  }, [category, search]);

  const searchedBundles = bundles.filter((bundle) => matchesBundleSearch(bundle, search, catalogById));
  const searchedTools = catalog.filter((tool) => matchesCatalogSearch(search, [tool.id, tool.label, tool.description, tool.category, t(tool.category)]));
  const searchedClients = clients.filter((client) => matchesCatalogSearch(search, [client.id, client.name, client.description]));
  const countFor = (id: ToolCatalogCategory) => {
    if (id === "mcp") return searchedClients.length;
    if (id === "all") return searchedBundles.length + searchedTools.length + searchedClients.length;
    return searchedBundles.filter((bundle) => bundlePresentation(bundle.id).category === id).length
      + searchedTools.filter((tool) => catalogToolCategory(tool) === id).length;
  };
  const visibleBundles = searchedBundles.filter((bundle) => category === "all" || bundlePresentation(bundle.id).category === category);
  const visibleTools = searchedTools.filter((tool) => category === "all" || catalogToolCategory(tool) === category);
  const visibleClients = category === "all" || category === "mcp" ? searchedClients : [];
  const toolGroups = new Map<string, CatalogTool[]>();
  for (const tool of visibleTools) {
    const key = tool.category || "Other";
    const group = toolGroups.get(key);
    if (group) group.push(tool);
    else toolGroups.set(key, [tool]);
  }
  const count = countFor(category);
  const hasQuery = Boolean(search.trim());
  const activeLabel = TOOL_CATALOG_CATEGORIES.find((item) => item.id === category)!.label;

  return (
    <div className="flex min-h-0 flex-1 flex-col @3xl:flex-row">
      <nav aria-label={t("Tool categories")} className="flex shrink-0 gap-1 overflow-x-auto border-b bg-muted/20 p-3 @3xl:w-52 @3xl:flex-col @3xl:overflow-y-auto @3xl:border-r @3xl:border-b-0 @3xl:p-4">
        <span className="mb-2 hidden px-3 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground @3xl:block">{t("Explore")}</span>
        {TOOL_CATALOG_CATEGORIES.map((item) => {
          const Icon = CATEGORY_ICONS[item.id];
          return (
            <button key={item.id} type="button" aria-pressed={category === item.id} onClick={() => setCategory(item.id)} className={cn(
              "flex shrink-0 items-center gap-2.5 rounded-lg px-3 py-2.5 text-left text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              category === item.id ? "bg-background font-medium text-foreground shadow-xs ring-1 ring-border" : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
              item.id === "mcp" && "@3xl:mt-4",
            )}>
              <Icon className="size-4 shrink-0" aria-hidden="true" />
              <span className="whitespace-nowrap @3xl:flex-1 @3xl:whitespace-normal">{t(item.label)}</span>
              <span className="hidden text-[10px] tabular-nums text-muted-foreground @3xl:inline">{loading ? "–" : countFor(item.id)}</span>
            </button>
          );
        })}
      </nav>

      <div className="@container/catalog flex min-h-0 min-w-0 flex-1 flex-col">
        <div className="flex shrink-0 items-center gap-2 border-b px-4 py-3 @lg/catalog:px-5">
          <div className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <Input ref={searchRef} value={search} onChange={(event) => setSearch(event.target.value)} placeholder={t("Search tools and skills...")} aria-label={t("Search tools and skills...")} className="h-10 border-transparent bg-muted/50 pr-9 pl-9 shadow-none" />
            {search ? (
              <Button type="button" variant="ghost" size="icon-sm" className="absolute top-1/2 right-1 -translate-y-1/2" aria-label={t("Clear search")} onClick={() => { setSearch(""); searchRef.current?.focus(); }}>
                <X className="size-3.5" />
              </Button>
            ) : null}
          </div>
          <Button type="button" variant="ghost" size="icon" onClick={onRefresh} disabled={fetching} aria-label={t("Refresh tool catalog")}>
            <RefreshCw className={cn("size-4 text-muted-foreground", fetching && "animate-spin")} />
          </Button>
        </div>

        <div ref={scrollRef} className="min-h-0 flex-1 space-y-6 overflow-y-auto overscroll-contain p-4 @lg/catalog:p-5" aria-busy={loading}>
          <AgentEditorError error={error} />
          {sourcesError ? <AgentEditorError error={t("Tool catalog unavailable ({error}). You can still add tools by ID or connect an MCP server.", { error: sourcesError })} /> : null}
          {outdated ? <p className="rounded-lg border bg-muted/30 p-3 text-xs leading-5 text-muted-foreground">{t("Tool catalog is not available for this agent yet. You can still connect an MCP server or add tool IDs below.")}</p> : null}

          <div className="flex items-start justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold">{t(activeLabel)}</h3>
              <p className="mt-1 text-xs leading-5 text-muted-foreground">
                {category === "mcp" ? t("Add tools from a connected server, or connect your own.") : t("Add a bundle to get its tools and skills together.")}
              </p>
            </div>
            <span role="status" className="shrink-0 pt-0.5 text-[11px] text-muted-foreground">{loading ? t("Loading...") : t("{count} available", { count })}</span>
          </div>

          {loading ? (
            <div className="grid gap-3 @lg/catalog:grid-cols-2">
              {Array.from({ length: 6 }, (_, index) => <Skeleton key={index} className="h-44 rounded-xl" />)}
            </div>
          ) : count === 0 ? (
            <div className="flex flex-col items-center px-4 py-10 text-center">
              <div className="mb-4 flex size-12 items-center justify-center rounded-2xl bg-muted text-muted-foreground">
                {category === "mcp" && !hasQuery ? <McpIcon className="size-6" /> : <SearchX className="size-6" />}
              </div>
              <p className="text-sm font-medium">
                {hasQuery ? t('No tools match "{query}".', { query: search.trim() }) : category === "mcp" ? (hasMcpClients ? t("All connected MCP servers are already attached.") : t("No MCP servers connected yet.")) : t("No more tools to add here")}
              </p>
              <p className="mt-2 max-w-xs text-xs leading-5 text-muted-foreground">{hasQuery ? t("Try another search or browse a different category.") : category === "mcp" ? t("Connect a server to give this agent access to its tools.") : t("Try another category to find more tools for this agent.")}</p>
              {hasQuery ? <Button type="button" variant="outline" className="mt-4" onClick={() => { setSearch(""); searchRef.current?.focus(); }}>{t("Clear search")}</Button> : null}
              {category === "mcp" ? <Button type="button" variant="outline" className="mt-4" onClick={onConnect}><Plus className="size-4" />{t("Connect MCP")}</Button> : null}
            </div>
          ) : (
            <>
              {visibleBundles.length > 0 ? (
                <section className="space-y-3" aria-label={t("Bundles")}>
                  <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground"><Layers className="size-3.5" aria-hidden="true" />{t("Bundles")}</div>
                  <div className="grid gap-3 @lg/catalog:grid-cols-2">
                    {visibleBundles.map((bundle) => <CatalogCard key={bundle.id} name={bundle.label} description={bundle.description} icon={<CatalogIcon bundleId={bundle.id} category={bundlePresentation(bundle.id).category} />} metadata={bundle.skills.length ? t("{tools} tools · {skills} skills", { tools: bundle.tools.length, skills: bundle.skills.length }) : t("{tools} tools", { tools: bundle.tools.length })} saving={saving} onAdd={() => onAddBundle(bundle)} />)}
                  </div>
                </section>
              ) : null}
              {Array.from(toolGroups, ([group, tools]) => (
                <section key={group} className="space-y-3" aria-label={t(group)}>
                  <div className="flex items-center justify-between gap-3">
                    <h4 className="text-xs font-medium text-muted-foreground">{t(group)}</h4>
                    {tools.length > 1 ? <Button type="button" variant="ghost" size="sm" disabled={saving} onClick={() => onAddTools(tools.map((tool) => tool.id))} aria-label={t("Attach all {count} {category} tools at once", { count: tools.length, category: t(group) })}><Plus className="size-3.5" />{t("Add all")}</Button> : null}
                  </div>
                  <div className="grid gap-3 @lg/catalog:grid-cols-2">
                    {tools.map((tool) => <CatalogCard key={tool.id} name={t(tool.label)} description={t(tool.description)} icon={<CatalogIcon category={catalogToolCategory(tool)} />} metadata={t("Tool")} saving={saving} onAdd={() => onAddTool(tool.id)} />)}
                  </div>
                </section>
              ))}
              {visibleClients.length > 0 ? (
                <section className="space-y-3" aria-label={t("Connected MCP servers")}>
                  <div className="flex items-center justify-between gap-3">
                    <h4 className="text-xs font-medium text-muted-foreground">{t("Connected MCP servers")}</h4>
                    <Button type="button" variant="ghost" size="sm" onClick={onConnect}><Plus className="size-3.5" />{t("Connect MCP")}</Button>
                  </div>
                  <div className="grid gap-3 @lg/catalog:grid-cols-2">
                    {visibleClients.map((client) => <CatalogCard key={client.id} name={client.name} description={client.description || Object.keys(client.servers).join(", ")} icon={<CatalogIcon category="mcp" />} metadata={t("MCP server")} saving={saving} onAdd={() => onAddClient(client.id)} />)}
                  </div>
                </section>
              ) : null}
            </>
          )}
          {advanced}
        </div>
        <div className="flex shrink-0 items-center justify-between gap-2 border-t px-4 py-3 text-xs text-muted-foreground @lg/catalog:px-5">
          <span>{t("Need another integration?")}</span>
          <Button type="button" variant="ghost" size="sm" onClick={onConnect}>{t("Connect MCP")}<ArrowUpRight className="size-3.5" /></Button>
        </div>
      </div>
    </div>
  );
}
