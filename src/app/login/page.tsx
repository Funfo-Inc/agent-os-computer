import { redirect } from "next/navigation";

import { postLoginPath } from "@/lib/auth/redirect";
import { LoginForm } from "@/components/auth/login-form";
import { LoginLegalLinks, LoginPageCopy } from "@/components/auth/login-page-copy";
import { MacCloudSignInNote } from "@/components/shell/mac-place-switch";
import { isLocalEdition } from "@/lib/local-edition";
import { supabaseServer } from "@/lib/supabase/server";

import styles from "./page.module.css";

export const dynamic = "force-dynamic";

type SearchParams = Promise<{ next?: string }>;

export default async function LoginPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  const { next } = await searchParams;

  // If we're already signed in, just go through. The login page is the
  // authentication entry point; explicit return paths win over /app.
  const supabase = await supabaseServer();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (user) redirect(postLoginPath(next));

  // A local edition has no emailed code: its one owner is signed in directly,
  // and sent on to the page that was asked for.
  if (isLocalEdition()) {
    const onward = postLoginPath(next);
    redirect(onward === "/app" ? "/api/local/enter" : `/api/local/enter?next=${encodeURIComponent(onward)}`);
  }

  return (
    <main className={`${styles.page} relative flex items-center justify-center`}>
      <div className="relative w-full max-w-sm space-y-6">
        <div className="space-y-6 rounded-2xl border bg-background p-6 shadow-sm">
          <header className="flex flex-col items-center gap-3 text-center">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/images/agent-os-mark.svg"
              alt="Agent OS"
              className="h-14 w-14 [image-rendering:pixelated]"
            />
            <div className="space-y-1">
              <LoginPageCopy />
            </div>
          </header>

          <LoginForm next={next} />
        </div>

        <MacCloudSignInNote />

        <LoginLegalLinks />

        <p className="select-none text-center text-[11px] leading-none uppercase tracking-[0.22em] text-muted-foreground/60">
          Agent OS · 2026
        </p>
      </div>
    </main>
  );
}
