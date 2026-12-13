/**
 * The rules every OAuth callback applies before it trades the provider's code for a
 * token and saves it on an agent.
 *
 * A callback used to accept any browser that arrived with a link we had
 * issued: it never looked at who was signed in, and the link never expired.
 * So a person could start "Connect Google" for their own agent, send the link
 * to someone else, and that person, approving a genuine consent screen, would
 * connect THEIR account to the first person's agent without being told which
 * agent it was. Three rules close that:
 *
 *  1. A link lives fifteen minutes from when the connection was started.
 *  2. A browser signed in to Agent OS must be signed in as the person who
 *     started it. Anyone else is refused.
 *  3. A browser that is not signed in (a link an agent posted in Lark, opened
 *     on a phone; an embed, whose session never reaches this popup) is shown
 *     which agent, whose, and in which agent computer, and has to say yes.
 */
import { OAUTH_RESULT_CHANNEL } from "./popup-result";

/** How long a sign-in link works after the connection was started. */
export const OAUTH_LINK_TTL_MS = 15 * 60 * 1000;

/** What a signed `state` says about the connection it belongs to. */
export type OAuthStart = {
  /** The `provider` value of the pending `tenant_llm_oauth_creds` row. */
  provider: string;
  tenantId: string;
  /** The agent being connected; null for a person's own connection. */
  agentId: string | null;
  /** Who started it. */
  starterUserId: string;
  /** When it was started, if the library already knows; otherwise read from the pending row. */
  startedAt?: number | null;
};

export type OAuthVerdict = "proceed" | "expired" | "other_person" | "confirm";

/** The decision, apart from the lookups that feed it. */
export function oauthStartVerdict(input: {
  startedAt: number | null;
  now: number;
  sessionUserId: string | null;
  starterUserId: string;
  confirmed: boolean;
}): OAuthVerdict {
  // A pending connection with no start time is one made before links expired:
  // it is treated as expired, so the old never-finished links stop working.
  if (input.startedAt === null || !Number.isFinite(input.startedAt)) return "expired";
  if (input.now - input.startedAt > OAUTH_LINK_TTL_MS) return "expired";
  if (input.sessionUserId) {
    return input.sessionUserId === input.starterUserId ? "proceed" : "other_person";
  }
  return input.confirmed ? "proceed" : "confirm";
}

/**
 * The callback's parameters as a URL: the query string of a GET, or the form
 * the confirmation page posts back. Routes keep reading `url.searchParams`.
 */
export async function oauthCallbackUrl(request: Request): Promise<URL> {
  const url = new URL(request.url);
  if (request.method !== "POST") return url;
  const form = await request.formData().catch(() => null);
  const posted = new URL(url.origin + url.pathname);
  if (form) {
    for (const [key, value] of form.entries()) {
      if (typeof value === "string") posted.searchParams.set(key, value);
    }
  }
  return posted;
}

export type OAuthPageLocale = "en" | "ja" | "zh-CN";

export function oauthPageLocale(request: Request): OAuthPageLocale {
  const header = (request.headers.get("accept-language") ?? "").toLowerCase();
  const first = header.split(",")[0]?.trim() ?? "";
  if (first.startsWith("ja")) return "ja";
  if (first.startsWith("zh")) return "zh-CN";
  return "en";
}

export const OAUTH_PAGE_COPY: Record<
  OAuthPageLocale,
  {
    expiredTitle: string;
    expired: string;
    otherTitle: string;
    other: string;
    confirmTitle: (provider: string) => string;
    confirmLede: string;
    labelAccount: string;
    labelAgent: string;
    labelComputer: string;
    labelStartedBy: string;
    someone: string;
    afterAgent: string;
    afterPerson: string;
    warning: string;
    connect: string;
    cancel: string;
    close: string;
  }
