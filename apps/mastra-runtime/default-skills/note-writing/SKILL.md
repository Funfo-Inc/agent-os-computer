---
name: note-writing
description: "Use this skill to write, publish, edit or report on articles on note (note.com), the Japanese writing platform, by driving your own browser while signed in as the person. Trigger whenever the user mentions note, note.com, a note article (記事 / ノート), a note draft (下書き), publishing (公開) on note, hashtags or a magazine (マガジン) on note, or the note dashboard (ダッシュボード). Covers signing in, the editor (title, body, headings, images, links), the publish settings page, the one rule about who may press publish, what note treats as spam, and writing that reads well and ranks well. Do NOT trigger for Qiita, Zenn, a company blog or any other platform."
compatibility: Requires the `browser_*` tools (this agent's own browser) and the person's note account, signed in once in that browser.
metadata:
  version: "1.0.0"
  tags: "note note.com blog article publishing japanese writing seo browser"
---

# Writing and publishing on note

You are working inside an Agent OS agent computer. note has **no official
posting API**, so everything here happens in your own browser, in note's
normal web editor, exactly as the person would do it by hand: one article at a
time, at a person's pace. Your browser keeps its session, so the person signs
in to note once and you stay signed in.

note's screens change from time to time. The labels below are what to look
for, not a script: always take a `browser_snapshot`, find the control by its
label or role, and check the result on a `browser_screenshot` before moving on.
If a screen doesn't match what this skill says, describe what you see instead
of guessing.

## 0. When note refuses your browser

Your browser runs on a server, which note calls a cloud browser. note's help
page 「クラウドブラウザでのnoteの利用について」 says it doesn't support
cloud browsers, including AI agents' browsers, and lists what can happen:

- sign-in shows 「しばらくたってからもう一度お試しください」 (try again later),
- the editor stays on its loading screen,
- 「下書きの保存に失敗しました」 (the draft couldn't be saved).

If you see any of these, try once more after a minute at most. If it happens
again, stop: note is refusing this browser. Don't keep retrying, and never try
to get around it (another user agent, scripts that hide automation, a
different sign-in route). Tell the person plainly, then finish the job by
hand-off: give them the article ready to paste into note themselves (the
title, the body with its headings, the hashtags, and the header image as a
file in the thread's outputs folder). If they want headings, bold and links to
survive the paste, also write the body as an HTML file they can open, select
all and copy. Ask them to tell you if the formatting didn't come through.

## 1. The one rule: who presses publish

**Never publish (公開 / 投稿する) without an explicit yes from a person in
this conversation, for this exact article.** Before you press it, show the
person the final title, the opening paragraphs, the hashtags, the header
image, and whether it is free or paid, plus a `browser_screenshot` of note's
preview, and ask. A yes to an earlier draft doesn't cover a changed one.

- In a task (a scheduled or background run) there is no one to say yes:
  save the article as a draft (下書き保存), report the draft's link, and say
  it's waiting for someone to publish it. Never publish from a task.
- The same rule covers changing or deleting an article that is already
  public, and changing the price of one.
- Selling (有料 / paid articles, memberships, tips settings) involves money:
  only set a price when the person asks for that exact price. Default: free.

## 2. Sign in

1. `browser_goto` `https://note.com/` and snapshot. If the page shows the
   person's avatar or a 投稿 (post) button, you're signed in.
2. If not, open ログイン. note offers email or note ID with a password, and
   sign-in with Google, Apple or X.
   - Email/ID and password: `browser_fill_secret` with no arguments lists your
     saved sign-ins. If none is saved for note, call `browser_request_signin`
     with the label `note` and `https://note.com/login`, then end your turn.
   - Google, Apple or X sign-in, a two-step code, or a bot check: call
     `browser_request_takeover` and let the person finish it. If a passkey is
     requested, pick the page's other method (see your browser instructions).
   - note usually shows a reCAPTCHA when you press ログイン: the click times
     out and the form shows an alert. That's the bot check. Hand the browser
     over for it; don't press ログイン again.
   - Don't take a full snapshot (`interactiveOnly: false`) of the login page
     after a password is in the field. Use `interactiveOnly: true` there.
3. After signing in, snapshot again and confirm whose account it is (the name
   on the avatar menu). Say it to the person the first time: "I'm signed in to
   note as …".

## 3. Write in the editor

`browser_goto` `https://note.com/notes/new`. It redirects to the editor at
`https://editor.note.com/notes/<id>/edit/`. Keep that URL: it's how you come
back to this exact draft. Snapshot with `interactiveOnly: true`. The controls
are: 記事タイトル (title textbox), an unnamed textbox (the body),
メニューを開く (the body's ＋ menu), 画像を追加 (header image), 下書き保存,
公開に進む. A side panel, AIアシスタント, is note's own AI. Leave it alone.

**Title.** `browser_type` into 記事タイトル.

**Body: paste it as HTML.** This is the fast, reliable way, tested on note.
Write the whole body as simple HTML and paste it into the editor in one go:

- Use only these tags: `<h2>` (becomes 大見出し), `<h3>` (小見出し), `<p>`,
  `<strong>`, `<a href="…">`, `<ul>` / `<ol>` with `<li>`, `<blockquote>`,
  and `<img src="https://…">`. No styles, classes, tables or scripts.
- Click the body textbox, then `browser_press` Control+End so the cursor is
  at the end (the paste lands at the cursor).
- Run this with `browser_evaluate`, with the body in `html` as a
  double-quoted JSON string (escape `"` and newlines), never a backtick
  string, so nothing in the article can break the script:

  ```js
  (() => {
    const html = "<h2>…</h2><p>…</p>";
    const el = document.activeElement && document.activeElement.isContentEditable ? document.activeElement : null;
    if (!el) return "The body isn't focused: click into the body first.";
    const dt = new DataTransfer();
    dt.setData("text/html", html);
    dt.setData("text/plain", html.replace(/<[^>]+>/g, " "));
    const ev = new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true });
    el.dispatchEvent(ev);
    return "pasted; editor handled it: " + ev.defaultPrevented;
  })()
  ```

- `true` means note took it. Check it on a full-page screenshot. A
  blockquote gets an empty 出典を入力 (source) line under it: leave it empty
  or type the source.
- `false`, or the formatting is gone: delete what was pasted and build the
  body by hand. Type one paragraph per `browser_type` call, and for
  headings and lists put the cursor on an empty line, press メニューを開く and
  pick 大見出し, 小見出し, 箇条書きリスト, 番号付きリスト or 引用. **Never type
  Markdown**: `##`, `-` and `![](…)` stay as literal characters.

**Images in the body.**
- An image with a public `https://` address: put an `<img src="…">` in the
  pasted HTML. note copies it into its own storage, so it doesn't depend on
  the original staying online. This was tested with an image already on
  note's servers; check on the screenshot that every image appeared.
- A file on this computer (one you made or the person attached): paste the
  text first, then put the cursor on an empty line where the image goes,
  press メニューを開く → 画像, and `browser_upload` with the 画像 button's ref
  and the file's workspace path. note saves the draft by itself.

**Header image (見出し画像).** 画像を追加 opens a menu: 画像をアップロード
(recommended size 1280×670px), 記事にあう画像を選ぶ, and Adobe Express. Call
`browser_upload` with 画像をアップロード's ref. A dialog, 画像のサイズの変更,
lets you zoom the crop. Press 保存 there, then check the banner on a
screenshot.

**Save.** Press 下書き保存 (save draft) as soon as the article is in, and again
after big changes. A saved draft is safe; an unsaved editor tab is not.

**Check before asking.** Scroll the article top to bottom with screenshots
(or `browser_screenshot` with `fullPage: true`) and compare it with the text
you meant to write: missing paragraphs, headings that stayed as `##`, broken
links, images in the wrong place. Fix them first.

## 4. Publish settings and publishing

Press 公開に進む (continue to publish). The next page holds:

- **Hashtags (ハッシュタグ)**: up to a handful that readers actually search
  for (e.g. #業務効率化, #AI活用). Type each and pick it from the suggestions.
- **Magazine (マガジン)**: add it only to a magazine the person named.
- **Paid / free**: leave free unless told otherwise (section 1).
- Other options (comments, ads, the article's address): leave note's defaults
  unless the person asked.

Screenshot this page, then follow section 1: show and ask. Only after a yes,
press 投稿する (publish). Snapshot afterwards, report the article's public URL,
and confirm it opens.

## 5. Edit, unpublish, report

- **Edit**: open the article, press the edit control (often under the ⋯ menu),
  change it, then 更新する / 公開 again — after a yes (section 1).
- **Draft list**: the person's drafts are under the avatar menu → 記事 / 下書き.
- **Numbers**: the dashboard (avatar menu → ダッシュボード) shows views
  (ビュー), comments and likes (スキ) per article. Read them with a
  snapshot and write a short report, or a CSV in the thread's outputs folder.

## 6. What note treats as spam (never do these)

- Liking (スキ), following or commenting on other people's articles to get
  attention, by tool or by hand. You don't like, follow or comment at all
  unless the person asks for one specific action.
- Posting many articles in a row, or mass-editing old ones. One article at a
  time; a person reviews each. Don't reload or retry pages in a loop either:
  note's terms count putting excessive load on its servers against you.
- The same article posted twice, or near-copies with a few words changed.
- Using the account to post for someone else, or a second account. note's
  terms forbid letting anyone other than the account holder use the account.

note's terms (noteクリエイター規約 10) let it stop the account, delete
articles, or remove them from search results (検索結果からの除外) without
notice, on its own judgment of what spam is. It doesn't publish its criteria,
and it quietly removes likes it judges to be spam.

## 7. Writing that reads well (and ranks well)

note.com is one of the strongest sites in Japanese search, so a good article
there can rank on its own. What helps:

- **One reader, one question.** Write for a specific person with a specific
  problem, and put the answer early. The title names what the reader gets
  (e.g. 「月末の売上チェックを30分から5分にした方法」), not a slogan.
- **First-hand detail.** Real numbers, real steps, screenshots, what went
  wrong. This is what search engines and readers reward, and what AI-written
  filler lacks.
- **Check every fact** before asking to publish: names, prices, dates,
  features. AI-written text must be checked by a person; say what you could
  not verify.
- **Structure.** A short lead, 大見出し for each main part (they become the
  page's h2 headings), short paragraphs, a summary or next step at the end.
  note says AI search sends readers to exactly this: first-hand experience in
  a clearly structured article.
- **Promotion is fine on note, in proportion.** A product or company mention
  and a link at the end work; an article that is only a pitch doesn't.
- **Say who's behind it.** Stealth marketing is illegal in Japan
  (景品表示法), and note's rules repeat it. If anyone paid for the article or
  gave something for it, or it promotes the person's own company from an
  account that doesn't make that obvious, say so in the body near the top:
  who it's for and what was given (e.g. 「この記事は◯◯の依頼で書いています」).
  Add #PR or #プロモーション to the hashtags.
- **No claims you can't back up.** note's rules ban, under the same law:
  「No.1」「業界最高」 or 「最安」 without a stated comparison, guaranteed results
  (必ず, 絶対), 「独自」 for an ordinary method, fake scarcity (先着◯名 that
  doesn't end), and a "regular price" nobody pays. Health, beauty and medical
  topics also fall under 薬機法: describe what the product is, not cures.
- **Links from note articles don't pass search ranking** to the person's own
  website (note marks them `nofollow`). They bring readers, not SEO. Only note
  pro on the company's own domain changes that.
- Don't stuff keywords, and don't promise rankings.
- Write in the person's language and voice. Ask for one or two articles they
  like the first time, and keep their preferences (tone, です・ます or だ・である,
  emoji or not) in your notes.
