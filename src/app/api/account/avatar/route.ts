import { randomUUID } from "node:crypto";

import { NextResponse, type NextRequest } from "next/server";

import { putObject } from "@/lib/r2/client";
import { avatarExtension, avatarPath, sniffAvatarImage, type AvatarImageType } from "@/lib/r2/user-avatars";
import { supabaseServer } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
export const maxDuration = 30;

const NO_STORE = { "Cache-Control": "no-store" } as const;
const MAX_AVATAR_BYTES = 2 * 1024 * 1024;
const CONTENT_TYPES = new Set<string>(["image/jpeg", "image/png", "image/webp"]);

export async function POST(request: NextRequest) {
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

  const form = await request.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) {
    return NextResponse.json(
      { error: "file is required" },
      { status: 400, headers: NO_STORE },
    );
  }
  if (file.size <= 0) {
    return NextResponse.json(
      { error: "file is empty" },
      { status: 400, headers: NO_STORE },
    );
  }
  if (file.size > MAX_AVATAR_BYTES) {
    return NextResponse.json(
      { error: "Avatar image must be 2 MB or smaller." },
      { status: 400, headers: NO_STORE },
    );
  }
  if (!CONTENT_TYPES.has(file.type)) {
    return NextResponse.json(
      { error: "Avatar image must be JPEG, PNG, or WebP." },
      { status: 400, headers: NO_STORE },
    );
  }
  const body = await file.arrayBuffer();
  // Store what the bytes are, not what the browser called them.
  const type: AvatarImageType | null = sniffAvatarImage(new Uint8Array(body));
  if (!type) {
    return NextResponse.json(
      { error: "Avatar image must be JPEG, PNG, or WebP." },
      { status: 400, headers: NO_STORE },
    );
  }

  // Served by /api/avatars/[userId]/[file]; the bucket itself is private.
  const name = `${randomUUID()}.${avatarExtension(type)}`;
  await putObject(`user-avatars/${user.id}/${name}`, body, { contentType: type });

  const avatarUrl = avatarPath(user.id, name);
  const { data, error } = await sb.auth.updateUser({
    data: { avatar_url: avatarUrl },
  });
  if (error || !data.user) {
    return NextResponse.json(
      { error: error?.message ?? "avatar metadata update failed" },
      { status: 502, headers: NO_STORE },
    );
  }

  return NextResponse.json({ avatarUrl }, { headers: NO_STORE });
}