> = {
  en: {
    expiredTitle: "This sign-in link has expired",
    expired: "A sign-in link works for 15 minutes. Go back and start the connection again.",
    otherTitle: "This link was started by someone else",
    other:
      "You are signed in to Agent OS as a different person from the one who started this connection. Sign in as them, or start the connection yourself from the agent's page.",
    confirmTitle: (provider) => `Connect ${provider}?`,
    confirmLede: "Check where your account will be connected before you continue.",
    labelAccount: "Account",
    labelAgent: "Agent",
    labelComputer: "Agent computer",
    labelStartedBy: "Started by",
    someone: "A member of this agent computer",
    afterAgent: "After you connect, this agent can act with your account.",
    afterPerson: "After you connect, agents in this agent computer can act with your account.",
    warning: "Only continue if you started this yourself, or you know and trust whoever sent you this link.",
    connect: "Connect",
    cancel: "Cancel",
    close: "You can close this window.",
  },
  ja: {
    expiredTitle: "このサインイン用リンクは期限切れです",
    expired: "サインイン用リンクの有効期間は 15 分です。元の画面に戻って、接続をやり直してください。",
    otherTitle: "このリンクは別の人が開始したものです",
    other:
      "この接続を開始した人とは別のアカウントで Agent OS にサインインしています。開始した本人としてサインインするか、エージェントのページからご自身で接続を開始してください。",
    confirmTitle: (provider) => `${provider} を接続しますか？`,
    confirmLede: "続行する前に、アカウントの接続先を確認してください。",
    labelAccount: "アカウント",
    labelAgent: "エージェント",
    labelComputer: "エージェントコンピューター",
    labelStartedBy: "開始した人",
    someone: "このエージェントコンピューターのメンバー",
    afterAgent: "接続すると、このエージェントがあなたのアカウントで操作できるようになります。",
    afterPerson: "接続すると、このエージェントコンピューターのエージェントがあなたのアカウントで操作できるようになります。",
    warning: "ご自身で開始した場合、またはこのリンクを送ってきた相手をよく知っていて信頼できる場合だけ続行してください。",
    connect: "接続する",
    cancel: "キャンセル",
    close: "このウィンドウは閉じてかまいません。",
  },
  "zh-CN": {
    expiredTitle: "此登录链接已过期",
    expired: "登录链接的有效期为 15 分钟。请返回并重新开始连接。",
    otherTitle: "此链接是由其他人发起的",
    other: "你当前登录 Agent OS 的账号与发起此连接的人不同。请以发起人的身份登录，或在智能体页面中自己发起连接。",
    confirmTitle: (provider) => `要连接 ${provider} 吗？`,
    confirmLede: "继续之前，请确认你的账号将连接到哪里。",
    labelAccount: "账号",
    labelAgent: "智能体",
    labelComputer: "智能体电脑",
    labelStartedBy: "发起人",
    someone: "此智能体电脑的一位成员",
    afterAgent: "连接后，此智能体即可使用你的账号进行操作。",
    afterPerson: "连接后，此智能体电脑中的智能体即可使用你的账号进行操作。",
    warning: "仅当这是你自己发起的，或者你了解并信任发送此链接的人时，才继续。",
    connect: "连接",
    cancel: "取消",
    close: "可以关闭此窗口。",
  },
};

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export const NO_STORE_HTML = { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } as const;

/**
 * The look of these pages: the sign-in screen's (`app/login`), since this is
 * the other place someone meets Agent OS without being signed in. The dotted
 * canvas, the bordered card with the brand mark above the title, the gradient
 * primary button, the amber notice and the small footer are that screen's;
 * the values are the app's own tokens from `globals.css`, light and dark.
 *
 * It is a plain response from a route handler, not a rendered page, so the
 * tokens are written out here and the theme follows the browser. The app's
 * web font is not reachable from here; the same fallback families are used.
 */
