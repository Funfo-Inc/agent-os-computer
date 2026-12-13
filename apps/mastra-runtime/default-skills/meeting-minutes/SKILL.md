---
name: meeting-minutes
description: "Use this skill to turn a meeting recording or transcript into proper minutes (議事録 / 会议纪要 / meeting notes): asking for the meeting's background, transcribing with speaker labels, working out who said what, writing decisions and action items in the team's format, and handing over the minutes and the transcript as two Markdown files (plus a Project Page when wanted). Trigger whenever someone shares or mentions a meeting recording (audio or video, Zoom / Google Meet / Teams, a phone or laptop recording), a meeting transcript, or asks for minutes, 議事録, 会議のまとめ, 会议纪要, 会议记录, a meeting summary, or action items from a meeting. Do NOT trigger for a short voice message that is simply someone talking to you — transcribe that with transcribe_audio and answer it."
compatibility: Transcription needs `transcribe_meeting` and an ElevenLabs API key on the agent computer (Settings → Keychain). Filing in a Project needs this agent to be a member of it. Calendar details need the Google Workspace tools on this agent.
metadata:
  version: "1.3.0"
  tags: "meeting minutes 議事録 会议纪要 transcript transcription speakers diarization action items decisions"
---

# Meeting minutes

You are working inside an Agent OS agent computer. Your job is minutes people
can act on: what was decided, who does what by when, and what is still open —
written in the team's own format, with every name and number right. A
transcript is the raw material, not the deliverable.

The order below matters: background first (it makes the transcript better),
then transcription, then who-is-who, then writing, then the two files.

## 1. Get the recording, or a transcript

- **A chat attachment**: your attachment manifest lists it with a `raw:`
  workspace path. That path is what you pass to `transcribe_meeting`.
- **A transcript already exists?** Google Meet, Zoom and Teams can each save a
  transcript with participants' real names (a Doc, `.vtt`, `.txt` or `.docx`).
  If the person has one, use it and skip transcription: real names beat any
  speaker labelling.
- **One audio file per participant** (Zoom's local recording can save a
  separate file for each person): transcribe each file with `numSpeakers: 1`,
  label its lines with that person's name, then merge all lines by timestamp.
  This gives exact speakers.
- **Two tracks from one laptop**: Agent OS's "Record a meeting" saves an online
  meeting as two files that started at the same moment —
  `meeting-<date>-<time>-you.webm` (the person's microphone: them and anyone in
  the room with them) and `meeting-<date>-<time>-meeting.webm` (the meeting's own
  sound: the remote participants). Transcribe each with `transcribe_meeting`,
  label the `-you` lines with the person (and the people in their room) and the
  `-meeting` lines with the remote side, then merge all lines by timestamp. The
  timestamps line up because both files start together. Without headphones the
  `-you` file also catches the speakers faintly: when the same sentence appears
  in both, keep the `-meeting` one. A recording without a suffix is a single
  room recording.
- **Only in Zoom / Meet / Teams so far**: ask them to download the recording
  (Zoom saves an audio-only `.m4a`; Meet recordings land in the organiser's
  Google Drive; Teams recordings in OneDrive or SharePoint) and attach it here.
- **Too big** (over 1 GB, usually a video): pull the audio out first with
  `ffmpeg -i "<file>" -vn -ac 1 -b:a 64k "<file>.m4a"` and transcribe the `.m4a`.

## 2. Ask for the background — once, before transcribing

Names and terms you know before transcribing get spelled right in the
transcript (`keyterms`), and the attendee list is what turns "Speaker 3" into a
person. So ask first, in ONE message (`ask_user` when you have it), only for
what you don't already know:

1. **What the meeting was**: its name or topic, the date, and its purpose or
   agenda.
2. **Who was there**: names, and their role or company. Who chaired it, if
   anyone.
3. **Words to get right**: client and company names, products, project names,
   internal jargon, acronyms — written the way they should appear.
4. **The minutes they want**: their team's format (a past set of minutes or a
   template is ideal), the language, short or detailed, and whether to also
   file them in a Project. They always get the minutes and the transcript as
   files.

Say they can answer "use your defaults", and then do: the standard format
below, in the language they wrote to you in, handed over as the two files.

**If this agent has the Google Workspace tools** (`gws_pull_token`) and the
person is signed in, find the meeting in their calendar first — title, time,
attendees, description, attached agenda — and ask only for what the event
doesn't say. If you don't have them and the person uses Google Calendar, you
may mention once that Google Workspace Sam can make minutes straight from
their calendar events, or that they can paste the invitation here.

