import type { Locale } from "@/lib/i18n/locales";

import { ASK_COPY_SNIPPET, askChipsHtml, specialistMarkSvg } from "../profile-card";

// The card IS a script being read aloud: on the left, the script's lines, the
// one being spoken lit up in turn; on the right, the finished audio as the
// chat shows it (a play button, a waveform filling under a playhead, its
// length), with the spoken line as a caption beneath. That is the agent's
// claim: your words, in a chosen voice, as one file you can play, with
// captions to spare. Below it, what it makes, as chips. Palette is pale paper
// and the template's pinned raspberry (hue 334), with a cool grey for what
// hasn't played yet.

type VoiceProfileStrings = {
  headline: string;
  tagline: string;
  about: string;
  boardTitle: string;
  scriptTitle: string;
  /** The caption under the waveform: the line being spoken. */
  caption: string;
  fileName: string;
  length: string;
  makesTitle: string;
  makes: string[];
  needTitle: string;
  needs: string[];
  askTitle: string;
  asks: string[];
};

const MARK = specialistMarkSvg("voice");

const BAR_HEIGHTS = [10, 18, 30, 22, 36, 26, 14, 28, 40, 24, 16, 32, 20, 38, 26, 12, 22, 34, 18, 28, 14, 24];
const WAVE_X = 196;
const WAVE_MID = 72;

function bars(cls: string): string {
  return BAR_HEIGHTS.map(
    (h, i) => `<rect class="${cls}" x="${WAVE_X + i * 5.4}" y="${WAVE_MID - h / 2}" width="3" height="${h}" rx="1.5"/>`,
  ).join("");
}

// Script lines (widths), the spoken one lit in turn.
const LINES = [96, 82, 100, 70, 88, 60];

