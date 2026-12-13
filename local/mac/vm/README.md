# The local edition in one VM, with no Docker

`agentos-vm` starts the whole app as containers in one Linux VM, on macOS's
own Virtualization framework (through Apple's Containerization package). The
Mac app (`local/mac/build.sh`) packs this tool inside itself and starts it.

Checked by hand on 2026-11-15 (macOS 27.2, Apple chip, Xcode 27.2):

- The VM boots in about half a second. The whole stack answers in about 13
  seconds on a normal start, about a minute the first time (unpacking images).
- First start with empty disks: the database sets itself up, the web app
  applies all 164 migrations, the owner signs in with no email, creates the
  agent computer, and the organization chart loads.
- A real reply: an agent answered through the ChatGPT plan that Codex is
  signed in to on the Mac.
- Settings → Providers finds Codex and Claude Code on the Mac from inside the
  VM (0.4 s). Settings → Overview shows the version and measures storage.
- The Mac app starts the VM, serves the app on its own address, and on Quit
  shuts everything down in about 2 seconds with the database closed cleanly.

## What runs

Seven containers, one VM, one network. They reach each other at 127.0.0.1.

| Container | Image | Keeps |
| --- | --- | --- |
| `db` | Supabase's Postgres | `data/db.ext4` |
| `auth`, `rest`, `storage` | Supabase's sign-in, data API and file store | `data/files.ext4` (storage) |
| `gateway` | Kong, on port 55331, and the front door on port 3110 (and on 3120 while the remote entrance is on) | |
| `web` | the web app (`local/vm/web.Dockerfile`), port 3111 | |
| `computer` | the agent computer, port 8080 (8190 from the Mac) | `data/home.ext4` |

Open <http://127.0.0.1:3110>. The VM has an address of its own
(192.168.64.x), and the tool carries 127.0.0.1:3110, :55331 and :8190 on the
Mac into it. They differ from the Docker edition's (3100, 55321, 8181), so
both can run on one Mac. If another program holds one of them, the tool says
which and stops.

### One address: the front door

The page needs only 3110. That port is the **front door**
(`Sources/agentos-vm/Resources/front-door.conf`, with what it does with a
request in `front-door-routes.conf`): plain nginx that Kong
includes in its own configuration (`KONG_NGINX_HTTP_INCLUDE`), so it runs in
the gateway's container and needs no image of its own. It sends each request
on:

| Path | Goes to |
| --- | --- |
| `/auth/v1/`, `/rest/v1/`, `/storage/v1/` (and `realtime`, `graphql`) | the data API, through Kong's own port 55331, so its routes and plugins still apply |
| `/_agent-computer/terminal`, `/browser/takeover`, `/voice/web/stream` | the agent computer's three browser sockets, and nothing else of its API |
| everything else | the web app, on 3111 inside the VM |

The web image is built to use it (`NEXT_PUBLIC_LOCAL_FRONT_DOOR=1` in
`local/vm/build-web-image.sh` and `web.Dockerfile`; `behindFrontDoor()` in
`src/lib/local-edition.ts`), so the browser reaches each of those at the
page's own address:

- **Sign-in and data.** The browser's data client talks to the page's own
  address (`src/lib/supabase/browser-data-api.ts`). Its session cookie keeps
  the name the server reads (`sb-127-auth-token`), which supabase-js would
  otherwise take from the page's host.
- **Sockets.** The web app hands the browser a path
  (`/_agent-computer/terminal`) instead of a full address, and the browser
  makes it `ws://` or `wss://` on the page's host
  (`src/lib/runtime/browser-socket-url.ts`).
- **File links.** A signed link into the file store names
  `127.0.0.1:55331`. In a JSON answer the browser gets it as a path
  (`browserFileUrl`, `src/lib/r2/browser-file-url.ts`); a redirect to one is
  made a path by the front door (`proxy_redirect`). The front door sends file
  requests on under the host `127.0.0.1` whatever address the browser used:
  the file store checks a link's host name (not its port) against the one it
  was signed for, and refuses any other (checked 2026-12-06).
- **Streams.** Nothing is buffered, either way, and a connection may stay
  quiet for a day: a chat being written reaches the page as it is written,
  and an open terminal is not cut off.
- **Big headers.** A reply's headers get 160 KB, as at the gateway. With
  nginx's default (4 KB), a page that renewed the person's sign-in, and so
  sent the session back as a cookie of about 3 KB on top of its own headers,
  was answered "502 Bad Gateway" (2026-12-09). A data request that renewed
  it has smaller headers and went through.

So a browser that can reach only port 3110 has the whole app. On the Mac
nothing changes. It is the first step to using this Mac from another device
([`docs/plans/mac-remote-access.md`](../../../docs/plans/mac-remote-access.md)).
The tool still carries 55331 and 8190 to the Mac for what the Mac itself uses
there: the Mac's Claude Code reaches the key relay at
`127.0.0.1:8190/claude-api`, and a web image built before the front door
uses both. The tool checks that the web app has started at 3111 itself,
because the front door answers (502) before it has.

A web image built with the front door needs a VM tool built with it: on an
older tool the web app listens on 3110 itself and the page's sign-in calls
reach the web app instead of the data API, so nothing signs in.
`local/mac/dev.sh` builds both; `--web-only` on an app built before the front
door shows that page. A release carries both.

Checked on 2026-12-06 with the tool's `--no-ports`, so that only the VM's own
address answered and nothing reached 55331 or 8190 from outside it. In
Chromium under a made-up host name (`my-mac.test:3110`, treated as secure as
`https` would be), and in WebKit on another port (`127.0.0.1:43311`), with
every request to any other address refused: sign-in, a picture attached in
chat (uploaded, its chip drawn), a Drive download, the terminal, and the
agent's browser opened, driven to a page and drawn. Nothing was refused and
nothing failed, and the clock ran each minute through the front door. One
thing the test showed: on plain `http` at an address other than
`127.0.0.1` or `localhost` a browser does not count the page as a secure
context, and attaching a file fails (`crypto.randomUUID` is missing). A
browser on another device needs `https`.

### From another device: the remote entrance

Step 3 of [`docs/plans/mac-remote-access.md`](../../../docs/plans/mac-remote-access.md):
the app from a phone or another computer, at the Mac's own address,
`https://mac-<random>.agent-os.computer`. The front door always has a second
entrance in the VM, port **3120** (`Resources/remote-entrance.conf`), which is
not carried to the Mac. It sends requests on exactly as 3110 does (it
includes the same `front-door-routes.conf`), but only for a browser this Mac
approved: every request is checked first (`Resources/remote_entrance.lua`,
Lua in Kong's own nginx, found through `KONG_LUA_PACKAGE_PATH`).

- **Why a port of its own.** 3110 asks nothing, and the web app signs the
  Mac's owner in without asking (`/api/local/enter`): whoever reaches it from
  the Mac is taken to be the person at the Mac. The tunnel's requests arrive
  from the Mac too, so they must not come in there.
- **Who counts as the person at the Mac.** Everything in the VM shares one
  network, so an agent's command reaches 3110 (and the web app's own 3111)
  too: at 127.0.0.1, at the VM's own address, and from whichever of the VM's
  addresses it likes. The Mac is not in the VM. Its connections (the window,
  a browser, the carried ports, the tunnel) come from the Mac's address on
  the VM's private network (192.168.64.1) to the VM's own (192.168.64.x).
  Only that one pair counts as the Mac: not the loopback, not the VM's
  address to itself or to 127.0.0.1, not another machine on that network,
  not IPv6 (neither entrance listens on it). The tool knows both addresses
  when the VM's network is made and writes them into the gateway's files
  then (`FrontDoor.swift`, `Machine.swift`); files left unfilled match
  nobody, and a start with no two such addresses stops. With a connection
  from the Mac the front door hands the web app a secret made at each start
  (`X-Agent-OS-Enter`, `LOCAL_ENTER_SECRET`), on the request for
  `/api/local/enter` and no other, and the remote entrance only past its
  check; the route refuses a request without it. The agent computer is
  never given the secret. 3110 also answers only 127.0.0.1, `localhost` or
  an IP address as the host, so a website that points a name of its own at
  127.0.0.1 (DNS rebinding) gets a 421. What this does not cover: a program
  on the Mac that passes connections on for the VM (a proxy that listens on
  every address) would arrive as the Mac, and so does every program on the
  Mac itself.
- **Only the Mac reaches the remote entrance.** The tunnel runs on the Mac,
  so 3120 answers the same one pair of addresses and closes any other
  connection without a word (nginx's 444), the pairing page included. An
  agent's command could otherwise ask the Mac to approve "Safari on iPhone"
  and wait for the person to click Allow.
- **Requests from other sites.** Every Mac's address is under
  `agent-os.computer`, which browsers treat as one site, so a session cookie
  (`SameSite=Lax`) goes along with a form or a fetch from another Mac's page.
  Past the check, a request that may change something (anything but GET,
  HEAD, OPTIONS) or opens a socket must carry this address as its `Origin`,
  or it gets a 403.
- **Who decides.** The tool (`RemoteAccess.swift`), never the web app and
  never the cloud. The check asks it about each browser over a socket file
  shared into the gateway's container alone, with a secret made at each
  start (`RemoteEntrance` in `Stack.swift`). Kong runs as its own user
  (uid 100), not root, so that socket is made `0666`; every shared socket
  gets a mode (`SocketSpec.mode`, root only when unset), because the VM's
  agent reads a missing one as 0 and makes a socket nobody but root can
  open (build 202612110134: "Permission denied" in `logs/gateway.log`, and
  "Ask my Mac" said the Mac was not answering). An answer is kept 15 seconds
  in the Lua, so a page's every request does not ask again and a browser
  removed on the Mac is out within that time. The list is
  `remote-access.json` in the app's folder (readable by this Mac's user
  only): the address, the tunnel's key, and each approved browser's name,
  when it was approved and last used, and the SHA-256 of its session.
- **Turning it on** is asked on the Mac. The web app's Settings card asks
  the tool (`POST /remote/turn-on` on the bridge), the tool tells the app
  (a `REMOTE {"ask":…}` line), the app shows its own window
  (`RemotePrompt.swift`) and writes the answer to the tool's input. A yes
  gives the web app a ticket for one use in five minutes, which it hands
  back with the address and the key it got from the cloud
  (`POST /remote/tunnel`). Anything inside the VM can reach the web app, so
  an agent can press the button, but only the person can answer the window.
  Off (`/remote/turn-off`) needs no question and drops every browser.
- **A new browser.** A page asked for without a session goes to the pairing
  page (`/_agent-os/pair`, in the browser's language: English, Japanese or
  Chinese); anything else (a fetch, a socket, the app's own scripts) gets
  401. "Ask my Mac" (a form posted from the page itself, so a link preview
  asks nothing) shows a six-digit code, and the app shows the same code, the
  browser ("Safari on iPhone") and the country Cloudflare saw, with Allow
  and Don't Allow (not the default button; Escape and closing it are Don't
  Allow). The page asks every two seconds; on Allow it gets its session once,
  a cookie (`__Host-agent_os_remote`, 32 random bytes, `HttpOnly`,
  `Secure`), and goes back to the page asked for. One browser waits at a
  time, ten asks an hour, and an unanswered request ends after ten minutes.
  A session unused for 30 days is dropped; Settings lists the browsers with
  Remove.
- **Cookies only this address can set.** Every Mac's address is under
  `agent-os.computer`, and a page at one of them can set a cookie for all
  (`Domain=agent-os.computer`). A browser keeps a `__Host-` cookie only from
  the address itself (over HTTPS, `Path=/`, no `Domain`), so another Mac's
  page can neither plant a session here nor hide this one. Both cookies
  (`__Host-agent_os_remote`, and `__Host-agent_os_pair` while a browser
  waits) are read by their exact names in the Lua, not through nginx's
  `$cookie_` variables, which take a name in any case. A browser approved
  under the plain names of before (`agent_os_remote`) is sent to the
  pairing page and pairs once more; the old cookies are removed when the
  new session is set.
- **The session goes no further, but to one route.** An approved request
  goes on without the entrance's cookies (`keep_pass_here` in the Lua),
  except the session to the web app's `/api/local/mac-folders`, under the
  name that route reads (`agent_os_remote`). There the
  web app hands it to the tool, which checks it again itself before it lets
  a browser on another device look through the Mac's folders or put one on a
  coding agent's list (`MacFolders.swift`;
  [docs/mac-coding-folder.md](../../../docs/mac-coding-folder.md#from-another-device)).
  Nothing else behind the entrance (the agent computer's sockets, the data
  API, the rest of the web app) is ever handed a session.
- **The tunnel** (`RemoteTunnel.swift`) runs on the Mac while it is on:
  Cloudflare's `cloudflared`, fetched the first time from Cloudflare's
  releases on GitHub at one version into `tools/` in the app's folder, and
  used only if the archive's and the program's SHA-256 are the ones in the
  file. Its key is in its environment, not its command line; it goes to the
  entrance at the VM's address; its log is `logs/tunnel.log`. It is started
  again when it ends, and not when Cloudflare no longer knows its key (the
  cloud deleted the tunnel): Settings then says to turn it off and on.

The cloud's side, the address and the tunnel per Mac, is
`src/lib/api/mac-remote.ts`. To delete what the step 2 trial made on
`agent-os.link`: `local/mac/remote-trial.sh off`.

By default Cloudflare does two things to what passes through, and the
entrance adds a header to every answer against each:

- **It keeps copies.** A file with a familiar ending (`.js`, `.png` and the
  like) is kept at Cloudflare's edge and handed to the next browser that
  asks, without asking the Mac: one with no pass too.
  `Cloudflare-CDN-Cache-Control: no-store` stops it, and Cloudflare does not
  pass that header on to the browser.
- **It changes pages.** It adds its analytics script, which reports each
  page seen to Cloudflare, and rewrites email addresses into markup of its
  own, which breaks a page the app draws in the browser.
  `Cache-Control: no-transform`, as a second line beside the app's own,
  stops both.

Both entrances add one more header, to files that come straight from the
file store: `Content-Security-Policy: sandbox …` (the map in
`front-door.conf`). A preview or a download is a redirect to a signed link,
and behind the front door that link is at the page's own address, so an
agent's HTML report or SVG opened in a tab would otherwise run its scripts
as the app, with the person's sign-in and the entrance's pass. It is the
sandbox the web app's own file routes send (`src/lib/untrusted-file-headers.ts`),
and a PDF does not get it, as there.

Not Cloudflare's quick tunnels (`cloudflared tunnel --url`, no account):
those hold back server-sent events until the answer ends, so a chat's reply
would arrive all at once. Cloudflare carries the traffic and can read it.

Checked during the step 2 trial (a password then, not a pairing) on
2026-12-06 through an ngrok tunnel, and on 2026-12-07 through a Cloudflare
Tunnel, each time with a VM started with `--no-ports`, from WebKit as an
iPhone in Japanese, with every request to any other address refused:

- Through the tunnel without a pass, nothing answered: `/api/local/enter`,
  the data API, the sockets and the app's scripts all got 401, and pages
  went to the password page.
- First launch's welcome, whose steps stream as server-sent events: they
  arrived as they happened, over 11 seconds, with the keep-alive every 3
  seconds, through the tunnel and the front door.
- At phone width: HQ, a chat, a picture attached (uploaded through the file
  store and drawn), the agent's browser opened and driven to a page, the
  terminal, Inbox, Drive and Settings.
- Through Cloudflare: a script file asked for three times with a pass was
  never kept (`cf-cache-status: BYPASS`), and asked for right after without
  one got 401. No page carried Cloudflare's script or rewrote an address,
  and answers stayed gzip-compressed.

The pairing was checked on 2026-12-10 in a real Kong 2.8.1 (Docker), with
this tool's `RemoteAccess` and `SocketHTTPServer` behind it: refused and
allowed pairings, the code on both sides, the session handed out once,
cookies taken out everywhere but the folder route, unsafe `next` addresses,
a removed browser out within 15 seconds, and off. The tunnel was checked
against Cloudflare: fetched, both hashes matched, connected, and stopped
when the cloud deleted it. Not yet in the app's window and a VM.

What stays on the Mac:

- **Connecting an account** through the provider's own page (Google, GitHub): the provider
  sends the browser back to `APP_URL`, `http://127.0.0.1:3110`, which on a
  phone is the phone itself.
- **Recording the Mac's sound**, and anything else that asks the Mac app's
  window. A browser elsewhere is not the window (`inMacApp()`), so those are
  not offered there. Picking a coding folder is offered, in the page.
- **A program's `localhost:<port>` link** opens on the device in use. The
  agent's browser still reaches it, and shows it through the tunnel.

Links agents write in full with `APP_URL` (`html_link`, `file_link`) name
`http://127.0.0.1:3110/…`. Chat draws them as paths behind the front door
(`frontDoorLink`, `src/lib/local-edition.ts`), so they open at the address
the page was opened on, the Mac's or its own address for other devices.

## Run it (development)

Needs macOS 26 or later on an Apple chip, full Xcode, and for now Docker, only
to build and export the images.

### One command: `local/mac/dev.sh`

```bash
local/mac/dev.sh               # build the web image and the app, open the app
local/mac/dev.sh --web-only    # the same without the Swift build
local/mac/dev.sh --fresh       # empty the data first: shows first launch again
local/mac/dev.sh --no-build    # open what is already built
local/mac/dev.sh --copy-from <folder>   # first run: fill from another folder
local/mac/dev.sh --new-user    # a second, empty copy with no Codex and no Claude Code
local/mac/dev.sh --stop        # quit the development app
```

What it does, in order:

1. **Fills the development folder** (`~/Library/Application Support/Agent OS
   Dev`, one for every checkout on this Mac; `AGENT_OS_DEV_HOME` moves it)
   with what is missing. The kernel is
   downloaded (290 MB, checked against a known checksum). Each of the six
   images other than the web app's is exported from Docker into `oci/<name>`:
   Supabase's are pulled when Docker does not have them, and for the agent
   computer's it prints the build command and stops. With `--copy-from`, the
   kernel, the VM's start-up disk and the unpacked images
   (`rootfs/<name>.ext4`, `.image`, `.config.json`) come from another filled
   folder as APFS clones, which take no space. The source is only read, and
   is refused while Agent OS runs from it, because its disks are then being
   written.
2. **Builds the web image** (`local/vm/build-web-image.sh`).
3. **Stops the development app** if it is running: the VM tool is asked to
   stop first, so the database closes its files, then the window goes.
4. **Exports the web image** into `oci/web`, where the VM loads and unpacks it
   at the next start.
5. **Builds the app** (`local/mac/build.sh`) as "Agent OS Dev", identifier
   `sh.agent-os.local.dev`, so macOS keeps its cookies, saved drafts and
   window apart from the real app's.
6. With `--fresh`, **empties the data**: the data disks (`data/*.ext4`),
   `secrets.json`, the logs and the development app's web data. The kernel
   and the unpacked images stay, so the next start is a first launch that
   takes seconds, not minutes.
7. **Checks the three ports.** If another program holds one (the real app,
   say), it names the program and stops without touching it. Everything is
   built by then, so `--no-build` opens the app once the ports are free.
8. **Opens the app** with `AGENT_OS_HOME` set to the development folder, and
   prints what the VM says until the app is running. It starts the app's
   program from the shell, not through `open`: macOS asks a newly named app
   for permission to reach the local network, where the VM is, and until
   someone answers, the app cannot reach its own VM and stops with "sign-in
   did not come up" (seen on 2026-11-15 with the screen locked). Started from
   the shell it uses the permission the terminal already has. Opened from the
   Finder, "Agent OS Dev" asks once.

It never uses the real app's folder as its own: a development folder at or
inside `~/Library/Application Support/Agent OS` is refused.

Exporting everything from Docker needs about 16 GB free until the first start
has unpacked the images (about 8.5 GB stays). The development folder is
shared by every checkout, so this happens once on a Mac and a new worktree
starts with it filled. A checkout that still has a folder from before
2026-12-08 (`local/.state/mac-dev`) fills the shared one from it, and
`--copy-from` takes them from any other filled folder.

### By hand

The same steps, for the tool alone without the app:

```bash
cd local/mac/vm
export DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer
swift build -c release
codesign --force --sign - --entitlements vz.entitlements .build/release/agentos-vm

HOME_DIR=../../.state/vm-dev        # any folder; everything the VM keeps is in it
mkdir -p "$HOME_DIR/oci"
# A Linux kernel: see ../vm-spike/README.md, copy it to $HOME_DIR/vmlinux.

# Images, exported from Docker. Each folder is loaded once, then removed.
../../vm/build-web-image.sh                                   # -> agent-os-web:local
docker build -t agent-os-runtime:local ../../../apps/mastra-runtime
for pair in web=agent-os-web:local computer=agent-os-runtime:local \
  db=public.ecr.aws/supabase/postgres:17.6.1.106 auth=public.ecr.aws/supabase/gotrue:v2.188.1 \
  rest=public.ecr.aws/supabase/postgrest:v14.10 storage=public.ecr.aws/supabase/storage-api:v1.54.1 \
  gateway=public.ecr.aws/supabase/kong:2.8.1; do
  mkdir -p "$HOME_DIR/oci/${pair%%=*}" && docker save "${pair#*=}" | tar -x -C "$HOME_DIR/oci/${pair%%=*}"
done

.build/release/agentos-vm up --home "$HOME_DIR"      # Ctrl-C stops the VM cleanly
```

### A release: the app fills its own folder

A Mac that has never run the app has no kernel and no images, and no Docker
to export them from. It gets them from a **release**: a folder of files that a
web address, or a path on the Mac, names.

```bash
local/mac/release.sh --out <folder>                     # from the images Docker has now
local/mac/release.sh --out <folder> --build             # build ours first
local/mac/release.sh --out <folder> --only web,computer # export only these again, keep the rest
```

The list also says which release it is: the agent computer's version, a
**build number** that only goes up (the minute it was made, as a number), the
commit, and the titles of the newest release notes. A Mac that runs an older
build is offered this one as an update (below).

The release builder uses Skopeo in Docker to compress the Linux arm64 layers
with Zstandard. The Mac VM reads those layers directly. Shared layers keep
the same hash across releases. If converting an image changes its configuration
(such as the gateway's health check), the builder keeps the original image.
The Linux kernel and Apple's VM start-up image also travel in their original format.

The folder holds `release.json` and `blobs/sha256/<hash>`. The list names the
Linux kernel, the VM's own start-up image and one image per container; every
file is stored under the SHA-256 of its contents. So a download is checked
against its own name, a file two images share is fetched once, and making a
release into the same folder again adds only what changed. Put the folder
anywhere a web address reaches (any plain file host will do: nothing but
downloads is asked of it), or leave it on the Mac.

The app is told where its release is in one of three ways, first match wins:

1. `AGENT_OS_RELEASE=<address or folder>` in its environment (development).
2. A release packed inside it, at `Contents/Resources/release/`.
3. The address it was built with:
   `AGENT_OS_RELEASE_URL=https://…/release.json local/mac/build.sh`.

and passes it on: `agentos-vm up --home <folder> --release <address or folder>`.
Before the VM is described, the tool fetches **only what the folder lacks for
a start**: the kernel, the start-up image, and each container's image that is
neither unpacked nor waiting in `oci/<name>`. A folder that lacks nothing asks
the release nothing, so the app starts with no network. An image that is
already unpacked is left alone even when the release holds a newer one:
changing versions is not built yet, and will be the person's choice.

- Files are fetched four at a time into `downloads/`, each checked against
  its hash before it is used. A download that was cut off goes on from where
  it stopped, also after the app is quit and opened again.
- Each image is then put together in `oci/<name>` (as links, so a shared file
  is on the disk once) and `downloads/` is removed. From there it is the same
  path as a Docker export: loaded, unpacked onto its disk, removed.
- Before downloading, the tool checks that the disk has room for the download
  and what it unpacks to, and says how much is needed when it does not.
- The tool reports its progress on lines that start with `SETUP ` (numbers,
  twice a second), which the app turns into the bar of a small "Setting up
  Agent OS" window. The app's log leaves those lines out and keeps one line
  for every tenth of the download.
- `agentos-vm setup --home <folder> --release <address or folder>` does the
  fetching alone and starts nothing.

Docker cannot fetch the VM's start-up image (it is not built the way Docker
expects), so `release.sh` gets it with `agentos-vm start-up-image --out
<folder>`. A release without it still works: the tool then takes that one
image from its own registry, as it did before.

### Updates: one button

A Mac's copy holds the web app, the agent computer and the database, so "the
latest version" is a whole release, and a Mac moves from one to the next in
one step. `Update.swift` does it, inside `agentos-vm up`; its first comment
has the steps, and [`docs/plans/mac-updates.md`](../../../docs/plans/mac-updates.md)
has the reasons and what is still to do.

- **Where it looks.** The app passes `--updates <address>`: the address it was
  built with (`AGENT_OS_RELEASE_URL`), or `AGENT_OS_UPDATES` when it is opened.
  A release packed inside the app is where a first launch gets its files and
  never changes, so it is not where updates come from. A development build has
  no address, and nothing looks.
- **What it does by itself.** At a start and every three hours it reads the
  list, and for a higher build number fetches the files this Mac lacks into
  `blobs/` and unpacks each image that changed onto a new disk in
  `update/rootfs/`, beside the disks in use. The person can turn this off
  (`update/settings.json`, the switch in Settings → Overview); then it only
  looks.
- **What the person does.** Presses the button the web app shows once
  `update/ready.json` exists (`POST /update/apply` on the bridge). Nothing is
  swapped at a start by itself.
- **The swap.** The tool stops the VM and starts itself again (`execv`, so the
  Mac app keeps the same process). The new start moves the old disks to
  `previous/`, keeps a copy of every data disk there (an APFS clone: instant,
  no room), puts the new disks in place and starts as usual. When the web app
  and the agent computer answer, it writes the release down in `release.json`
  and removes `previous/`. When they do not, it puts everything back,
  including the data disks, and starts the old release. A container that ends
  while starting (a migration that failed) is noticed at once, not after the
  four minutes a start otherwise waits.
- **The lines the Mac app reads.** `UPDATE {"phase":"restarting"|"applying"|"undoing"}`:
  it shows "Updating Agent OS" in place of the window, and loads the page
  again at the next "Agent OS is running".
- **By hand, with no VM:** `agentos-vm update status|check|prepare|swap|commit|undo
  --home <folder> [--updates <address>]` does one step at a time.
- **`blobs/` stays.** A first launch used to remove the files it had
  downloaded once the images were unpacked. They are kept now (1.8 GB),
  because a new release shares most of them: a release that changed only the
  web app was a 46 MB update. After an update the folder keeps the files of the
  installed release only. A folder filled before this (or by `dev.sh`) has
  none, and its first update fetches the changed images whole.

Tried on 2026-11-29 with a second VM beside the app in use (`--no-ports`):
two updates in a row, the second over HTTP with a signed list (about 15
seconds from the press to running again, a file in the agent computer's home
still there); a release whose web app cannot start (taken back, 19 seconds
from the press to running the old release again); a list changed after
signing, a list with no signature, and a release that needs a newer app (all
three refused, nothing installed).

### The release key

A Mac runs what the list names, so a list from the web is only used when it is
signed (`ReleaseKey.swift`): Ed25519 over the bytes of `release.json`, in
`release.json.sig` beside it.

```bash
agentos-vm release-key new                 # a new pair, printed once
agentos-vm release-key sign release.json   # needs AGENT_OS_RELEASE_SIGNING_KEY; writes release.json.sig
agentos-vm release-key verify release.json --release-key <public key>
```

The private half lives in 1Password and nowhere else; `publish.sh` signs with
it. The public half is built into the app (`package.sh --release-key`,
`AgentOSReleaseKey` in its Info.plist) and passed to the tool as
`--release-key`. `package.sh` refuses to make a build for other Macs without
it. A list in a folder on the Mac needs no signature: it is packed in the app,
which macOS checks. **No key pair has been made yet.** Never make a second one
for an app people already have: their app would refuse every later release.

### Notices: whose software is inside

A release passes on other people's software: the packages in the web app and
the agent computer, a Debian system with a browser and an office suite, the
data stack's images, a Linux kernel. `local/mac/notices.py` lists all of it
with its licences, from what is really in the images, and `release.sh` runs it
for every release:

- **`NOTICES.txt`** is the list for people: each part, each package and its
  licence, then every licence text once. It is a file of the release like any
  other (the list names it by its hash, so the signature covers it), a Mac
  fetches it with the images, and **Agent OS → Open-Source Licences** opens
  it. `publish.sh` also puts it at `/api/downloads/mac/NOTICES.txt`, for the
  download page to link, and refuses a release that has none.
- **`notices.json`** is the same inventory for programs, with `review`: the
  entries a person should look at. A package that states no licence, a licence
  that asks for more than a notice, terms that are not open source at all
  (Mastra's `ee/` folders are found in the image, not assumed).
- **It reads the images Docker has.** So with `--only`, an image the release
  keeps must still be the build Docker has. A release records which build it
  exported, and `release.sh` stops when they differ.
- **It is an inventory, not legal advice.** The GPL software in it is Debian's,
  Alpine's and the kernel, unchanged, and the notices say where each project
  publishes its source.

### Publishing: the download people get

Three scripts take a build to the public, in this order:

```bash
# 1. The release: the kernel and the images, built from this checkout.
local/mac/release.sh --out local/.state/release --build

# 2. The app in a disk image, signed and notarized, with the release's address inside it.
local/mac/package.sh --sign "Developer ID Application: … (TEAMID)" --notary-profile agent-os

# 3. Both, into the file store.
scripts/with-secrets.sh local/mac/publish.sh --release local/.state/release \
  --installer local/.state/dist/Agent-OS-<version>.dmg --apply --check
```

- **When a release needs the newer app, say so: `--min-app`.** The images
  come by release and the tool comes with the app, so a Mac can run new
  images under an old tool. When a change has a half in each, make the
  release with `release.sh --min-app <version>`, the version of the first
  app that carries the tool's half. A Mac with an older app then installs
  nothing and offers the app's download.
  **The case that needs it now:** the web app's `/api/local/enter` refuses a
  request without the front door's secret only when the tool gives it one
  (`LOCAL_ENTER_SECRET`; with none set it signs in whoever asks, as before:
  `src/lib/local/enter-gate.ts`). Under an older tool the new web image is
  as open to an agent's command as the old one was. So the first release
  whose web image has that check must name the first app whose tool sets
  the secret, tells the Mac by its address (`FrontDoor.swift`) and sets the
  sign-in service's rules (`SignInRules.swift`), and publish that app with
  it (`publish.sh --installer`).
  Three things to know. `minApp` compares versions (`0.385.0`), not build
  numbers, and an app's version is `apps/mastra-runtime/package.json`'s when
  it was built: that app needs a higher version than every published app
  without the tool, so raise the version first if it has none. `release.sh`
  does not remember it: a release made without `--min-app` carries none,
  whatever the one before said, so pass it at every release from then on.
  And nothing checks it for you: no script knows which app a web image
  needs.
- **Where it is served.** `https://www.agent-os.sh/api/downloads/mac/…`
  (`src/app/api/downloads/mac`). The route is open to anyone and answers each
  request with a redirect to a short-lived address in the file store, so the
  gigabytes travel from the store and the web app only points the way. It
  names five kinds of file and nothing else: `release.json`, its signature
  `release.json.sig`, the licence list `NOTICES.txt`, `blobs/sha256/<hash>`,
  and `Agent-OS.dmg` / `Agent-OS-<version>.dmg`. The landing page's download button points at
  `Agent-OS.dmg`.
- **Where it is kept.** Under `mac-downloads/` in the cloud's file store,
  which stays private. No job that lists the store looks there.
  `publish.sh` checks every file against its name, sends only what the store
  lacks, signs the list, and sends the signature and then `release.json`
  last. It never deletes: the files of an older release stay, so a Mac
  half-way through one can finish. **Publishing a release is what updates
  every Mac**, so it refuses a build number that is not higher than the
  published one.
- **Signing.** `package.sh` without `--sign` makes an image for this Mac
  only. With a Developer ID certificate it signs the tool (with the right to
  run a VM), the app and the image, with the hardened runtime and Apple's
  timestamp, sends the image to Apple's notary and attaches the answer. Its
  header says what to set up once on the Mac that packages. **Only the
  unsigned path has been run** (2026-11-27): no certificate existed yet.
- A download that arrives through a redirect resumes like any other: tried
  with a cut-off download through a redirecting test server.

### Running for days

The app's addresses on this Mac (127.0.0.1:3110, :55331, :8190) are carried
into the VM one connection at a time (`PortForward` in `Network.swift`). Both
halves of a connection are closed when its exchange ends.

Until 2026-11-27 only a failed exchange was closed, and each ordinary one left
two sockets behind. A copy that had run for a day then stopped answering at
127.0.0.1 while its VM was healthy at its own address: the tool held 8,000
finished connections, the most a process may have open, and could open no
new one, so its timed jobs failed too (`clock: … -> 0` in `agentos-vm.log`).
It came back by itself when enough were released, or at once after a restart.

If the app stops answering again, count what the tool holds; a healthy one
holds a few dozen:

```bash
lsof -nP -a -p "$(pgrep -f 'agentos-vm up')" -iTCP | wc -l
```

### Looking inside

Each container's output goes to `$HOME_DIR/logs/<name>.log`. To run a command as
root in the agent computer of a running VM:

```bash
.build/release/agentos-vm exec --home "$HOME_DIR" -- sh -c 'ls -la /tmp'
```

`up` writes how to reach it into `$HOME_DIR/bridge.json` (readable by your user
only, like `secrets.json`) and removes it when it stops. Whoever can read the
folder can already read the database password, so this opens nothing new.

The Mac app also appends what the tool says to `logs/agentos-vm.log`, so a
failed start can be read after its alert is closed.

### Quit, then open again at once

Two things made that fail, both fixed (2026-11-15):
- The browser's connections to the stopped app linger in TIME_WAIT for up to a
  minute, and the port check counted them as another program on port 3110.
  The check now allows address reuse but still refuses a port something is
  listening on (it first tries to connect).
- A copy opened while the last one is still shutting its VM down would start a
  second VM on the same disks. The tool now holds a lock on the folder and the
  new one waits for it (up to 90 s).

### When the VM is cut off

Quit closes everything in order: the agent computer and the web app finish,
then the database closes its files. A VM that ends any other way (this tool
killed, the Mac forced off) is cut off in the middle of whatever it was
writing. Three things keep the disks whole through that (`Disks.swift`, all
since 2026-11-29):

- **Every disk has a journal**, the data disks and the disks the images are
  unpacked onto. Linux finishes or drops a half-written change at the next
  mount.
- **What is written goes through the journal too** (`data=journal`, with
  checksums). A file's record and its contents are saved in one step, so the
  disk comes back as it was at one moment, at most five seconds before the
  cut. Without it, records ran ahead of contents: files that were there and
  empty, a file whose newest lines were zero bytes.
- **The data disks are checked before each start** (`e2fsck -p`), by a
  container named `disks` that starts first and borrows the agent computer's
  programs. A disk closed properly takes a few thousandths of a second. What
  it found is in `logs/disks.log`, and the tool says so when it had to put
  something right.

Tried on an empty copy: cut off (`kill -9`) at eight different moments, from
0.4 s after the VM came up to 10 s after everything was running. Every next
start came all the way up, with no file-system error in `logs/boot.log`.
Before, the same copy cut off two seconds after its first start had 704
database files unreadable and never started again.

A disk made before that date has no journal. A data disk gets one at its next
start, after its check; a copy of the disk as it was (`data/<name>.ext4.before-journal`,
which takes no room until the two differ) is kept until a start has worked.
An image's disk is made again when its image is handed over again, and
`local/mac/dev.sh` hands over the ones that need it. A copy that was already
broken by a cut-off is put right as far as the check can: files the old disk
lost are not brought back.

What it costs: nothing measurable for many small files or for writes that
are synced; one 1 GB file is written at 0.9 GB a second where it was 1.5.

Not covered in full: a Mac that loses power. macOS is asked to save the disk
files (`fsync`), not to wait for the drive to confirm (`F_FULLFSYNC`). With
the drive confirming, a synced write took 15 ms where it takes 0.3 ms, which
is every save the database makes, so it is off.

### When the app is gone

Quit stops the VM. An app that is force-quit, crashes or is killed stops
nothing, and since the tool no longer ends at its next progress line (above),
the VM lived on with no window and no menu bar icon, holding the folder and
this Mac's addresses. The next launch waited 90 seconds for it, gave up, and
went on giving up until the Mac was restarted. Two measures (`LeftOver.swift`,
since 2026-11-30):

- **The VM never outlives its app.** The app starts the tool with
  `--stop-with <its own process id>`, and the tool stops, as if it had been
  asked to, when that process ends: at once before the VM has started, and a
  clean stop after. A tool started by hand gives no id and runs until it is
  stopped.
- **A start takes over from a tool nobody owns.** Whoever holds the folder
  writes its process id into `.lock`. A start that finds the folder held by
  this tool, running `up` on this folder, with its parent gone, asks it to
  stop, and ends it if it has not after a minute (what the app does to a VM
  that does not stop on Quit). This is for a tool from before the first
  measure, one started by hand and abandoned, or one that is stuck.

A tool whose parent is still there is left alone, as before: the start waits
90 seconds and says another Agent OS is still running. So is every step done
by hand (`update status` and the rest): only `up` takes over.

Tried on an empty copy, with a small process standing in for the app:

| What happened | Result |
|---|---|
| The app is killed while Agent OS runs | The tool stops by itself, exit 0, the database closed its files |
| The app is already gone when the tool starts | The tool ends at once, no VM started |
| The app is killed one second after the VM came up | The start finishes, then a clean stop; the next start comes all the way up |
| A tool nobody owns holds the folder, and `update status` is run by hand | It waits 90 s and gives up; the tool is untouched |
| The same, and the next `up` starts | It asks the tool to stop, the database closes its files, the new start is running 9 s later |
| A tool whose parent is still there holds the folder | The next `up` gives up after 90 s; the tool is untouched |
| A tool nobody owns that does not answer (`SIGSTOP`) | Ended after a minute; the disks are put right by their check and the new start comes all the way up |

### Size: processors and memory

The person picks how much of the Mac the VM may use, in Settings → Overview
(the Compute card, owner only). `Sizing.swift` has the rules and the steps;
the choice is saved in `size.json` and read at every start, because the
Virtualization framework fixes processors and memory when the VM boots. With
nothing saved, the VM gets 4 processors and 6 GB, what every Mac got before.
`--cpus` / `--memory-gb` fix the size for one run instead, and the card then
says it cannot be changed.

| Mac memory | Sizes offered (GB) |
| --- | --- |
| 8 GB | 6 |
| 16–18 GB | 6, 8 |
| 24 GB | 6, 8, 12 |
| 32–36 GB | up to 16 |
| 48 GB | up to 24 |
| 64 GB and more | up to 32 |

- **At most half the Mac's memory.** The VM keeps every page it has touched
  until it stops (Apple's Containerization package has no balloon device), and
  Linux fills free memory with its cache, so a VM near the Mac's own size
  slowly squeezes macOS. The standard size is offered even on an 8 GB Mac,
  where it breaks this rule: it is what that Mac always ran.
- **The extra memory goes to the agent computer.** Each container has its own
  memory limit; the agent computer's is the VM's size less 2 GB
  (`keptForTheRestGb`), the 4 GB it always had at the standard size. The agent
  computer sizes how many runs, commands and browsers it takes at once from
  that limit (`apps/mastra-runtime/src/runtime-limits.ts`), so a bigger VM
  needs nothing else. The other containers keep their limits.
- **A new size takes a restart.** `POST /size` on the bridge saves it, and
  `POST /size/restart` stops the VM cleanly and starts the tool again from its
  first line, as an update does. The tool says `RESTART {...}` first, and the
  app shows "Restarting Agent OS" in place of its window until the page is back.
  The web app refuses the restart while agents work, unless the person says
  "Restart anyway", like an update.
- **A size this Mac does not offer** (a folder moved from a bigger Mac, or a
  step a later version dropped) becomes the biggest offered size not bigger.
- **The web app can be newer than the tool.** A release replaces the web app,
  and only a new download of the Mac app replaces this tool, so the web app
  treats a bridge without `/size` as a Mac with no size to change and draws no
  card.

Measured on 2026-12-04 (fresh folder, idle, on a 24 GB Mac with 14
processors): the whole VM used about 1.4 GB at 6 GB and 1.5 GB at 8 GB, the
agent computer about 0.9 GB of it, so the other six containers sat near
0.5 GB, a quarter of what is kept for them. The restart from 6 GB to 8 GB took
12 seconds; after it the agent computer's limit was 6 GB with 6 processors, and
it took 24 background runs at once instead of 16, and 4 browsers instead of 2.

### Disk

After each start the store holds no image copies: every image is unpacked onto
its disk and its settings are saved next to it (`rootfs/<name>.config.json`).
The web app is a Next.js standalone build (`NEXT_OUTPUT_STANDALONE=1`, set only
by `build-web-image.sh`): 707 MB as an image, 541 MB unpacked, where the whole
project was 2.95 GB and 2.3 GB. Measured on 2026-11-15 the folder went from
15 GB to about 8.5 GB, most of it the agent computer (Chromium twice, LibreOffice,
fonts, its tools) and Supabase's database images.

### Kept between starts, unlike a container

The disk each image is unpacked onto is kept between starts (unpacking again
would take minutes), so what a container writes outside its data disk survives
a restart, where a cloud container would start clean. The agent computer's
`/tmp` is emptied before each start (`freshTmp`): the browser display's lock
file left there stopped the display at every later start, and with it every
agent's browser ("launched a headed browser without having a XServer running").

## How it is put together

- **The data stack's settings** come from the running Docker stack:
  `tools/derive-stack.py` reads what the Supabase CLI decided for each
  container and writes `Resources/stack.json`. Run it again when the CLI or
  its images change.
- **Secrets are made per machine**, once, in `<home>/secrets.json`. The Docker
  edition's data stack runs on the Supabase CLI's public development keys.
  Here the agent computer shares the VM's network with the database, so every
  key and password is this machine's own, and the gateway's routing file is
  written by hand without the CLI's demo keys (`Resources/kong.yml`).
- **Disks.** Each image is unpacked onto a disk file once (`rootfs/`), and
  again when the image changes. What must outlive a container is on its own
  disk file (`data/`). Sizes are ceilings: a file takes what is written to it.
- **Migrations.** There is no Supabase CLI in the VM, so the web app's image
  applies them as it starts (`local/vm/migrate.mjs`), recording them in the
  table the CLI uses. An install from before the baseline
  (`supabase/migrations/20261212110000_baseline.sql`) is first given the
  migrations it is missing from `supabase/migrations-before-baseline/`, which
  the image carries for that; the last of them records the baseline's number.
- **One web app build for every machine.** The public sign-in key differs per
  machine, so the build holds a stand-in and the container swaps the real key
  in when it starts (`local/vm/web-entrypoint.sh`).
- **The bridge.** Two things stay outside the VM: the agent computer's shell
  as the web app's own channel, and the Codex and Claude Code tools the person
  signed in to on the Mac. This process offers both to the web app over a
  socket file shared into the web app's container only, with a secret made at
  each start (`Bridge.swift`, `src/lib/local/host-bridge.ts`). The agent
  computer has neither the file nor the secret. It starts only an allowed list
  of commands on the Mac.
- **Timed jobs** run from this process (`Clock.swift`), on the same schedule
  as `local/clock.sh`.
- **An agent's server on the Mac's localhost.** A program an agent starts on
  a port listens inside the VM, usually on the loopback address, where
  nothing on the Mac reaches it. The agent computer lists those programs and
  answers an HTTP `CONNECT` on its own port with a raw connection to one
  (`apps/mastra-runtime/src/preview-ports.ts`). `Preview.swift` asks for the
  list every two seconds and, for each port, listens on the same port of this
  Mac (127.0.0.1 only; the next free one, up to twenty above, when it is
  taken), and `PortForward` starts each connection by asking for that program
  (`PortForward.Tunnel`). The bytes are carried as they are, so the page keeps
  its own address, cookies and hot-reload socket. The web app reads the list
  and the Mac ports through the bridge (`GET /preview/ports`). With
  `--no-ports` none of this runs.
- **The browser's address for the agent computer.** The web app reaches the
  agent computer at the VM's own `127.0.0.1:8080`; a browser reaches its three
  sockets (voice, the live browser view, the terminal) through the front
  door, at `/_agent-computer/<socket>` on the page's own address (above).
  Before the front door it was `127.0.0.1:8190`, told to the web app as
  `LOCAL_RUNTIME_BROWSER_URL`, which the tool still sets for older web images.
- **Stopping.** On Ctrl-C or TERM the agent computer and the web app are asked
  to finish, then Postgres does its own fast shutdown, then the VM stops.
  Stopping the VM alone cut the database off and it had to recover at the
  next start.
- **The Mac app** (`../AgentOS.swift`) starts this tool with its folder at
  `~/Library/Application Support/Agent OS` (`AGENT_OS_HOME` overrides it),
  shows what the tool says while starting, opens the window when it says the
  app is running, and sends TERM on Quit.

## Not there yet

- **Making a release still needs Docker** on the machine that makes it.
  Supabase's public registry refused an anonymous download during testing
  (rate limit), which is one reason a release carries those images itself.
  Releases are published (above): on 2026-12-13 the public address gave
  release 0.386.0, in a disk image signed with a Developer ID and notarized.
- **The Mac app updates itself with Sparkle, and that has been tried only
  between test builds.** A release replaces the images; the app around them
  (the window, this tool) replaces itself from `appcast.xml` beside the
  release list ("The app itself" in
  [`docs/plans/mac-updates.md`](../../../docs/plans/mac-updates.md)). An older
  signed test app took a newer one from a feed on this Mac (2026-12-06); no
  published app has updated yet. The VM's own start-up disk is still made
  once and not made again when the app changes.
- **The Mac app's own part of an update has not been run.** Its window showing
  "Updating Agent OS" and loading the page again is compiled and not tried:
  the app needs this Mac's ports, which the app in use held.
- **One network for every container.** The agent computer, and every command
  an agent runs there, can reach the database's port, the web app's and the
  front door's at 127.0.0.1. Until 2026-12 the database trusted any
  connection from 127.0.0.1 (the image's own `pg_hba.conf`), so an agent's
  command could sign in as its superuser with no password. It now asks every
  role for its password over the network, loopback included: the rules are
  written at each start, outside the data folder, so a database made earlier
  gets them too (`DatabaseRules.swift`). The agent computer is not given
  that password. Scheduled database jobs (pg_cron) run in the database's own
  background workers (`cron.use_background_workers`), so a job signs in
  nowhere: jobs made earlier and jobs owned by any role go on running, five
  at a time, and the rest wait their turn.
  The sign-in service asks for no key either, and its settings are the
  Supabase CLI's for a developer's machine: it mailed a code for the owner to
  127.0.0.1:1025, where nothing listens, so a command could listen there,
  read the code and sign in as the owner; anyone could also sign up. Now it
  names no mail server, sending mail asks a database function that does not
  exist and fails (then no code is kept either; with mail only thrown away a
  code was still kept, and a command guessed it in 19 minutes, since wrong
  guesses are not counted), sign-ups are off, and the owner's one-time token
  is ten digits (`SignInRules.swift`). The owner's own sign-in asks the
  admin API only and is untouched. What is left of this
  kind: the web app's port (3111) is the web app's only while the web app
  runs, and a command with root-like network rights in the VM (which the
  agent computer's commands do not have) could claim to be any address.
  The cloud keeps these on separate machines; two VMs would do the same
  here, and a socket file shared with the gateway alone would let the Mac
  prove itself without an address.
- **Memory.** The VM does not hand memory back to the Mac until it stops, at
  any size (see "Size" above). Not measured yet: the other containers' use
  under load, on a copy with months of data.
- **Checked in the VM (2026-11-15):** a Drive upload from the browser, a
  Project and a Page written to the agent computer, a group and a message in
  it, the timed jobs the clock fires, and browser use by an agent.
  **Not tried:** a scheduled task running an agent, chat apps.
- **Moving from the Docker edition** to this one keeps no data: they are
  separate databases with separate secrets.
