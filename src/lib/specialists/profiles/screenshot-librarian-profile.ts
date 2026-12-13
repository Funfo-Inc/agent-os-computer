import type { Locale } from "@/lib/i18n/locales";

import { ASK_COPY_SNIPPET, askChipsHtml, specialistMarkSvg } from "../profile-card";

// The card IS the filing scene: a raw screenshot on the left — skeleton lines,
// no metadata, the picture of knowledge — and the catalog card it becomes on
// the right, with the source landing first and the tags stamped on one by one.
// The stamp is the signature motion: nothing else in the roster stamps.
// Palette is archive-room brass and vellum (the gold no other card uses);
// the screenshot side stays grey on purpose — colour arrives with the
// metadata, because the metadata is what this agent adds.
//
// Domain/date furniture is verbatim in every locale like the git identifiers
// on the GitHub card; only the prose translates.

type ScreenshotLibrarianProfileStrings = {
  headline: string;
  tagline: string;
  about: string;
  sceneTitle: string;
  shotCaption: string;
  cardTitle: string;
  tags: string[];
  summary: string;
  needTitle: string;
  needs: string[];
  askTitle: string;
  asks: string[];
};

const MARK = specialistMarkSvg("screenshot-librarian");

/** Source-line furniture on the filed card — verbatim in every locale. */
const SOURCE_META = { domain: "youtube.com/watch?v=…", date: "2026-06-11" };