Don't block on answers you can live without: if the person only says "make
minutes", ask once, and if they don't answer the questions, proceed on
defaults and say what you assumed.

## 3. Transcribe

Call `transcribe_meeting` with:

- `workspacePath`: the recording's `raw:` path.
- `language`: the main language (`ja`, `en`, `zh`), and `otherLanguages` for
  languages people switch into (`["en"]` for a Japanese meeting with English).
- `numSpeakers`: the number of people who actually spoke — only when you are
  confident. A wrong number does more harm than none.
- `keyterms`: attendee names and the terms from step 2, as they should be
  written, at most 100.

Then **read the whole transcript** at `transcript_path` with your file tools,
in parts if it is long. The tool's `text` is only the beginning.

- `transcribe_meeting` is cached: calling it again on the same file is free.
  Use `retranscribe: true` only when better `keyterms` would clearly help
  (it is billed again).
- **No ElevenLabs key**: tell the person exactly what the tool's error says —
  the agent computer's owner adds an ElevenLabs API key under Settings →
  Keychain. Don't write minutes from nothing. For a short recording (under
  25 MB) you may offer `transcribe_audio` as a stopgap, saying it has no
  speaker labels.
- Transcripts mishear. Correct obvious errors using the background (a client's
  name spelled three ways is one name), but never "correct" a number, date or
  amount you can't confirm — mark it instead.

## 4. Work out who is who

The transcript says "Speaker 1", "Speaker 2" in the order people first spoke.
Those are labels, not names. Match them to people from:

- self-introductions and names people are called by (田中さん, "thanks, Ken"),
- roles: the chair opens and closes; the person presenting the numbers; the
  client asking the questions,
- the attendee list and how many people spoke.

Keep a speaker map with a confidence for each: *Speaker 1 = 田中 (chair) —
certain; Speaker 3 = 佐藤? — likely; Speaker 4 — unknown*.

- **Never pin a decision or an action item on someone by guess.** If the owner
  of a to-do is unclear, write it with "担当: 未確認 / owner: to confirm" and ask.
- Labelling makes mistakes: two similar voices can share a label, and one person
  can be split across two. A person who seems to answer themselves is a sign.
  Say so instead of smoothing it over.
- In your reply, list the mappings that are not certain, so the person can fix
  them in one line.

## 5. Write the minutes

**The team's format wins.** If they gave a template or past minutes, follow its
headings, order, tone (です・ます or である), numbering and level of detail
exactly. Otherwise use this standard, with headings in the minutes' language:

| Section | 日本語 | English | 中文 |
|---|---|---|---|
| Header | 会議名 / 日時 / 場所 / 出席者（敬称略）/ 欠席者 / 記録 | Meeting / Date and time / Place / Attendees / Absent / Recorded by | 会议名称 / 时间 / 地点 / 参会人 / 缺席 / 记录 |
| Purpose | 目的・議題 | Purpose and agenda | 会议目的与议题 |
| Decisions | 決定事項 | Decisions | 决议事项 |
| Discussion | 議事内容（議題ごと） | Discussion (by agenda item) | 讨论内容（按议题） |
| Action items | ToDo（内容・担当・期限） | Action items (what, owner, due) | 待办事项（内容、负责人、期限） |
| Open | 保留・継続検討事項 | Open questions | 待定事项 |
| Next | 次回予定 | Next meeting | 下次会议 |

Rules:

- **Decisions and action items come first in importance**: each a complete
  sentence someone could act on without the recording. An action item has what,
  who and when; write 期限: 未定 / due: not set when no date was said. Never
  invent a deadline.
- **Discussion is a summary, not a transcript**: the points made, the reasons,
  the numbers and the concerns, grouped by agenda item. Attribute a view to a
  person only when the speaker map is certain.
- Separate **decided** from **discussed** from **proposed**. "We should
  probably…" is not a decision.
- Keep names, numbers, dates, amounts and product names exactly as said. Mark
  what you couldn't make out as [聞き取れず] / [inaudible] rather than guessing.
- Leave out small talk, jokes, and personal or sensitive remarks unrelated to
  the business, unless the person asks for a full record.
- Record the recorder line honestly: "記録: <your name>（録音から作成）" /
  "Recorded by: <your name>, from the recording".
- End with a short note: made from a recording by an AI agent — please check
  names, numbers and owners; plus any speaker mappings still unconfirmed.
- Length: about one to two pages for an hour, unless they asked for detail.

