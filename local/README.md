# Local edition

The local edition runs the whole app on one machine with no cloud: the web app,
the database, sign-in, file storage and the agent computer. It is the base of
the Mac app and of the run-it-on-your-own-server edition.

It is a work in progress. "What works" below was checked by hand on
2026-11-15, on an Apple-chip Mac with Docker.

## Run it

You need Docker, Node 22 (from nvm), and this checkout with its dependencies
installed (`pnpm install`).

```bash
# Once: build the agent computer image for this machine's chip (a few minutes).
docker build -t agent-os-runtime:local apps/mastra-runtime

local/up.sh      # start everything, then print the address
local/down.sh    # stop everything; data is kept

LOCAL_WEB_MODE=prod local/up.sh   # the built web app: fast, built once per version
```

By default the web app runs as the development server, which starts at once but
compiles each page the first time it opens. `LOCAL_WEB_MODE=prod` builds it once
per version (a few minutes) and then answers in well under a second. The Mac
app uses the built one.

Then open <http://127.0.0.1:3100>. You are signed in as this machine's owner
with no email. The first time, a welcome shows your name and this Mac's name,
already filled in, and Continue creates the agent computer. Its second step
offers the ChatGPT plan Codex is signed in to on this Mac, an API key, or "Set
up later"; after that, a first message to an agent opens the step again. The
key buttons ("API key needed" in a chat, the key in the icon rail) open it too
while a model's key is all that is missing. For any other missing key they open
its settings page on that key, as in the cloud: Settings → Providers for an
OpenRouter key, or an OpenAI key only a tool needs, and Settings → Keychain for
the rest (an ElevenLabs key for meeting minutes, say;
`src/components/chat/missing-keys-target.ts`).
Its third step introduces the agents that are already there and lists the
other specialists available on this Mac. Select one to see its work and add it.

Use `127.0.0.1`, not `localhost`: the session cookie belongs to the host you
open, and other dev servers on `localhost` share one cookie jar.

### The Mac app

To use the app, download the published one:
<https://www.agent-os.sh/api/downloads/mac/Agent-OS.dmg> (Apple silicon,
macOS 26 or later). To build it from this checkout:

```bash
local/mac/build.sh
open "local/mac/build/Agent OS.app"
```

