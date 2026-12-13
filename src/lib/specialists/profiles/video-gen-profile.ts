import type { Locale } from "@/lib/i18n/locales";

import { ASK_COPY_SNIPPET, askChipsHtml, specialistMarkSvg } from "../profile-card";

// The card IS a strip of film: a prompt line (with the still it starts from,
// for image-to-video), and below it a 35mm strip — sprocket holes and all —
// that runs continuously through the gate. Each frame holds the same little
// scene a beat later (the sun climbing, a paper plane crossing), so the strip
// reads as what it is: stills that add up to motion. That is the agent's whole
// claim — it does not describe videos, it shoots them. The shot's spec settles
// underneath as chips. Deliberately NOT a player with a playhead: that is the
// demo card's centerpiece, and the two video agents sit side by side in the
// hub. Palette: warm grey paper, a near-black strip in both themes, and the
// template's cinema magenta (hue 312).
//
// The spec chips are furniture, verbatim in every locale like the size stamp
// on the image card; only the prose translates.

type VideoGenProfileStrings = {
  headline: string;
  tagline: string;
  about: string;
  studioTitle: string;
  prompt: string;
  startFrame: string;
  modesTitle: string;
  modes: { name: string; line: string }[];
  needTitle: string;
  needs: string[];
  askTitle: string;
  asks: string[];
};

const MARK = specialistMarkSvg("video-gen");

/** The shot's spec — the tool's own vocabulary. */
const SPEC = ["16:9", "720p", "8s", "♪ audio"];

/** Frames on the strip, each a beat later than the last. */
const FRAMES = 6;

function frame(i: number): string {
  // Sun climbs, plane crosses left → right: position is the frame's beat.
  const t = i / (FRAMES - 1);
  const sunTop = Math.round(58 - t * 40);
  const planeLeft = Math.round(6 + t * 70);
  const planeTop = Math.round(46 - t * 22);
  return `<div class="frame"><span class="sun" style="top:${sunTop}%"></span><span class="hill"></span><span class="plane" style="left:${planeLeft}%;top:${planeTop}%"></span></div>`;
}

