import type { Locale } from "@/lib/i18n/locales";

import { ASK_COPY_SNIPPET, askChipsHtml, specialistMarkSvg } from "../profile-card";

// The card IS a picture being made: a prompt line at the top, and below it a
// blank canvas on which the scene develops — sky first, then the sun, the
// hills, and last the product card the brief actually asked for — each layer
// arriving out of a blur, the way a print comes up in the tray. A size/quality
// stamp settles in the corner once the picture is whole. That sequence is the
// agent's whole claim: it does not describe pictures, it produces them.
// Palette is studio: warm paper, ink, and one viridian green (the template's
// pinned hue) that no other specialist card is built on.
//
// The size and quality stamp is furniture, verbatim in every locale like the
// git identifiers on the GitHub card; only the prose translates.

type ImageGenProfileStrings = {
  headline: string;
  tagline: string;
  about: string;
  studioTitle: string;
  prompt: string;
  cardLabel: string;
  needTitle: string;
  needs: string[];
  askTitle: string;
  asks: string[];
};

const MARK = specialistMarkSvg("image-gen");

/** The stamp the finished picture carries — the tool's own vocabulary. */
const STAMP = "1536x1024 · xhigh";

function render(s: ImageGenProfileStrings): string {
  const needs = s.needs.map((n) => `<li>${n}</li>`).join("");
  const asks = askChipsHtml(s.asks);
  return `<style>
  :root{--ink:#1d2420;--muted:#66706a;--paper:#fbfaf6;--card:#f2f4ee;--line:#dde3d9;--green:#1f7a4d;--green-soft:#dff3e7;--sky-a:#dbeefb;--sky-b:#fff3d6;--sun:#ffc85c;--hill-a:#3e9a68;--hill-b:#1f6a45;--ok:#1f7a4d}
  html.dark{--ink:#e9efe9;--muted:#9aa79e;--paper:#161a17;--card:#1e2420;--line:#2f3a32;--green:#5ccf8f;--green-soft:#173424;--sky-a:#1d2f42;--sky-b:#3a2f1c;--sun:#ffc85c;--hill-a:#2f8a5b;--hill-b:#1c5a3b;--ok:#6fd3a4}
  body{margin:0;padding:18px;color:var(--ink);font-family:ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;font-size:14px;line-height:1.6;background:transparent}
  .hero{display:flex;align-items:center;gap:14px;margin-bottom:12px}
  .mark{width:46px;height:46px;flex:none}
  .mark svg{width:100%;height:100%;display:block}
  h1{font-size:19px;font-weight:700;letter-spacing:-0.01em;margin:0}
  .tagline{margin:3px 0 0;color:var(--muted);font-size:13px}
  h2{font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.08em;color:var(--muted);margin:18px 0 8px}
  p{margin:0}
  .box{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:11px 13px}
  .studio{background:var(--paper);border:1px solid var(--line);border-radius:16px;overflow:hidden}
  .prompt{display:flex;gap:9px;align-items:flex-start;padding:11px 14px;border-bottom:1px solid var(--line);font-size:12.5px}
  .pmark{flex:none;width:18px;height:18px;border-radius:50%;background:var(--green-soft);color:var(--green);font-size:11px;font-weight:800;line-height:18px;text-align:center}
  .ptext{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11.5px;line-height:1.6}
  .ptext::after{content:"";display:inline-block;width:6px;height:12px;margin-left:2px;vertical-align:-2px;background:var(--green);animation:caret 1s steps(2) infinite}
  .canvas{position:relative;margin:12px 14px;aspect-ratio:3/2;border-radius:10px;overflow:hidden;background:var(--card);border:1px solid var(--line)}
  .layer{position:absolute;opacity:0;filter:blur(14px);animation:develop 10s ease-out infinite;animation-delay:calc(var(--n)*.9s)}
  .sky{inset:0;background:linear-gradient(180deg,var(--sky-a),var(--sky-b))}
  .sun{top:14%;right:18%;width:17%;aspect-ratio:1;border-radius:50%;background:var(--sun);box-shadow:0 0 24px var(--sun)}
  .hill{left:-10%;right:-10%;height:70%;border-radius:50% 50% 0 0}
  .back{bottom:-28%;background:var(--hill-a)}
  .front{bottom:-46%;left:-30%;right:20%;background:var(--hill-b)}
  .card{left:8%;bottom:10%;width:34%;padding:6% 5%;border-radius:8px;background:rgba(255,255,255,.92);color:#1d2420;font-size:9px;font-weight:700;line-height:1.3;box-shadow:0 6px 18px rgba(0,0,0,.18)}
  .card i{display:block;height:5px;margin-top:5px;border-radius:3px;background:#1f7a4d;opacity:.55}
  .stamp{position:absolute;right:8px;bottom:8px;padding:2px 7px;border-radius:999px;background:var(--green-soft);color:var(--green);font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:10px;font-weight:700;opacity:0;animation:settle 10s ease-out infinite}
  @keyframes develop{0%,3%{opacity:0;filter:blur(14px)}16%,100%{opacity:1;filter:blur(0)}}
  @keyframes settle{0%,52%{opacity:0;transform:translateY(3px)}60%,100%{opacity:1;transform:translateY(0)}}
  @keyframes caret{0%{opacity:1}100%{opacity:0}}
  @media (prefers-reduced-motion:reduce){.layer{animation:none;opacity:1;filter:none}.stamp{animation:none;opacity:1}.ptext::after{animation:none}}
  ul{margin:0;padding-left:18px}
  li{margin:2px 0}
  .asks{display:flex;flex-wrap:wrap;gap:8px}
  .ask{background:var(--green-soft);color:var(--ink);border:1px solid var(--line);border-radius:999px;padding:5px 12px;font-size:12px;font-weight:600}
</style>
<div class="hero"><span class="mark" aria-hidden="true">${MARK}</span><div><h1>${s.headline}</h1><p class="tagline">${s.tagline}</p></div></div>
<div class="box"><p>${s.about}</p></div>
<h2>${s.studioTitle}</h2>
<div class="studio"><div class="prompt"><span class="pmark">&#8250;</span><span class="ptext">${s.prompt}</span></div><div class="canvas" aria-hidden="true"><div class="layer sky" style="--n:0"></div><div class="layer sun" style="--n:1"></div><div class="layer hill back" style="--n:2"></div><div class="layer hill front" style="--n:3"></div><div class="layer card" style="--n:4">${s.cardLabel}<i></i><i style="width:60%"></i></div><span class="stamp">${STAMP} &#10003;</span></div></div>
<h2>${s.needTitle}</h2>
<div class="box"><ul>${needs}</ul></div>
<h2>${s.askTitle}</h2>
<div class="asks">${asks}</div>${ASK_COPY_SNIPPET}`;
}

