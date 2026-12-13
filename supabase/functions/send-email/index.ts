import { Webhook } from "https://esm.sh/standardwebhooks@1.0.0";

import {
  renderAuthEmail,
  resolveLocale,
  type AuthEmailData,
  type AuthUser,
} from "./templates.ts";

type SendEmailHookPayload = {
  user: AuthUser;
  email_data: AuthEmailData;
};

type ResendError = {
  message?: string;
  error?: string;
};

const resendApiKey = Deno.env.get("RESEND_API_KEY");
const resendFromEmail = Deno.env.get("RESEND_FROM_EMAIL");
const hookSecret = normalizeHookSecret(Deno.env.get("SEND_EMAIL_HOOK_SECRET"));
const supabaseUrl = Deno.env.get("SUPABASE_URL")?.replace(/\/+$/, "") ?? "";
const appUrl = Deno.env.get("APP_URL") ?? null;

Deno.serve(async (req) => {
  if (req.method !== "POST") {
    return json({ error: "method not allowed" }, 405);
  }
  if (!resendApiKey || !resendFromEmail || !hookSecret) {
    return json({ error: "email hook is not configured" }, 500);
  }

  const payloadText = await req.text();
  const headers = Object.fromEntries(req.headers);

  let payload: SendEmailHookPayload;
  try {
    payload = new Webhook(hookSecret).verify(
      payloadText,
      headers,
    ) as SendEmailHookPayload;
  } catch (error) {
    console.error("[send-email] invalid webhook signature", error);
    return json({ error: "invalid webhook signature" }, 401);
  }

  const email = payload.user.email;
  if (!email) {
    return json({ error: "missing recipient email" }, 400);
  }

  const locale = resolveLocale(payload.user);
  const confirmationUrl = confirmationUrlFor(payload.email_data);
  const rendered = renderAuthEmail({
    user: payload.user,
    emailData: payload.email_data,
    locale,
    confirmationUrl,
    appUrl,
  });

  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${resendApiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: resendFromEmail,
      to: [email],
      subject: rendered.subject,
      html: rendered.html,
      text: rendered.text,
    }),
  });

  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as ResendError | null;
    const message =
      body?.message ?? body?.error ?? `Resend HTTP ${response.status}`;
    console.error("[send-email] Resend delivery failed", message);
    return json({ error: message }, 502);
  }

  return json({});
});

function confirmationUrlFor(emailData: AuthEmailData): string {
  if (!supabaseUrl || !emailData.token_hash || !emailData.email_action_type) {
    return "";
  }
  const url = new URL("/auth/v1/verify", supabaseUrl);
  url.searchParams.set("token", emailData.token_hash);
  url.searchParams.set("type", emailData.email_action_type);
  if (emailData.redirect_to) {
    url.searchParams.set("redirect_to", emailData.redirect_to);
  }
  return url.toString();
}

function normalizeHookSecret(value: string | undefined): string | null {
  if (!value) return null;
  return value.replace(/^(v1,)?whsec_/, "");
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}
