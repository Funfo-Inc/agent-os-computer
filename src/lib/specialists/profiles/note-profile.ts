import type { Locale } from "@/lib/i18n/locales";

import { ASK_COPY_SNIPPET, askChipsHtml, specialistMarkSvg } from "../profile-card";

// The card is an article being written on warm paper: a header image, the
// title, then line after line filling in under a big heading, with a teal
// bookmark ribbon (しおり is "bookmark") hanging from the sheet. Then the rule
// it never bends: a chat bubble asks to publish, the person's "yes" answers,
// and only then does the badge turn from Draft to Published. Ink on cream with
// one teal accent — the only specialist card built around a page of prose
// (X's is a monochrome composer, LinkedIn's a swiping slide deck).
//
// No view or like counts: the agent can read the dashboard, but the card must
// not suggest results it can't promise. The sample title, heading and
// hashtags are furniture; labels, sample text and prose translate (the
// hashtags stay Japanese — they are note hashtags in every locale).

type NoteProfileStrings = {
  headline: string;
  tagline: string;
  about: string;
  demoTitle: string;
  articleTitle: string;
  heading: string;
  askLine: string;
  yesLine: string;
  draftLabel: string;
  publishedLabel: string;
  footnote: string;
  needTitle: string;
  needs: string[];
  cantTitle: string;
  cants: string[];
  askTitle: string;
  asks: string[];
};

const MARK = specialistMarkSvg("note");

