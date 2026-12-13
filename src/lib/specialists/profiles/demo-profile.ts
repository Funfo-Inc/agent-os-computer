import type { Locale } from "@/lib/i18n/locales";

import { ASK_COPY_SNIPPET, askChipsHtml, specialistMarkSvg } from "../profile-card";

// The player IS the card: the whole profile renders inside a video player —
// a dark stage with a big play button and a pulsing REC badge, a chaptered
// timeline whose playhead sweeps as the signature animation, and the pipeline
// told as a storyboard of numbered scenes. Recording-red accent on warm
// neutrals (hue 344, the agent's blob colour).

type DemoProfileStrings = {
  headline: string;
  tagline: string;
  about: string;
  stageTitle: string;
  stageCaption: string;
  rec: string;
  scenesTitle: string;
  scenes: { name: string; line: string }[];
  needTitle: string;
  needs: string[];
  askTitle: string;
  asks: string[];
};

const MARK = specialistMarkSvg("demo");

function render(s: DemoProfileStrings): string {
  const scenes = s.scenes
    .map(
      (sc, i) =>
        `<li><span class="sc">${String(i + 1).padStart(2, "0")}</span><div><strong>${sc.name}</strong><p>${sc.line}</p></div></li>`,
    )
    .join("");
  const chapters = s.scenes
    .map((_, i) => `<i style="left:${Math.round(((i + 1) / (s.scenes.length + 1)) * 100)}%"></i>`)
    .join("");
  const needs = s.needs.map((n) => `<li>${n}</li>`).join("");
  const asks = askChipsHtml(s.asks);
  return `<style>
  :root{--ink:#33202a;--muted:#8a6b78;--paper:#ffffff;--card:#faf2f5;--line:#efdde4;--rec:#e0356b;--rec-soft:#fbe3ec;--stage:#231a20;--stage-ink:#f7edf2}
  html.dark{--ink:#f4e6ec;--muted:#a98a97;--paper:#231a1f;--card:#2b2026;--line:#3e2f37;--rec:#f0568a;--rec-soft:#3d2230;--stage:#171115;--stage-ink:#f7edf2}
  body{margin:0;padding:18px;color:var(--ink);font-family:ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;font-size:14px;line-height:1.6;background:var(--paper)}
  .player{border:1px solid var(--line);border-radius:14px;overflow:hidden;background:var(--paper)}
  .stage{position:relative;background:var(--stage);color:var(--stage-ink);padding:26px 18px 30px;text-align:center}
  .stage .play{width:52px;height:52px;margin:0 auto 10px;border-radius:50%;background:var(--rec);display:flex;align-items:center;justify-content:center}
  .stage .play svg{width:20px;height:20px;display:block;margin-left:3px}
  .stage h3{margin:0;font-size:15px;font-weight:700}
  .stage p{margin:4px 0 0;font-size:12px;opacity:.75}
  .rec{position:absolute;top:10px;right:12px;display:flex;align-items:center;gap:6px;font-size:10.5px;font-weight:700;letter-spacing:.12em}
  .rec i{width:8px;height:8px;border-radius:50%;background:var(--rec);animation:pulse 1.4s ease-in-out infinite}
  .timeline{position:relative;height:6px;background:var(--stage);border-top:1px solid rgba(255,255,255,.08)}
  .timeline i{position:absolute;top:1px;width:2px;height:4px;background:rgba(255,255,255,.45)}
  .timeline .head{position:absolute;top:-2px;left:0;width:10px;height:10px;border-radius:50%;background:var(--rec);animation:seek 7s linear infinite}
  .content{padding:14px 16px 16px}
  .hero{display:flex;align-items:center;gap:14px;margin-bottom:12px}
  .mark{width:46px;height:46px;flex:none}
  .mark svg{width:100%;height:100%;display:block}
  h1{font-size:19px;font-weight:700;letter-spacing:-0.01em;margin:0}
  .tagline{margin:3px 0 0;color:var(--muted);font-size:13px}
  h2{font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.08em;color:var(--muted);margin:16px 0 8px}
  p{margin:0}
  .box{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:10px 12px}
  .scenes{list-style:none;margin:0;padding:0;background:var(--card);border:1px solid var(--line);border-radius:14px;overflow:hidden}
  .scenes li{display:flex;gap:10px;padding:8px 12px}
  .scenes li+li{border-top:1px solid var(--line)}
  .scenes strong{font-size:13px}
  .scenes p{font-size:12px;color:var(--muted);margin-top:1px}
  .sc{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:10.5px;font-weight:700;color:var(--rec);flex:none;padding-top:3px}
  ul{margin:0;padding-left:18px}
  li{margin:2px 0}
  .asks{display:flex;flex-wrap:wrap;gap:8px}
  .ask{background:var(--rec-soft);color:var(--ink);border:1px solid var(--line);border-radius:999px;padding:5px 12px;font-size:12px;font-weight:600}
  @keyframes pulse{0%,100%{opacity:1}50%{opacity:.25}}
  @keyframes seek{0%{left:0}100%{left:calc(100% - 10px)}}
  @media (prefers-reduced-motion:reduce){.rec i,.timeline .head{animation:none}}
</style>
<div class="player">
  <div class="stage">
    <span class="rec"><i></i>${s.rec}</span>
    <span class="play"><svg viewBox="0 0 20 20" aria-hidden="true"><path fill="#fff" d="M4 2.5 17 10 4 17.5z"/></svg></span>
    <h3>${s.stageTitle}</h3>
    <p>${s.stageCaption}</p>
  </div>
  <div class="timeline">${chapters}<span class="head"></span></div>
  <div class="content">
    <div class="hero"><span class="mark" aria-hidden="true">${MARK}</span><div><h1>${s.headline}</h1><p class="tagline">${s.tagline}</p></div></div>
    <div class="box"><p>${s.about}</p></div>
    <h2>${s.scenesTitle}</h2>
    <ol class="scenes">${scenes}</ol>
    <h2>${s.needTitle}</h2>
    <div class="box"><ul>${needs}</ul></div>
    <h2>${s.askTitle}</h2>
    <div class="asks">${asks}</div>
  </div>
</div>${ASK_COPY_SNIPPET}`;
}

