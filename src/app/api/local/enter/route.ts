import type { EmailOtpType } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";

import { postLoginPath } from "@/lib/auth/redirect";
import { isLocalEdition, localOwnerEmail } from "@/lib/local-edition";
import { localEnterAllowed } from "@/lib/local/enter-gate";
import { supabaseAdmin, supabaseServer } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/**
 * Local edition only: sign this machine's one owner in, with no email.
 *
 * The cloud signs people in with an emailed code. A local edition has no mail
 * service and one person, who is whoever can open the app on this machine. So
 * this makes sure that owner exists, mints a one-time sign-in token through the
 * admin API, spends it here to set the session cookies, and sends the browser
 * on to the app: to the page it asked for (`?next=`, a path of this app only),
 * or to the start. A page of the Mac app opened in Chrome arrives this way and
 * must land on the same page (the meeting recorder's "Open this page in …").
 *
 * In the Mac app, "whoever can open the app" means a request from the Mac: the
 * front door says so with a secret only it and this app hold, and a request
 * made inside the VM (where an agent's commands run) is refused
 * (`localEnterAllowed`).
 *
 * Answers 404 anywhere else, so it adds nothing to the cloud.
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  if (!isLocalEdition()) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }
  if (!localEnterAllowed(request.headers)) {
    return NextResponse.json(
      { error: "Only the person at this Mac is signed in here. Open Agent OS on the Mac." },
      { status: 403, headers: { "Cache-Control": "no-store" } },
    );
  }
  const email = localOwnerEmail();
  const admin = supabaseAdmin();

  // Make the owner on the first start. Every later start finds them there,
  // which the API reports as an error; that one is expected.
  const created = await admin.auth.admin.createUser({ email, email_confirm: true });
  if (created.error && !/already|registered|exists/i.test(created.error.message)) {
    return NextResponse.json({ error: created.error.message }, { status: 500 });
  }

  const { data, error: linkError } = await admin.auth.admin.generateLink({ type: "magiclink", email });
  const tokenHash = data?.properties?.hashed_token;
  if (linkError || !tokenHash) {
    return NextResponse.json(
      { error: linkError?.message ?? "no sign-in token returned" },
      { status: 500 },
    );
  }
  // The token says which kind it is; spend it as that kind.
  const type = (data.properties.verification_type as EmailOtpType | undefined) ?? "magiclink";

  const supabase = await supabaseServer();
  const { error } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type });
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
  // A relative address keeps the browser on the host it came in on. The session
  // cookie was just set for that host, and the dev server reports its origin as
  // `localhost` even when it was opened as 127.0.0.1.
  return new NextResponse(null, {
    status: 307,
    headers: { Location: postLoginPath(request.nextUrl.searchParams.get("next")) },
  });
}
