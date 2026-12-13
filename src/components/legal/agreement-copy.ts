import type { Locale } from "@/lib/i18n/locales";

type AgreementCopy = {
  language: string;
  title: string;
  description: string;
  terms: string;
  privacy: string;
  acceptance: string;
  continue: string;
  decline: string;
  invalid: string;
  stale: string;
  failed: string;
};

export const AGREEMENT_COPY: Record<Locale, AgreementCopy> = {
  en: {
    language: "Language",
    title: "Before you continue",
    description: "Please review the Terms of Service and Privacy Policy for Agent OS. We record the version, language and time of your agreement.",
    terms: "Terms of Service",
    privacy: "Privacy Policy",
    acceptance: "I agree to the Terms of Service and Privacy Policy linked above.",
    continue: "Agree and continue",
    decline: "Sign out",
    invalid: "Please check the box to confirm your agreement.",
    stale: "The documents have changed. Please review the current versions before agreeing.",
    failed: "We couldn’t save your agreement. Please try again.",
  },
  ja: {
    language: "言語",
    title: "続ける前に",
    description: "Agent OSの利用規約とプライバシーポリシーをご確認ください。同意した版・言語・日時を記録します。",
    terms: "利用規約",
    privacy: "プライバシーポリシー",
    acceptance: "上記リンクの利用規約とプライバシーポリシーに同意します。",
    continue: "同意して続ける",
    decline: "サインアウト",
    invalid: "同意する場合はチェックボックスを選択してください。",
    stale: "文書が変更されました。同意する前に最新版をご確認ください。",
    failed: "同意を保存できませんでした。もう一度お試しください。",
  },
  "zh-CN": {
    language: "语言",
    title: "继续之前",
    description: "请阅读 Agent OS 的服务条款和隐私政策。我们会记录你同意的版本、语言和时间。",
    terms: "服务条款",
    privacy: "隐私政策",
    acceptance: "我同意上方链接中的服务条款和隐私政策。",
    continue: "同意并继续",
    decline: "退出登录",
    invalid: "请勾选复选框以确认同意。",
    stale: "文档已更改，请在同意前阅读当前版本。",
    failed: "无法保存你的同意记录，请重试。",
  },
};
