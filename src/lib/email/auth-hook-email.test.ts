import assert from "node:assert/strict";
import { test } from "node:test";

// The Deno hook imports with `.ts` extensions, which the root typecheck rejects,
// so it is loaded through a path tsc does not follow.
type RenderAuthEmail = (input: {
  user: { email?: string };
  emailData: { token?: string; email_action_type?: string; site_url?: string; redirect_to?: string };
  locale: "en" | "ja" | "zh-CN";
  confirmationUrl: string;
  appUrl?: string | null;
}) => { html: string };

const templatesPath = "../../../supabase/functions/send-email/templates.ts";

async function render(appUrl: string | null, redirectTo?: string): Promise<string> {
  const { renderAuthEmail } = (await import(templatesPath)) as { renderAuthEmail: RenderAuthEmail };
  return renderAuthEmail({
    user: { email: "someone@example.com" },
    emailData: {
      token: "123456",
      email_action_type: "magiclink",
      // What Supabase Auth actually sends: its own API URL, not the Site URL.
      site_url: "https://ref.supabase.co/auth/v1",
      redirect_to: redirectTo,
    },
    locale: "ja",
    confirmationUrl: "",
    appUrl,
  }).html;
}

test("the sign-in email's brand mark loads from the app, never the Auth API host", async () => {
  const configured = await render("https://www.agent-os.sh", "http://localhost:3000/");
  assert.ok(configured.includes('src="https://www.agent-os.sh/images/agent-os-mark-transparent.png"'));

  const fallback = await render(null, "https://www.agent-os.sh/");
  assert.ok(fallback.includes('src="https://www.agent-os.sh/images/agent-os-mark-transparent.png"'));

  const neither = await render(null);
  assert.ok(!neither.includes("<img"), "no app origin means the wordmark alone");
  for (const html of [configured, fallback, neither]) assert.ok(!html.includes("supabase.co"));
});
