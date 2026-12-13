import { redirect } from "next/navigation";

import { CreateComputerDialog } from "@/components/runtime/create-computer-dialog";
import { LocaleProvider, normalizeLocale } from "@/lib/i18n";
import { isLocalEdition } from "@/lib/local-edition";
import { supabaseServer } from "@/lib/supabase/server";
import { canCreateWorkspace, NEW_CLOUD_COMPUTER_PATH } from "@/lib/workspace-creation";

export default async function NewCloudComputerPage() {
  if (isLocalEdition()) redirect("/app");
  const sb = await supabaseServer();
  const { data: { user } } = await sb.auth.getUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(NEW_CLOUD_COMPUTER_PATH)}`);
  if (!canCreateWorkspace(user.email)) redirect("/app");

  return (
    <LocaleProvider initialLocale={normalizeLocale(user.user_metadata?.locale)}>
      <CreateComputerDialog />
    </LocaleProvider>
  );
}