function render(s: VideoGenProfileStrings): string {
  const frames = Array.from({ length: FRAMES }, (_, i) => frame(i)).join("");
  const spec = SPEC.map((c) => `<span class="chip">${c}</span>`).join("");
  const modes = s.modes
    .map((m) => `<li><strong>${m.name}</strong><p>${m.line}</p></li>`)
    .join("");
  const needs = s.needs.map((n) => `<li>${n}</li>`).join("");
  const asks = askChipsHtml(s.asks);
  return `<style>
  :root{--ink:#2a1f29;--muted:#7a6a78;--paper:#faf8f9;--card:#f4eff3;--line:#e6dce4;--mag:#b8299f;--mag-soft:#f8e3f3;--film:#17121a;--hole:#faf8f9;--sky-a:#3b2a5c;--sky-b:#f29a7a;--sun:#ffd27a;--hill:#2b1d33}
  html.dark{--ink:#f1e8ef;--muted:#a897a5;--paper:#1a151a;--card:#221b22;--line:#382d37;--mag:#ec5fd2;--mag-soft:#3a1d35;--film:#0b080c;--hole:#1a151a;--sky-a:#2a1f45;--sky-b:#c8745c;--sun:#ffd27a;--hill:#1c1322}
  body{margin:0;padding:18px;color:var(--ink);font-family:ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;font-size:14px;line-height:1.6;background:transparent}
  .hero{display:flex;align-items:center;gap:14px;margin-bottom:12px}
  .mark{width:46px;height:46px;flex:none}
  .mark svg{width:100%;height:100%;display:block}
  h1{font-size:19px;font-weight:700;letter-spacing:-0.01em;margin:0}
  .tagline{margin:3px 0 0;color:var(--muted);font-size:13px}
  h2{font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.08em;color:var(--muted);margin:18px 0 8px}
  p{margin:0}
  .box{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:11px 13px}
  .studio{background:var(--card);border:1px solid var(--line);border-radius:16px;overflow:hidden}
  .prompt{display:flex;gap:10px;align-items:center;padding:11px 14px;font-size:12.5px}
  .still{flex:none;width:44px;aspect-ratio:16/9;border-radius:5px;background:linear-gradient(180deg,var(--sky-a),var(--sky-b));position:relative;overflow:hidden;box-shadow:0 0 0 2px var(--mag)}
  .still::after{content:"";position:absolute;left:-10%;right:-10%;bottom:-40%;height:70%;border-radius:50% 50% 0 0;background:var(--hill)}
  .ptext{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11.5px;line-height:1.55}
  .ptext small{display:block;font-family:ui-sans-serif,system-ui,sans-serif;font-size:10.5px;color:var(--muted)}
  .gate{position:relative;overflow:hidden;background:var(--film);padding:13px 0}
  .gate::before,.gate::after{content:"";position:absolute;left:0;right:0;height:5px;background:repeating-linear-gradient(90deg,var(--hole) 0 7px,transparent 7px 16px);opacity:.9}
  .gate::before{top:4px}
  .gate::after{bottom:4px}
  .strip{display:flex;gap:8px;width:max-content;padding-left:8px;animation:run 14s linear infinite}
  .frame{position:relative;width:104px;aspect-ratio:16/9;border-radius:3px;overflow:hidden;background:linear-gradient(180deg,var(--sky-a),var(--sky-b))}
  .frame .sun{position:absolute;right:22%;width:16%;aspect-ratio:1;border-radius:50%;background:var(--sun);box-shadow:0 0 12px var(--sun)}
  .frame .hill{position:absolute;left:-12%;right:-12%;bottom:-38%;height:66%;border-radius:50% 50% 0 0;background:var(--hill)}
  .frame .plane{position:absolute;width:11px;height:7px;background:#fff;clip-path:polygon(0 0,100% 55%,0 100%,22% 55%)}
  .spec{display:flex;flex-wrap:wrap;gap:6px;padding:10px 14px 12px}
  .chip{padding:2px 9px;border-radius:999px;background:var(--mag-soft);color:var(--mag);font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:10.5px;font-weight:700;opacity:0;animation:settle .6s ease-out forwards;animation-delay:calc(.25s * var(--n,0) + .4s)}
  .chip:nth-child(1){--n:0}.chip:nth-child(2){--n:1}.chip:nth-child(3){--n:2}.chip:nth-child(4){--n:3}
  .modes{list-style:none;margin:0;padding:0;display:grid;gap:8px}
  .modes li{background:var(--card);border:1px solid var(--line);border-left:3px solid var(--mag);border-radius:12px;padding:8px 12px}
  .modes strong{font-size:13px}
  .modes p{font-size:12px;color:var(--muted);margin-top:1px}
  @keyframes run{0%{transform:translateX(0)}100%{transform:translateX(-50%)}}
  @keyframes settle{0%{opacity:0;transform:translateY(3px)}100%{opacity:1;transform:translateY(0)}}
  @media (prefers-reduced-motion:reduce){.strip{animation:none}.chip{animation:none;opacity:1}}
  ul{margin:0;padding-left:18px}
  li{margin:2px 0}
  .asks{display:flex;flex-wrap:wrap;gap:8px}
  .ask{background:var(--mag-soft);color:var(--ink);border:1px solid var(--line);border-radius:999px;padding:5px 12px;font-size:12px;font-weight:600}
</style>
<div class="hero"><span class="mark" aria-hidden="true">${MARK}</span><div><h1>${s.headline}</h1><p class="tagline">${s.tagline}</p></div></div>
<div class="box"><p>${s.about}</p></div>
<h2>${s.studioTitle}</h2>
<div class="studio"><div class="prompt"><span class="still" aria-hidden="true"></span><span class="ptext"><small>${s.startFrame}</small>${s.prompt}</span></div><div class="gate" aria-hidden="true"><div class="strip">${frames}${frames}</div></div><div class="spec">${spec}</div></div>
<h2>${s.modesTitle}</h2>
<ul class="modes">${modes}</ul>
<h2>${s.needTitle}</h2>
<div class="box"><ul>${needs}</ul></div>
<h2>${s.askTitle}</h2>
<div class="asks">${asks}</div>${ASK_COPY_SNIPPET}`;
}

