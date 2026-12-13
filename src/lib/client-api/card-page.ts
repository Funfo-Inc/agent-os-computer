import {
  escapeHtml,
  head,
  NO_STORE_HTML,
  pageShell,
  STATUS_ICON,
  type OAuthPageLocale,
} from "@/lib/oauth/callback-rules";

import type { CardLinkView } from "./cards";

/**
 * The page a person lands on from a connect card in a client's conversation
 * (docs/client-api.md). It says what is being connected to which agent, sends
 * them on to the service's own sign-in in a new tab, and stays open to say
 * when the account is connected.
 *
 * Plain HTML in the sign-in pages' shell (src/lib/oauth/callback-rules.ts):
 * the person is nobody's member, so nothing of the app is loaded for them.
 */

type Copy = {
  title: (service: string) => string;
  lede: (app: string) => string;
  labelAccount: string;
  labelAgent: string;
  labelComputer: string;
  labelNote: string;
  shared: string;
  go: (service: string) => string;
  waiting: string;
  connectedTitle: (service: string) => string;
  connected: (app: string) => string;
  expiredTitle: string;
  expired: (app: string) => string;
  unavailableTitle: string;
  unavailable: string;
  busyTitle: string;
  busy: string;
  missingTitle: string;
  missing: string;
  thisApp: string;
};

export const CARD_PAGE_COPY: Record<OAuthPageLocale, Copy> = {
  en: {
    title: (service) => `Connect ${service}`,
    lede: (app) => `An agent in ${app} asked for this account.`,
    labelAccount: "Account",
    labelAgent: "Agent",
    labelComputer: "Agent computer",
    labelNote: "What it is for",
    shared: "Everyone who can talk to this agent will be using the account you connect. Connect an account that is meant for that.",
    go: (service) => `Continue to ${service}`,
    waiting: "Waiting for you to finish signing in. Keep this page open.",
    connectedTitle: (service) => `${service} is connected`,
    connected: (app) => `You can close this page and go back to ${app}. The agent will carry on there.`,
    expiredTitle: "This link has expired",
    expired: (app) => `Press the card in ${app} again for a new link.`,
    unavailableTitle: "This can't be connected here",
    unavailable: "This account has to be connected in Agent OS, by the owner of the agent computer.",
    busyTitle: "Someone else is signing in",
    busy: "Another person is connecting this account right now. Try again in a few minutes.",
    missingTitle: "This link doesn't work",
    missing: "It may have been used up or mistyped. Press the card again for a new link.",
    thisApp: "the app",
  },
  ja: {
    title: (service) => `${service} を連携`,
    lede: (app) => `${app} のエージェントがこのアカウントを求めています。`,
    labelAccount: "アカウント",
    labelAgent: "エージェント",
    labelComputer: "エージェントコンピューター",
    labelNote: "用途",
    shared: "このエージェントと話せる全員が、連携したアカウントを使うことになります。そのためのアカウントを連携してください。",
    go: (service) => `${service} へ進む`,
    waiting: "サインインの完了を待っています。このページは開いたままにしてください。",
    connectedTitle: (service) => `${service} を連携しました`,
    connected: (app) => `このページを閉じて ${app} に戻ってください。エージェントがそこで続きを行います。`,
    expiredTitle: "このリンクは期限切れです",
    expired: (app) => `${app} でカードをもう一度押すと、新しいリンクが開きます。`,
    unavailableTitle: "ここでは連携できません",
    unavailable: "このアカウントは、エージェントコンピューターのオーナーが Agent OS で連携する必要があります。",
    busyTitle: "ほかの人がサインイン中です",
    busy: "ほかの人がいまこのアカウントを連携しています。数分後にもう一度お試しください。",
    missingTitle: "このリンクは使えません",
    missing: "使用済みか、間違っている可能性があります。カードをもう一度押して新しいリンクを開いてください。",
    thisApp: "アプリ",
  },
  "zh-CN": {
    title: (service) => `连接 ${service}`,
    lede: (app) => `${app} 里的一个智能体需要这个账号。`,
    labelAccount: "账号",
    labelAgent: "智能体",
    labelComputer: "智能体电脑",
    labelNote: "用途",
    shared: "所有能和这个智能体对话的人，都会用到你连接的账号。请连接一个适合这样用的账号。",
    go: (service) => `前往 ${service}`,
    waiting: "正在等待你完成登录。请不要关闭这个页面。",
    connectedTitle: (service) => `${service} 已连接`,
    connected: (app) => `可以关闭这个页面，回到 ${app}。智能体会在那里继续。`,
    expiredTitle: "这个链接已过期",
    expired: (app) => `在 ${app} 里再点一次卡片，就会打开新的链接。`,
    unavailableTitle: "这里无法连接",
    unavailable: "这个账号需要由智能体电脑的所有者在 Agent OS 里连接。",
    busyTitle: "有其他人正在登录",
    busy: "另一个人正在连接这个账号。请过几分钟再试。",
    missingTitle: "这个链接无法使用",
    missing: "它可能已经用过，或者地址有误。请再点一次卡片，打开新的链接。",
    thisApp: "应用",
  },
};