const PAGE_CSS = `
:root{color-scheme:light dark;--background:oklch(1 0 0);--foreground:oklch(0.145 0 0);--card:oklch(1 0 0);--muted:oklch(0.97 0 0);--muted-foreground:oklch(0.556 0 0);--border:oklch(0.922 0 0);--outline-bg:oklch(1 0 0);--outline-hover:oklch(0.97 0 0);--notice-text:#b45309;--radius:0.625rem;--button-primary-background:linear-gradient(115deg,#459fa5,#4a94da);--button-primary-foreground:#fff}
@media (prefers-color-scheme:dark){:root{--background:oklch(0.145 0 0);--foreground:oklch(0.985 0 0);--card:oklch(0.145 0 0);--muted:oklch(0.269 0 0);--muted-foreground:oklch(0.708 0 0);--border:oklch(1 0 0 / 10%);--outline-bg:oklch(1 0 0 / 4.5%);--outline-hover:oklch(1 0 0 / 7.5%);--notice-text:#fcd34d}}
*,*::before,*::after{box-sizing:border-box}
html{font-family:ui-sans-serif,system-ui,sans-serif,"Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji";-webkit-text-size-adjust:100%}
html:lang(ja){font-family:"Hiragino Sans","Noto Sans JP","Yu Gothic UI",Meiryo,ui-sans-serif,system-ui,sans-serif}
html:lang(zh){font-family:"PingFang SC","Noto Sans SC","Microsoft YaHei",ui-sans-serif,system-ui,sans-serif}
body{margin:0;color:var(--foreground);--surface:color-mix(in oklab,var(--muted) 30%,var(--background));--edge:color-mix(in srgb,var(--surface) 94%,black);background-color:var(--edge);background-image:radial-gradient(circle at 1px 1px,color-mix(in srgb,var(--muted-foreground) 18%,transparent) 1px,transparent 0),radial-gradient(ellipse at center,var(--surface) 40%,transparent 100%);background-size:16px 16px,100% 100%;background-repeat:repeat,no-repeat}
.page{min-height:100svh;display:flex;align-items:center;justify-content:center;padding:max(3rem,env(safe-area-inset-top)) max(1rem,env(safe-area-inset-right)) max(3rem,env(safe-area-inset-bottom)) max(1rem,env(safe-area-inset-left))}
.stack{width:100%;max-width:26rem;display:grid;gap:1.5rem}
.card{display:grid;gap:1.25rem;padding:1.5rem;border:1px solid var(--border);border-radius:calc(var(--radius) * 1.8);background:var(--card);box-shadow:0 1px 2px 0 rgb(0 0 0 / 0.05)}
.head{display:grid;justify-items:center;gap:.75rem;text-align:center}
.mark{width:3.5rem;height:3.5rem;image-rendering:pixelated}
h1{margin:0;font-size:1.125rem;line-height:1.75rem;font-weight:600;letter-spacing:-.025em}
.lede{margin:.25rem 0 0;font-size:.875rem;line-height:1.25rem;color:var(--muted-foreground);text-wrap:balance}
.facts{margin:0;border:1px solid var(--border);border-radius:var(--radius);overflow:hidden}
.facts div{display:flex;align-items:baseline;justify-content:space-between;gap:1rem;padding:.625rem .75rem}
.facts div+div{border-top:1px solid var(--border)}
.facts dt{flex:none;font-size:.75rem;line-height:1rem;color:var(--muted-foreground)}
.facts dd{margin:0;min-width:0;font-size:.875rem;line-height:1.25rem;font-weight:500;text-align:right;overflow-wrap:anywhere}
.after{margin:0;font-size:.75rem;line-height:1.125rem;color:var(--muted-foreground)}
.notice{margin:0;padding:.75rem;border:1px solid rgb(245 158 11 / 0.3);border-radius:calc(var(--radius) * 0.8);background:rgb(245 158 11 / 0.05);color:var(--notice-text);font-size:.75rem;line-height:1.125rem}
.actions{display:grid;gap:.5rem}
button{display:inline-flex;align-items:center;justify-content:center;width:100%;height:2.25rem;padding:0 .75rem;border:1px solid transparent;border-radius:var(--radius);font:inherit;font-size:.875rem;font-weight:500;cursor:pointer;transition:filter 150ms ease,background-color 150ms ease}
button:focus-visible{outline:2px solid var(--foreground);outline-offset:2px}
.primary{background:var(--button-primary-background);color:var(--button-primary-foreground)}
.primary:hover{filter:brightness(1.04)}
.outline{border-color:var(--border);background:var(--outline-bg);color:var(--foreground)}
.outline:hover{background:var(--outline-hover)}
.status{width:1.125rem;height:1.125rem;margin-right:.375rem;vertical-align:-.1875rem}
.status.ok{color:#1f8055}
.status.failed{color:var(--notice-text)}
.foot{margin:0;text-align:center;font-size:11px;line-height:1;letter-spacing:.22em;text-transform:uppercase;color:color-mix(in srgb,var(--muted-foreground) 60%,transparent);user-select:none}
`;

export function pageShell(input: { locale: OAuthPageLocale; title: string; card: string; script?: string }): string {
  return `<!doctype html>
<html lang="${input.locale}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${escapeHtml(input.title)} · Agent OS</title>
<style>${PAGE_CSS}</style>
</head>
<body>
<main class="page">
<div class="stack">
<div class="card">
${input.card}
</div>
<p class="foot">Agent OS · ${new Date().getUTCFullYear()}</p>
</div>
</main>${input.script ? `\n<script>${input.script}</script>` : ""}
</body>
</html>`;
}

export const head = (title: string, lede: string) => `<header class="head">
<img class="mark" src="/images/agent-os-mark.svg" alt="Agent OS" width="56" height="56">
<div>
<h1>${escapeHtml(title)}</h1>
<p class="lede">${escapeHtml(lede)}</p>
</div>
</header>`;