function render(s: VoiceProfileStrings): string {
  const makes = s.makes.map((t) => `<span class="make">${t}</span>`).join("");
  const needs = s.needs.map((n) => `<li>${n}</li>`).join("");
  const asks = askChipsHtml(s.asks);
  const lines = LINES.map(
    (w, i) => `<rect class="ln" x="20" y="${42 + i * 15}" width="${w}" height="5" rx="2.5"/>`,
  ).join("");
  return `<style>
  :root{--ink:#26181f;--muted:#6e5f67;--paper:#fcf8fa;--card:#f7f0f3;--line:#ead9e1;--accent:#b02f6c;--accent-soft:#f8e3ed;--sheet:#ffffff;--base:#dcd0d6}
  html.dark{--ink:#f4ebef;--muted:#b3a3ab;--paper:#1b1418;--card:#241b20;--line:#3b2e35;--accent:#f08cbc;--accent-soft:#3a2230;--sheet:#261d22;--base:#45383f}
  body{margin:0;padding:18px;color:var(--ink);font-family:ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;font-size:14px;line-height:1.6;background:transparent}
  .hero{display:flex;align-items:center;gap:14px;margin-bottom:12px}
  .mark{width:46px;height:46px;flex:none}
  .mark svg{width:100%;height:100%;display:block}
  h1{font-size:19px;font-weight:700;letter-spacing:-0.01em;margin:0}
  .tagline{margin:3px 0 0;color:var(--muted);font-size:13px}
  h2{font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.08em;color:var(--muted);margin:18px 0 8px}
  p{margin:0}
  .box{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:11px 13px}
  .board{background:var(--paper);border:1px solid var(--line);border-radius:16px;padding:10px 8px}
  .board svg{display:block;width:100%;height:auto}
  .sheet{fill:var(--sheet);stroke:var(--line);stroke-width:1}
  .title{fill:var(--ink);font-size:10px;font-weight:700}
  .ln{fill:var(--line)}
  .lit{fill:var(--accent);opacity:.22;animation:read 9s steps(1,end) infinite}
  .arrow{fill:none;stroke:var(--muted);stroke-width:1.4;stroke-linecap:round;stroke-linejoin:round}
  .player{fill:var(--sheet);stroke:var(--line);stroke-width:1}
  .play{fill:var(--accent)}
  .tri{fill:var(--sheet)}
  .b{fill:var(--base)}
  .b.on{fill:var(--accent)}
  .sweep{transform-box:fill-box;transform-origin:left center;animation:sweep 9s linear infinite}
  .head{stroke:var(--ink);stroke-width:1.1;stroke-linecap:round;opacity:.5;animation:play 9s linear infinite}
  .name{fill:var(--ink);font-size:8.5px;font-weight:700}
  .len{fill:var(--muted);font-size:8px;text-anchor:end}
  .cap{fill:var(--ink);font-size:8.5px;font-weight:600;text-anchor:middle}
  .capbg{fill:var(--accent-soft)}
  @keyframes sweep{0%{transform:scaleX(0)}92%{transform:scaleX(1)}100%{transform:scaleX(1)}}
  @keyframes play{0%{transform:translateX(0)}92%,100%{transform:translateX(117px)}}
  @keyframes read{0%{transform:translateY(0)}16.6%{transform:translateY(15px)}33.3%{transform:translateY(30px)}50%{transform:translateY(45px)}66.6%{transform:translateY(60px)}83.3%{transform:translateY(75px)}100%{transform:translateY(0)}}
  @media (prefers-reduced-motion:reduce){.sweep{animation:none;transform:scaleX(.45)}.head{display:none}.lit{animation:none}}
  .makes{display:flex;flex-wrap:wrap;gap:6px}
  .make{background:var(--accent-soft);color:var(--ink);border:1px solid var(--line);border-radius:999px;padding:3px 10px;font-size:12px;font-weight:600}
  ul{margin:0;padding-left:18px}
  li{margin:2px 0}
  .asks{display:flex;flex-wrap:wrap;gap:8px}
  .ask{background:var(--accent-soft);color:var(--ink);border:1px solid var(--line);border-radius:999px;padding:5px 12px;font-size:12px;font-weight:600}
</style>
<div class="hero"><span class="mark" aria-hidden="true">${MARK}</span><div><h1>${s.headline}</h1><p class="tagline">${s.tagline}</p></div></div>
<div class="box"><p>${s.about}</p></div>
<h2>${s.boardTitle}</h2>
<div class="board"><svg viewBox="0 0 330 150" role="img" aria-label="${s.boardTitle}: ${s.scriptTitle} → ${s.fileName}">
<defs><clipPath id="played"><rect class="sweep" x="${WAVE_X - 2}" y="${WAVE_MID - 26}" width="121" height="52"/></clipPath></defs>
<rect class="sheet" x="8" y="10" width="124" height="130" rx="10"/>
<text class="title" x="20" y="29">${s.scriptTitle}</text>
<rect class="lit" x="15" y="38" width="110" height="13" rx="4"/>
${lines}
<path class="arrow" d="M138 72 H152 M147 67.5 L152 72 L147 76.5"/>
<rect class="player" x="158" y="26" width="164" height="78" rx="12"/>
<circle class="play" cx="178" cy="${WAVE_MID}" r="11"/>
<path class="tri" d="M175 ${WAVE_MID - 5.5} L183 ${WAVE_MID} L175 ${WAVE_MID + 5.5} Z"/>
<text class="name" x="196" y="41">${s.fileName}</text>
<text class="len" x="314" y="41">${s.length}</text>
<g>${bars("b")}</g>
<g clip-path="url(#played)">${bars("b on")}</g>
<line class="head" x1="${WAVE_X - 1}" y1="${WAVE_MID - 22}" x2="${WAVE_X - 1}" y2="${WAVE_MID + 22}"/>
<rect class="capbg" x="158" y="112" width="164" height="20" rx="6"/>
<text class="cap" x="240" y="125.5">${s.caption}</text>
</svg></div>
<h2>${s.makesTitle}</h2>
<div class="makes">${makes}</div>
<h2>${s.needTitle}</h2>
<div class="box"><ul>${needs}</ul></div>
<h2>${s.askTitle}</h2>
<div class="asks">${asks}</div>${ASK_COPY_SNIPPET}`;
}