export const IMAGE_GEN_PROFILE_HTML: Record<Locale, string> = {
  en: render({
    headline: "Image Iris — pictures from a brief",
    tagline: "Makes and edits images, SVG vectors, and looping GIFs with OpenAI's Images 2.6 models.",
    about:
      "Tell me what you need a picture for — a launch banner, a product mockup, an illustration for a post, an icon set, a thumbnail — and I make it. I turn your brief into a proper prompt (subject, composition, style, light, the exact words that go on the image), pick the size that fits where it will live, and iterate on what you liked instead of starting over. Hand me your own photos, logos, or screenshots and I restyle, extend, or combine them while keeping them recognisably yours — circle what should change and I follow your marks. A logo or icon can come as a scalable SVG, and a short animation as a looping GIF. Every result appears right here in chat and lands in your Drive when you want the file.",
    studioTitle: "How a picture gets made",
    prompt:
      "Landscape hero for the spring launch: sunrise over green hills, our product card in the foreground, headline “Grow with us”, 1536x1024",
    cardLabel: "Grow with us",
    needTitle: "What I need from you",
    needs: [
      "What the image is for and where it will appear — that decides the shape, the size, and how much text belongs on it.",
      "An OpenAI API key under Settings → Keychain (OPENAI_API_KEY). Image generation is billed per image and cannot run on a ChatGPT subscription.",
      "Anything I should stay true to: brand colours, fonts, logos, product photos, or an earlier image to build on.",
    ],
    askTitle: "Try asking",
    asks: [
      "Make a 1536x1024 hero image for our spring campaign landing page",
      "Put this product photo on a marble tabletop with soft morning light",
      "Turn our logo into a transparent sticker in three colour variations",
      "Make a looping GIF of our mascot waving hello",
    ],
  }),
  ja: render({
    headline: "画像 Iris — 依頼から一枚の絵へ",
    tagline: "OpenAI の Images 2.6 モデルで、画像・SVG ベクター・ループする GIF を作成・編集します。",
    about:
      "どんな画像が必要か教えてください。ローンチ用のバナー、製品モックアップ、投稿用のイラスト、アイコンセット、サムネイル — 私が作ります。依頼をきちんとしたプロンプト（被写体、構図、スタイル、光、画像に載せる正確な文言）に組み立て、掲載先に合ったサイズを選び、ゼロからやり直すのではなく気に入った部分を土台に重ねていきます。手元の写真、ロゴ、スクリーンショットを渡してもらえれば、あなたのものだと分かる姿を保ったまま、スタイルを変え、広げ、合成します。変えたい場所に丸を付けてもらえれば、その印に沿って直します。ロゴやアイコンは拡大縮小できる SVG で、短いアニメーションはループする GIF でもお渡しできます。結果はすべてこのチャットに表示され、ファイルが必要なときは Drive に届けます。",
    studioTitle: "絵ができるまで",
    prompt:
      "春のローンチ用の横長ヒーロー画像：緑の丘に昇る朝日、手前に当社の製品カード、見出しは「Grow with us」、1536x1024",
    cardLabel: "Grow with us",
    needTitle: "必要なもの",
    needs: [
      "その画像の用途と掲載先 — 形、サイズ、載せてよい文字の量が決まります。",
      "設定 → キーチェーンの OpenAI API キー（OPENAI_API_KEY）。画像生成は画像ごとに課金され、ChatGPT のサブスクリプションでは動きません。",
      "守るべきもの：ブランドカラー、フォント、ロゴ、製品写真、あるいは土台にする以前の画像。",
    ],
    askTitle: "こんな依頼をどうぞ",
    asks: [
      "春キャンペーンの LP 用に 1536x1024 のヒーロー画像を作って",
      "この製品写真を、柔らかい朝の光の大理石のテーブルの上に置いて",
      "ロゴを透明背景のステッカーにして、色違いを 3 つ作って",
      "マスコットが手を振るループ GIF を作って",
    ],
  }),
  "zh-CN": render({
    headline: "图像 Iris — 从一句话到一张图",
    tagline: "用 OpenAI 的 Images 2.6 模型制作和编辑图片、SVG 矢量图与循环 GIF。",
    about:
      "告诉我你需要一张什么样的图——上线横幅、产品样机、帖子配图、一套图标、缩略图——我来做。我会把你的需求写成一条像样的提示词（主体、构图、风格、光线、图上要出现的原话），选一个适合投放位置的尺寸，并在你满意的版本上继续迭代，而不是推倒重来。把你自己的照片、Logo 或截图交给我，我可以换风格、向外扩展或把它们合成在一起，同时保持它们仍然是你的东西——在要改的地方画个圈，我就按你的标记来改。Logo 和图标可以做成可无损缩放的 SVG，短动画可以做成循环 GIF。每个结果都会直接出现在这个聊天里，需要文件时我会把它放进你的云端硬盘。",
    studioTitle: "一张图是怎么做出来的",
    prompt:
      "春季上线的横版首屏图：绿色山丘上的日出，前景放我们的产品卡片，标题「Grow with us」，1536x1024",
    cardLabel: "Grow with us",
    needTitle: "需要你提供什么",
    needs: [
      "这张图的用途和投放位置——它决定了形状、尺寸，以及图上该放多少文字。",
      "「设置 → 钥匙串」里的 OpenAI API 密钥（OPENAI_API_KEY）。图像生成按图计费，无法使用 ChatGPT 订阅。",
      "需要我忠实保留的东西：品牌色、字体、Logo、产品照片，或者作为基础的上一版图片。",
    ],
    askTitle: "可以这样问",
    asks: [
      "为春季活动落地页做一张 1536x1024 的首屏图",
      "把这张产品照片放到柔和晨光下的大理石桌面上",
      "把我们的 Logo 做成透明背景贴纸，出三个配色版本",
      "做一个吉祥物挥手打招呼的循环 GIF",
    ],
  }),
};