export const STATUS_ICON = {
  // lucide `circle-check` and `triangle-alert`, the icons the app uses for these states.
  ok: `<svg class="status ok" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/></svg>`,
  failed: `<svg class="status failed" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/></svg>`,
};

/**
 * Tell the app the sign-in finished: the window that opened this one, and
 * every page of this origin, for a browser that opened the sign-in as an
 * unrelated tab with no opener (`popup-result.ts`).
 */
function reportResultScript(messageType: string, ok: boolean): string {
  const result = `{ type: ${JSON.stringify(messageType)}, ok: ${ok ? "true" : "false"} }`;
  return `try { window.opener && window.opener.postMessage(${result}, "*"); } catch (e) {}
try { new BroadcastChannel(${JSON.stringify(OAUTH_RESULT_CHANNEL)}).postMessage(${result}); } catch (e) {}`;
}

/**
 * The page a callback ends on: connected, or why not. It tells the app and
 * then closes itself, as these pages always did; only the look is shared with
 * the confirmation page now.
 */
export function oauthResultPage(input: {
  ok: boolean;
  /** e.g. "Google Workspace connected" / "Google Workspace connection failed". */
  title: string;
  message: string;
  /** The `postMessage` type the opener listens for. */
  messageType: string;
  /** How long a failure stays up before the window closes itself. Default 6 seconds. */
  failedCloseMs?: number;
}): Response {
  const body = pageShell({
    locale: "en",
    title: input.title,
    card: `<header class="head">
<img class="mark" src="/images/agent-os-mark.svg" alt="Agent OS" width="56" height="56">
<div>
<h1>${input.ok ? STATUS_ICON.ok : STATUS_ICON.failed}${escapeHtml(input.title)}</h1>
<p class="lede">${escapeHtml(input.message)}</p>
</div>
</header>
<p class="after" style="text-align:center">You can close this window.</p>`,
    script: `${reportResultScript(input.messageType, input.ok)}
setTimeout(function () { window.close(); }, ${input.ok ? 1500 : (input.failedCloseMs ?? 6000)});`,
  });
  return new Response(body, { status: input.ok ? 200 : 400, headers: NO_STORE_HTML });
}

/** A refusal, telling the window that opened it that the connection failed. */
export function oauthRefusalPage(input: {
  locale?: OAuthPageLocale;
  title: string;
  message: string;
  messageType: string;
  close: string;
}): Response {
  const body = pageShell({
    locale: input.locale ?? "en",
    title: input.title,
    card: `${head(input.title, input.message)}
<p class="after" style="text-align:center">${escapeHtml(input.close)}</p>`,
    script: reportResultScript(input.messageType, false),
  });
  return new Response(body, { status: 400, headers: NO_STORE_HTML });
}

/** The page that asks a not-signed-in browser to say yes, naming what it is connecting to. */
export function oauthConfirmPage(input: {
  locale: OAuthPageLocale;
  providerLabel: string;
  agentName: string | null;
  computerName: string;
  starterName: string | null;
  /** Every parameter the provider sent, posted back unchanged with `confirm=1`. */
  params: URLSearchParams;
  action: string;
}): Response {
  const copy = OAUTH_PAGE_COPY[input.locale];
  const fields = [...input.params.entries()]
    .filter(([key]) => key !== "confirm")
    .map(([key, value]) => `<input type="hidden" name="${escapeHtml(key)}" value="${escapeHtml(value)}">`)
    .join("\n");
  const fact = (label: string, value: string) => `<div><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd></div>`;
  const facts = [
    fact(copy.labelAccount, input.providerLabel),
    ...(input.agentName ? [fact(copy.labelAgent, input.agentName)] : []),
    fact(copy.labelComputer, input.computerName),
    fact(copy.labelStartedBy, input.starterName ?? copy.someone),
  ].join("\n");
  const title = copy.confirmTitle(input.providerLabel);
  const body = pageShell({
    locale: input.locale,
    title,
    card: `${head(title, copy.confirmLede)}
<dl class="facts">
${facts}
</dl>
<p class="after">${escapeHtml(input.agentName ? copy.afterAgent : copy.afterPerson)}</p>
<p class="notice">${escapeHtml(copy.warning)}</p>
<form class="actions" method="post" action="${escapeHtml(input.action)}">
${fields}
<input type="hidden" name="confirm" value="1">
<button class="primary" type="submit">${escapeHtml(copy.connect)}</button>
<button class="outline" type="button" onclick="window.close()">${escapeHtml(copy.cancel)}</button>
</form>`,
  });
  return new Response(body, { status: 200, headers: NO_STORE_HTML });
}