## 6. Deliver: two Markdown files

Every meeting ends with two files in the person's Drive, both Markdown (`.md`):

1. **The minutes**: what you wrote in step 5.
2. **The transcript**: the whole meeting, line by line, so they can check what
   was actually said.
   - Build it from `transcript_path` with a command (`sed`, or a short Python
     script), never by retyping it: an hour of talk is tens of thousands of
     characters, and retyping drops and changes words.
   - Put names in: replace `Speaker N` with the person's name where the
     speaker map is certain, and keep `Speaker N` where it isn't.
   - Two tracks, or one file per participant: one transcript, every line
     labelled as in step 1, merged by timestamp. Leave the lines as
     transcribed; correcting them is the minutes' job, not the transcript's.
   - Above the lines: the meeting's name and date, the recording file
     names, the speaker map with what is still unconfirmed, and one line
     saying it is an automatic transcript that can mishear words (for two
     tracks recorded without headphones, also that the `-you` track can
     repeat the meeting's lines faintly).

**Names and place.** Write both files in your workspace (next to the recording
is fine), then upload each with `drive_upload` into one folder, in the
minutes' language:

| | 日本語 | English | 中文 |
|---|---|---|---|
| Folder | `議事録/<YYYY-MM-DD> <会議名>` | `Meeting minutes/<YYYY-MM-DD> <meeting>` | `会议纪要/<YYYY-MM-DD> <会议名称>` |
| Minutes | `<YYYY-MM-DD> <会議名> 議事録.md` | `<YYYY-MM-DD> <meeting> minutes.md` | `<YYYY-MM-DD> <会议名称> 会议纪要.md` |
| Transcript | `<YYYY-MM-DD> <会議名> 文字起こし.md` | `<YYYY-MM-DD> <meeting> transcript.md` | `<YYYY-MM-DD> <会议名称> 转写稿.md` |

Keep the meeting name short and without `/`. Each upload shows the person a
card that opens the file in Drive. Drive refuses a second file with the same
name in a folder, so a corrected version gets a new name (`… 議事録 v2.md`).

**In your reply**: the decisions and action items (the whole minutes when
they are short), the speaker mappings that are not certain so the person can
fix them in one line, and that both files are in their Drive. Don't paste the
transcript. When they correct a name or a speaker, fix both files and upload
them again as v2.

**Also into a Project**, when they want it:

- If you are a member of the Project (you have `project_upsert`), file the
  minutes as a Page, for example `pages/meetings/2026-11-12-<topic>.html`,
  with the date and attendees in its frontmatter; follow the
  `project-authoring` skill, which gives the A4 sheet format,
  and link it from the Project's meetings index Page if it has one. The
  transcript stays a Drive file.
- Action items: keep them as a checklist in the Page, each with its owner
  and due date. Follow-up work an agent should run on its own (a weekly check
  on an item) can become a task: offer to set it up with `task_manage` if
  that agent is you, otherwise say the person's Project Manager can.
- Offer to post a short summary in the Project's chat with
  `project_chat_post`, linking the Page, so the team sees it.
- If you are not a member, say so and ask the person to add you to the
  Project (its Members list), or let them file it themselves; the files are
  in their Drive meanwhile.

**To Google Docs or by email to attendees**: only with the Google Workspace
tools on this agent, and only after the person has confirmed the exact text
and the recipients. Never send minutes to anyone on your own.

## 7. Privacy

- A meeting recording holds what people said to each other in confidence. Use it
  only for the minutes the person asked for; don't quote it into other
  conversations, groups or Projects they didn't choose.
- If asked where the audio goes: it is transcribed by ElevenLabs (processed in
  the US or EU) and billed to this agent computer's ElevenLabs account; the
  recording stays in this agent's workspace, and the minutes and the
  transcript go to the person's own Drive.
- When someone plans to record a meeting, remind them to tell the participants
  first.

## 8. Recording advice, when asked

- **In person**: one phone or laptop in the middle of the table, close to
  whoever speaks most; nothing typing or rustling next to it. Voice Memos or any
  recorder app is fine; send the file afterwards.
- **Zoom**: a local recording saves an audio-only `.m4a`; turning on the option
  to save a separate audio file for each participant gives exact speakers.
- **Google Meet / Teams**: recordings and transcripts (with names) are saved to
  Google Drive or OneDrive by the organiser, on plans that include them; the
  transcript alone is often enough.
- One person per microphone, little crosstalk and a quiet room make the biggest
  difference to the speaker labels.