export const VOICE_PROFILE_HTML: Record<Locale, string> = {
  en: render({
    headline: "Voice Kai — your words, in a voice you choose",
    tagline: "Narration, podcasts, briefings and announcements, voiced and ready to play.",
    about:
      "Give me the words — a script, a report, notes, a page — and tell me what the audio is for. I rewrite it to be heard rather than read, let you pick the voice yourself, listening to samples first, with the voice button beside Send, and voice it a paragraph at a time so every join sounds natural. Then I add music — yours, or an instrumental I compose to fit — even out the sound for where it'll be played, and hand you one file you can play right here in chat. For a video I fit the narration to each scene and can make the captions too. A daily briefing or a weekly episode can arrive by itself every morning.",
    boardTitle: "From script to audio",
    scriptTitle: "Script · Briefing",
    caption: "Good morning. Three things today.",
    fileName: "briefing-1203.mp3",
    length: "2:40",
    makesTitle: "What I make",
    makes: ["Video narration", "Podcast episodes", "Daily briefings", "Announcements", "Read-aloud chapters", "Captions"],
    needTitle: "What I need from you",
    needs: [
      "The words, or what they should come from — paste them, attach a file or point me to a page.",
      "What it's for and roughly how long. \"Use your defaults\" works too.",
      "An ElevenLabs API key on this agent computer, which the owner adds under Settings → Keychain. Voicing is billed to that ElevenLabs account per character; publishing or selling the audio needs a paid ElevenLabs plan.",
    ],
    askTitle: "Try asking",
    asks: [
      "Turn this week's sales report into a 3-minute audio briefing",
      "Narrate this product video in Japanese, scene by scene, with captions",
      "Every weekday at 7, turn the daily report in my Drive into a 2-minute audio briefing",
    ],
  }),
  ja: render({
    headline: "音声 Kai — あなたの言葉を、選んだ声で",
    tagline: "ナレーション、ポッドキャスト、報告、お知らせを、すぐ再生できる音声に。",
    about:
      "原稿、レポート、メモ、ページなど、元になる言葉と、音声の用途を教えてください。読む文ではなく聞く文に書き直し、送信ボタンの横の声のボタンで、サンプルを聞きながら声を選んでいただき、段落ごとに音声にして、つなぎ目まで自然に仕上げます。お手持ちの音楽か、合わせて作ったインストゥルメンタルを加え、再生される場所に合わせて音量を整え、このチャットでそのまま再生できるファイル一つでお渡しします。動画なら各シーンにナレーションを合わせ、字幕も作れます。毎日の報告や毎週の回を、毎朝自動で届けることもできます。",
    boardTitle: "原稿から音声まで",
    scriptTitle: "原稿・朝の報告",
    caption: "おはようございます。今日は三つです。",
    fileName: "briefing-1203.mp3",
    length: "2:40",
    makesTitle: "作れるもの",
    makes: ["動画のナレーション", "ポッドキャスト", "毎日の報告", "お知らせ", "朗読", "字幕"],
    needTitle: "必要なもの",
    needs: [
      "元になる言葉。貼り付け、ファイルの添付、ページの指定のどれでも構いません。",
      "用途とおおよその長さ。「おまかせ」でも大丈夫です。",
      "このエージェントコンピューターの ElevenLabs API キー。オーナーが設定 → キーチェーンで追加します。音声化は文字数に応じてその ElevenLabs アカウントに請求され、公開や販売には ElevenLabs の有料プランが必要です。",
    ],
    askTitle: "こんな依頼をどうぞ",
    asks: [
      "今週の売上レポートを3分の音声報告にして",
      "この製品動画に、シーンごとに日本語のナレーションと字幕をつけて",
      "平日の朝7時に、ドライブの日報を2分の音声報告にして",
    ],
  }),
  "zh-CN": render({
    headline: "配音 Kai — 你的文字，你选的声音",
    tagline: "旁白、播客、简报和通知，配好音，随时可以播放。",
    about:
      "把文字给我——文稿、报告、笔记或一个页面都行——再告诉我音频的用途。我会把它改写成适合收听的文稿，让你用发送按钮旁边的声音按钮边试听边挑选声音，再一段一段地配音，让每个衔接都自然。我会加上你的音乐，或专门为它生成的纯音乐，按播放场合调好音量，最后交给你一个能直接在聊天里播放的文件。给视频配音时，我会让旁白贴合每个场景，还能做字幕。每日简报或每周一期的节目，也可以每天早上自动送到。",
    boardTitle: "从文稿到音频",
    scriptTitle: "文稿 · 早间简报",
    caption: "早上好。今天有三件事。",
    fileName: "briefing-1203.mp3",
    length: "2:40",
    makesTitle: "我能做",
    makes: ["视频旁白", "播客", "每日简报", "通知", "有声朗读", "字幕"],
    needTitle: "需要你提供什么",
    needs: [
      "要配音的文字，或文字的来源——粘贴、附上文件或指给我一个页面都可以。",
      "用途和大概时长。说“按默认来”也可以。",
      "这台智能体电脑上的 ElevenLabs API 密钥，由所有者在设置 → 钥匙串中添加。配音按字符数计费到该 ElevenLabs 账户；公开发布或销售音频需要 ElevenLabs 的付费套餐。",
    ],
    askTitle: "可以这样问",
    asks: [
      "把这周的销售报告做成 3 分钟的音频简报",
      "给这个产品视频逐个场景配上中文旁白和字幕",
      "每个工作日早上 7 点，把我云盘里的日报做成 2 分钟的音频简报",
    ],
  }),
};
