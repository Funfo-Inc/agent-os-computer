import type { Locale } from "@/lib/i18n/locales";

/**
 * The one email we send the owner of an agent computer a client created for
 * them (docs/client-api.md): it exists, here is where it is, and this is how
 * they get in. They did not ask us for it themselves, so it also says where
 * it came from. One variant per locale, like the seed copy.
 *
 * Pure: the test reads all three.
 */

type Copy = {
  subject: (computer: string) => string;
  intro: (computer: string) => string;
  how: (email: string) => string;
  open: string;
  why: string;
};

const COPY: Record<Locale, Copy> = {
  en: {
    subject: (computer) => `Your agent computer "${computer}" is ready`,
    intro: (computer) => `An Agent OS agent computer named "${computer}" has been set up for your organization, and you are its owner.`,
    how: (email) => `Sign in with ${email}. We email you a 6-digit code each time, so there is no password to set.`,
    open: "Open the agent computer",
    why: "You are getting this because the app your team uses asked Agent OS to create it for you. There you set up the agents your team talks to: their tools, their accounts and who can use them.",
  },
  ja: {
    subject: (computer) => `エージェントコンピューター「${computer}」の準備ができました`,
    intro: (computer) => `あなたの組織用に、Agent OS のエージェントコンピューター「${computer}」が作成されました。あなたがそのオーナーです。`,
    how: (email) => `${email} でサインインしてください。毎回 6 桁のコードをメールでお送りするので、パスワードの設定は不要です。`,
    open: "エージェントコンピューターを開く",
    why: "このメールは、チームでお使いのアプリが Agent OS に作成を依頼したためお送りしています。ここでは、チームが話しかけるエージェントのツール、接続するアカウント、利用できる人を設定します。",
  },
  "zh-CN": {
    subject: (computer) => `智能体电脑“${computer}”已经准备好`,
    intro: (computer) => `已经为你的组织创建了 Agent OS 的智能体电脑“${computer}”，你是它的所有者。`,
    how: (email) => `请用 ${email} 登录。每次登录我们都会把 6 位验证码发到这个邮箱，不需要设置密码。`,
    open: "打开智能体电脑",
    why: "你收到这封邮件，是因为你的团队使用的应用请 Agent OS 为你创建了它。在这里可以设置团队对话的智能体：它们的工具、连接的账号，以及谁可以使用它们。",
  },
};

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
}

export function ownerReadyEmail(input: { locale: Locale; computerName: string; url: string; email: string }): {
  subject: string;
  text: string;
  html: string;
} {
  const copy = COPY[input.locale] ?? COPY.ja;
  const lines = [copy.intro(input.computerName), copy.how(input.email), copy.why];
  return {
    subject: copy.subject(input.computerName),
    text: [lines[0], "", `${copy.open}: ${input.url}`, "", lines[1], "", lines[2]].join("\n"),
    html: [
      `<p>${escapeHtml(lines[0]!)}</p>`,
      `<p><a href="${escapeHtml(input.url)}">${escapeHtml(copy.open)}</a></p>`,
      `<p>${escapeHtml(lines[1]!)}</p>`,
      `<p style="color:#667">${escapeHtml(lines[2]!)}</p>`,
    ].join("\n"),
  };
}