export const VIDEO_GEN_PROFILE_HTML: Record<Locale, string> = {
  en: render({
    headline: "Video Vera — shots from a brief",
    tagline: "Generates and edits video with ByteDance's Seedance 2.5.",
    about:
      "Tell me what the video is for — a launch teaser, a reel, an ad, a product that needs to move — and I make it. I plan the shots, write each one as a real shot (the action, the camera, the light, the sound), draft cheaply at low resolution, and render the keeper once it works. Hand me a product photo or a keyframe and I bring it to life; give me reference images and a character or product stays itself from shot to shot. Then I cut: trim, join, reframe 16:9 into 9:16, lay music under it, and burn in captions. Every clip appears right here in chat and lands in your Drive when you want the file.",
    studioTitle: "How a shot gets made",
    prompt:
      "Slow push-in on the bottle as morning light sweeps across the counter, steam rising from a cup beside it; soft café ambience, 16:9, 8s",
    startFrame: "First frame: your product photo",
    modesTitle: "Three ways in",
    modes: [
      { name: "Text to video", line: "Words alone — a scene, a camera move, a mood, a spoken line." },
      { name: "Image to video", line: "Your still becomes the first frame — or the last — and I describe only what moves." },
      { name: "Edit & finish", line: "Trim, join, continue a shot, reframe for reels, add music and captions." },
    ],
    needTitle: "What I need from you",
    needs: [
      "Where the video will play and how long it may run — that decides the shape, the length, and whether it needs captions.",
      "A BytePlus API key under Settings → Keychain (BYTEPLUS_API_KEY), with Seedance 2.5 activated and a balance on that BytePlus account. Video is billed by length and resolution.",
      "Anything I should stay true to: product photos, a logo for the end card, a character, a track to cut to.",
    ],
    askTitle: "Try asking",
    asks: [
      "Make an 8-second 9:16 teaser of this product photo for Instagram",
      "Animate our logo landing on a clean white end card, 5 seconds",
      "Cut these three clips into one 15-second reel with captions",
    ],
  }),
  ja: render({
    headline: "動画 Vera — 依頼から一つのショットへ",
    tagline: "ByteDance の Seedance 2.5 で動画を生成・編集します。",
    about:
      "動画の用途を教えてください。ローンチのティザー、リール、広告、動かしたい製品 — 私が作ります。ショットを計画し、一つひとつを本物のショットとして書き（動き、カメラ、光、音）、低解像度で安く下書きして、うまくいったら本番をレンダリングします。製品写真やキーフレームを渡してもらえれば動かしますし、参考画像があればキャラクターや製品はショットをまたいでもそのままです。そのあとは編集です。トリミング、結合、16:9 から 9:16 への画角変更、音楽、字幕の焼き込み。クリップはすべてこのチャットに表示され、ファイルが必要なときは Drive に届けます。",
    studioTitle: "ショットができるまで",
    prompt:
      "カウンターを朝の光が横切る中、ボトルへゆっくりプッシュイン。隣のカップから湯気が立つ。カフェの環境音、16:9、8 秒",
    startFrame: "最初のフレーム：あなたの製品写真",
    modesTitle: "三つの入り口",
    modes: [
      { name: "テキストから動画", line: "言葉だけで — シーン、カメラの動き、雰囲気、セリフ。" },
      { name: "画像から動画", line: "静止画が最初のフレームに — あるいは最後のフレームに。私は動く部分だけを書きます。" },
      { name: "編集と仕上げ", line: "トリミング、結合、ショットの続き、リール用の画角変更、音楽と字幕。" },
    ],
    needTitle: "必要なもの",
    needs: [
      "動画が流れる場所と使える長さ — 形、長さ、字幕の要否が決まります。",
      "設定 → キーチェーンの BytePlus API キー（BYTEPLUS_API_KEY）。その BytePlus アカウントで Seedance 2.5 を有効化し、残高を用意してください。動画は長さと解像度に応じて課金されます。",
      "守るべきもの：製品写真、エンドカード用のロゴ、キャラクター、合わせたい曲。",
    ],
    askTitle: "こんな依頼をどうぞ",
    asks: [
      "この製品写真から Instagram 用の 9:16・8 秒のティザーを作って",
      "白いエンドカードにロゴが着地するアニメーションを 5 秒で",
      "この 3 本のクリップを字幕付きの 15 秒リールにまとめて",
    ],
  }),
  "zh-CN": render({
    headline: "视频 Vera — 从一句话到一个镜头",
    tagline: "用字节跳动的 Seedance 2.5 生成和剪辑视频。",
    about:
      "告诉我视频是做什么用的——上线预告、短视频、广告、需要动起来的产品——我来做。我会规划镜头，把每一个都写成真正的镜头（动作、机位、光线、声音），先用低分辨率省钱打草稿，镜头成立后再渲染正式版。把产品照片或关键帧交给我，我让它动起来；给我参考图，角色或产品在镜头之间都会保持原样。然后是剪辑：剪裁、拼接、把 16:9 改成 9:16、铺上音乐、烧录字幕。每段视频都会直接出现在这个聊天里，需要文件时我会把它放进你的云端硬盘。",
    studioTitle: "一个镜头是怎么做出来的",
    prompt:
      "晨光扫过台面，镜头缓慢推向瓶子，旁边的杯子冒着热气；柔和的咖啡馆环境声，16:9，8 秒",
    startFrame: "第一帧：你的产品照片",
    modesTitle: "三种起点",
    modes: [
      { name: "文字生成视频", line: "只用文字——一个场景、一段运镜、一种氛围、一句台词。" },
      { name: "图片生成视频", line: "你的静止图成为第一帧——或最后一帧——我只描述会动的部分。" },
      { name: "剪辑与成片", line: "剪裁、拼接、延续镜头、为短视频改画幅、配乐和字幕。" },
    ],
    needTitle: "需要你提供什么",
    needs: [
      "视频在哪里播放、最长多长——它决定了画幅、时长，以及是否需要字幕。",
      "「设置 → 钥匙串」里的 BytePlus API 密钥（BYTEPLUS_API_KEY），并在该 BytePlus 账户中开通 Seedance 2.5、保持余额充足。视频按时长和分辨率计费。",
      "需要我忠实保留的东西：产品照片、片尾卡用的 Logo、一个角色、一段要卡点的音乐。",
    ],
    askTitle: "可以这样问",
    asks: [
      "用这张产品照片做一条 Instagram 用的 9:16、8 秒预告",
      "做一个 Logo 落在纯白片尾卡上的动画，5 秒",
      "把这三段素材剪成一条带字幕的 15 秒短视频",
    ],
  }),
};
