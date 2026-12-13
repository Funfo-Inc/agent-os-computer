import "server-only";

import { supabaseAdmin } from "@/lib/supabase/server";
import type {
  GlobalCatalogItemRow,
  Json,
  TenantCatalogInstallRow,
} from "@/lib/supabase/types";

export const GEMINI_URL_CONTEXT_CATALOG_SLUG = "gemini-url-context";
export const BRAVE_WEB_SEARCH_CATALOG_SLUG = "brave-web-search";
export const EXA_WEB_SEARCH_CATALOG_SLUG = "exa-web-search";
export const RESEND_SEND_EMAIL_CATALOG_SLUG = "resend-send-email";
export const GEMINI_URL_CONTEXT_RUNTIME_TOOL_ID = "gemini_url_context";
export const BRAVE_WEB_SEARCH_RUNTIME_TOOL_ID = "brave_web_search";
export const EXA_WEB_SEARCH_RUNTIME_TOOL_ID = "exa_web_search";
export const RESEND_SEND_EMAIL_RUNTIME_TOOL_ID = "send_email";

export type CatalogState = {
  items: GlobalCatalogItemRow[];
  installs: TenantCatalogInstallRow[];
  braveWebSearchItem: GlobalCatalogItemRow | null;
  braveWebSearchInstall: TenantCatalogInstallRow | null;
  exaWebSearchItem: GlobalCatalogItemRow | null;
  exaWebSearchInstall: TenantCatalogInstallRow | null;
  geminiUrlContextItem: GlobalCatalogItemRow | null;
  geminiUrlContextInstall: TenantCatalogInstallRow | null;
  resendSendEmailItem: GlobalCatalogItemRow | null;
  resendSendEmailInstall: TenantCatalogInstallRow | null;
};

export async function loadCatalogState(tenantId: string): Promise<CatalogState> {
  const admin = supabaseAdmin();
  const { data: items, error: itemError } = await admin
    .from("global_catalog_items")
    .select("*")
    .eq("disabled", false)
    .order("title", { ascending: true });
  if (itemError) throw new Error(itemError.message);

  const typedItems = (items ?? []) as GlobalCatalogItemRow[];
  const ids = typedItems.map((item) => item.id);
  const { data: installs, error: installError } = ids.length
    ? await admin
        .from("tenant_catalog_installs")
        .select("*")
        .eq("tenant_id", tenantId)
        .in("catalog_item_id", ids)
    : { data: [], error: null };
  if (installError) throw new Error(installError.message);

  const typedInstalls = (installs ?? []) as TenantCatalogInstallRow[];
  const braveWebSearchItem =
    typedItems.find((item) => item.slug === BRAVE_WEB_SEARCH_CATALOG_SLUG) ?? null;
  const braveWebSearchInstall = braveWebSearchItem
    ? typedInstalls.find((install) => install.catalog_item_id === braveWebSearchItem.id) ?? null
    : null;
  const exaWebSearchItem =
    typedItems.find((item) => item.slug === EXA_WEB_SEARCH_CATALOG_SLUG) ?? null;
  const exaWebSearchInstall = exaWebSearchItem
    ? typedInstalls.find((install) => install.catalog_item_id === exaWebSearchItem.id) ?? null
    : null;
  const geminiUrlContextItem =
    typedItems.find((item) => item.slug === GEMINI_URL_CONTEXT_CATALOG_SLUG) ?? null;
  const geminiUrlContextInstall = geminiUrlContextItem
    ? typedInstalls.find((install) => install.catalog_item_id === geminiUrlContextItem.id) ?? null
    : null;
  const resendSendEmailItem =
    typedItems.find((item) => item.slug === RESEND_SEND_EMAIL_CATALOG_SLUG) ?? null;
  const resendSendEmailInstall = resendSendEmailItem
    ? typedInstalls.find((install) => install.catalog_item_id === resendSendEmailItem.id) ?? null
    : null;

  return {
    items: typedItems,
    installs: typedInstalls,
    braveWebSearchItem,
    braveWebSearchInstall,
    exaWebSearchItem,
    exaWebSearchInstall,
    geminiUrlContextItem,
    geminiUrlContextInstall,
    resendSendEmailItem,
    resendSendEmailInstall,
  };
}

/**
 * Mark a first-party runtime tool as installed for this tenant. The actual code
 * ships inside the tenant runtime; attaching it to agents is handled by the
 * agent editor via `tool_names`.
 */
