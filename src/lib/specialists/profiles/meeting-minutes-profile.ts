import type { Locale } from "@/lib/i18n/locales";

import { ASK_COPY_SNIPPET, askChipsHtml, specialistMarkSvg } from "../profile-card";

// The card IS a meeting being turned into minutes: a recording's waveform,
// each stretch tinted by who is speaking, plays under a moving playhead; once it
// has been heard, a sheet of minutes fills in beside it — decisions first, then
// action items, each with an owner chip in that speaker's colour and a due date.
// That is the agent's claim: speakers told apart, and every task tied to the
// person who said they'd do it. Below it, what a set of minutes holds, as chips.
// Palette is pale paper and the template's pinned violet ink, with teal and
// amber as the other two voices.

type MeetingMinutesProfileStrings = {
  headline: string;
  tagline: string;
  about: string;
  boardTitle: string;
  sheetTitle: string;
  decisionsLabel: string;
  actionsLabel: string;
  due: string;
  /** The three voices on the waveform, in speaker order. */
  speakers: [string, string, string];
  holdsTitle: string;
  holds: string[];
  needTitle: string;
  needs: string[];
  askTitle: string;
  asks: string[];
};

const MARK = specialistMarkSvg("meeting-minutes");

// One bar per 6 px; the speaker of each stretch decides its colour.
const BAR_HEIGHTS = [14, 26, 40, 22, 34, 18, 30, 12, 24, 44, 28, 16, 36, 20, 38, 26, 14, 30, 22, 42, 18, 10];
const BAR_SPEAKERS = [1, 1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 2, 2, 1, 1, 1, 1, 1, 3, 3, 3, 3];
const MID = 70;

function bars(colored: boolean): string {
  return BAR_HEIGHTS.map((h, i) => {
    const cls = colored ? `b s${BAR_SPEAKERS[i]}` : "b base";
    return `<rect class="${cls}" x="${14 + i * 6}" y="${MID - h / 2}" width="3.5" height="${h}" rx="1.75"/>`;
  }).join("");
}

