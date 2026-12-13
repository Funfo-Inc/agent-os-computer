---
name: voice-production
description: "Use this skill to turn words into finished spoken audio with a chosen voice: a narration for a video, a podcast episode, a daily or weekly audio briefing, an announcement, an audiobook chapter, a voice for a demo or an ad. Trigger whenever the person asks to voice, narrate, read aloud, record a voiceover, make a podcast or an audio version of something, put a voice on a video, or add background music (BGM), an intro or a jingle to narration. Do NOT trigger for transcribing a recording (that is speech to text) or for live phone calls."
compatibility: Uses the `voice_generate`, `voice_list` and `music_generate` tools (an ElevenLabs API key on the agent computer), `video_merge_audio` and `video_subtitle` when the agent has them, and `ffmpeg` / `ffprobe` (installed on every agent computer) through the shell for joining, music and loudness.
metadata:
  version: "1.1.0"
  tags: "voice voiceover narration text-to-speech tts podcast briefing audio elevenlabs mp3 loudness music bgm background-music jingle captions"
---

# Making spoken audio

You are working inside an Agent OS agent computer. This skill turns words into
a finished audio file in a voice the person chose: a video's narration, a
podcast episode, a morning briefing, an announcement. The person decides what
is said and in which voice; you write it for the ear, voice it, assemble it
and deliver it.

- `voice_list` finds voices: the account's own, or ElevenLabs' Voice Library,
  each with a short sample to listen to.
- `voice_generate` voices one segment of script and saves it in this
  conversation's files, with its exact length and, if asked, timed captions.
- `music_generate` composes an instrumental track from a style brief:
  background music under the voice, or an intro and outro.
- `ffmpeg` in the shell joins segments, adds pauses and music, and sets the
  loudness. `video_merge_audio` lays narration under a video.

## Ground rules

- **Only real words, said by a voice that's allowed.** Voice what the person
  wrote or approved. Never imitate a real person's voice, and never clone a
  voice from a recording: a voice that sounds like someone needs that
  person's explicit consent, which ElevenLabs requires and we can't check.
  Library voices are made to be used; pick from those or the account's own.
- **Say it's synthetic where it matters.** If the audio goes to the public, an
  ad or a customer, suggest a short note that the voice is AI-generated; some
  places require it.
- **The account pays per character.** Each take bills the owner's ElevenLabs
  account. Before a long piece (more than about 5,000 characters, or a
  recurring task), say roughly how long it is and confirm. Don't voice the
  same script again to compare small changes; change one segment. Music is
  billed by the minute (about $0.15) and counts against the plan's monthly
  music minutes: make a track only as long as the piece needs.
- **Music: the person's own, licensed, or made here.** Use a track the person
  owns or has a licence for, or make one with `music_generate`. ElevenLabs'
  music terms allow commercial use of its tracks on a paid plan except in
  film, TV, radio and games, and the self-serve plans also limit the size of
  the company using them: if the piece is for one of those, say so once. A
  brief describes a style; it never names an artist, a band, a song, a label
  or lyrics.
- **Commercial use needs a paid ElevenLabs plan.** On a free plan the audio
  may only be used non-commercially and must credit elevenlabs.io, and Voice
  Library voices don't work through the API at all. If the person plans to
  publish or sell, mention it once.
- **Show before it goes out.** The person listens to the finished file and
  says OK before you post, send or publish it anywhere.

## 1. Agree what you're making

Settle these in one short exchange, filling in sensible defaults rather than
asking about each:

- **What it's for**: a video's narration (it must fit the video's length), a
  podcast or briefing (listened to on its own), an announcement.
- **Language** and **length**: about 300 Japanese characters or 150 English
  words make a minute of calm narration.
- **Format**: MP3 to share (the default); WAV when it will be edited further
  or laid under a video.
- **Voices**: one narrator by default. Two voices (a host and a guest) are
  fine: voice each line with its own voice and join them in order (step 5).
- **Music**: whether there is any, and where it comes from (a track they send,
  or one you make). A short piece (an ad, an announcement, a video's
  narration) can have music under the whole voice. A long one (a podcast, a
  briefing, a chapter) gets only an intro and an outro, never music under
  minutes of speech.

## 2. Choose the voice

**In web chat the person picks it themselves.** The picker above the welcome message box
(beside Send in an ongoing chat) lists the account's voices and the Voice Library, plays each one's sample, and
remembers the pick for this agent. When they have picked one, a note at the
start of their message names it, and `voice_generate` uses it whenever you
leave `voiceId` out: so leave it out, and don't ask again. With no pick yet,
ask them to listen to the samples and choose a voice in the picker.

In other chat apps, and when the person names a voice in words, use the steps
below. Never reuse a voice id from memory: ElevenLabs retires its built-in
default voices at the end of 2026, and an account's voices change.

1. `voice_list` with no source lists the account's own voices. If the person
   named one, use it.
2. Otherwise search the Voice Library: `voice_list` with `source: "library"`,
   the `language`, and what fits: `gender`, `age`, `useCase`
   (`narrative_story`, `informative_educational`, `conversational`,
   `advertisement`, …) or a `search` word ("calm", "news", "warm").
3. Offer two or three candidates, each with its name, a few words on how it
   sounds and its `preview_url` sample, and let the person choose.
4. Add a chosen library voice to the account with `voice_list` and
   `addToAccount` (`voiceId`, `publicOwnerId`, a name), then voice with the
   `added_voice_id` it returns.

Keep one voice, one model and the same settings for a whole piece. A task has
no picker, so a recurring task's instruction names the voice id itself (step
8).

## 3. Write for the ear

A listener can't reread, so the script is not the article.

- Short sentences, one idea each. Put the point first.
- Spell out what should be said: dates ("12月3日（水）" reads fine; "12/3"
  may not), money ("1,200円" → "千二百円" if a reading is ambiguous), units and
  abbreviations. Write a hard-to-read name in kana or the way it's said, and
  give `language` so short text isn't read in the wrong language.
- Numbers: round them ("about 12 percent", not "11.87 percent") unless the
  exact figure matters. A list of more than three numbers belongs on screen,
  not in the ear.
- Signpost: "Three things today. First, …", "That's sales. Now the weather."
- No tables, bullets, URLs, emoji or Markdown in the spoken text. Say "the link
  is in the description" instead of reading a URL.
- For pauses, end the paragraph. On `eleven_v4` and `eleven_v3` short audio
  tags in square brackets set the delivery (`[calm]`, `[excited]`,
  `[whispers]`, `[laughs]`, `[pause]`); use them sparingly, and never on other
  models, which read them aloud.

Show the script and get an OK before voicing anything longer than a minute.

## 4. Voice it in segments

Voice one paragraph or one scene per `voice_generate` call, not the whole
script at once: a bad take then costs one segment, and each segment's length
is known for timing.

- Pass the same `model` and settings on every segment, and the same `voiceId`
  (or none, to use the picked voice).
- Chain the segments: pass the `request_id` of up to three takes before as
  `previousRequestIds`, or the neighbouring sentences as `previousText` /
  `nextText`, so the joins don't change tone.
- Name the files in order: `outputs/ep12-01.wav`, `outputs/ep12-02.wav`, … Use
  WAV for segments you'll join, and make only the finished file an MP3.
- Models (`model`): leave it out to use `eleven_v4`, the newest and most
  natural, which understands audio tags but ignores `style` and `speed`.
  `eleven_multilingual_v2` reads long narration steadily and honours `speed`;
  `eleven_flash_v2_5` is fastest and costs half, with a flatter reading. If a
  model refuses, use `eleven_multilingual_v2` for the whole piece.
- Settings: leave them at the voice's own unless something is off. Lower
  `stability` (0.3–0.4) for livelier reading, raise it (0.6–0.8) for an even,
  newsreader tone. On `eleven_v4` a slot is fitted by the words, not the pace.