function html(body: string, status = 200): Response {
  return new Response(body, {
    status,
    headers: { ...NO_STORE_HTML, "Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex" },
  });
}

function notice(locale: OAuthPageLocale, kind: "ok" | "failed", title: string, message: string, status = 200): Response {
  // The icon sits in the heading, as on the sign-in result pages.
  const card = `<header class="head">
<img class="mark" src="/images/agent-os-mark.svg" alt="Agent OS" width="56" height="56">
<div>
<h1>${STATUS_ICON[kind]}${escapeHtml(title)}</h1>
<p class="lede">${escapeHtml(message)}</p>
</div>
</header>`;
  return html(pageShell({ locale, title, card }), status);
}

/** A link we do not know: no card, no names. */
export function cardLinkMissingPage(locale: OAuthPageLocale): Response {
  const copy = CARD_PAGE_COPY[locale];
  return notice(locale, "failed", copy.missingTitle, copy.missing, 404);
}

/**
 * While the person signs in, in the other tab, this page asks whether the
 * account is there yet. Asking is also what settles the card.
 */
function watchScript(statusPath: string): string {
  return `(function(){
var form=document.getElementById("go"),wait=document.getElementById("wait"),timer=null;
function check(){fetch(${JSON.stringify(statusPath)},{cache:"no-store"}).then(function(r){return r.json()}).then(function(b){
if(b.state==="connected"||b.state==="expired"||b.state==="gone"){location.reload();return}
timer=setTimeout(check,2500)}).catch(function(){timer=setTimeout(check,5000)})}
form.addEventListener("submit",function(){wait.hidden=false;if(!timer)timer=setTimeout(check,2500)});
document.addEventListener("visibilitychange",function(){if(!document.hidden&&timer){clearTimeout(timer);check()}});
})();`;
}

export function cardLinkPage(input: { locale: OAuthPageLocale; view: CardLinkView; token: string }): Response {
  const { locale, view } = input;
  const copy = CARD_PAGE_COPY[locale];
  const app = view.appName || copy.thisApp;
  if (view.state === "connected") return notice(locale, "ok", copy.connectedTitle(view.label), copy.connected(app));
  if (view.state === "expired") return notice(locale, "failed", copy.expiredTitle, copy.expired(app), 410);
  if (view.state === "unavailable") return notice(locale, "failed", copy.unavailableTitle, copy.unavailable, 409);

  const fact = (label: string, value: string) => `<div><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd></div>`;
  const facts = [
    fact(copy.labelAccount, view.label),
    fact(copy.labelAgent, view.agentName),
    fact(copy.labelComputer, view.computerName),
    ...(view.note ? [fact(copy.labelNote, view.note)] : []),
  ].join("\n");
  const base = `/api/connect/${encodeURIComponent(input.token)}`;
  const title = copy.title(view.label);
  return html(
    pageShell({
      locale,
      title,
      card: `${head(title, copy.lede(app))}
<dl class="facts">
${facts}
</dl>
<p class="notice">${escapeHtml(copy.shared)}</p>
<form class="actions" id="go" method="post" action="${escapeHtml(`${base}/start`)}" target="_blank" rel="noopener">
<button class="primary" type="submit">${escapeHtml(copy.go(view.label))}</button>
</form>
<p class="after" id="wait" hidden>${escapeHtml(copy.waiting)}</p>`,
      script: watchScript(`${base}/status`),
    }),
  );
}

/** Start could not send the person on: say why, in the tab it opened. */
export function cardLinkRefusalPage(
  locale: OAuthPageLocale,
  reason: "not_found" | "expired" | "connected" | "unavailable" | "busy",
  view: Pick<CardLinkView, "label" | "appName"> | null,
): Response {
  const copy = CARD_PAGE_COPY[locale];
  const app = view?.appName || copy.thisApp;
  if (reason === "connected" && view) return notice(locale, "ok", copy.connectedTitle(view.label), copy.connected(app));
  if (reason === "expired") return notice(locale, "failed", copy.expiredTitle, copy.expired(app), 410);
  if (reason === "unavailable") return notice(locale, "failed", copy.unavailableTitle, copy.unavailable, 409);
  if (reason === "busy") return notice(locale, "failed", copy.busyTitle, copy.busy, 409);
  return cardLinkMissingPage(locale);
}