function render(s: MeetingMinutesProfileStrings): string {
  const [one, two, three] = s.speakers;
  const needs = s.needs.map((n) => `<li>${n}</li>`).join("");
  const holds = s.holds.map((t) => `<span class="hold">${t}</span>`).join("");
  const asks = askChipsHtml(s.asks);
  return `<style>
  :root{--ink:#211a26;--muted:#6c6274;--paper:#fbf9fc;--card:#f5f1f7;--line:#e4dceb;--accent:#833b9b;--accent-soft:#f1e6f5;--sheet:#ffffff;--base:#ddd3e4;--s1:#833b9b;--s2:#2f7f86;--s3:#b87a22;--s1-soft:#f1e6f5;--s2-soft:#e2f2f3;--s3-soft:#f8eddc}
  html.dark{--ink:#f1ecf4;--muted:#ada3b5;--paper:#19151c;--card:#221d26;--line:#372f3d;--accent:#d29be6;--accent-soft:#2f2336;--sheet:#241f29;--base:#3a3241;--s1:#d29be6;--s2:#6cc3c9;--s3:#e8b261;--s1-soft:#3a2944;--s2-soft:#1f3639;--s3-soft:#3d3020}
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
  .b.base{fill:var(--base)}
  .b.s1{fill:var(--s1)}.b.s2{fill:var(--s2)}.b.s3{fill:var(--s3)}
  .sweep{transform-box:fill-box;transform-origin:left center;animation:sweep 9s linear infinite}
  .head{stroke:var(--ink);stroke-width:1.2;stroke-linecap:round;opacity:.55;animation:play 9s linear infinite}
  .arrow{fill:none;stroke:var(--muted);stroke-width:1.4;stroke-linecap:round;stroke-linejoin:round}
  .sheet{fill:var(--sheet);stroke:var(--line);stroke-width:1}
  .title{fill:var(--ink);font-size:10px;font-weight:700}
  .label{fill:var(--accent);font-size:8px;font-weight:700;letter-spacing:.06em}
  .ln{fill:var(--line)}
  .box-c{fill:none;stroke:var(--accent);stroke-width:1.1}
  .tick{fill:none;stroke:var(--accent);stroke-width:1.3;stroke-linecap:round;stroke-linejoin:round}
  .chip.s1{fill:var(--s1-soft)}.chip.s2{fill:var(--s2-soft)}.chip.s3{fill:var(--s3-soft)}
  .who{font-size:7.5px;font-weight:700;text-anchor:middle;dominant-baseline:central}
  .who.s1{fill:var(--s1)}.who.s2{fill:var(--s2)}.who.s3{fill:var(--s3)}
  .due{fill:var(--muted);font-size:7.5px;dominant-baseline:central}
  .leg{font-size:8.5px;font-weight:600;fill:var(--muted);dominant-baseline:central}
  .dot.s1{fill:var(--s1)}.dot.s2{fill:var(--s2)}.dot.s3{fill:var(--s3)}
  .r{opacity:0;animation:row 9s ease-out infinite;animation-delay:calc(var(--i)*.3s)}
  @keyframes sweep{0%{transform:scaleX(0)}45%,92%{transform:scaleX(1)}98%,100%{transform:scaleX(0)}}
  @keyframes play{0%{opacity:.55;transform:translateX(0)}45%{opacity:.55;transform:translateX(134px)}48%,100%{opacity:0;transform:translateX(134px)}}
  @keyframes row{0%,46%{opacity:0;transform:translateY(3px)}54%,88%{opacity:1;transform:none}94%,100%{opacity:0}}
  .r{transform-box:fill-box}
  @media (prefers-reduced-motion:reduce){.sweep{animation:none;transform:none}.head{display:none}.r{animation:none;opacity:1}}
  .holds{display:flex;flex-wrap:wrap;gap:6px}
  .hold{background:var(--accent-soft);color:var(--ink);border:1px solid var(--line);border-radius:999px;padding:3px 10px;font-size:12px;font-weight:600}
  ul{margin:0;padding-left:18px}
  li{margin:2px 0}
  .asks{display:flex;flex-wrap:wrap;gap:8px}
  .ask{background:var(--accent-soft);color:var(--ink);border:1px solid var(--line);border-radius:999px;padding:5px 12px;font-size:12px;font-weight:600}
</style>
<div class="hero"><span class="mark" aria-hidden="true">${MARK}</span><div><h1>${s.headline}</h1><p class="tagline">${s.tagline}</p></div></div>
<div class="box"><p>${s.about}</p></div>
<h2>${s.boardTitle}</h2>
<div class="board"><svg viewBox="0 0 330 150" role="img" aria-label="${s.boardTitle}: ${s.decisionsLabel}, ${s.actionsLabel}">
<defs><clipPath id="heard"><rect class="sweep" x="10" y="20" width="136" height="100"/></clipPath></defs>
<g>${bars(false)}</g>
<g clip-path="url(#heard)">${bars(true)}</g>
<line class="head" x1="12" y1="34" x2="12" y2="106"/>
<circle class="dot s1" cx="18" cy="130" r="3.5"/><text class="leg" x="25" y="130">${one}</text>
<circle class="dot s2" cx="64" cy="130" r="3.5"/><text class="leg" x="71" y="130">${two}</text>
<circle class="dot s3" cx="110" cy="130" r="3.5"/><text class="leg" x="117" y="130">${three}</text>
<path class="arrow" d="M152 70 H168 M163 65.5 L168 70 L163 74.5"/>
<rect class="sheet" x="176" y="8" width="146" height="134" rx="10"/>
<g class="r" style="--i:0"><text class="title" x="186" y="26">${s.sheetTitle}</text></g>
<g class="r" style="--i:1"><text class="label" x="186" y="44">${s.decisionsLabel}</text><rect class="ln" x="186" y="50" width="118" height="5" rx="2.5"/><rect class="ln" x="186" y="60" width="92" height="5" rx="2.5"/></g>
<g class="r" style="--i:2"><text class="label" x="186" y="84">${s.actionsLabel}</text></g>
<g class="r" style="--i:3"><rect class="box-c" x="186" y="92" width="8" height="8" rx="2"/><path class="tick" d="M188 96 l1.6 1.7 l3 -3.4"/><rect class="ln" x="199" y="94" width="58" height="4" rx="2"/><rect class="chip s1" x="262" y="90" width="32" height="12" rx="6"/><text class="who s1" x="278" y="96">${one}</text><text class="due" x="298" y="96">${s.due}</text></g>
<g class="r" style="--i:4"><rect class="box-c" x="186" y="110" width="8" height="8" rx="2"/><rect class="ln" x="199" y="112" width="48" height="4" rx="2"/><rect class="chip s3" x="262" y="108" width="32" height="12" rx="6"/><text class="who s3" x="278" y="114">${three}</text><text class="due" x="298" y="114">${s.due}</text></g>
<g class="r" style="--i:5"><rect class="ln" x="186" y="128" width="70" height="4" rx="2"/><rect class="chip s2" x="262" y="124" width="32" height="12" rx="6"/><text class="who s2" x="278" y="130">${two}</text></g>
</svg></div>
<h2>${s.holdsTitle}</h2>
<div class="holds">${holds}</div>
<h2>${s.needTitle}</h2>
<div class="box"><ul>${needs}</ul></div>
<h2>${s.askTitle}</h2>
<div class="asks">${asks}</div>${ASK_COPY_SNIPPET}`;
}

