import {
  EMAIL_BRAND as BRAND,
  emailButton,
  emailCode,
  emailLayout,
  emailNote,
  emailPanel,
} from "../_shared/email-layout.ts";

export type Locale = "en" | "ja" | "zh-CN";

export type AuthEmailAction =
  | "signup"
  | "invite"
  | "magiclink"
  | "recovery"
  | "email_change"
  | "email"
  | "reauthentication"
  | "password_changed_notification"
  | "email_changed_notification"
  | "phone_changed_notification"
  | "identity_linked_notification"
  | "identity_unlinked_notification"
  | "mfa_factor_enrolled_notification"
  | "mfa_factor_unenrolled_notification"
  | string;

export type AuthEmailData = {
  token?: string;
  token_hash?: string;
  redirect_to?: string;
  email_action_type?: AuthEmailAction;
  site_url?: string;
  token_new?: string;
  token_hash_new?: string;
  old_email?: string;
  old_phone?: string;
  provider?: string;
  factor_type?: string;
};

export type AuthUser = {
  email?: string;
  user_metadata?: Record<string, unknown> | null;
};

export type RenderedEmail = {
  subject: string;
  html: string;
  text: string;
};

type RenderInput = {
  user: AuthUser;
  emailData: AuthEmailData;
  locale: Locale;
  confirmationUrl: string;
  /** The app origin from the function's `APP_URL` secret, when set. */
  appUrl?: string | null;
};

const DEFAULT_WORKSPACE_NAME = {
  en: "your agent computer",
  ja: "エージェントコンピューター",
  "zh-CN": "你的智能体电脑",
} satisfies Record<Locale, string>;

export function normalizeLocale(value: unknown): Locale {
  if (typeof value !== "string") return "ja";
  const normalized = value.trim();
  if (normalized === "zh" || normalized.toLowerCase() === "zh-cn") return "zh-CN";
  if (normalized === "en" || normalized === "ja") return normalized;
  return "ja";
}

export function resolveLocale(user: AuthUser): Locale {
  const metadata = user.user_metadata ?? {};
  return normalizeLocale(metadata.locale ?? metadata.invite_locale);
}

/**
 * The app origin the brand mark is served from: the `APP_URL` secret, else the
 * redirect target (Supabase Auth fills it with the request's allow-listed
 * redirect or Referer, falling back to the dashboard Site URL). Never
 * `site_url`: despite the name it is the Auth API's own URL
 * (`https://<ref>.supabase.co/auth/v1`), which serves no images.
 */
function appOrigin(appUrl: string | null | undefined, emailData: AuthEmailData): string | null {
  for (const candidate of [appUrl, emailData.redirect_to]) {
    if (!candidate) continue;
    try {
      const url = new URL(candidate);
      if (url.protocol === "https:" || url.protocol === "http:") return url.origin;
    } catch {
      // not a URL; try the next one
    }
  }
  return null;
}

export function renderAuthEmail(input: RenderInput): RenderedEmail {
  const action = input.emailData.email_action_type ?? "magiclink";
  if (action === "invite") return renderInviteEmail(input);
  if (action === "magiclink" || action === "email" || action === "signup") {
    return renderOtpEmail(input);
  }
  return renderGenericEmail(input);
}

function renderOtpEmail({
  user,
  emailData,
  locale,
  appUrl,
}: RenderInput): RenderedEmail {
  const token = emailData.token ?? "";
  const email = user.email ?? "";
  const copy = {
    en: {
      subject: `Your ${BRAND} sign-in code: ${token}`,
      title: `Sign in to ${BRAND}`,
      intro: "Enter this code in the sign-in screen to finish.",
      expires: "Code expires in 60 minutes.",
      footer: `You're receiving this because someone tried to sign in as ${email}. If that wasn't you, you can ignore this email.`,
      preheader: `Your sign-in code is ${token}.`,
    },
    ja: {
      subject: `${BRAND} のサインインコード: ${token}`,
      title: `${BRAND} にサインイン`,
      intro: "サインイン画面でこのコードを入力してください。",
      expires: "コードの有効期限は60分です。",
      footer: `${email} としてサインインしようとしたため、このメールを送信しています。心当たりがない場合は、このメールを無視してください。`,
      preheader: `サインインコードは ${token} です。`,
    },
    "zh-CN": {
      subject: `你的 ${BRAND} 登录验证码: ${token}`,
      title: `登录 ${BRAND}`,
      intro: "请在登录页面输入此验证码以完成登录。",
      expires: "验证码将在60分钟后过期。",
      footer: `你收到这封邮件，是因为有人尝试使用 ${email} 登录。如果这不是你本人操作，可以忽略此邮件。`,
      preheader: `你的登录验证码是 ${token}。`,
    },
  } satisfies Record<Locale, Record<string, string>>;

  const selected = copy[locale];
  return {
    subject: selected.subject,
    text: [
      selected.title,
      "",
      selected.intro,
      token,
      selected.expires,
      "",
      selected.footer,
    ]
      .filter(Boolean)
      .join("\n"),
    html: emailLayout({
      lang: locale,
      preheader: selected.preheader,
      title: selected.title,
      intro: selected.intro,
      body: emailCode(token) + emailNote(selected.expires),
      footer: selected.footer,
      appUrl: appOrigin(appUrl, emailData),
    }),
  };
}