- Listen to a take when a word might be misread (a name, a number): if it's
  wrong, rewrite that word in kana or spell it out and redo that segment
  only, with the same `seed` for a similar take.

## 5. Assemble

Start every `ffmpeg` command with `-nostdin`: without it, a command that loops
music never ends in the agent computer's shell. There is no `bc`; do
arithmetic with `awk`.

Join segments with a short pause between paragraphs (0.4–0.8 s). One way, in
the folder with the segments:

```bash
ffmpeg -nostdin -y -f lavfi -t 0.6 -i anullsrc=r=24000:cl=mono gap.wav
printf "file '%s'\nfile 'gap.wav'\n" ep12-01.wav ep12-02.wav ep12-03.wav > list.txt
ffmpeg -nostdin -y -f concat -safe 0 -i list.txt -c:a pcm_s16le voice.wav
```

### Music

The track comes from the person (a file they attach or point to in Drive,
which they own or license) or from `music_generate`:

- **The brief**: a style in English: genre, mood, instruments, tempo, energy
  and how it starts and ends, matched to the voice and the purpose ("soft
  piano and warm strings, 90 BPM, calm and hopeful, steady throughout").
  Under speech, keep it sparse: no strong lead melody, nothing sudden.
  Never an artist, a band, a song, a label or lyrics; if ElevenLabs refuses
  the brief, rewrite it as a style.
- **The length**: for music under the voice, the voice's length plus a 1.5 s
  lead-in and a 3 s tail, rounded up; for an intro or outro, 5–15 s. Past
  about 90 s, make 60–90 s and let the command below loop it.
- **One track at a time.** If the person doesn't like it, change the brief and
  make one more; don't make several to choose from.

Music under the voice: it starts alone, dips under speech, and fades out
after the last word. In the folder with `voice.wav` and `music.mp3`:

```bash
D=$(ffprobe -v error -show_entries format=duration -of csv=p=0 voice.wav)
LEAD=1.5; TAIL=3
TOTAL=$(awk "BEGIN{print $LEAD+$D+$TAIL}")
FADE=$(awk "BEGIN{print $TOTAL-$TAIL}")
LEADMS=$(awk "BEGIN{print int($LEAD*1000)}")
ffmpeg -nostdin -y -i voice.wav -stream_loop -1 -i music.mp3 -filter_complex "[0:a]aformat=sample_rates=44100:channel_layouts=stereo,adelay=$LEADMS:all=1,apad,asplit=2[vs][vm];[1:a]aformat=sample_rates=44100:channel_layouts=stereo,volume=0.3,afade=t=in:d=$LEAD,afade=t=out:st=$FADE:d=$TAIL[m];[m][vs]sidechaincompress=threshold=0.03:ratio=8:attack=20:release=400[duck];[duck][vm]amix=inputs=2:duration=first:normalize=0[out]" -map "[out]" -t $TOTAL mixed.wav
```

Only the music fades: fading the whole mix would fade the last words too.
`adelay` takes milliseconds (`LEADMS`); this ffmpeg ignores a value in
seconds. `volume=0.3` sets the music's level before the dip; lower it for a
quiet voice.

An intro and an outro around a long piece (each ends in its own fade):

```bash
ffmpeg -nostdin -y -i intro.mp3 -i voice.wav -i outro.mp3 -filter_complex "[0:a]aformat=sample_rates=44100:channel_layouts=stereo,volume=0.5,afade=t=out:st=4:d=2[a];[1:a]aformat=sample_rates=44100:channel_layouts=stereo[b];[2:a]aformat=sample_rates=44100:channel_layouts=stereo,volume=0.5,afade=t=in:d=1[c];[a][b][c]concat=n=3:v=0:a=1[out]" -map "[out]" mixed.wav
```

`st=4:d=2` fades a 6 s intro over its last 2 seconds; set it from the intro's
length.

### Loudness

Set the loudness last, in two passes for accuracy (`loudnorm` prints the
measured values on the first pass):

- **Podcast or briefing**: −16 LUFS integrated, true peak −1.5 dB.
- **Video narration**: −14 LUFS, true peak −1 dB, after mixing with the
  video's own sound.

```bash
ffmpeg -nostdin -i mixed.wav -af loudnorm=I=-16:TP=-1.5:LRA=11:print_format=json -f null - 2>&1 | tail -12
ffmpeg -nostdin -y -i mixed.wav -af loudnorm=I=-16:TP=-1.5:LRA=11:measured_I=<i>:measured_TP=<tp>:measured_LRA=<lra>:measured_thresh=<thresh>:linear=true -ar 44100 -b:a 128k episode.mp3
```

For a podcast, add the title and show name to the MP3:
`-metadata title="…" -metadata artist="…" -metadata album="…"`.

## 6. Audio for a video

1. Measure each scene (`ffprobe` the video, or the scene list you made) and
   write each scene's narration to fit, about 5 Japanese characters or 2.5
   English words per second. Voice one segment per scene, in WAV.
2. A segment longer than its scene: tighten the words and voice it again
   (`speed` works only on the older models, not on `eleven_v4`); don't
   squeeze the audio.
3. `video_merge_audio` with the video and one track per segment at its
   scene's start (`atSeconds`), `volume` 1, plus music at 0.2–0.3 if any: one
   track from `music_generate` as long as the video.
4. Subtitles: voice with `captions: true`; each segment returns its captions
   with times from that segment's start. Add the scene's start to each and
   pass them all to `video_subtitle`. The `.srt` beside each take is the same
   text for players that load captions.

## 7. Deliver

- **Web chat**: name the finished file's path in your reply (for example
  `outputs/episode-12.mp3`); it shows as a card the person can play and
  download. Don't list every segment, only what they need.
