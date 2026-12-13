import { NextResponse, type NextRequest } from "next/server";

import { DEFAULT_LOCALE, normalizeLocale, SUPPORTED_LOCALES, type Locale } from "@/lib/i18n/locales";
import { avatarPathFromLegacyUrl, isAvatarPath } from "@/lib/r2/user-avatars";
import { supabaseServer } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;
const USERNAME_MAX = 48;
const AVATAR_URL_MAX = 2048;

type UserMetadata = {
  username?: unknown;
  full_name?: unknown;
  name?: unknown;
  avatar_url?: unknown;
  locale?: unknown;
};

type PatchBody = {
  username?: unknown;
  avatarUrl?: unknown;
  locale?: unknown;
};

export async function GET() {
  const sb = await supabaseServer();
  const {
    data: { user },
    error,
  } = await sb.auth.getUser();
  if (error || !user) {
    return NextResponse.json(
      { error: error?.message ?? "unauthorized" },
      { status: 401, headers: NO_STORE },
    );
  }

  return NextResponse.json({ profile: profileFromUser(user) }, { headers: NO_STORE });
}

export async function PATCH(request: NextRequest) {
  const sb = await supabaseServer();
  const {
    data: { user },
    error: userError,
  } = await sb.auth.getUser();
  if (userError || !user) {
    return NextResponse.json(
      { error: userError?.message ?? "unauthorized" },
      { status: 401, headers: NO_STORE },
    );
  }

  const body = (await request.json().catch(() => null)) as PatchBody | null;
  if (!body || typeof body !== "object") {
    return NextResponse.json(
      { error: "invalid JSON body" },
      { status: 400, headers: NO_STORE },
    );
  }

  const usernameResult = normalizeUsername(body.username);
  if (!usernameResult.ok) {
    return NextResponse.json(
      { error: usernameResult.error },
      { status: 400, headers: NO_STORE },
    );
  }
  const avatarResult = normalizeAvatarUrl(body.avatarUrl);
  if (!avatarResult.ok) {
    return NextResponse.json(
      { error: avatarResult.error },
      { status: 400, headers: NO_STORE },
    );
  }
  const localeResult = normalizeProfileLocale(body.locale);
  if (!localeResult.ok) {
    return NextResponse.json(
      { error: localeResult.error },
      { status: 400, headers: NO_STORE },
    );
  }

  const metadata: Record<string, string | null> = {};
  if ("username" in body) {
    metadata.username = usernameResult.value;
    metadata.full_name = usernameResult.value;
    metadata.name = usernameResult.value;
  }
  if ("avatarUrl" in body) {
    metadata.avatar_url = avatarResult.value;
  }
  if ("locale" in body) {
    metadata.locale = localeResult.value;
  }

  if (Object.keys(metadata).length === 0) {
    return NextResponse.json({ profile: profileFromUser(user) }, { headers: NO_STORE });
  }

  const { data, error } = await sb.auth.updateUser({ data: metadata });
  if (error || !data.user) {
    return NextResponse.json(
      { error: error?.message ?? "profile update failed" },
      { status: 502, headers: NO_STORE },
    );
  }

  return NextResponse.json(
    { profile: profileFromUser(data.user) },
    { headers: NO_STORE },
  );
}

function profileFromUser(user: {
  id: string;
  email?: string;
  user_metadata?: UserMetadata | null;
}) {
  const meta = user.user_metadata ?? {};
  const username =
    stringValue(meta.username) ??
    stringValue(meta.full_name) ??
    stringValue(meta.name) ??
    user.email?.split("@")[0] ??
    "";
  return {
    id: user.id,
    email: user.email ?? null,
    username,
    avatarUrl: stringValue(meta.avatar_url),
    locale: normalizeLocale(meta.locale),
  };
}

function stringValue(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function normalizeUsername(value: unknown):
  | { ok: true; value: string }
  | { ok: false; error: string } {
  if (typeof value !== "string") return { ok: true, value: "" };
  const trimmed = value.trim().replace(/\s+/g, " ");
  if (!trimmed) return { ok: false, error: "Username can't be empty." };
  if (trimmed.length > USERNAME_MAX) {
    return { ok: false, error: `Username must be ${USERNAME_MAX} characters or fewer.` };
  }
  return { ok: true, value: trimmed };
}

function normalizeAvatarUrl(value: unknown):
  | { ok: true; value: string | null }
  | { ok: false; error: string } {
  if (value === null) return { ok: true, value: null };
  if (value === undefined) return { ok: true, value: null };
  if (typeof value !== "string") return { ok: false, error: "Avatar URL must be a string." };
  const trimmed = value.trim();
  if (!trimmed) return { ok: true, value: null };
  if (trimmed.length > AVATAR_URL_MAX) {
    return { ok: false, error: `Avatar URL must be ${AVATAR_URL_MAX} characters or fewer.` };
  }
  // An uploaded picture is stored as our relative serving path, and a form
  // still holding the retired public r2.dev URL is moved onto it.
  if (isAvatarPath(trimmed)) return { ok: true, value: trimmed };
  const migrated = avatarPathFromLegacyUrl(trimmed);
  if (migrated) return { ok: true, value: migrated };
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: "Avatar URL must be a valid URL." };
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return { ok: false, error: "Avatar URL must start with http:// or https://." };
  }
  return { ok: true, value: parsed.toString() };
}

function normalizeProfileLocale(value: unknown):
  | { ok: true; value: Locale }
  | { ok: false; error: string } {
  if (value === undefined) return { ok: true, value: DEFAULT_LOCALE };
  const locale = normalizeLocale(value);
  if (locale !== value) {
    return {
      ok: false,
      error: `Language must be one of: ${SUPPORTED_LOCALES.join(", ")}.`,
    };
  }
  return { ok: true, value: locale };
}