export async function ensureGeminiUrlContextCatalogInstalled(input: {
  tenantId: string;
}): Promise<TenantCatalogInstallRow> {
  const state = await loadCatalogState(input.tenantId);
  if (!state.geminiUrlContextItem) {
    throw new Error("Gemini URL context catalog item is missing");
  }

  return await upsertInstall({
    tenantId: input.tenantId,
    item: state.geminiUrlContextItem,
    status: "success",
    lastError: null,
    runtimeRef: GEMINI_URL_CONTEXT_RUNTIME_TOOL_ID,
    metadata: {
      stage: "installed",
      runtimeToolId: GEMINI_URL_CONTEXT_RUNTIME_TOOL_ID,
      model: "gemini-3.1-flash-lite",
      capabilities: ["urlContext"],
      requiredSecrets: ["GEMINI_API_KEY"],
      optionalSecrets: ["GOOGLE_GENERATIVE_AI_API_KEY"],
    },
  });
}

export async function ensureBraveWebSearchCatalogInstalled(input: {
  tenantId: string;
}): Promise<TenantCatalogInstallRow> {
  const state = await loadCatalogState(input.tenantId);
  if (!state.braveWebSearchItem) throw new Error("Brave web search catalog item is missing");

  return await upsertInstall({
    tenantId: input.tenantId,
    item: state.braveWebSearchItem,
    status: "success",
    lastError: null,
    runtimeRef: BRAVE_WEB_SEARCH_RUNTIME_TOOL_ID,
    metadata: {
      stage: "installed",
      runtimeToolId: BRAVE_WEB_SEARCH_RUNTIME_TOOL_ID,
      capabilities: ["webSearch"],
      requiredSecrets: ["BRAVE_SEARCH_API_KEY"],
    },
  });
}

export async function ensureExaWebSearchCatalogInstalled(input: {
  tenantId: string;
}): Promise<TenantCatalogInstallRow> {
  const state = await loadCatalogState(input.tenantId);
  if (!state.exaWebSearchItem) throw new Error("Exa web search catalog item is missing");

  return await upsertInstall({
    tenantId: input.tenantId,
    item: state.exaWebSearchItem,
    status: "success",
    lastError: null,
    runtimeRef: EXA_WEB_SEARCH_RUNTIME_TOOL_ID,
    metadata: {
      stage: "installed",
      runtimeToolId: EXA_WEB_SEARCH_RUNTIME_TOOL_ID,
      capabilities: ["webSearch"],
      requiredSecrets: ["EXA_API_KEY"],
    },
  });
}

export async function ensureResendSendEmailCatalogInstalled(input: {
  tenantId: string;
}): Promise<TenantCatalogInstallRow> {
  const state = await loadCatalogState(input.tenantId);
  if (!state.resendSendEmailItem) throw new Error("Send email catalog item is missing");

  return await upsertInstall({
    tenantId: input.tenantId,
    item: state.resendSendEmailItem,
    status: "success",
    lastError: null,
    runtimeRef: RESEND_SEND_EMAIL_RUNTIME_TOOL_ID,
    metadata: {
      stage: "installed",
      runtimeToolId: RESEND_SEND_EMAIL_RUNTIME_TOOL_ID,
      capabilities: ["sendEmail"],
      // Sends via the platform email service (/api/runtime/email/send);
      // no tenant secrets involved.
      platformService: "email",
    },
  });
}

async function upsertInstall(input: {
  tenantId: string;
  item: GlobalCatalogItemRow;
  status: TenantCatalogInstallRow["status"];
  lastError: string | null;
  runtimeRef?: string;
  mcpClientId?: string;
  metadata?: Record<string, unknown>;
}): Promise<TenantCatalogInstallRow> {
  const { data, error } = await supabaseAdmin()
    .from("tenant_catalog_installs")
    .upsert(
      {
        tenant_id: input.tenantId,
        catalog_item_id: input.item.id,
        installed_version: input.item.version,
        status: input.status,
        installed_at: input.status === "success" ? new Date().toISOString() : null,
        last_error: input.lastError,
        runtime_ref: input.runtimeRef ?? null,
        mcp_client_id: input.mcpClientId ?? null,
        metadata: (input.metadata ?? {}) as Json,
      },
      { onConflict: "tenant_id,catalog_item_id" },
    )
    .select("*")
    .single();
  if (error || !data) throw new Error(error?.message ?? "catalog install upsert failed");
  return data as TenantCatalogInstallRow;
}