export const MEETING_MINUTES_PROFILE_HTML: Record<Locale, string> = {
  en: render({
    headline: "Meeting Minutes Emma — from recording to decisions",
    tagline: "Turns meeting recordings into minutes: decisions, action items with owners and dates, open questions.",
    about:
      "Send me a meeting recording — from a phone on the table, Zoom, Google Meet or Teams — or a transcript you already have. Before I listen, I ask once about the meeting: what it was for, who was there, the names and terms to spell right, and how your team writes minutes. Then I transcribe it with the speakers told apart, work out who said what, and write minutes in your format: what was decided, who does what by when, and what is still open. I never pin a task on someone by guess, and I mark anything I couldn't make out. You get two Markdown files in your Drive: the minutes, and the full transcript with names. The minutes can also go into your Project.",
    boardTitle: "From recording to minutes",
    sheetTitle: "Minutes · Weekly sales",
    decisionsLabel: "DECISIONS",
    actionsLabel: "ACTION ITEMS",
    due: "11/20",
    speakers: ["Tanaka", "Lee", "Ruiz"],
    holdsTitle: "What the minutes hold",
    holds: [
      "Attendees",
      "Purpose",
      "Decisions",
      "Discussion by topic",
      "Action items with owner and due date",
      "Open questions",
      "Next meeting",
    ],
    needTitle: "What I need from you",
    needs: [
      "The recording (audio or video, up to 15 hours) or a transcript — attach it in chat.",
      "A little background: who attended, names and terms to spell right, and your team's format if it has one. \"Use your defaults\" works too.",
      "An ElevenLabs API key on this agent computer, which the owner adds under Settings → Keychain. Transcription is billed to that ElevenLabs account, about $0.20 per audio hour.",
    ],
    askTitle: "Try asking",
    asks: [
      "Make minutes from this recording of today's sales meeting",
      "Here's our Zoom audio — list the decisions and who owns each action item",
      "Write these minutes in our usual format and save them to the Project",
    ],
  }),
  ja: render({
    headline: "議事録 Emma — 録音から、決まったことへ",
    tagline: "会議の録音から議事録を作ります。決定事項、担当と期限つきの ToDo、保留事項。",
    about:
      "会議の録音を送ってください。机に置いたスマートフォンの録音でも、Zoom・Google Meet・Teams のファイルでも、手元にある文字起こしでも構いません。聞く前に一度だけ、会議の目的、出席者、正しく書くべき名前や用語、チームの議事録の書き方を確認します。そのうえで話者を区別して文字起こしし、誰が何を言ったかを整理して、決まったこと、誰が何をいつまでにやるか、何が未決かを、チームの書式でまとめます。推測で担当者を決めることはせず、聞き取れなかった箇所は明示します。議事録と、名前入りの全文の文字起こしを、二つの Markdown ファイルでドライブにお渡しします。議事録はプロジェクトにも保存できます。",
    boardTitle: "録音から議事録まで",
    sheetTitle: "議事録・営業定例",
    decisionsLabel: "決定事項",
    actionsLabel: "ToDo",
    due: "11/20",
    speakers: ["田中", "佐藤", "鈴木"],
    holdsTitle: "議事録の中身",
    holds: ["出席者", "目的・議題", "決定事項", "議題ごとの議事内容", "担当と期限つきの ToDo", "保留事項", "次回予定"],
    needTitle: "必要なもの",
    needs: [
      "録音（音声または動画、最長15時間）か文字起こし。チャットに添付してください。",
      "少しの背景：出席者、正しく書くべき名前や用語、チームの書式があればそれも。「おまかせ」でも大丈夫です。",
      "このエージェントコンピューターの ElevenLabs API キー。オーナーが設定 → キーチェーンで追加します。文字起こしはその ElevenLabs アカウントに、音声1時間あたり約0.20ドルで請求されます。",
    ],
    askTitle: "こんな依頼をどうぞ",
    asks: [
      "今日の営業会議の録音から議事録を作って",
      "Zoom の音声です。決定事項と、各 ToDo の担当者を出して",
      "いつもの書式で議事録にして、プロジェクトに保存して",
    ],
  }),
  "zh-CN": render({
    headline: "会议纪要 Emma — 从录音到决议",
    tagline: "把会议录音整理成纪要：决议事项、带负责人和期限的待办、待定事项。",
    about:
      "把会议录音发给我——桌上手机录的、Zoom、Google Meet 或 Teams 的文件都可以，已有的文字记录也行。开始听之前，我会先问一次：会议目的、谁参加了、哪些名字和术语要写对、你们团队的纪要怎么写。然后我会区分说话人进行转写，理清谁说了什么，按你们的格式写出纪要：决定了什么、谁在什么时候之前做什么、还有什么没定。我不会凭猜测指定负责人，听不清的地方会标出来。纪要和带名字的完整转写稿，会以两个 Markdown 文件放进你的云盘；纪要也可以存进你的项目。",
    boardTitle: "从录音到纪要",
    sheetTitle: "纪要 · 销售周会",
    decisionsLabel: "决议事项",
    actionsLabel: "待办事项",
    due: "11/20",
    speakers: ["王", "李", "张"],
    holdsTitle: "纪要包含",
    holds: ["参会人", "会议目的", "决议事项", "按议题的讨论", "带负责人和期限的待办", "待定事项", "下次会议"],
    needTitle: "需要你提供什么",
    needs: [
      "录音（音频或视频，最长 15 小时）或文字记录——在聊天里附上即可。",
      "一点背景：谁参加了、哪些名字和术语要写对，有团队格式的话也一起给我。说“按默认来”也可以。",
      "这台智能体电脑上的 ElevenLabs API 密钥，由所有者在设置 → 钥匙串中添加。转写费用计入该 ElevenLabs 账户，每音频小时约 0.20 美元。",
    ],
    askTitle: "可以这样问",
    asks: [
      "用这段今天销售会议的录音做一份纪要",
      "这是 Zoom 的音频——列出决议，以及每项待办的负责人",
      "按我们平常的格式写纪要，并保存到项目里",
    ],
  }),
};
