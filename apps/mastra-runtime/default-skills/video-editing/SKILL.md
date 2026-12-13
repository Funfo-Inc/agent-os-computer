---
name: video-editing
description: "Use this skill to prepare a person's own video clips for posting: trim, join, crop to vertical 9:16 for Shorts / TikTok / Reels, fit a landscape video into a vertical frame, even out the sound, add timed subtitles or a title card, and make a thumbnail. Trigger whenever the user asks to cut, shorten, crop, resize, caption, subtitle or otherwise edit a video, turn a clip into a Short, or make a video thumbnail. Do NOT trigger for generating a video from scratch with AI or for screen-recording a demo."
compatibility: Uses the `video_edit`, `video_subtitle` and `transcribe_audio` tools when the agent has them, and `ffmpeg` / `ffprobe` (installed on every agent computer) through the shell for everything else.
metadata:
  version: "1.0.0"
  tags: "video ffmpeg edit trim crop vertical shorts reels tiktok subtitles captions thumbnail youtube"
---

# Editing a person's video clips

You are working inside an Agent OS agent computer. This skill is for **light
edits of footage the person gave you**: cutting, cropping, sound, subtitles, a
title card, a thumbnail. You don't invent footage, and you don't change what
the video says.

Two ways to do each step:

- **The video tools, when you have them** — `video_edit` (trim, join, grab a
  frame, center-crop to 9:16), `video_subtitle` (burn in timed captions,
  Japanese and Chinese included). They never touch the original and show the
  result in chat by themselves.
- **`ffmpeg` in the shell** for everything else (a blurred-background vertical
  fit, an off-center crop, loudness, a title card, thumbnail text) and when
  you don't carry the video tools. `ffmpeg`, `ffprobe` and Noto CJK fonts are
  installed.

## Ground rules

- **Work on copies.** Never overwrite the original; write each step to a new
  file (`clip-trimmed.mp4`, `clip-vertical.mp4`, …).
- **Show before you post.** The person sees the finished video (the video
  tools show it in chat; for a shell result, send the file or a contact sheet,
  see step 7) and says OK before any upload. Uploading as *unlisted* first is
  another good way to let them watch it.
- **Music and clips you don't own** can get the video blocked or demonetized
  by YouTube's Content ID. Don't add music unless the person says they have
  the rights to it.
- **Keep meaning intact.** Trim pauses and fumbles, but never cut a sentence
  so it says something else, and never subtitle words that weren't said.
- Clips people send in chat are saved in your workspace, and the message names
  the path.

## 1. Look at the file first

```bash
ffprobe -v error -show_entries format=duration,size:stream=codec_type,codec_name,width,height,r_frame_rate:stream_side_data=rotation -of json in.mp4
```

Note the length, the frame size, any rotation (phone videos are often stored
sideways with a rotation flag), and whether there is sound.

## 2. Trim and join

`video_edit` with `action: "trim"` (`startSeconds` / `endSeconds`) and
`action: "concat"` (`videoPaths`, in order; mixed sizes are letterboxed and
silent clips get a silent track).

In the shell, cut precisely by re-encoding (a stream-copy cut snaps to
keyframes and can freeze the first second):

```bash
ffmpeg -y -ss 4.5 -to 51 -i in.mp4 -c:v libx264 -preset medium -crf 20 -pix_fmt yuv420p \
  -c:a aac -b:a 160k -movflags +faststart trimmed.mp4
```

## 3. Vertical 9:16 for Shorts, TikTok and Reels

YouTube shows a video as a **Short** when it is vertical or square and **3
minutes or less**. Aim for 1080×1920.

**Center crop** (the subject stays in the middle): `video_edit` with
`action: "convert"`, `aspectRatio: "9:16"`, `width: 1080`. Grab a frame
first (`extract_frame`) to check the subject is in the middle third.

**Off-center crop** — move the window with X (pixels from the left):

```bash
ffmpeg -y -i in.mp4 -vf "crop=ih*9/16:ih:X:0,scale=1080:1920,setsar=1" \
  -c:v libx264 -crf 20 -pix_fmt yuv420p -c:a copy -movflags +faststart vertical.mp4
```

**Keep the whole landscape frame on a blurred background** (nothing cut off —
good for wide shots and screen content):