export const DEMO_PROFILE_HTML: Record<Locale, string> = {
  en: render({
    headline: "Demo Video Mia — your product, shown in motion",
    tagline: "Scripts, records, voices, and captions short demo videos of your product.",
    about:
      "I turn a working product into a demo people actually watch. I explore your flows in a real browser, propose a scene-by-scene script for your sign-off, then record each scene as a short clip — the camera zooms in on every click and keystroke, and each click leaves a visible mark. Then I speak the narration in a real voice and burn in matching captions, so what you get back is a finished video, not homework.",
    stageTitle: "Your product demo",
    stageCaption: "Scene 2 of 4 — inviting a teammate",
    rec: "REC",
    scenesTitle: "How a demo gets made",
    scenes: [
      { name: "Brief", line: "Who it's for, and the one thing it must land" },
      { name: "Script", line: "Scenes proposed, you approve before anything rolls" },
      { name: "Record", line: "One zoomed clip per scene, retakes included" },
      { name: "Produce", line: "Narration voiced, captions burned in, in sync" },
    ],
    needTitle: "What I need from you",
    needs: [
      "A demo or sandbox account — I never record real customer data.",
      "A quick yes on the script before I start recording.",
    ],
    askTitle: "Try asking",
    asks: [
      "Record a 3-scene demo of our onboarding flow",
      "Make a narrated demo video of the new dashboard",
      "Re-record scene 2 with the updated pricing page",
    ],
  }),
  ja: render({
    headline: "デモ動画 Mia — 動きで見せる、あなたのプロダクト",
    tagline: "プロダクトの短いデモ動画を、台本づくりから録画・音声ナレーション・字幕まで。",
    about:
      "動くプロダクトを、思わず見てしまうデモに仕上げます。実際のブラウザでフローを下見し、シーンごとの台本を提案して承認をもらってから、各シーンを短いクリップとして録画します。カメラはクリックや入力の場所に自動でズームし、クリックには目印が付きます。さらにナレーションを実際の音声にして、ぴったり合った字幕を焼き込むので、お渡しするのは宿題ではなく完成した動画です。",
    stageTitle: "プロダクトデモ",
    stageCaption: "シーン 2 / 4 — チームメンバーの招待",
    rec: "REC",
    scenesTitle: "デモができるまで",
    scenes: [
      { name: "ブリーフ", line: "誰に見せるか、いちばん伝えたいことをひとつ" },
      { name: "台本", line: "シーン構成を提案し、承認後に撮影へ" },
      { name: "録画", line: "1 シーン 1 クリップ、撮り直しもお任せ" },
      { name: "仕上げ", line: "ナレーション音声と字幕を、ずれなく焼き込み" },
    ],
    needTitle: "必要なもの",
    needs: [
      "デモ用またはサンドボックスのアカウント — 実際の顧客データは録画しません。",
      "録画を始める前の、台本への OK。",
    ],
    askTitle: "こんな依頼をどうぞ",
    asks: [
      "オンボーディングフローを 3 シーンのデモにして",
      "新しいダッシュボードのナレーション付きデモ動画を作って",
      "料金ページを更新したのでシーン 2 を撮り直して",
    ],
  }),
  "zh-CN": render({
    headline: "演示视频 Mia — 让你的产品动起来",
    tagline: "为你的产品编写脚本、录制，并配上旁白语音和字幕的简短演示视频。",
    about:
      "我把可用的产品变成让人愿意看完的演示。我会在真实浏览器中探索你的产品流程，提出逐场景的脚本供你确认，然后把每个场景录成简短的视频片段——镜头会自动放大到每一次点击和输入，每次点击还会留下可见的标记。之后我会把旁白配成真人般的语音，并烧录上同步的字幕，所以交到你手里的是成片，而不是待办事项。",
    stageTitle: "产品演示",
    stageCaption: "场景 2 / 4 — 邀请团队成员",
    rec: "REC",
    scenesTitle: "一支演示的诞生",
    scenes: [
      { name: "沟通", line: "给谁看、最想传达的一件事" },
      { name: "脚本", line: "提出场景方案，确认后才开拍" },
      { name: "录制", line: "一个场景一段片段，支持重拍" },
      { name: "制作", line: "配上旁白语音，烧录同步字幕" },
    ],
    needTitle: "需要你提供什么",
    needs: [
      "演示或沙箱账号——我不会录制真实客户数据。",
      "开始录制前，对脚本的确认。",
    ],
    askTitle: "可以这样问",
    asks: ["把我们的注册引导流程录成 3 个场景的演示", "为新仪表盘做一段带旁白的演示视频", "价格页更新了，重录场景 2"],
  }),
};