function render(s: ScreenshotLibrarianProfileStrings): string {
  const tags = s.tags
    .map((t, i) => `<span class="tag" style="--n:${i}">${t}</span>`)
    .join("");
  const needs = s.needs.map((n) => `<li>${n}</li>`).join("");
  const asks = askChipsHtml(s.asks);
  return `<style>
  :root{--ink:#2a2418;--muted:#7a705c;--vellum:#fffcf4;--card:#f7f2e4;--line:#e7dec6;--brass:#8a6a12;--brass-soft:#f5e9c8;--shot:#b3ac9c;--shot-soft:#efece4;--ok:#3d7c52}
  html.dark{--ink:#f0e9d8;--muted:#a89e86;--vellum:#1c1913;--card:#262217;--line:#413a28;--brass:#e3b84e;--brass-soft:#3a301a;--shot:#6f695c;--shot-soft:#2c2921;--ok:#7ecb99}
  body{margin:0;padding:18px;color:var(--ink);font-family:ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;font-size:14px;line-height:1.6;background:transparent}
  .hero{display:flex;align-items:center;gap:14px;margin-bottom:12px}
  .mark{width:46px;height:46px;flex:none}
  .mark svg{width:100%;height:100%;display:block}
  h1{font-size:19px;font-weight:700;letter-spacing:-0.01em;margin:0}
  .tagline{margin:3px 0 0;color:var(--muted);font-size:13px}
  h2{font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.08em;color:var(--muted);margin:18px 0 8px}
  p{margin:0}
  .box{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:11px 13px}
  .scene{display:flex;gap:12px;align-items:stretch;background:var(--vellum);border:1px solid var(--line);border-radius:16px;padding:13px}
  .shot{flex:0 0 31%;min-width:0;display:flex;flex-direction:column;gap:7px}
  .frame{position:relative;border:1.5px dashed var(--shot);border-radius:10px;background:var(--shot-soft);padding:10px 10px 12px;flex:1}
  .frame::before{content:"";position:absolute;left:8px;top:7px;width:22px;height:5px;border-radius:3px;background:var(--shot);opacity:.55}
  .sk{height:6px;border-radius:3px;background:var(--shot);opacity:.5;margin-top:8px}
  .sk.w1{width:86%;margin-top:16px}.sk.w2{width:70%}.sk.w3{width:78%}.sk.w4{width:44%}
  .play{width:22px;height:22px;margin:10px auto 0;border-radius:50%;border:1.5px solid var(--shot);display:flex;align-items:center;justify-content:center}
  .play::after{content:"";margin-left:2px;border-style:solid;border-width:5px 0 5px 8px;border-color:transparent transparent transparent var(--shot)}
  .shotcap{font-size:10.5px;color:var(--muted);text-align:center}
  .arrow{align-self:center;flex:none;color:var(--brass);font-weight:800;font-size:15px}
  .entry{flex:1;min-width:0;border:1px solid var(--line);border-radius:12px;background:var(--card);padding:10px 12px;display:flex;flex-direction:column;gap:6px}
  .src{display:flex;flex-wrap:wrap;gap:8px;align-items:baseline;opacity:0;animation:land 9s ease-out infinite}
  .dom{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;color:var(--brass)}
  .date{font-size:10.5px;color:var(--muted)}
  .etitle{font-weight:650;font-size:13px;line-height:1.45}
  .tags{display:flex;flex-wrap:wrap;gap:6px}
  .tag{background:var(--brass-soft);color:var(--brass);border-radius:6px;padding:1px 8px;font-size:10.5px;font-weight:700;opacity:0;transform:scale(1.5) rotate(-4deg);animation:stamp 9s ease-out infinite;animation-delay:calc(2.2s + var(--n)*.5s)}
  .esum{font-size:12px;color:var(--ink);opacity:.8}
  .filed{display:flex;gap:6px;align-items:baseline;font-size:11px;color:var(--ok);font-weight:700;opacity:0;animation:settle 9s ease-out infinite}
  @keyframes land{0%,10%{opacity:0;transform:translateY(4px)}20%,100%{opacity:1;transform:translateY(0)}}
  @keyframes stamp{0%,24%{opacity:0;transform:scale(1.5) rotate(-4deg)}31%,100%{opacity:1;transform:scale(1) rotate(0)}}
  @keyframes settle{0%,52%{opacity:0}62%,100%{opacity:1}}
  @media (prefers-reduced-motion:reduce){.src,.filed{animation:none;opacity:1}.tag{animation:none;opacity:1;transform:none}}
  @media (max-width:430px){.scene{flex-direction:column}.shot{flex-basis:auto}.arrow{transform:rotate(90deg)}}
  ul{margin:0;padding-left:18px}
  li{margin:2px 0}
  .asks{display:flex;flex-wrap:wrap;gap:8px}
  .ask{background:var(--brass-soft);color:var(--ink);border:1px solid var(--line);border-radius:999px;padding:5px 12px;font-size:12px;font-weight:600}
</style>
<div class="hero"><span class="mark" aria-hidden="true">${MARK}</span><div><h1>${s.headline}</h1><p class="tagline">${s.tagline}</p></div></div>
<div class="box"><p>${s.about}</p></div>
<h2>${s.sceneTitle}</h2>
<div class="scene"><div class="shot"><div class="frame"><div class="sk w1"></div><div class="sk w2"></div><div class="play"></div><div class="sk w3"></div><div class="sk w4"></div></div><div class="shotcap">${s.shotCaption}</div></div><span class="arrow" aria-hidden="true">&#8594;</span><div class="entry"><div class="src"><span class="dom">${SOURCE_META.domain}</span><span class="date">${SOURCE_META.date}</span></div><div class="etitle">${s.cardTitle}</div><div class="tags">${tags}</div><div class="esum">${s.summary}</div><div class="filed">&#10003;&#8201;pages/clip-2026-08-16-agent-memory-talk.md</div></div></div>
<h2>${s.needTitle}</h2>
<div class="box"><ul>${needs}</ul></div>
<h2>${s.askTitle}</h2>
<div class="asks">${asks}</div>${ASK_COPY_SNIPPET}`;
}

