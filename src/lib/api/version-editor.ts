import "server-only";
import { supabaseAdmin } from "@/lib/supabase/server";

export type VersionEditor = {
  kind: "user" | "agent" | "system";
  id?: string;
  name?: string;
};

/** Resolve from the authenticated caller, never from a browser-supplied name/id. */
export async function userVersionEditor(
  userId: string,
): Promise<VersionEditor> {
  const editor: VersionEditor = { kind: "user", id: userId };
  try {
    const { data } = await supabaseAdmin().auth.admin.getUserById(userId);
    const metadata = data.user?.user_metadata;
    const name =
      metadata?.full_name || metadata?.name || metadata?.display_name;
    if (typeof name === "string" && name.trim())
      editor.name = name.trim().slice(0, 200);
  } catch {
    /* The caller's stable ID is still recorded if profile lookup fails. */
  }
  return editor;
}