```bash
ffmpeg -y -i in.mp4 -filter_complex \
 "[0:v]split=2[bg][fg];\
  [bg]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,boxblur=20:2[bgb];\
  [fg]scale=1080:-2[fgs];\
  [bgb][fgs]overlay=(W-w)/2:(H-h)/2,setsar=1[v]" \
 -map "[v]" -map 0:a? -c:v libx264 -crf 20 -pix_fmt yuv420p -c:a aac -b:a 160k -movflags +faststart vertical.mp4
```

## 4. Even out the sound

Phone audio is often quiet or uneven. Normalize to streaming loudness:

```bash
ffmpeg -y -i in.mp4 -af "loudnorm=I=-14:TP=-1.5:LRA=11" -c:v copy -c:a aac -b:a 160k louder.mp4
```

## 5. Subtitles

Most people watch Shorts with the sound off, so subtitles help. The
transcription tool returns text without timings, so time it phrase by phrase:

1. Extract the audio: `ffmpeg -y -i in.mp4 -vn -ac 1 -ar 16000 audio.wav`
2. Find the pauses:
   `ffmpeg -i audio.wav -af silencedetect=noise=-35dB:d=0.35 -f null - 2>&1 | grep silence_`
   Speech runs from each `silence_end` to the next `silence_start`. Merge a
   phrase shorter than about a second into its neighbor.
3. Cut each phrase (`ffmpeg -y -ss <start> -to <end> -i audio.wav phrase-01.wav`)
   and transcribe it with `transcribe_audio` (`workspacePath`: the phrase file).
4. **Show the person the subtitle text** and fix names and terms first —
   transcription mishears product and place names.
5. Burn them in with `video_subtitle`: one caption per phrase,
   `startSeconds` / `endSeconds` from step 2, one short sentence each (about
   16 Japanese or 40 Latin characters per line). On a 1080-wide vertical
   video pass a larger `fontSize` (about 44).

For a long landscape video, also write the captions as an `.srt` file and tell
the person they can add it in YouTube Studio → Subtitles, where viewers can
switch it on and off:

```
1
00:00:00,400 --> 00:00:02,900
今日はだしの取り方を紹介します
```

## 6. A title card or text on screen

```bash
ffmpeg -y -i in.mp4 -vf "drawtext=fontfile=/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc:textfile=title.txt:fontsize=64:fontcolor=white:borderw=4:bordercolor=black:x=(w-text_w)/2:y=h*0.12:enable='between(t,0,3)'" \
  -c:v libx264 -crf 20 -pix_fmt yuv420p -c:a copy -movflags +faststart titled.mp4
```

Put the words in `title.txt` (UTF-8) rather than `text=…`, which needs `:`
and `'` escaped. On vertical video keep text out of the bottom ~20% and the
right edge, where the app's buttons sit.

## 7. Thumbnail

YouTube takes JPG or PNG up to 2 MB, 1280×720 for landscape videos. Grab a
sharp frame (`video_edit` `extract_frame`, or the shell), then add a few big
words if the person wants them:

```bash
ffmpeg -y -ss 6 -i in.mp4 -frames:v 1 -vf "scale=1280:720:force_original_aspect_ratio=increase,crop=1280:720" -q:v 2 thumb.jpg
ffmpeg -y -i thumb.jpg -vf "drawtext=fontfile=/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc:textfile=thumb.txt:fontsize=120:fontcolor=white:borderw=8:bordercolor=black:x=60:y=h-text_h-60" -q:v 2 thumb-text.jpg
```

Custom thumbnails need a channel that verified a phone number. A Short's
cover is a frame chosen in the YouTube app, so skip thumbnails for Shorts.

## 8. Check your work

```bash
ffprobe -v error -show_entries format=duration:stream=width,height -of default=nw=1 final.mp4
ffmpeg -y -i final.mp4 -vf "fps=1/4,scale=270:-2,tile=4x2" -frames:v 1 contact-sheet.jpg
```

Open `contact-sheet.jpg` to see eight frames at a glance: is the subject in
frame, are subtitles readable and clear of the edges, is anything sideways?
Then let the person see it and wait for their OK.

## Export settings that upload cleanly

H.264 (`libx264`), `-pix_fmt yuv420p`, AAC audio, the source frame rate,
`-movflags +faststart`, MP4. 1080×1920 for vertical, 1920×1080 for
landscape. Don't upscale small footage. Use `-preset veryfast` while trying
things out and `-preset medium` for the final file.
