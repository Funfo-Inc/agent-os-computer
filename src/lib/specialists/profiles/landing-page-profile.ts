import type { Locale } from "@/lib/i18n/locales";
import { ASK_COPY_SNIPPET, askChipsHtml, specialistMarkSvg } from "../profile-card";

const copy = {
  en: {
    name: "Landing Page Lea", intro: "I build and maintain your Astro landing pages in your GitHub repository.",
    proof: "A headline in review", before: "Spring collection", after: "Find your spring hiking jacket",
    caption: "Review each revision at its own Cloudflare Workers link. You decide when that version goes live.",
    start: "Bring your repository, the address you want to use, and the blog or other pages you want to keep in place.",
    ask: "Try asking", prompts: ["Help me set up a landing page for my product.", "Update our headline and show me a preview."],
  },
  ja: {
    name: "ランディングページ Lea", intro: "お客様の GitHub リポジトリで Astro のランディングページを制作・更新します。",
    proof: "見出しのレビュー例", before: "春のコレクション", after: "春の山歩きに合うジャケットを探そう",
    caption: "Cloudflare Workers の版ごとのリンクで変更を確認できます。確認した版をいつ公開するかは、お客様が決めます。",
    start: "リポジトリ、使いたいアドレス、今の場所に残したいブログやページを教えてください。",
    ask: "こんな依頼をどうぞ", prompts: ["新商品のランディングページを作りたい。", "見出しを変更してプレビューを見せて。"],
  },
  "zh-CN": {
    name: "落地页 Lea", intro: "我在你的 GitHub 仓库中制作和维护 Astro 落地页。",
    proof: "标题修改示例", before: "春季系列", after: "挑一件适合春季徒步的夹克",
    caption: "每个版本都有自己的 Cloudflare Workers 预览链接。由你决定何时发布看过的版本。",
    start: "告诉我仓库、想使用的网址，以及需要保留在原处的博客或其他页面。",
    ask: "试着问", prompts: ["帮我为新产品做一个落地页。", "改一下首页标题，先给我看预览。"],
  },
};

export function landingPageProfile(locale: Locale): string {
  const s = copy[locale];
  return `<style>
    :root{--ink:#302c25;--muted:#605a4e;--paper:#fffdf7;--edge:#d8d1c2;--pencil:#80521c;--wash:#f7efd9}
    html.dark{--ink:#f4f0e7;--muted:#c5bca9;--paper:#24221e;--edge:#5d5749;--pencil:#ecca87;--wash:#373227}
    body{margin:0;color:var(--ink);background:var(--paper);font:15px/1.5 system-ui,sans-serif}
    article{max-width:42rem;padding:clamp(16px,4vw,28px)}header{display:flex;align-items:center;gap:12px}
    .mark{width:52px;flex:none}.mark svg{display:block;width:100%}h1{font-size:1.3rem;line-height:1.2;margin:0}
    header p{margin:4px 0 0;color:var(--muted)}figure{margin:20px 0;padding:16px 18px;border-inline-start:3px solid var(--pencil);background:var(--wash)}
    figcaption,h2{font:600 .85rem/1.4 system-ui,sans-serif;margin:0 0 9px;color:var(--muted)}
    del,ins{display:block;font-family:Georgia,serif}del{color:var(--muted)}ins{font-size:1.5rem;line-height:1.3;text-decoration-color:var(--pencil);text-underline-offset:4px}
    @media(prefers-reduced-motion:no-preference){ins{animation:proof-in .45s ease-out}@keyframes proof-in{from{opacity:0;transform:translateY(4px)}}}
    figure p{margin:12px 0 0}article>p{margin:16px 0}.ask{display:inline-block;border:1px solid var(--edge);border-radius:8px;padding:6px 10px;margin:0 6px 6px 0}
    .ask:focus-visible{outline:2px solid var(--pencil);outline-offset:2px}
  </style><article><header><span class="mark" aria-hidden="true">${specialistMarkSvg("landing-page")}</span>
  <div><h1>${s.name}</h1><p>${s.intro}</p></div></header><figure><figcaption>${s.proof}</figcaption>
  <del>${s.before}</del><ins>${s.after}</ins><p>${s.caption}</p></figure>
  <p>${s.start}</p><h2>${s.ask}</h2>${askChipsHtml(s.prompts)}</article>${ASK_COPY_SNIPPET}`;
}