function renderInviteEmail({
  user,
  emailData,
  locale,
  confirmationUrl,
  appUrl,
}: RenderInput): RenderedEmail {
  const metadata = user.user_metadata ?? {};
  const workspaceName =
    stringValue(metadata.workspace_name) ?? DEFAULT_WORKSPACE_NAME[locale];
  const role = stringValue(metadata.invited_role);
  const email = user.email ?? "";
  const copy = {
    en: {
      subject: `You're invited to join ${workspaceName} on ${BRAND}`,
      title: "You've been invited to an agent computer",
      intro: `${BRAND} is where your team works alongside AI agents. Sign in to review this invitation from your notifications.`,
      workspaceLabel: "Agent computer",
      roleLine: role ? `You were invited as ${role}.` : "",
      cta: "Accept invitation",
      linkHelp: "This link opens sign-in and takes you to your notifications.",
      footer: `This invitation was sent to ${email}. If you weren't expecting it, you can ignore this email.`,
      preheader: `You've been invited to ${workspaceName}.`,
    },
    ja: {
      subject: `${BRAND} の ${workspaceName} に招待されました`,
      title: "エージェントコンピューターに招待されました",
      intro: `${BRAND} は、チームと AI エージェントがともに働く場所です。サインインして通知から招待を確認してください。`,
      workspaceLabel: "エージェントコンピューター",
      roleLine: role ? `ロール: ${role}` : "",
      cta: "招待を確認する",
      linkHelp: "このリンクを開くとサインイン後に通知画面へ移動します。",
      footer: `この招待は ${email} 宛てに送信されました。心当たりがない場合は、このメールを無視してください。`,
      preheader: `${workspaceName} に招待されています。`,
    },
    "zh-CN": {
      subject: `你已受邀加入 ${BRAND} 上的 ${workspaceName}`,
      title: "你已受邀加入一台智能体电脑",
      intro: `${BRAND} 是团队与 AI 智能体并肩协作的地方。请登录并在通知中查看此邀请。`,
      workspaceLabel: "智能体电脑",
      roleLine: role ? `邀请角色: ${role}` : "",
      cta: "接受邀请",
      linkHelp: "此链接会打开登录页，并在登录后进入通知页面。",
      footer: `此邀请已发送至 ${email}。如果你没有预期收到此邀请，可以忽略此邮件。`,
      preheader: `你已受邀加入 ${workspaceName}。`,
    },
  } satisfies Record<Locale, Record<string, string>>;

  const selected = copy[locale];
  return {
    subject: selected.subject,
    text: [
      selected.title,
      "",
      selected.intro,
      selected.roleLine,
      "",
      `${selected.workspaceLabel}: ${workspaceName}`,
      "",
      selected.linkHelp,
      confirmationUrl,
      "",
      selected.footer,
    ]
      .filter(Boolean)
      .join("\n"),
    html: emailLayout({
      lang: locale,
      preheader: selected.preheader,
      title: selected.title,
      intro: selected.intro,
      body:
        emailPanel({ label: selected.workspaceLabel, value: workspaceName, note: selected.roleLine }) +
        (confirmationUrl ? emailButton({ label: selected.cta, href: confirmationUrl }) : ""),
      footer: selected.footer,
      appUrl: appOrigin(appUrl, emailData),
    }),
  };
}

function renderGenericEmail({
  user,
  emailData,
  locale,
  confirmationUrl,
  appUrl,
}: RenderInput): RenderedEmail {
  const token = emailData.token ?? "";
  const tokenNew = emailData.token_new ?? "";
  const email = user.email ?? "";
  const copy = {
    en: {
      subject: `${BRAND} account verification`,
      title: `${BRAND} account verification`,
      intro: "Use the code or link below to finish this account action.",
      cta: "Continue",
      footer: `This email was sent to ${email}. If you did not request this, you can ignore this email.`,
    },
    ja: {
      subject: `${BRAND} アカウント確認`,
      title: `${BRAND} アカウント確認`,
      intro: "以下のコードまたはリンクを使用して、アカウント操作を完了してください。",
      cta: "続行する",
      footer: `このメールは ${email} 宛てに送信されました。心当たりがない場合は、このメールを無視してください。`,
    },
    "zh-CN": {
      subject: `${BRAND} 账户验证`,
      title: `${BRAND} 账户验证`,
      intro: "请使用下面的验证码或链接完成此账户操作。",
      cta: "继续",
      footer: `此邮件已发送至 ${email}。如果这不是你本人请求，可以忽略此邮件。`,
    },
  } satisfies Record<Locale, Record<string, string>>;

  const selected = copy[locale];
  const codes = [token, tokenNew].filter(Boolean);
  return {
    subject: selected.subject,
    text: [
      selected.title,
      "",
      selected.intro,
      ...codes,
      confirmationUrl,
      "",
      selected.footer,
    ]
      .filter(Boolean)
      .join("\n"),
    html: emailLayout({
      lang: locale,
      preheader: selected.subject,
      title: selected.title,
      intro: selected.intro,
      body:
        codes.map(emailCode).join("") +
        (confirmationUrl ? emailButton({ label: selected.cta, href: confirmationUrl }) : ""),
      footer: selected.footer,
      appUrl: appOrigin(appUrl, emailData),
    }),
  };
}

function stringValue(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}