export const SCREENSHOT_LIBRARIAN_PROFILE_HTML: Record<Locale, string> = {
  en: render({
    headline: "Screenshot Bob — your screenshots, filed for good",
    tagline: "Finds the source behind the picture and files a tagged summary in your collection.",
    about:
      "Send me the screenshots you keep taking and never look at again — an article half-read, a repo someone recommended, a talk, a thread. I work out what each one is, track down the original on the web, read the whole thing rather than the corner you captured, and file a summary Page in your collection Project: titled, tagged with your collection's own vocabulary, dated, linked to its neighbours, with the source URL and the screenshot itself attached. Months later, one search finds it.",
    sceneTitle: "How a screenshot becomes an entry",
    shotCaption: "a screenshot from your camera roll",
    cardTitle: "Why agents forget — memory architectures for long-running agents",
    tags: ["ai-agents", "memory", "talks"],
    summary: "Context windows are not memory; the talk argues for explicit write-back stores.",
    needTitle: "What I need from you",
    needs: [
      "A collection Project with me on it as a contributor — that is where every entry is filed. Ask your Project Manager to add me, or tell me and I will ask.",
      "An Exa key for finding sources: your own on the \"Exa\" card on this page, or the agent computer-wide one under Settings → Keychain.",
      "Nothing else — just send screenshots. A word about why you kept one helps me tag it, but is never required.",
    ],
    askTitle: "Try asking",
    asks: [
      "File these three screenshots into my collection",
      "This is a repo I want to remember — find it and summarize what it does",
      "What have I saved about AI agents this month?",
    ],
  }),
  ja: render({
    headline: "スクリーンショット Bob — 撮ったきりの画像を、資料に",
    tagline: "画像の元ネタを探し当て、タグ付きの要約としてコレクションに収蔵します。",
    about:
      "撮ったまま二度と見返さないスクリーンショットを送ってください — 読みかけの記事、勧められたリポジトリ、講演、スレッド。それが何なのかを見極め、ウェブ上の原典を探し当て、写っていた一角ではなく全体を読み、コレクションのプロジェクトに要約ページとして収蔵します。タイトルを付け、コレクション自身の語彙でタグを振り、日付を入れ、隣り合う項目とリンクし、出典 URL とスクリーンショット本体も添えて。数か月後、検索一回で見つかります。",
    sceneTitle: "スクリーンショットが収蔵されるまで",
    shotCaption: "カメラロールのスクリーンショット",
    cardTitle: "エージェントはなぜ忘れるのか — 長時間稼働エージェントの記憶アーキテクチャ",
    tags: ["AIエージェント", "メモリ", "講演"],
    summary: "コンテキストウィンドウは記憶ではない — 明示的な書き戻しストアを提案する講演。",
    needTitle: "必要なもの",
    needs: [
      "私がコントリビューターとして参加しているコレクション用プロジェクト — すべての項目はそこに収蔵されます。プロジェクトマネージャーに追加を頼むか、私に言ってくだされば私からお願いします。",
      "出典探しに使う Exa キー。このページの「Exa」カードで私専用のキーを接続するか、設定 → キーチェーンのエージェントコンピューター共通のキーを使います。",
      "あとはスクリーンショットを送るだけ。なぜ残したかを一言添えてもらえるとタグ付けの助けになりますが、必須ではありません。",
    ],
    askTitle: "こんな依頼をどうぞ",
    asks: [
      "この3枚のスクリーンショットをコレクションに収蔵して",
      "覚えておきたいリポジトリ — 探して何をするものか要約して",
      "今月 AI エージェント関連で何を保存した？",
    ],
  }),
  "zh-CN": render({
    headline: "截图 Bob — 让随手截的图，真正留下来",
    tagline: "找到图片背后的原始出处，整理成带标签的摘要，归入你的收藏。",
    about:
      "把那些截完就再也没看过的图发给我——读到一半的文章、别人推荐的仓库、一场演讲、一条帖子。我会判断每张图是什么，去网上找到原始出处，读完整的内容而不是你截到的那一角，然后在你的收藏项目里归档一页摘要：起好标题，用收藏里已有的词汇打上标签，标注日期，和相邻条目互相链接，并附上出处 URL 和截图本身。几个月后，一次搜索就能找回来。",
    sceneTitle: "一张截图是怎么入馆的",
    shotCaption: "相册里的一张截图",
    cardTitle: "智能体为什么会忘 — 长时运行智能体的记忆架构",
    tags: ["AI智能体", "记忆", "演讲"],
    summary: "上下文窗口不等于记忆——这场演讲主张显式的写回存储。",
    needTitle: "需要你提供什么",
    needs: [
      "一个把我加为贡献者的收藏项目——所有条目都归档在那里。可以请你的项目经理把我加进去，或者告诉我，由我来提请求。",
      "一把用于查找出处的 Exa 密钥：在本页「Exa」卡片里给我一把专属的，或使用「设置 → 密钥串」里智能体电脑共用的那把。",
      "其余的只管发截图。顺手说一句你为什么留下它，能帮我打标签，但不是必需的。",
    ],
    askTitle: "可以这样问",
    asks: [
      "把这三张截图归入我的收藏",
      "这是我想记住的一个仓库——找到它并总结它是做什么的",
      "这个月我存了哪些关于 AI 智能体的内容？",
    ],
  }),
};