A menu bar icon and a window, and no Docker: the app starts the whole stack in
one Linux VM on macOS's own virtualization, at <http://127.0.0.1:3110>, and
shuts it down on Quit. That one address carries everything the page uses: the
data API and the agent computer's sockets come through it too
([the front door](mac/vm/README.md#one-address-the-front-door)). From a phone or another
computer, it can be used at an address of its own, each new browser approved
on the Mac
([the remote entrance](mac/vm/README.md#from-another-device-the-remote-entrance));
it is off unless turned on in Settings. It keeps the Mac awake while it runs (a menu item turns
that off). Closing the window leaves it running in the menu bar. The window
opens at once, and while the VM starts (about 15 seconds) it shows the
Agent OS mark (`src/app/icon.svg`, which `build.sh` puts in the app) and ticks
off the steps the VM tool reports, with how long the last start took
(`local/mac/StartProgress.swift`, checked by `tests/StartProgressTests.swift`,
which also checks that the tool still says each step's line). That window,
the start page and the setup window (setting up, updating, restarting,
stopping) are in the Mac's language, not the one chosen in Agent OS: English,
Japanese or Simplified Chinese, else English (`local/mac/MacLanguage.swift`;
each text gives all three). Sparkle's window follows the Mac by itself
(`CFBundleAllowMixedLocalizations` in `build.sh`). Until
2026-12-09 it opened only once everything answered, and a click on the Dock
icon meanwhile did nothing. The window
has no title bar: the web app runs to the top edge, and Back, Forward and
Reload (⌘[, ⌘] and ⌘R) sit beside the window buttons, over the sidebar. A
page that does not draw its own top (a sign-in page) starts under a thin
strip in its own colour instead. It is a
different copy from the one `local/up.sh` starts, with its own data, and both
can run at once. How it works, and what it still needs:
[`mac/vm/README.md`](mac/vm/README.md).

#### This Mac and Agent OS Cloud

The window also shows Agent OS Cloud (`https://www.agent-os.sh`), the same
web app run by us: View → Agent OS Cloud, the menu bar icon, or the agent
computer menu in the sidebar, and This Mac to go back. A window shows one
at a time, and the app opens with the windows it had when it was quit, each
on its copy and where it was on screen (`AgentOSWindows` in the app's
defaults; `AgentOSPlace`, the copy last chosen, for an app from before it
kept more than one window). The cloud opens on `/app`, never the landing page: signed out,
that is the sign-in page; signed in, the person's agent computer
(`firstPage` in `Places.swift`; a window from before 2026-12-08 asks for
`/`, and the landing page sends it on, `MAC_CLOUD_LEAVES_LANDING` in
`src/lib/mac-app.ts`). The cloud is signed in to with the emailed code, typed in the
window: the email's link would sign in the Mac's default browser instead, and
the cloud's sign-in page in the app says so. Which addresses belong to which
copy is `local/mac/Places.swift` (checked by `tests/PlacesTests.swift`);
`AGENT_OS_CLOUD_URL` points the second at a preview.

- The sidebar computer menu groups **This Mac** above **Agent OS Cloud** in
  either view. Opening it on this Mac reads the cloud memberships for the
  account signed in to the window. Selecting a cloud row opens its HQ. A
  signed-out window offers sign-in, and an older window offers the cloud
  shortcut. `mac/CloudComputerList.swift` reads the existing memberships
  endpoint with the window’s WebKit data store. Its reply to the Mac page
  contains the cloud origin, the fields needed to draw and select rows, and
  the cloud account's creation permission. If allowed, **Create cloud computer**
  opens the cloud form at `/app/computers/new` from this Mac or in place
  when already in the cloud.
- **This Mac's computers in the cloud's menu.** The other way round, the
  cloud's view lists this Mac's agent computers by name and state.
  `mac/MacComputerList.swift` reads this Mac's memberships endpoint in the
  same way and replies to the cloud's page with the fields a row shows. A
  window that has only ever shown the cloud has no sign-in on this Mac yet,
  so a list that is refused is read once more through `/api/local/enter`,
  which signs in the Mac's one owner. While this Mac's copy is starting or
  stopped, the rows are the ones read last (`AgentOSMacComputers` in the
  app's defaults), marked Starting or Stopped. With one computer on this Mac
  a row brings the window on this Mac forward, as it was left; with more, it
  opens the one picked there. An app from before this has no such handler
  and gets one plain row, **Open This Mac**.
- **A window for each copy.** This Mac's copy and Agent OS Cloud each have
  a window of their own: picking the other copy (a computer of it in the
  page's menu, View → This Mac / Agent OS Cloud, the same two entries under
  the menu bar icon, a link from one copy to the other) brings its window
  forward with the computer picked, or opens one, and the window it was
  picked in stays as it is (`AppDelegate.show`). A computer of the same copy
  turns the window it is picked in, as in a browser. The cloud's **Back to
  This Mac** after linking and **Use Agent OS on this Mac instead** ask with
  `{ place: "mac", leave: true }`: the Mac's window comes forward and the
  cloud's closes, or turns when it is the only one (an app from before
  ignores `leave` and turns its window, as it always did). A cloud that
  cannot be reached in a new window hides it and brings this Mac's forward;
  in the only window, this Mac is shown in it instead.
- **More than one window.** File → New Window (⌘N) opens another window on
  the copy the one in front shows, and New Window on This Mac / on Agent OS
  Cloud names the copy, so two computers of one copy can sit side by side as
  well. Every row of the computer menu has **Open in a new window** (or
  ⌘-click the row). Each
  window is an `AppWindow` (`mac/AppWindow.swift`) with its own page, copy,
  history and downloads; the windows share one sign-in per copy. The app
  (`mac/AgentOS.swift`) keeps what they share: the VM, the one tap on this
  Mac's sound, which every window whose page records hears, and the one
  meeting card, which speaks for the window whose page records, else the one
  it spoke for already. Closing a
  window ends it while another is left, unless its page records a meeting:
  that one is only hidden. The last window is hidden too, and Agent OS goes
  on in the menu bar. An update or a restart of this Mac's VM hides only the
  windows on this Mac's copy. The page asks for a window with
  `{ openWindow: { place, address } }` under the mark `data-mac-windows`,
  and the address must be a page of that copy's web app. The app keeps at
  most eight windows. The menu in every state (this Mac starting, stopped or
  with no computer, an app from before, a browser) is on the fixture page
  `/p/computer-menu-preview`: the real menu over a made-up Mac app, which
  lists what the menu asks of the window.
- **One page, two origins.** The window speaks to the web app's own page of
  either copy and to nothing else: every message from a page is checked
  against the two origins before it is read, the microphone is given to those
  two pages only, and an address of neither leaves the window for the Mac's
  browser however the page went there (a click, a redirect, a script). A link
  from one copy to the other switches. The page script marks `data-mac-places`
  and `data-mac-place` ("mac" or "cloud"), and the page asks with
  `{ place }` (`src/lib/mac-app.ts`, `src/components/shell/mac-place-switch.tsx`).
  The cloud's page is always the newest web app while the Mac app around it
  may be older, so anything new asked of the window needs a mark of its own.
- **Downloads.** A response marked `Content-Disposition: attachment` (the
  Download button) is saved to the Downloads folder, with a number added if
  the name is taken, even when the window could show it: until 2026-12-07 a
  picture, a PDF or a text file replaced the page instead. A saved file
  bounces the Downloads stack in the Dock (`com.apple.DownloadFileFinished`,
  as Safari does); a failed one says so (`AppWindow.swift`, `isAttachment`).
  The page marked `data-mac-downloads` is told how each one goes
  (`agent-os:mac-download`: started, saved, failed, with the file's name) and
  shows a toast with "Show in Finder", which asks with `{ download: { do:
  "show", id } }`; the window shows only a file it saved itself
  (`src/components/shell/mac-download-toasts.tsx`, since 2026-12-08).
- **What each copy gets.** Both get the window's top, recording this Mac's
  sound, the meeting card when a call app opens the microphone, and the
  permissions card; a meeting recorded on the cloud goes to the cloud agent
  computer. Folders for coding agents, the Terminal and Browser tabs, and
  servers on the Mac stay with this Mac's copy, whose agents run here.
- **Switching ends the page.** So the window refuses while the page records
  or holds the microphone (a paused recording, dictation, a voice call) and
  says to stop first. The parts of a recording already saved stay in that
  copy's browser storage either way.
- **The VM and the cloud are apart.** With the cloud on screen the window
  opens at launch without waiting for the VM, an update or a restart of this
  Mac's copy leaves it alone, and the meeting card stays. This Mac's copy
  shows the startup checklist while its VM starts. If startup fails, the
  window offers Start Again, Open Agent OS Cloud, and expandable error details.
  A cloud that cannot be reached at launch falls back to this Mac's copy for
  that session, with a note; the next launch tries the cloud again.
- **Not yet.** A connection's sign-in (Google, Slack and the rest) from a
  cloud agent opens in the Mac's browser, which is not signed in to Agent OS,
  so the callback asks the person to confirm
  ([`docs/security/oauth-callbacks.md`](../docs/security/oauth-callbacks.md)),
  and the card in the window says Connect until it is focused again. Browser
  storage is per origin, so the meeting card's settings and light or dark are
  set once per copy. Signing in to the cloud here signs in the window, not
  the Mac: using this Mac's copy from the cloud is a separate step.

#### A browser and a terminal

Two things only the Mac app has, for people who build with their agents:

- **A browser.** For an agent that has the `browser_*` tools, the Files card
  in a chat has a **Browser** tab
  (`src/components/chat/browser/chat-browser-tab.tsx`): the agent's own
  browser, live. That is the Chromium the agent drives inside the agent
  computer, the same one it uses in the cloud, shown while it works in this
  chat. It is a picture: the agent computer streams the page
  (`runBrowserWatch` in `apps/mastra-runtime/src/browser-takeover.ts`) and
  the tab draws it. The person uses it too (agent computer 0.351.0): they
  click, scroll and type in that page whenever they like and the agent goes
  on working, with no button to take the browser and none to hand it back.
  The agent computer keeps one step of the agent's from being torn in two by
  the person's pointer, and tells the agent on its next browser step that
  the person touched the page
  (`apps/mastra-runtime/src/browser-shared-hands.ts`;
  [`docs/plans/browser-takeover.md`](../docs/plans/browser-takeover.md#a-shared-browser-no-take-control-in-the-mac-app-03510)).
  A closed browser is opened by hand with *Open the browser* or by typing an
  address. Above the browser the tab lists the servers running now that it
  can open, each with how long it has been running, *Open* and *Stop*
  ([`docs/mac-coding-folder.md`](../docs/mac-coding-folder.md#a-server-left-running-listed-stopped-by-hand-no-time-limit)).
  The tab comes to the front by itself: when the reply being written calls a
  browser tool, the chat's transcript says so once
  (`src/components/chat/browser/agent-browsing.ts`, `browsingTurnId`) and the
  card shows its Browser tab. Once per reply, so a person who goes back to
  Files while the agent keeps browsing is not pulled back.
  And because the person can see the browser, a browsing agent is no longer
  told to post a screenshot after every step: on a local edition the
  browser guidance (`browserToolsSystemPrompt` in
  `apps/mastra-runtime/src/tools/browser.ts`) keeps screenshots for what is
  worth keeping in the chat, and keeps the every-step rule for chat apps
  and unwatched tasks, where nobody sees it. Browser Ben's own instructions
  say the same (`src/lib/specialists/browser-copy.ts`).
  The picture is as sharp as the screen. A local edition starts Chromium at
  double pixel density (`apps/mastra-runtime/src/tools/browser-sharp.ts`, a
  launcher the image carries; `AGENT_OS_BROWSER_SCALE=1` turns it off), the
  tab says how many device pixels it draws the picture in, and the agent
  computer sends frames that large and no larger: 1116 x 698 for the tab at
  its usual width, up to 2560 pixels wide. The page still reads
  `devicePixelRatio` 1, so sites behave as before. And neither a watch nor a
  takeover has a time limit here.
  The page fills the card. The agent's browser is 1280 x 800, and a card is
  whatever shape the person made it, so while the tab shows, the agent's page
  is made as tall as the card is at the width it had (`pageShaper` in
  `apps/mastra-runtime/src/tools/browser.ts`): 1280 wide always, so a site
  lays out as the agent knows it and the text is the size it was, and between
  500 and 2000 tall. It is the agent's real page that changes. It goes back
  to 1280 x 800 a few seconds after nobody is looking, and it is left alone
  while a clip is being filmed.
- **The same server, on the Mac.** A program an agent runs on a port (a dev
  server) answers at the same `localhost:<port>` on the Mac. The agent
  computer lists the ports that processes inside an agent's sandbox listen
  on and carries a connection to one
  (`apps/mastra-runtime/src/preview-ports.ts`); the VM tool looks at that
  list every two seconds and listens on the same port of the Mac for each
  (`mac/vm/Sources/agentos-vm/Preview.swift`). A port the Mac already uses
  gets the next free one. So a real page is one click away: the last button
  of the Browser tab opens the address the agent is at in the Mac's own
  browser, and so does a link to `localhost:<port>` in a chat (the window
  sends any port on this Mac that is not Agent OS itself there, `isProgram`
  in `mac/AgentOS.swift`).
  The tab was two browsers for a day: this real page drawn inside the app
  by a second web view, beside the agent's. It asked people to know which
  was which (other sign-ins, nothing the agent sees), so the tab is the
  agent's browser alone and the real page is the Mac's own browser.
- **A terminal.** For an agent that drives a coding tool in its shell
  (Claude Code Cody, Codex Ada: `drivesCodingCli` in
  `src/lib/models/coding-cli-options.ts`), the same card has a **Terminal**
  tab (Control-` goes to it and back): a shell in that agent's own sandbox,
  in the folder the agent works in for this person (`apps/mastra-runtime/src/terminal.ts`,
  `src/components/chat/terminal/`). Leaving the tab leaves the shell running;
  it is ended by `exit`, by the round arrow in the card's header (a new
  shell), or when the app quits. The card grows wider and taller while
  either tab shows, and goes back for Files.

Neither exists in the cloud or under Docker: the agent computer offers both
only as a local edition, and only the Mac app's VM tool carries the ports.
Why each is safe to offer: [`docs/runtime-sandbox-security.md`](../docs/runtime-sandbox-security.md)
("A person's shell and an agent's ports").

#### Which preview for a change

Use the lightest one that shows the change. None of them is the person's own
app: "Agent OS" in Applications, on `~/Library/Application Support/Agent OS`,
holds their real agents and chats, and changes only through a published
release. Never open a branch's build on that folder, and ask before quitting
that app.

- **A page of the web app, including the ones only a Mac shows** (Account,
  the welcome, Settings): `local/up.sh` from the worktree, then
  <http://127.0.0.1:3100>. It is the same edition (`AGENT_OS_EDITION=local`)
  in Docker with its own test data, pages reload as they are edited, and it
  runs beside the real app: its ports are not the app's. No VM and no Swift
  build. One runs at a time on a Mac; `local/down.sh` stops it. It cannot show
  what the window does: a download into Finder, the This Mac / Agent OS Cloud
  switch, the menu bar, first-start setup, updates.
- **The window or the VM** (`local/mac/*.swift`, `local/mac/vm/**`), or a flow
  that needs them (first start, updates, the folder picker, Codex or Claude
  Code running on the Mac): `local/mac/dev.sh`, below. It is the real app and
  a real VM on test data, and it needs the real app's ports, so the real app
  is quit while it runs (its data is kept) and opened again afterwards.
- **The agent computer** (`apps/mastra-runtime`): the same code runs in the
  cloud, so check it on the canary agent computers. `local/mac/dev.sh
  --computer` only when the change is about the Mac (coding in a folder on
  the Mac, say).
- **The real app** gets a change through a release (`mac/release.sh`,
  `mac/package.sh`, `mac/publish.sh`; [`docs/plans/mac-updates.md`](../docs/plans/mac-updates.md)).
  Publish only when asked, from one session at a time: two that publish in the
  same hour write over each other. An update of the web image alone is a small
  download and needs no new app; a change to the app's Swift code needs a
  build that Apple notarizes, so those are collected into one release.

#### Working on the Mac app

An edit to the web code does not reach the VM by itself: the web app runs
there from an image. One command builds that image, loads it, builds the app
and opens it:

```bash
local/mac/dev.sh               # web image + app, then open it
local/mac/dev.sh --web-only    # skip the Swift build
local/mac/dev.sh --computer    # also rebuild the agent computer's image
local/mac/dev.sh --fresh       # empty the data first: first launch again
local/mac/dev.sh --no-build    # open what is built (with --fresh: a quick reset)
local/mac/dev.sh --new-user    # a second, empty copy with no Codex and no Claude Code
local/mac/dev.sh --stop        # quit it
```

It opens a copy of the app named "Agent OS Dev" on a development folder,
`~/Library/Application Support/Agent OS Dev` (`AGENT_OS_DEV_HOME` moves it),
never the real app's folder beside it, `Agent OS`. The copy has its own
identifier, so its cookies and window are apart from the real app's too. If it
is already running, the command quits it after the web image is built and
opens it again.

**One development copy for the whole Mac.** The folder is outside the
checkout and every checkout and worktree uses it, so a new worktree builds
only its web app (a minute or two) and the disk holds one copy. Until
2026-12-08 the folder was `local/.state/mac-dev` inside each checkout, and
each worktree that ran the command grew its own 8 to 16 GB: four of them had
piled up on one Mac. What follows from sharing it:

- **It runs the last build any checkout put there.** Each build writes what it
  was to `built-from.txt` in the folder (branch, commit, checkout, time), and
  every run ends by printing it. `--no-build` and `--new-user` build nothing,
  so they open that build, and say so when it is another checkout's.
- **Its test data is shared between branches.** A branch whose migration
  changes the database changes it for the next branch too. Migrations only
  add, so older code keeps working; `--fresh` empties the data.
- **The app is still this checkout's build** (`local/mac/build/`, 59 MB): the
  Swift code is the branch's own. The copy that is running may be another
  worktree's, so the command finds it by its name, "Agent OS Dev" or "Agent OS
  New User", whichever checkout built it, and never the real "Agent OS".
- **A copy opened from Finder or Spotlight stays on its own folder.** The app
  opens on the folder of its own name when nothing names another (`DataFolder`
  in `mac/Places.swift`, checked by `mac/tests/PlacesTests.swift`). Before, any
  copy opened without `AGENT_OS_HOME` opened on the real app's folder and ran
  a branch's code on real data.
- **An old folder in a checkout is left alone.** Its kernel and images fill
  the shared folder the first time, as copies that use no disk space. Its data
  stays where it is, each run says it is still there, and nothing deletes it:
  `AGENT_OS_DEV_HOME=<that folder>` opens it, and it goes when you delete it.

**The agent computer is not rebuilt unless you ask.** An ordinary run rebuilds
only the web app, so the agent computer in the folder stays at the version it
was first built from while the web app moves on. The two then disagree: on
2026-11-24 the folder still ran agent computer 0.288.0, and Claude Code Cody's
sign-in card, which needs 0.289.0, said the agent computer needed an update.
`--computer` builds the image from `apps/mastra-runtime` (about three minutes)
and loads it at the next start, which needs about 12 GB free while the old and
new disks are both there. Agents, chats and files are on a disk of their own
and stay. The new-user copy takes the new image from the development folder
the next time it opens. Run it after a change under `apps/mastra-runtime`, or
when Settings → Overview shows an older version than
`apps/mastra-runtime/package.json`.

The ports are the real app's (3110, 55331, 8190), so only one of the two runs
at a time: when something else holds them, the command builds everything, says
who holds them and stops, and `--no-build` opens the app once they are free.

#### Seeing it as a new person does

A developer's Mac has Codex and Claude Code installed and signed in, and a
development copy full of data, so it never shows what a new person sees. Two
things stand in for a new Mac:

```bash
local/mac/dev.sh --new-user                # neither tool is installed
local/mac/dev.sh --new-user --signed-out   # both installed, nobody signed in
local/mac/dev.sh --new-user --with-tools   # this Mac's own tools, as they are
local/mac/dev.sh --new-user --fresh        # first launch again
```

- **Its own copy.** "Agent OS New User" runs on
  `~/Library/Application Support/Agent OS New User` (shared by every checkout,
  like the development folder; `AGENT_OS_NEW_USER_HOME` moves it) with its own
  identifier, so the development copy's data, cookies and drafts
  are not touched. It starts at first launch: the welcome, then an agent
  computer with nothing in it. It runs the build the development folder has
  (run `local/mac/dev.sh --web-only` first to see a change), taken as an APFS
  copy that uses no disk space, so it needs no Docker. The two copies share
  their addresses, so opening one quits the other.
- **No Codex, no Claude Code.** The tool that runs the VM is what looks for
  them on the Mac. `AGENT_OS_HIDE_TOOLS=codex,claude` makes it answer "not
  installed" for the ones named (`Bridge.swift`); it can only hide a tool.
  `--new-user` sets it. Setting it by hand on the ordinary copy
  (`AGENT_OS_HIDE_TOOLS=codex local/mac/dev.sh --no-build`) shows what happens
  to an agent computer that already runs on a ChatGPT plan when Codex goes
  away.
- **Signed out.** `--signed-out` leaves the tools visible and points each at
  an empty settings folder in the new-user folder (`CODEX_HOME`,
  `CLAUDE_CONFIG_DIR`), so each says nobody is signed in and the real
  sign-ins are not read. Signing in there
  (`CODEX_HOME=<folder>/tools/codex codex login`) and pressing "Check again"
  is the path a new person takes; it makes a second real sign-in for that
  account, which `--fresh` deletes from this Mac.
- **This Mac's own tools.** `--with-tools` hides nothing and redirects
  nothing: the copy is empty, and it finds Codex and Claude Code with their
  real sign-ins. This is first launch for a person who already uses Codex,
  and the only one of the three where an agent can answer, so it is the one
  for the first reply and the Agent Manager's setup conversation. Replies
  there use the signed-in ChatGPT plan.

What this does not show is a Mac that lacks everything else a developer has.
The copied images are the development folder's as they are now, and the app
is built and signed on this Mac. Before a release, open the packaged app from
a second macOS account or on another Mac: both tools install into the home
folder (`~/.local/bin`), so a new account has neither.

The first run fills the folder: the kernel is downloaded, and the six other
images are exported from Docker (about 16 GB free is needed until the first
start has unpacked them) or, with `--copy-from <folder>`, taken already
unpacked from another filled folder, which takes no space. See
[`mac/vm/README.md`](mac/vm/README.md#one-command-localmacdevsh).

## What runs

| Piece | How | Address |
| --- | --- | --- |
| Web app | `next dev` on this machine | http://127.0.0.1:3100 |
| Agent computer | The real image, in Docker (`agent-os-local-runtime`) | http://127.0.0.1:8181 |
| Database, sign-in, data API, file storage | A Supabase CLI stack named `agent-os-local` | http://127.0.0.1:55321 |
| Database (direct) | | postgresql://postgres:postgres@127.0.0.1:55322/postgres |
| Mail catcher | Not used for sign-in; catches any mail the stack sends | http://127.0.0.1:55324 |
| Clock | `local/clock.sh`, once a minute | |

`local/.state/` (not in git) holds this machine's generated secrets, logs and
process ids. Delete it, the Docker volume `agent-os-local-runtime` and the
stack's volumes to start from nothing.

The stack uses its own name and ports (5532x), so it never touches a Supabase
stack started from `supabase/` in the repo root. `local/supabase/migrations` and
`seed.sql` are links to the real ones. `local/up.sh` brings the database up to
the checkout with `local/vm/migrate.mjs`, the Mac app's own step, so a database
from before the baseline is carried over it the same way.

## How it is wired

- **Provider `local`.** `workspace_runtimes.runtime_provider = 'local'` means the
  agent computer is a process at a fixed address, reached with the shared secret
  on the row. Nothing wakes, resizes or redeploys it from the web app.
- **One agent computer, with an id made before it exists.** `local/up.sh` makes a
  tenant id and a secret once, starts the agent computer with them, and gives the
  web app the same pair (`LOCAL_RUNTIME_TENANT_ID`, `LOCAL_RUNTIME_SECRET`,
  `LOCAL_RUNTIME_URL`). Creating the agent computer in the app writes the record
  under that id, seeds its agents and checks it answers
  (`provisionLocalWorkspaceRuntime`). A second one is refused.
- **Sign-in with no email.** `/api/local/enter` makes sure the owner exists,
  mints a one-time token through the admin API and spends it to set the session.
  `/login` and `/` go there. It answers 404 unless `RUNTIME_VM_PROVIDER=local`.
  In the Mac app it signs in only a request from the Mac itself (or a browser
  the remote entrance let through): the front door adds a secret made at each
  start (`LOCAL_ENTER_SECRET`, which the agent computer never gets) to a
  connection from the Mac's address to the VM's and to no other, and a
  request made inside the VM, where an agent's commands run, is refused. The
  front door also answers only this Mac's own names (127.0.0.1, `localhost`,
  an IP address), so a website that points its name at 127.0.0.1 gets nothing
  (`local/mac/vm/Sources/agentos-vm/Resources/front-door.conf`). The Mac
  app's sign-in service also mails no code and takes no sign-up, so the
  admin API is the only way to a session (`SignInRules.swift`). Without the
  secret set (this Docker edition) it signs in as before.
- **File storage.** The storage module takes its address from
  `STORAGE_S3_ENDPOINT` and `STORAGE_S3_REGION`, and points at the stack's
  S3-compatible store.
- **Same addresses inside the agent computer.** It calls the web app and the
  file store at `127.0.0.1`, as the browser does. Two small forwarders in its
  network (`agent-os-local-fwd-3100`, `-55321`) carry those ports to this
  machine.
- **Pictures in chat reach the model as bytes.** A picture sent in chat is a
  signed link into the file store, as in the cloud, where the model's provider
  downloads it from R2. No provider can open `127.0.0.1`, so until agent
  computer 0.342.0 such a message failed ("finished with finishReason
  "other" without producing any output") and so did every later one in that
  chat. In the local edition the agent computer now puts the bytes in the
  request itself, after the context budget has trimmed, and the stored message
  keeps its link. They come from the copy staged in the chat's folder
  (`users/<user>/workspace/<thread>/attachments/<id>/`), which needs no
  signature, so a picture still reaches the model after its link's 7 days. With
  no staged copy (a chat app's picture, a file the agent deleted) the link is
  read instead, and only a link into the file store: a loopback address and a
  `/storage/v1/` path. A request carries at most 16 MB of pictures, newest
  first; one left out becomes a line saying where the file is, and one that
  cannot be read becomes `[Attachment unavailable: …]`
  (`apps/mastra-runtime/src/local-attachment-bytes.ts`). A picture over a
  provider's size limits (OpenAI: 30,000 patches of 32 px; Anthropic: 8000 px a
  side) goes as a smaller copy, as in the cloud. There the attachment proxy
  picks the copy when the provider fetches; here nothing stands in front of
  the file store, so the web app picks it when it signs the links
  (`directAttachmentUrls` in `src/lib/chat/attachments.ts`, with the cloud's
  `drive/model-rendition.ts`), and the turn's `model_url` then points at the
  copy. The agent computer reads that copy over this turn's link and never
  sends the staged original in its place. The staged file stays the original.
  The header read that decides this stops at the end of the file
  (`probeRangeEnd`): the file store never answers a range that runs past the
  end, where R2 answers with the bytes there are. Until 2026-12-04 the read
  asked for the first 256KB of every picture, so a smaller one held up each
  send in its chat for 30 seconds, every time, because nothing was remembered.
- **Files from an agent's folder come through the web app.** In the cloud a
  preview, a download or "Add to Drive" has the agent computer upload the file
  to R2 itself (the relay, `src/lib/api/workspace-file-relay.ts`). The local
  edition never relays: the agent computer uploads only to an `https://`
  address and the file store here is plain http, so every relay failed and
  fell back to reading the file over the agent computer's own API. On one
  machine that read is as fast as the relay (2026-12-04, Mac app: a 1.15 MB
  picture in 7-11 ms, a 60 MB file in 0.2-0.8 s), so `workspaceFileRelayEnabled`
  answers no here. Turning it back on would need both an http exception in the
  agent computer and this app checking the copied file's etag itself: the Mac
  app's file store ignores the copy's `If-Match`.
- **The agents are told.** The agent computer starts with
  `AGENT_OS_EDITION=local` (`local/up.sh`, and `Stack.swift` in the Mac app).
  From agent computer 0.321.0 every agent's turn then carries one line saying
  it is the Agent OS app on the person's own computer and not Agent OS Cloud:
  one person, Drive kept on that computer, nothing to share, and what is part
  of Agent OS Cloud (`apps/mastra-runtime/src/edition.ts`). The product map
  every agent carries (the `agent-os-platform` skill) describes the cloud, so
  it has a section, "On the person's own computer", for the rest. A cloud
  agent computer sets nothing and gets no such line.
- **Commands.** `runtimeExec` reaches the agent computer through `docker exec`,
  as root with `bash -lc`, like the cloud's exec. This works because the web app
  runs on the same machine as Docker.
- **The command sandbox.** The container runs with seccomp and AppArmor
  unconfined so the per-agent sandbox can make its own namespaces. `/health`
  reports `"commandSandbox":"active"`.
- **Settings → Providers.** Where the agents' models come from. Here it shows
  Codex and Claude Code as they are set up on this computer (installed or not,
  version, location, who is signed in), found by asking each tool about itself
  (`src/lib/local/providers.ts`), and then the model API keys (OpenAI,
  Anthropic, OpenRouter) with their All agents / By approval access
  (`provider-api-keys.tsx`, shared with the cloud's Providers page). The Codex
  switch runs the agents on the ChatGPT plan. Neither the plan nor those keys
  is in Keychain any more (since 2026-12-11; a Gemini key stays there).
  Claude Code is shown as it is: nothing uses its sign-in yet, because a Claude
  plan works only inside Claude Code.
- **No model yet.** After "Set up later" the agent computer has no key for
  the agents' model. The first message to an agent then opens the model step
  again instead of being sent, and the draft stays in the composer
  (`shouldAskForModelFirst`, `src/components/chat/ask-for-model.ts`: only when
  the missing key is known for certain). A reply that still fails for that
  reason, in a conversation that already exists or in the cloud, shows "This
  agent has no model to answer with yet" with a "Choose a model" button here,
  not the model library's text about an environment variable
  (`MISSING_MODEL_KEY_REASON`, `src/components/chat/message-transforms.ts`).
- **Which edition, in the browser.** `isLocalEdition()` reads
  `RUNTIME_VM_PROVIDER` on the server. The build writes the same answer into
  `NEXT_PUBLIC_AGENT_OS_EDITION` (`next.config.ts`), so a page that shows or
  hides a control by edition agrees with the server. The agent computer menu
  drops "Create agent computer" and "Invite teammates" here.
- **What a local edition leaves out.** Settings → Overview shows the name
  (with Rename), local storage with no allowance, and the version: no size,
  power, restart or cloud storage, which belong to the cloud, and no way to
  delete the agent computer. In the Mac app the version has its own updates
  under it (Check for updates, the automatic download switch), which replace
  the whole release, not the agent computer alone
  (`src/components/local/local-update-settings.tsx`).
  Settings has no Members or Embed page (their addresses open Overview), and
  the account menu shows no address and no
  "Log out": the owner's address is made up for sign-in and is never shown.
- **Drive opens on Recent.** Agent files shows each agent's working folders in
  both editions, with preview, search, sort and download
  (`src/components/drive/agent-files-page.tsx`). The organization chart's
  former My files shortcut opened this same browser. Audit → Files still
  opens one agent's files in a dialog.
  On Mac, Saved files holds uploads and chat attachments on the person's
  computer. Its Storage usage tab shows the space those files use on disk.
  Sharing opens the Agent OS Cloud sign-in notice, as does a folder's Share
  action. Share on a file's preview or a visual in chat shares that one file
  free: "Link this Mac" links the Mac to a free Agent OS Cloud account (the
  window on the cloud shows the cloud's page for the code, and Back to This
  Mac closes it and brings the Mac's window forward), then the copy goes to the cloud and the link is
  `www.agent-os.sh/p/files/<id>`, open with the Mac off
  (`src/lib/local/cloud-sharing.ts`, [free sharing](../docs/public-file-sharing.md#free-sharing-from-the-mac)).
  The Mac's web app shares with the cloud the window shows: the app hands its
  address to the VM as `AGENT_OS_CLOUD_URL`. The file list omits the Access column and shows the folder named
  after the local owner address as “Uploads”. In the cloud, the same section
  is called Cloud files and includes Shared with me and cloud storage usage.
  Drive never notifies here: its one live notification is a folder another
  person shared, so the Inbox's filter has no "Drive" (nor "Invitations")
  here and its empty text does not name Drive (`LOCAL_HIDDEN_LANES` in
  `src/components/inbox/inbox-items.ts`; the Inbox itself is the same two
  panes in both editions, [`docs/inbox.md`](../docs/inbox.md)).
- **No access settings on an agent.** An agent's Access tab is about other
  people (who may chat, edit or copy, and whose the agent is), so a local
  edition has no such tab and no "Private" mark; an old link to the tab opens
  Overview. In the cloud that tab is also how a private agent is made usable
  in a public group. The rule stays (a public group holds only agents shared
  with everyone, in the app and in the database), so here adding one of the
  person's private agents to a public group first marks it shared with
  everyone, who is the same one person (`shareAgentsInALocalEdition` in
  `src/lib/feed/members.ts`). The cloud never shares an agent by itself.
  The agent list has no All / Personal / Shared filter and no sharing marker
  on its rows, for the same reason. A new group is always the person and the
  agents they pick (a members-only group, which accepts their private agents
  as they are): the "Who can see this group?" choice is not shown.
- **One person, in the copy too.** Screens that name other people say what
  is true for one person instead, each behind `isLocalEdition()`:
  - **Groups.** Nothing makes a `#public` group (`ensureDefaultFeedChannel`
    returns the one it finds and creates none). The Groups page starts on
    "No groups yet" with a "New group" button, a group's subtitle is "You and
    your agents", there is no lock on a group and no "everyone" line, and a
    `#public` left by an earlier build can be archived like any group.
  - **The team's administrator is not listed.** The 管理者 (`administrator`)
    reports on members, access and security for a team's admins. Here the
    agent list API leaves it out (`rosterForEdition`,
    `src/lib/agents/edition-roster.ts`), and so do the lists built on it: the
    chart, search, the Drive filter, a Project's agent picker and Audit's
    counts. The agent itself is still on the agent computer.
  - **Handles.** A seeded agent's slug ends with a hash that tells one
    member's Agent Manager from another's. With one person it tells nobody
    apart, so `@agent-manager-0d15bdf4` is shown as `@agent-manager`
    (`displayAgentHandle`, `src/lib/agents/handle-display.ts`). The stored
    slug is unchanged, and it is what addresses and mentions use.
  - **The Agent Manager.** A new one is seeded without `member_list`,
    `agent_share` and the member-onboarding skill, and its instructions and
    profile card say nothing about members, sharing or who reads a group
    (`src/lib/mastra/personal-edition-manager.ts`: a set of edits on the
    cloud prompt, kept honest by the test beside it). Like every seed, this
    applies when the agent is created: an existing one keeps what it has.
  - **Projects, Keychain, Audit, files.** A Project's settings list its
    agents, not "members"; its composer does not say "visible to project
    members"; Keychain's two groups say what they hold instead of who set
    them; Audit has no members chart, and its Files page no owner or access
    wording; a conversation's short id and the made-up owner folder
    (`users/owner@agent-os.local`) are not shown in chat's file panel, which
    reads "Your files" and "This conversation".
  - **Skills.** The skills written on the agent computer are "Your skills",
    not "Team-created", and the empty page says "No skills of your own yet"
    with no team in its text (`skills-library-page.tsx`, the owner,
    2026-11-25).
  - **The agent list's top row.** With no All / Personal / Shared filter the
    row under the tabs is left out (it comes back only for the asleep mark
    or a search's "Agents" heading). The organization chart's button sits at
    the end of the search box in both editions (`shell-sidebar.tsx`).
- **Chat apps.** Slack, Lark, Discord and WeChat connect: the agent computer opens
  those connections itself. Slack uses Socket Mode while the app is running
  (see [Slack on the Mac](../docs/integrations/channels.md#slack-on-the-mac)). LINE, Teams, iMessage, email and phone
  deliver messages to a public address, which this computer does not have, so
  their cards say "Needs Agent OS Cloud" and offer no Connect button
  (`channelWorksWithoutPublicAddress`,
  `src/components/agents/agent-detail/use-agent-channels.ts`), and Keychain
  has no shared Slack setup.
- **No live-update socket, no page analytics.** The VM runs no Realtime
  service, so the web app opens no socket to one and refreshes groups,
  discussions and chat threads on a timer from the start
  (`feed-live.tsx`, `use-conversation-live.ts`, `watchNoChatThread`). The
  hosted site's page analytics script is not loaded either.
- **Settings → CLI and Providers.** CLI lists the tools inside the agent
  computer; Providers lists the Codex and Claude Code on the person's own
  computer. The CLI page says so, because both list "Codex".
- **One codebase, two editions.** The personal edition (this one) and the team
  edition (the cloud) are the same web app and the same agent computer image.
  Every difference is behind `isLocalEdition()`; nothing forks.
- **The Codex sign-in on this computer.** When the Codex CLI is installed and
  signed in to a ChatGPT plan, Settings → Providers and the setup card offer
  it. The
  web app asks the CLI who is signed in (`codex app-server`, `account/read`) and
  reads the CLI's access token when an agent needs one
  (`src/lib/local/codex-cli.ts`). It never refreshes the token itself, because
  refresh tokens are single-use and two programs refreshing one sign-in sign
  each other out; near expiry it asks the CLI to renew. The connection row
  stores no token. The switch decides the agents' own models. Codex Ada's
  `codex` uses the same sign-in with the switch on or off (agent computer
  0.313.0), so Ada works for a person whose agents run on an API key
  ([`docs/coding-tool-sign-in.md`](../docs/coding-tool-sign-in.md)).
- **Version.** After each start, `local/up.sh` calls `/api/local/sync`, which
  asks the agent computer for its version and records it, so Settings →
  Overview shows it. The recorded image name starts its tag with the version
  (`agent-os-runtime:0.285.0-local`), because group replies and specialists
  read the version out of that tag.
- **Clock.** No web host fires the timed jobs here, so `local/clock.sh` calls
  the ones that matter on one machine: replies owed in groups, due tasks, and
  the sweeps.
- **Traces and run logs.** Same as the cloud: the live trace store keeps the
  last 30 days (Settings → Data retention), and the clock's
  `observability-archive-sweep` moves older days into compressed day files.
  Here those files go to the local file store, so they stay on this machine's
  disk. Run logs are not archived anywhere: the agent computer deletes each one
  5 days after its run (agent computer 0.287.0 and later).
- **A size limit for the trace archive.** Archived traces get one number of
  bytes, 100 MB by default (`LOCAL_ARCHIVE_MAX_BYTES`; `0` keeps no archive).
  Run-log archives made before 0.287.0, if any, count against it too until
  they are trimmed. Past it the oldest days are deleted, file and record,
  whole days at a time. The rule is T3 Code's for its trace files (a fixed
  amount of disk, oldest out first); our pieces are archived days rather than
  rotated files. The clock calls `/api/local/archive-trim` every hour
  (`src/lib/local/archive-budget.ts`, `archive-trim.ts`). It refuses to delete
  unless this is a local edition, the record says the agent computer is local,
  and the file store is at a loopback address. Settings → Data retention shows
  the limit and how much is used. The live 30 days are not limited by size;
  shorten that window on the same page.

## What works

- Starting and stopping everything with one script, and from the Mac app.
- Sign-in with no email.
- Creating the agent computer. Four agents are seeded.
- The main pages: the organization chart, Projects, Talent, Drive, Audit, Inbox
  and Settings.
- A chat message reaches the agent and the model. With a key saved in Keychain,
  the turn reached OpenAI.
- Saving and removing a key in Keychain.
- Using the Codex sign-in on this computer: detected, connected in one step,
  the four agents moved onto the plan, and an agent gave a real reply. Codex's
  own sign-in file was unchanged by the turn.
- The agent computer's version shows in Settings → Overview.
- Creating a Project.
- Uploading a file to the local store.
- Measuring local storage and browsing files, which run commands on the agent
  computer.
- The clock's jobs answer.
- The built web app (`LOCAL_WEB_MODE=prod`): it builds, starts in under a
  second, and serves pages in under 0.1 s, using about 420 MB.
- Settings → Providers: both tools found with version, location, plan and
  account; the Codex switch turned off and on again; Keychain no longer lists
  the ChatGPT plan.
- The archive size limit: with two scratch archives of 80 MB against the
  100 MB limit, the trim deleted the older day's file and record and kept the
  newer; Settings → Data retention showed 80 MB of 100 MB used.
- Adding a specialist that installs a tool. All eight were added on a Mac on
  2026-11-24 (Claude Code, Codex, Lark, Salesforce, AWS, Supabase, Vercel,
  Google Workspace); before that day the installer refused the Mac's agent
  computer. A Mac that has Claude Code starts with Claude Code Cody.
- Talent, the welcome and the Agent Manager offer only the specialists that
  work on a Mac: 26 of 34 ([`docs/specialists.md`](../docs/specialists.md),
  "Which specialists the Mac app offers").
- `pnpm test` passes (3,152 tests).

## Not there yet

- **OpenAI's official sign-in path for open-source apps** is not built. The two
  ways to use a ChatGPT plan today are the Codex sign-in on this computer (see
  above) and the existing paste-the-address connection.
- **Coding mode** is not built, so nothing uses the Mac's own Claude Code
  sign-in yet. Claude Code Cody signs in on the agent computer instead.
- **Only Cody's and Ada's sign-ins have been carried through on a Mac** with
  real accounts (Claude Code and GitHub, by the owner on 2026-11-24). No other
  specialist's has. A sign-in that comes back to the app (a remote MCP server's, Money
  Forward クラウド経費) is sent to `http://127.0.0.1:3110`; until 2026-11-24 it
  was sent to `http://0.0.0.0:3110`, which Zapier refused.
- **Recording a meeting in the Mac app is built and not tried with a real
  meeting.** The window can be given the microphone (`NSMicrophoneUsageDescription`
  in `mac/build.sh`, the right in `mac/app.entitlements`, and `AppWindow.swift`
  gives it to the web app's own page and nothing else), and the recording
  setup has a menu to choose which microphone, since the window has no address
  bar to choose one in. For a meeting in a
  browser or in the Zoom or Teams app (one choice in the Mac app, "Online
  meeting": the two are recorded the same way), the app records what the Mac plays
  itself (`mac/SystemAudio.swift`, a Core Audio tap; `NSAudioCaptureUsageDescription`)
  and hands it to the page, which records it as the second track
  (`src/lib/meeting-recorder/mac-audio.ts`). Settings → Overview shows both
  permissions with a way to be asked and a way to the right list in System
  Settings (`MacPermissionsCard`). `src/lib/mac-app.test.ts` holds the pieces
  together. Checked on 2026-12-01: a built app carries all of it,
  the page's half plays and records a test tone without a hole in a real
  WebKit, and the app's tap heard a test sound by itself. Not checked: the two
  together in a real window, macOS's two questions answered there, and a
  recording of a real meeting. An app built before that day can do neither.
  The first real meeting (2026-12-02, 45 minutes, Bluetooth earbuds) came out
  unusable: three times too fast, two thirds of it silence. The device the
  tap was read through held the Mac's output and ran at its rate (16,000 in
  a call) while the app took the tap's (48,000). It now holds only the tap
  (`docs/meeting-minutes.md`, "The listening device holds only the tap");
  `mac/check-system-audio.sh` checks it on the Mac it runs on.
  ⚠️ A copy started by `mac/dev.sh` from a terminal or a coding tool is not
  the app macOS asks about: the questions name that program (the app is its
  child), so such a copy does not prove the app's own permission texts and
  rights. A signed build opened from Finder does.
- **A Providers state not seen.** "Signed in with an API key" is built but
  was never looked at. The others were seen on 2026-11-24 with
  `local/mac/dev.sh --new-user`: "not installed" on the model step and on the
  Providers page, and with `--signed-out`, "signed out" on the Providers page.
- **The Mac app is published, and the landing page does not offer it yet.**
  It runs the whole stack in Apple's built-in VM with no Docker, and at its
  first launch it downloads the kernel and the images itself from a release
  (`local/mac/release.sh`, 1.84 GB). The installer is a disk image signed
  with a Developer ID and notarized (`local/mac/package.sh`), uploaded by
  `local/mac/publish.sh` and served at `/api/downloads/mac/Agent-OS.dmg`
  ([`mac/vm/README.md`](mac/vm/README.md), "Publishing"). Checked on
  2026-12-13: that address gave release 0.386.0, and macOS accepted the
  disk image as notarized. The landing page shows "Download for Mac" only
  when `LANDING_MAC_DOWNLOAD` is `on` (`src/lib/landing/mac-download.ts`),
  and it is off.
- **Updates.** The Mac app updates itself as a whole release with one button
  (the foot of the rail, and Settings → Overview): it fetches what changed,
  makes it ready beside the version in use, and restarts into it when asked,
  going back by itself if the new version does not start
  ([`mac/vm/README.md`](mac/vm/README.md), "Updates: one button";
  [`docs/plans/mac-updates.md`](../docs/plans/mac-updates.md)). The app
  itself (the window, the VM tool) replaces itself with Sparkle, from
  `appcast.xml` beside the release. `local/up.sh` has nothing that updates
  it: pull and run it again.
- **Moving a real trace day into the local file store is untested.** The
  archive job has only run with nothing old enough to move. The size limit
  was tried with two scratch files: the older one was deleted, the newer kept.
- **The live trace store has no size limit**, only its window in days.
- **Chat apps that need a public address** (LINE, Teams, iMessage, email,
  phone) cannot receive messages. The outbound paths for Slack, Lark, Discord and
  WeChat have not all been tested with live accounts on a Mac.
- **Connections that use our registered apps** (freee, LinkedIn, TikTok,
  YouTube, Google Business Profile and Google Ads) are not configured.
  Google Workspace Sam signs in through the person's own Google app,
  whose keys they paste on the Google card once
  (`docs/integrations/google-own-app.md`). Not tried with a real Google
  account yet.
- **Sending email** is off.
- **The realtime service is not started.** The web app does not try to reach
  it: groups, discussions and chat threads refresh on a timer instead (a
  group every 3 to 20 seconds, so another agent's reply appears a little
  later than it would in the cloud).
- **Voice input** needs a real OpenAI key for the web app; a placeholder is set.
- **Commands go through Docker from the web app.** An edition that puts the web
  app in a container needs a route on the agent computer instead.