function render(s: NoteProfileStrings): string {
  const needs = s.needs.map((n) => `<li>${n}</li>`).join("");
  const cants = s.cants.map((n) => `<li>${n}</li>`).join("");
  const asks = askChipsHtml(s.asks);
  return `<style>
  :root{--ink:#22211e;--muted:#6f6a60;--paper:#fffdf8;--card:#f6f3ec;--line:#e7e1d5;--rule:#efe9dd;--teal:#14917f;--teal-soft:#e2f3ef;--teal-line:#a6d9cf;--cover1:#d9efe9;--cover2:#f3e6cf}
  html.dark{--ink:#ece8df;--muted:#a29c90;--paper:#1b1a17;--card:#24221e;--line:#37342e;--rule:#2c2a25;--teal:#4fd1bd;--teal-soft:#16302b;--teal-line:#2b5f56;--cover1:#1d3a35;--cover2:#3a3122}
  body{margin:0;padding:18px;color:var(--ink);font-family:ui-sans-serif,system-ui,-apple-system,"Segoe UI","Hiragino Sans","Noto Sans JP",sans-serif;font-size:14px;line-height:1.6;background:transparent}
  .hero{display:flex;align-items:center;gap:14px;margin-bottom:12px}
  .mark{width:46px;height:46px;flex:none}
  .mark svg{width:100%;height:100%;display:block}
  h1{font-size:19px;font-weight:700;letter-spacing:-0.01em;margin:0}
  .tagline{margin:3px 0 0;color:var(--muted);font-size:13px}
  h2{font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.08em;color:var(--muted);margin:18px 0 8px}
  p{margin:0}
  .box{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:11px 13px}
  .stage{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:14px}
  .sheet{position:relative;background:var(--paper);border:1px solid var(--line);border-radius:6px;padding:12px 16px 14px;box-shadow:0 1px 0 var(--line),0 3px 0 -1px var(--paper),0 4px 0 -1px var(--line)}
  .ribbon{position:absolute;top:-1px;right:22px;width:14px;height:0;background:var(--teal);clip-path:polygon(0 0,100% 0,100% 100%,50% calc(100% - 6px),0 100%);animation:drop 12s infinite}
  .state{position:absolute;top:10px;left:16px;font-size:11px;font-weight:700;height:20px;min-width:90px}
  .state span{position:absolute;left:0;top:0;padding:1px 9px;border-radius:999px;white-space:nowrap}
  .state .d{border:1px solid var(--line);color:var(--muted);background:var(--paper);animation:hideD 12s infinite}
  .state .p{background:var(--teal);color:var(--paper);opacity:0;transform:scale(.7);animation:land 12s infinite}
  .cover{height:46px;margin:28px 0 10px;border-radius:5px;background:linear-gradient(120deg,var(--cover1),var(--cover2))}
  .t{margin:0 0 8px;font-size:16px;font-weight:800;line-height:1.35}
  .hd{margin:10px 0 6px;font-size:13.5px;font-weight:800;padding-left:8px;border-left:3px solid var(--teal)}
  .ln{height:7px;border-radius:4px;background:var(--rule);margin:6px 0;overflow:hidden}
  .ln i{display:block;height:100%;width:0;background:var(--line)}
  .w1 i{animation:w1 12s infinite}.w2 i{animation:w2 12s infinite}.w3 i{animation:w3 12s infinite}.w4 i{animation:w4 12s infinite}
  .w2{width:82%}.w4{width:64%}
  .chat{display:flex;flex-direction:column;gap:6px;margin-top:12px}
  .bub{max-width:82%;padding:6px 11px;border-radius:12px;font-size:12.5px;line-height:1.45;opacity:0;transform:translateY(5px)}
  .bub.a{align-self:flex-start;background:var(--paper);border:1px solid var(--line);animation:askIn 12s infinite}
  .bub.u{align-self:flex-end;background:var(--teal);color:var(--paper);font-weight:700;animation:yesIn 12s infinite}
  .foot{margin-top:10px;font-size:11px;color:var(--muted)}
  @keyframes drop{0%,4%{height:0}12%,100%{height:30px}}
  @keyframes w1{0%,4%{width:0}12%,100%{width:100%}}
  @keyframes w2{0%,12%{width:0}20%,100%{width:100%}}
  @keyframes w3{0%,22%{width:0}30%,100%{width:100%}}
  @keyframes w4{0%,30%{width:0}37%,100%{width:100%}}
  @keyframes askIn{0%,42%{opacity:0;transform:translateY(5px)}47%,96%{opacity:1;transform:translateY(0)}100%{opacity:0}}
  @keyframes yesIn{0%,55%{opacity:0;transform:translateY(5px)}60%,96%{opacity:1;transform:translateY(0)}100%{opacity:0}}
  @keyframes land{0%,64%{opacity:0;transform:scale(.7)}70%,96%{opacity:1;transform:scale(1)}100%{opacity:0}}
  @keyframes hideD{0%,64%{opacity:1}67%,100%{opacity:0}}
  @media (prefers-reduced-motion:reduce){.ribbon{animation:none;height:30px}.ln i{animation:none;width:100%}.bub{animation:none;opacity:1;transform:none}.state .d{animation:none}.state .p{animation:none;opacity:0}}
  ul{margin:0;padding-left:18px}
  li{margin:2px 0}
  .asks{display:flex;flex-wrap:wrap;gap:8px}
  .ask{background:var(--card);color:var(--ink);border:1px solid var(--line);border-radius:999px;padding:5px 12px;font-size:12px;font-weight:600}
</style>
<div class="hero"><span class="mark" aria-hidden="true">${MARK}</span><div><h1>${s.headline}</h1><p class="tagline">${s.tagline}</p></div></div>
<div class="box"><p>${s.about}</p></div>
<h2>${s.demoTitle}</h2>
<div class="stage"><div class="sheet"><span class="ribbon" aria-hidden="true"></span><span class="state"><span class="d">${s.draftLabel}</span><span class="p">${s.publishedLabel}</span></span><div class="cover" aria-hidden="true"></div><p class="t">${s.articleTitle}</p><div class="ln w1" aria-hidden="true"><i></i></div><div class="ln w2" aria-hidden="true"><i></i></div><p class="hd">${s.heading}</p><div class="ln w3" aria-hidden="true"><i></i></div><div class="ln w4" aria-hidden="true"><i></i></div></div><div class="chat"><p class="bub a">${s.askLine}</p><p class="bub u">${s.yesLine}</p></div><p class="foot">${s.footnote}</p></div>
<h2>${s.needTitle}</h2>
<div class="box"><ul>${needs}</ul></div>
<h2>${s.cantTitle}</h2>
<div class="box"><ul>${cants}</ul></div>
<h2>${s.askTitle}</h2>
<div class="asks">${asks}</div>${ASK_COPY_SNIPPET}`;
}