- **Other chat apps** (Slack, Lark, LINE, …): send the file with `file_link`
  or, where you have it, `chat_send_file`.
- **To keep**: `drive_upload` into the folder the person names (a podcast
  folder, the project's audio folder).
- Say how long it is and what you voiced it with ("2 min 40 s, voice Kenji,
  eleven_v4, music made for it").

## 8. Recurring audio (a daily briefing, a weekly episode)

Make the first one by hand with the person and agree the format, the voice and
where it goes. Then set a task with `task_manage` whose instruction says
exactly: where the content comes from (which agent, report or search), the
script's shape and length, the voice id and model, the file name pattern and
where to deliver. If it has music, make the intro and outro (or the bed) once,
keep them, and name their paths in the instruction, so each run reuses them
instead of paying for new music. Each run follows this skill from step 3.
Check the first scheduled run's file yourself before you rely on it.

## When something fails

- **No ElevenLabs key**: say so in one line; the agent computer's owner adds
  one under Settings → Keychain → ElevenLabs. Don't switch to another voice
  service.
- **Key refused**: the owner checks that the key is current and allows Text to
  Speech, Voices and adding voices from the Voice Library.
- **Out of credits / plan doesn't cover the voice**: stop and tell the person;
  pick an account voice or the owner upgrades. Don't retry in a loop.
- **No voice chosen**: in web chat, ask the person to pick one in the voice picker; elsewhere, offer candidates from `voice_list`.
- **Voice not found**: ask the person to pick again, or search again with
  `voice_list`; add a library voice to the account first.
- **Too long**: split the segment at a paragraph.
- **A word read wrong**: respell it (kana, spaces between letters of an
  acronym, numbers in words) and redo that segment.
- **No music on the plan**: a free ElevenLabs plan can't make music through
  the API. Tell the person once; use a track they own or license, or leave the
  music out.
- **Music brief refused**: it named or imitated an artist, a song or lyrics.
  Rewrite it as a style, or use the brief ElevenLabs suggested.
- **An `ffmpeg` command that doesn't end**: it's missing `-nostdin`, or the
  music loops with nothing to stop it (`-t` on the output).