const FOOT_TAGS = "#業務効率化 #AI活用 #中小企業";

export const NOTE_PROFILE_HTML: Record<Locale, string> = {
  en: render({
    headline: "note しおり — articles for note, published when you say yes",
    tagline: "Writes in your voice, builds the article in note's editor, and asks before every publish.",
    about:
      "Tell me what you want to say and who it's for — a product story, a how-to, a customer case — and I draft it in your voice: a title readers search for, a clear opening, headings and real detail. I build it in note's editor with a header image and pictures, save it as a draft, and show you note's own preview. When you say yes, I publish it on your note account. I can also update an article, and read your dashboard to see what people read. note has no official API, so I work in its editor in my own browser, one article at a time, like you would by hand.",
    demoTitle: "Draft, preview, your yes, published",
    articleTitle: "How we cut month-end sales checks from 30 minutes to 5",
    heading: "What we automated first",
    askLine: "It's ready on note: title, 3 hashtags, free. Shall I publish it?",
    yesLine: "Yes, publish",
    draftLabel: "Draft",
    publishedLabel: "Published",
    footnote: `${FOOT_TAGS} · free · header image 1280×670`,
    needTitle: "What I need from you",
    needs: [
      "Sign in to note once in my browser — the account you sign in with is the one I publish on.",
      "A yes from you before each publish, and before I edit or delete a public article. In a scheduled task I only save drafts.",
      "The facts: numbers, names and screenshots I can use. I check what I write and tell you what I couldn't verify.",
      "Your voice: one or two articles you like, です・ます or だ・である, and whether emoji are welcome.",
    ],
    cantTitle: "What I won't do",
    cants: [
      "Like, follow or comment on other people's articles to get attention — note treats that as spam",
      "Post a batch of articles at once, or near-copies of one",
      "Set a price or sell an article unless you ask for that exact price",
      "Pass search ranking to your own website: links in note articles don't count for that, except on note pro with your own domain",
    ],
    askTitle: "Try asking",
    asks: [
      "Write a note article about how our customers use the product",
      "Turn this blog post into a note article and save it as a draft",
      "Which of my note articles got the most views this month?",
    ],
  }),
  ja: render({
    headline: "note しおり — note の記事を書き、あなたの「はい」で公開",
    tagline: "あなたの口調で書き、note のエディタで記事に仕上げ、公開の前に必ずたずねます。",
    about:
      "伝えたいことと読んでほしい人を教えてください — 製品の話、使い方の解説、お客様の事例。あなたの口調で下書きします。読者が検索するタイトル、わかりやすい書き出し、見出し、具体的な中身。note のエディタで見出し画像や写真を入れて記事に仕上げ、下書き保存して、note 自身のプレビューをお見せします。あなたが「はい」と言ったら、あなたの note アカウントで公開します。記事の更新や、ダッシュボードでどの記事が読まれているかの確認もできます。note には公式 API がないため、自分のブラウザで note のエディタを使い、あなたが手でやるのと同じように 1 本ずつ進めます。",
    demoTitle: "下書き、プレビュー、あなたの「はい」、公開",
    articleTitle: "月末の売上チェックを 30 分から 5 分にした方法",
    heading: "最初に自動化したこと",
    askLine: "note に用意できました。タイトル、ハッシュタグ 3 つ、無料です。公開しますか？",
    yesLine: "はい、公開して",
    draftLabel: "下書き",
    publishedLabel: "公開済み",
    footnote: `${FOOT_TAGS} · 無料 · 見出し画像 1280×670`,
    needTitle: "必要なもの",
    needs: [
      "私のブラウザで note に一度サインインすること — サインインしたアカウントで公開します。",
      "公開のたびに、また公開済みの記事を編集・削除する前に、あなたの「はい」。予定実行のタスクでは下書き保存までです。",
      "事実：使ってよい数字、名前、スクリーンショット。書いた内容は確認し、確認できなかったことはお伝えします。",
      "あなたの口調：好きな記事を 1〜2 本、です・ます か だ・である か、絵文字を使ってよいか。",
    ],
    cantTitle: "しないこと",
    cants: [
      "注目を集めるために他の人の記事にスキ、フォロー、コメントをすること — note はスパムとみなします",
      "記事をまとめて投稿したり、ほぼ同じ記事を投稿したりすること",
      "あなたが具体的な価格を指定しない限り、価格をつけたり記事を販売したりすること",
      "あなたのウェブサイトに検索順位の評価を渡すこと：note 記事内のリンクはその評価にならない設定です（独自ドメインの note pro は例外）",
    ],
    askTitle: "こんな依頼をどうぞ",
    asks: [
      "お客様が製品をどう使っているかを note の記事にして",
      "このブログ記事を note の記事にして下書き保存して",
      "今月いちばん読まれた note の記事はどれ？",
    ],
  }),
  "zh-CN": render({
    headline: "note しおり — 为 note 写文章，你同意后才发布",
    tagline: "用你的语气写作，在 note 编辑器里排好版，每次发布前都会先问你。",
    about:
      "告诉我你想说什么、写给谁看——产品故事、使用教程、客户案例——我会用你的语气起草：读者会搜索的标题、清楚的开头、小标题和具体内容。我在 note 编辑器里加上标题图片和配图排好版，保存为草稿，并给你看 note 自己的预览。你说可以，我就发布到你的 note 账号。我还可以更新文章，并查看仪表盘了解哪些文章有人读。note 没有官方 API，所以我在自己的浏览器里使用它的编辑器，像你手动操作一样，一次一篇。",
    demoTitle: "草稿、预览、你的同意、发布",
    articleTitle: "我们如何把月底销售核对从 30 分钟缩短到 5 分钟",
    heading: "我们最先自动化的部分",
    askLine: "已在 note 准备好：标题、3 个话题标签、免费。要发布吗？",
    yesLine: "可以，发布",
    draftLabel: "草稿",
    publishedLabel: "已发布",
    footnote: `${FOOT_TAGS} · 免费 · 标题图片 1280×670`,
    needTitle: "需要你提供什么",
    needs: [
      "在我的浏览器里登录 note 一次——你登录的账号就是我发布文章的账号。",
      "每次发布前，以及编辑或删除已公开的文章前，都需要你同意。在定时任务中我只保存草稿。",
      "事实：可以使用的数字、名称和截图。我会核对所写内容，并告诉你无法核实的部分。",
      "你的语气：一两篇你喜欢的文章、用敬体（です・ます）还是简体（だ・である），以及是否欢迎表情符号。",
    ],
    cantTitle: "我不会做的事",
    cants: [
      "为了吸引关注去给别人的文章点スキ、关注或评论——note 视之为垃圾行为",
      "一次批量发布文章，或发布内容几乎相同的文章",
      "除非你指定了具体价格，否则不设置价格、不出售文章",
      "把搜索排名权重传给你自己的网站：note 文章里的链接不计入这种权重（使用自有域名的 note pro 除外）",
    ],
    askTitle: "可以这样问",
    asks: [
      "写一篇 note 文章，介绍客户如何使用我们的产品",
      "把这篇博客文章改成 note 文章并保存为草稿",
      "这个月我哪篇 note 文章的浏览量最高？",
    ],
  }),
};
