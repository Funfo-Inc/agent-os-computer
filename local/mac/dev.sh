#!/usr/bin/env bash
# One command for working on the real Mac app: build the web app's image, load
# it into a development folder, build the app, and open it on that folder.
#
#   local/mac/dev.sh               build the web image and the app, open the app
#   local/mac/dev.sh --web-only    the same without the Swift build
#   local/mac/dev.sh --computer    also rebuild the agent computer's image
#                                  (several minutes, about 12 GB free while it
#                                  loads): after a change under
#                                  apps/mastra-runtime, or when a screen says
#                                  the agent computer needs an update
#   local/mac/dev.sh --fresh       empty the data first: shows first launch again
#   local/mac/dev.sh --no-build    open what is already built (fast with --fresh)
#   local/mac/dev.sh --copy-from <folder>
#                                  first run: take the kernel and the unpacked
#                                  images from another filled folder
#   local/mac/dev.sh --new-user    open a second, empty copy the way a person
#                                  with no Codex and no Claude Code sees it
#   local/mac/dev.sh --new-user --signed-out
#                                  the same, with both installed and signed out
#   local/mac/dev.sh --new-user --with-tools
#                                  the same, with this Mac's own Codex and
#                                  Claude Code as they are (signed in or not)
#   local/mac/dev.sh --stop        quit the development app
#
# The development folder is ~/Library/Application Support/Agent OS Dev
# (AGENT_OS_DEV_HOME moves it). There is one on this Mac, shared by every
# checkout and worktree: a new worktree builds only its web app, and the disk
# holds one copy, not one of 8 to 16 GB per worktree. It is never the real
# app's folder, ~/Library/Application Support/Agent OS, and the app it opens is
# a copy named "Agent OS Dev" with its own identifier, so its cookies and
# window are not the real app's either.
#
# Because the folder is shared, what it runs is the last thing any checkout
# built into it. Every run says which (built-from.txt in the folder), and a run
# that builds nothing (--no-build, --new-user) opens that, whichever checkout
# it came from. Its data is shared too: --fresh empties it.
#
# The agent computer's image is built once and then kept: an ordinary run only
# rebuilds the web app, so the agent computer stays at the version it was built
# from until --computer rebuilds it. Its data (agents, chats, files) is on a
# disk of its own and stays.
#
# --new-user opens another copy, "Agent OS New User", on a folder of its own
# (~/Library/Application Support/Agent OS New User; AGENT_OS_NEW_USER_HOME
# moves it), so the development copy's data is never touched. It builds nothing: it runs the web
# app and the agent computer the development folder has, taken as copies that
# use no disk space, and needs no Docker. The app is told that Codex and Claude Code
# are not on this Mac (AGENT_OS_HIDE_TOOLS=codex,claude), or with --signed-out
# both are pointed at empty settings folders in that folder. With --with-tools
# nothing is hidden: the empty copy finds this Mac's own tools and their real
# sign-ins, which is first launch for a person who already uses Codex, and
# the only one of the three where an agent can answer. Add --fresh to see
# first launch again. The two copies use the same addresses, so opening one
# quits the other; its data is kept.
#
# Needs macOS 26 or later on an Apple chip, full Xcode, Docker (to build and
# export images), Node 22 and this checkout's packages (pnpm install).
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
REAL_HOME="$HOME/Library/Application Support/Agent OS"
WEB_IMAGE="agent-os-web:local"
COMPUTER_IMAGE="agent-os-runtime:local"
PORTS=(3110 55331 8190)
# The kernel, and how to download it.
# shellcheck source=local/mac/kernel.sh
. "$HERE/kernel.sh"

FRESH=0 WEB_ONLY=0 NO_BUILD=0 STOP_ONLY=0 COPY_FROM="" NEW_USER=0 SIGNED_OUT=0 WITH_TOOLS=0 COMPUTER=0
while [ $# -gt 0 ]; do
  case "$1" in
    --fresh) FRESH=1 ;;
    --web-only) WEB_ONLY=1 ;;
    --computer) COMPUTER=1 ;;
    --no-build) NO_BUILD=1 ;;
    --stop) STOP_ONLY=1 ;;
    --new-user) NEW_USER=1 ;;
    --signed-out) SIGNED_OUT=1 ;;
    --with-tools) WITH_TOOLS=1 ;;
    --copy-from)
      [ $# -ge 2 ] || { echo "--copy-from needs a folder" >&2; exit 2; }
      COPY_FROM="$2"; shift ;;
    -h | --help) awk 'NR > 1 { if (!/^#/) exit; sub(/^# ?/, ""); print }' "${BASH_SOURCE[0]}"; exit 0 ;;
    *) echo "dev.sh: unknown option $1 (see --help)" >&2; exit 2 ;;
  esac
  shift
done

say() { printf '\n== %s\n' "$*"; }
die() { printf '\ndev.sh: %s\n' "$*" >&2; exit 1; }

[ "$SIGNED_OUT" = 0 ] || [ "$NEW_USER" = 1 ] || die "--signed-out goes with --new-user"
[ "$WITH_TOOLS" = 0 ] || [ "$NEW_USER" = 1 ] || die "--with-tools goes with --new-user"
[ "$WITH_TOOLS" = 0 ] || [ "$SIGNED_OUT" = 0 ] || die "--with-tools and --signed-out are two different copies: pick one"
[ "$COMPUTER" = 0 ] || [ "$NO_BUILD" = 0 ] || die "--computer builds an image, and --no-build builds nothing: pick one"
[ "$COMPUTER" = 0 ] || [ "$NEW_USER" = 0 ] || die "--computer rebuilds the development copy's agent computer. Run it without --new-user; the new-user copy takes it from there."

resolve() { /usr/bin/python3 -c 'import os, sys; print(os.path.realpath(sys.argv[1]))' "$1"; }

# The two development copies. Each has its own folder, name and identifier, so
# macOS keeps their windows and web data (cookies, saved drafts) apart. Each
# folder is named after its app and sits beside the real app's, outside every
# checkout: the app opens on the folder of its own name when nothing tells it
# another (DataFolder in Places.swift), so a copy opened from Finder or
# Spotlight lands on the same folder as one this script opens.
WORK_NAME="Agent OS Dev"
NEW_USER_NAME="Agent OS New User"
SUPPORT="$HOME/Library/Application Support"
WORK_HOME="$(resolve "${AGENT_OS_DEV_HOME:-$SUPPORT/$WORK_NAME}")"
NEW_USER_HOME="$(resolve "${AGENT_OS_NEW_USER_HOME:-$SUPPORT/$NEW_USER_NAME}")"
# Where each checkout kept them until 2026-12-08 (see "A folder from before").
OLD_WORK_HOME="$ROOT/local/.state/mac-dev"
OLD_NEW_USER_HOME="$ROOT/local/.state/mac-new-user"

# The real app's data is not this script's to touch, whatever the settings say.
# Checked before anything is made, with links followed.
for folder in "$WORK_HOME" "$NEW_USER_HOME"; do
  case "$folder/" in
    "$(resolve "$REAL_HOME")"/*) die "a development folder is the real app's folder ($REAL_HOME). Choose another with AGENT_OS_DEV_HOME or AGENT_OS_NEW_USER_HOME." ;;
  esac
done
[ "$WORK_HOME" != "$NEW_USER_HOME" ] || die "the development folder and the new-user folder are the same ($WORK_HOME). Each copy needs its own."

# The copy this run opens, and the other one.
if [ "$NEW_USER" = 1 ]; then
  DEV_HOME="$NEW_USER_HOME" APP_NAME="$NEW_USER_NAME" BUNDLE_ID="sh.agent-os.local.new-user"
  OTHER_HOME="$WORK_HOME" OTHER_NAME="$WORK_NAME"
  OLD_HOME="$OLD_NEW_USER_HOME" HOME_SETTING="AGENT_OS_NEW_USER_HOME"
else
  DEV_HOME="$WORK_HOME" APP_NAME="$WORK_NAME" BUNDLE_ID="sh.agent-os.local.dev"
  OTHER_HOME="$NEW_USER_HOME" OTHER_NAME="$NEW_USER_NAME"
  OLD_HOME="$OLD_WORK_HOME" HOME_SETTING="AGENT_OS_DEV_HOME"
fi
# The app is this checkout's build: its Swift code is the branch's own.
APP="$HERE/build/$APP_NAME.app"

# --- The copies that are running. ---------------------------------------------
#
# A copy is known by its app's name, whichever checkout built it: the folder
# is shared, so the copy that is running is often another worktree's build,
# and one from before 2026-12-08 runs on a folder inside its checkout. Looking
# for this checkout's app alone found nothing there, and left that copy
# holding the folder and the ports. "Agent OS Dev.app" and "Agent OS New
# User.app" are only ever this script's; the real app is "Agent OS.app", which
# none of these patterns match.

# The VM tool running on a folder, if any: prints its process id. The folder
# is followed by the end of the command line or by an option (the app adds
# --app-version, and --updates when it has an address), never by more of a
# name: "Agent OS Dev" must not match "Agent OS Dev 2".
vm_pid_for() {
  pgrep -f "agentos-vm up --home $1( --|\$)" 2>/dev/null | head -1 || true
}

# Every VM of a development copy: the tool on its folder, and the tool inside
# an app of its name, whichever folder that was opened on.
vm_pids_of() { # <folder> <name>
  {
    pgrep -f "agentos-vm up --home $1( --|\$)" || true
    pgrep -f "/$2\\.app/Contents/MacOS/agentos-vm up " || true
  } 2>/dev/null | sort -u
}

# Every window of that name.
app_pids_of() { pgrep -f "/$1\\.app/Contents/MacOS/AgentOS( |\$)" 2>/dev/null || true; }

# Stop a development copy and wait for it: only ever one of the two named
# copies. The VM tool is asked first (TERM), so the database closes its
# files; the window goes once the VM is down.
stop_copy() { # <folder> <name>
  local home="$1" name="$2" vms pid waited=0
  vms="$(vm_pids_of "$home" "$name")"
  [ -n "$vms$(app_pids_of "$name")" ] || return 0
  say "Stopping $name (its data is kept)"
  for pid in $vms; do kill -TERM "$pid" 2>/dev/null || true; done
  while [ -n "$(vm_pids_of "$home" "$name")" ]; do
    sleep 0.5
    waited=$((waited + 1))
    [ "$waited" -lt 180 ] || die "the VM did not stop within 90 s (process $(echo $vms)). Quit $name from its menu bar icon, then run this again."
  done
  for pid in $(app_pids_of "$name"); do kill -TERM "$pid" 2>/dev/null || true; done
  while [ -n "$(app_pids_of "$name")" ]; do sleep 0.2; done
}
stop_dev() { stop_copy "$DEV_HOME" "$APP_NAME"; }
# The other copy holds the same addresses, so only one of the two runs.
stop_other() { stop_copy "$OTHER_HOME" "$OTHER_NAME"; }

if [ "$STOP_ONLY" = 1 ]; then
  stop_dev
  stop_other
  echo "Stopped. The data is kept."
  exit 0
fi

# --- What the folder runs. ---------------------------------------------------
#
# The folder is shared, so the web app and the agent computer in it are the
# last ones any checkout built into it. Each build leaves a line saying which
# (built-from.txt), and every run ends by saying what it opened.
BUILT_FROM="built-from.txt"

this_checkout() {
  local branch commit dirty=""
  commit="$(git -C "$ROOT" rev-parse --short HEAD 2>/dev/null || echo "no commit")"
  branch="$(git -C "$ROOT" symbolic-ref --quiet --short HEAD 2>/dev/null || echo "no branch")"
  [ -z "$(git -C "$ROOT" status --porcelain --untracked-files=no 2>/dev/null)" ] || dirty=", with changes not committed"
  echo "$branch at $commit$dirty, built $(date '+%Y-%m-%d %H:%M') from $ROOT"
}

note_build() { # <folder> <web|computer> [what to say; this checkout when left out]
  local file="$1/$BUILT_FROM" rest=""
  [ ! -f "$file" ] || rest="$(grep -v "^$2: " "$file" || true)"
  { [ -z "$rest" ] || printf '%s\n' "$rest"; echo "$2: ${3:-$(this_checkout)}"; } >"$file.tmp"
  mv "$file.tmp" "$file"
}

built_from() { # <folder> <web|computer>
  sed -n "s/^$2: //p" "$1/$BUILT_FROM" 2>/dev/null | head -1
}

# --- A folder from before the copies were shared. ----------------------------
#
# Until 2026-12-08 each checkout kept the two folders inside itself
# (local/.state/mac-dev and mac-new-user), so every worktree that ran this
# grew its own 8 to 16 GB. Such a folder is not moved and never deleted: its
# kernel and images fill the shared folder the first time (copies that use no
# disk space), its data stays where it is, and each run says it is still there.
OLD_NOTE=""
if [ -z "${!HOME_SETTING:-}" ] && [ -d "$OLD_HOME" ]; then
  OLD_NOTE="$(printf '%s\n%s\n%s' \
    "  old:   this checkout still has its own $APP_NAME folder, from before the folder was shared ($(du -sh "$OLD_HOME" 2>/dev/null | cut -f1 | tr -d ' ')):" \
    "           $OLD_HOME" \
    "         Nothing uses it now. $HOME_SETTING=<that folder> opens its data; delete it when you are done with it.")"
  if [ -z "$COPY_FROM" ] && [ "$NEW_USER" = 0 ] && [ -f "$OLD_HOME/vmlinux" ] && [ ! -f "$DEV_HOME/vmlinux" ]; then
    # A running VM is writing to its disks, so it stops before they are copied.
    # A folder that still looks open (it was cut off) is left alone.
    stop_copy "$OLD_HOME" "$APP_NAME"
    [ -e "$OLD_HOME/bridge.json" ] || COPY_FROM="$OLD_HOME"
  fi
fi
mkdir -p "$DEV_HOME"

# --- First run: the kernel and the six images the web image is not. ----------
#
# The VM unpacks each image onto a disk once (rootfs/<name>.ext4, .image and
# .config.json) and after that needs neither Docker nor the image. A folder
# can get them three ways: copied from another filled folder (--copy-from, no
# extra disk space on APFS), exported from Docker, or, for the kernel,
# downloaded.

# name=image for every container but the web app, from the same files the VM
# tool reads.
other_images() {
  /usr/bin/python3 - "$HERE/vm/Sources/agentos-vm/Resources/stack.json" <<'PY'
import json, sys
for c in json.load(open(sys.argv[1]))["containers"]:
    print(f'{c["name"]}={c["image"]}')
PY
  local kong
  kong="$(grep -o 'public\.ecr\.aws/supabase/kong:[^"]*' "$HERE/vm/Sources/agentos-vm/Stack.swift" | head -1)"
  [ -n "$kong" ] || die "could not find the gateway's image in local/mac/vm/Sources/agentos-vm/Stack.swift"
  echo "gateway=$kong"
  echo "computer=$COMPUTER_IMAGE"
}

unpacked() { # <folder> <name>
  [ -f "$1/rootfs/$2.ext4" ] && [ -f "$1/rootfs/$2.image" ] && [ -f "$1/rootfs/$2.config.json" ]
}
exported() { [ -f "$1/oci/$2/index.json" ]; }

# Whether the file system in a disk file has a journal: bit 2 of the byte at
# 1116 (the VM tool reads the same one, in Disks.swift). The VM makes every
# disk with one since 2026-11-29; a disk without can be left half-written
# when the VM is cut off.
has_journal() { # <disk file>
  local byte
  byte="$(xxd -s 1116 -l 1 -p "$1" 2>/dev/null)" || return 1
  [ -n "$byte" ] && [ $((0x$byte & 4)) -ne 0 ]
}

# The kernel and the six images are all there.
filled() { # <folder>
  local name
  [ -f "$1/vmlinux" ] || return 1
  while IFS='=' read -r name _; do
    unpacked "$1" "$name" || exported "$1" "$name" || return 1
  done < <(other_images)
}

# An image another folder has now: a new export it has not loaded yet, or
# else its unpacked disk, when ours is missing or is another build. For the
# two images this checkout builds: the web app's and the agent computer's.
take_image() { # <folder> <name> <what to call it>
  local from="$1" name="$2" label="$3" file
  mkdir -p "$DEV_HOME/oci" "$DEV_HOME/rootfs"
  if exported "$from" "$name"; then
    say "Taking the $label image from $from (built, not opened there yet)"
    rm -rf "$DEV_HOME/oci/$name"
    cp -cR "$from/oci/$name" "$DEV_HOME/oci/$name"
  elif unpacked "$from" "$name" &&
    { ! unpacked "$DEV_HOME" "$name" || ! cmp -s "$from/rootfs/$name.image" "$DEV_HOME/rootfs/$name.image" ||
      { has_journal "$from/rootfs/$name.ext4" && ! has_journal "$DEV_HOME/rootfs/$name.ext4"; }; }; then
    say "Taking the $label image from $from"
    rm -rf "$DEV_HOME/oci/$name"
    for file in ext4 image config.json; do
      # -c: an APFS clone, which needs the name to be free.
      rm -f "$DEV_HOME/rootfs/$name.$file"
      cp -c "$from/rootfs/$name.$file" "$DEV_HOME/rootfs/$name.$file"
    done
  fi
}

docker_ready() { command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1; }

# An image's disk made before disks had journals is made again: the image is
# exported once more, and the VM unpacks it onto a disk with a journal. Only
# when Docker is there to export from; without it the disk is used as it is.
# The second copy takes its web app and agent computer from the first, never
# from Docker (take_image).
renew_plain_disks() {
  local name image ready=""
  while IFS='=' read -r name image; do
    unpacked "$DEV_HOME" "$name" && ! exported "$DEV_HOME" "$name" || continue
    ! has_journal "$DEV_HOME/rootfs/$name.ext4" || continue
    [ "$NEW_USER" = 0 ] || { [ "$name" != web ] && [ "$name" != computer ]; } || continue
    [ -n "$ready" ] || { docker_ready && ready=yes || ready=no; }
    [ "$ready" = yes ] && docker image inspect "$image" >/dev/null 2>&1 || continue
    say "Exporting the $name image again: its disk was made before disks had journals"
    export_image "$name" "$image"
  done < <(other_images; echo "web=$WEB_IMAGE")
}

# Export an image from Docker into oci/<name>, where the VM loads it at its
# next start and then removes it. Written beside and moved into place, so a
# half-written export is never loaded.
export_image() { # <name> <image>
  local name="$1" image="$2" tmp="$DEV_HOME/oci/.$1.tmp"
  rm -rf "$tmp"
  mkdir -p "$tmp"
  docker save "$image" | tar -x -C "$tmp"
  [ -f "$tmp/index.json" ] || die "Docker's export of $image has no index.json. Turn on \"Use containerd for pulling and storing images\" in Docker's settings."
  rm -rf "$DEV_HOME/oci/$name"
  mv "$tmp" "$DEV_HOME/oci/$name"
}

fill_from_folder() {
  local from="$1" name file
  [ -d "$from" ] || die "--copy-from: no folder at $from"
  from="$(resolve "$from")"
  [ "$from" != "$DEV_HOME" ] || die "--copy-from: that is the development folder itself"
  # A running VM is writing to these disks; a copy taken now could be broken.
  [ -z "$(vm_pid_for "$from")" ] && [ ! -e "$from/bridge.json" ] ||
    die "--copy-from: Agent OS is running from $from, so its disks are in use. Quit it first (its data is kept), then run this again."
  say "Copying what is missing from $from (it is only read)"
  mkdir -p "$DEV_HOME/rootfs" "$DEV_HOME/store"
  if [ ! -f "$DEV_HOME/vmlinux" ] && [ -f "$from/vmlinux" ]; then
    cp -c "$from/vmlinux" "$DEV_HOME/vmlinux" && echo "  kernel"
  fi
  # The VM's own start-up disk: downloaded at the first start when missing.
  if [ ! -f "$DEV_HOME/store/initfs.ext4" ] && [ -f "$from/store/initfs.ext4" ]; then
    cp -c "$from/store/initfs.ext4" "$DEV_HOME/store/initfs.ext4" && echo "  start-up disk"
  fi
  while IFS='=' read -r name _; do
    if ! unpacked "$DEV_HOME" "$name" && ! exported "$DEV_HOME" "$name" && unpacked "$from" "$name"; then
      # -c: an APFS clone, which takes no space until one side changes.
      for file in ext4 image config.json; do cp -c "$from/rootfs/$name.$file" "$DEV_HOME/rootfs/$name.$file"; done
      echo "  $name image (unpacked)"
      [ "$name" != computer ] || note_build "$DEV_HOME" computer "$(built_from "$from" computer | grep . || echo "copied from $from, which does not say what built it")"
    fi
  done < <(other_images)
}

fetch_kernel() {
  say "Downloading a Linux kernel (290 MB, once)"
  fetch_kernel_into "$DEV_HOME/vmlinux" "$ROOT/local/.state/kernel" || die "the kernel could not be downloaded"
}

fill() {
  local name image missing=() notes=() need_docker=0
  mkdir -p "$DEV_HOME/oci"
  [ -z "$COPY_FROM" ] || fill_from_folder "$COPY_FROM"
  [ -f "$DEV_HOME/vmlinux" ] || fetch_kernel

  while IFS='=' read -r name image; do
    if unpacked "$DEV_HOME" "$name" || exported "$DEV_HOME" "$name"; then continue; fi
    missing+=("$name=$image")
  done < <(other_images)
  [ ${#missing[@]} -gt 0 ] || return 0

  docker_ready || die "$(printf '%s\n' \
    "the development folder has no ${missing[*]%%=*} image yet, and Docker is not running to export them." \
    "Start Docker and run this again, or take them from a filled folder:" \
    "  local/mac/dev.sh --copy-from <folder>")"

  # What Docker does not have: Supabase's images are pulled, ours is built.
  for pair in "${missing[@]}"; do
    name="${pair%%=*}" image="${pair#*=}"
    if docker image inspect "$image" >/dev/null 2>&1; then continue; fi
    if [ "$name" = computer ]; then
      notes+=("  the agent computer's image is not built. Build it (a few minutes), then run this again:" \
        "    docker build -t $COMPUTER_IMAGE apps/mastra-runtime")
    else
      say "Pulling $image"
      docker pull "$image" || notes+=("  $image could not be pulled (Supabase's registry limits anonymous downloads; try again later):" \
        "    docker pull $image")
    fi
  done
  if [ ${#notes[@]} -gt 0 ]; then
    printf '\ndev.sh: the development folder cannot be filled yet.\n' >&2
    printf '%s\n' "${notes[@]}" >&2
    exit 1
  fi

  # The exports and the unpacked disks are both on disk until the first start
  # has finished. The agent computer's is most of it.
  local free_gb need_gb=4
  for pair in "${missing[@]}"; do [ "${pair%%=*}" != computer ] || need_gb=16; done
  free_gb="$(df -g "$DEV_HOME" | awk 'NR==2 {print $4}')"
  [ "$free_gb" -ge "$need_gb" ] || die "$(printf '%s\n' \
    "exporting ${missing[*]%%=*} from Docker needs about $need_gb GB free for the first start, and this disk has $free_gb GB." \
    "Free some space, or take the unpacked images from a filled folder, which takes none:" \
    "  local/mac/dev.sh --copy-from <folder>")"

  for pair in "${missing[@]}"; do
    name="${pair%%=*}" image="${pair#*=}"
    say "Exporting the $name image from Docker ($image)"
    export_image "$name" "$image"
    [ "$name" != computer ] || note_build "$DEV_HOME" computer "Docker's $image as it was on $(date '+%Y-%m-%d %H:%M') (--computer builds this checkout's)"
  done
}

# --- Run. --------------------------------------------------------------------

[ -d "${DEVELOPER_DIR:-/Applications/Xcode.app/Contents/Developer}" ] ||
  die "full Xcode is needed (not only the Command Line Tools). Install it, or point DEVELOPER_DIR at it."

if [ "$NEW_USER" = 1 ]; then
  # The new-user copy runs the build the development folder has. Its disks
  # are copied, so nothing may be writing to them: both copies stop first.
  unpacked "$WORK_HOME" web || exported "$WORK_HOME" web ||
    die "--new-user runs the build the development folder has, and $WORK_HOME has none yet. Run local/mac/dev.sh once first."
  stop_other
  stop_dev
  filled "$DEV_HOME" || COPY_FROM="${COPY_FROM:-$WORK_HOME}"
fi

fill

if [ "$NEW_USER" = 1 ]; then
  take_image "$WORK_HOME" web "web"
  # A fresh agent computer image starts with the copy's own data: the agents,
  # chats and files are on the data disks, which are not touched.
  take_image "$WORK_HOME" computer "agent computer"
  rm -f "$DEV_HOME/$BUILT_FROM"
  [ ! -f "$WORK_HOME/$BUILT_FROM" ] || cp "$WORK_HOME/$BUILT_FROM" "$DEV_HOME/$BUILT_FROM"
elif [ "$NO_BUILD" = 0 ]; then
  docker_ready || die "Docker is not running. It is needed to package the web app as an image (--no-build opens what is already built)."
  say "Building the web app and its image (a few minutes)"
  "$ROOT/local/vm/build-web-image.sh" "$WEB_IMAGE"
  if [ "$COMPUTER" = 1 ]; then
    say "Building the agent computer's image (several minutes)"
    docker build -t "$COMPUTER_IMAGE" "$ROOT/apps/mastra-runtime"
  fi
elif ! unpacked "$DEV_HOME" web && ! exported "$DEV_HOME" web; then
  die "--no-build: the development folder has no web image yet. Run once without --no-build."
fi

# From here the folder and the app are changed, so the running copy goes first.
stop_dev
stop_other

if [ "$NEW_USER" = 0 ] && [ "$NO_BUILD" = 0 ]; then
  say "Exporting the web image into the development folder"
  export_image web "$WEB_IMAGE"
  note_build "$DEV_HOME" web
  if [ "$COMPUTER" = 1 ]; then
    # The export and the disk the VM unpacks it into are both there until the
    # next start has finished; the old disk goes only then.
    free_gb="$(df -g "$DEV_HOME" | awk 'NR==2 {print $4}')"
    [ "$free_gb" -ge 12 ] || die "$(printf '%s\n' \
      "the agent computer's image is built, but loading it needs about 12 GB free and this disk has $free_gb GB." \
      "Free some space, then run this again: Docker keeps what is built, so the build is quick the second time.")"
    say "Exporting the agent computer's image into the development folder"
    export_image computer "$COMPUTER_IMAGE"
    note_build "$DEV_HOME" computer
  fi
fi
renew_plain_disks

if [ ! -x "$APP/Contents/MacOS/AgentOS" ] || { [ "$NO_BUILD" = 0 ] && [ "$WEB_ONLY" = 0 ]; }; then
  say "Building $APP_NAME"
  AGENT_OS_APP_NAME="$APP_NAME" AGENT_OS_BUNDLE_ID="$BUNDLE_ID" "$HERE/build.sh"
fi

if [ "$FRESH" = 1 ]; then
  say "Emptying the development folder's data (the kernel and the unpacked images stay)"
  # The data disks (database, files, the agent computer's home), this
  # folder's secrets, which a first launch makes, and the logs.
  rm -f "$DEV_HOME"/data/*.ext4 "$DEV_HOME/secrets.json" "$DEV_HOME/bridge.json"
  rm -rf "$DEV_HOME/logs" "$DEV_HOME/tools"
  # What the development app's window remembers: cookies, saved drafts.
  rm -rf "$HOME/Library/WebKit/$BUNDLE_ID" "$HOME/Library/Caches/$BUNDLE_ID" \
    "$HOME/Library/HTTPStorages/$BUNDLE_ID" "$HOME/Library/HTTPStorages/$BUNDLE_ID.binarycookies"
fi

# The app's addresses are fixed, so one Mac VM runs at a time. Whatever holds
# them is not this script's to stop.
busy=""
for port in "${PORTS[@]}"; do
  # lsof fails when it finds nothing, which is the good case.
  holder="$(lsof -nP -iTCP:"$port" -sTCP:LISTEN -Fp 2>/dev/null | sed -n 's/^p//p' | head -1 || true)"
  [ -n "$holder" ] || continue
  busy="$busy  port $port: $(ps -o command= -p "$holder" 2>/dev/null || echo "process $holder")"$'\n'
done
if [ -n "$busy" ]; then
  die "$(printf '%s\n%s%s\n%s' \
    "everything is built, but the app cannot start: its ports are in use." "$busy" \
    "If that is another copy of Agent OS, quit it from its menu bar icon (its data is kept)." \
    "Then open the development app with: local/mac/dev.sh --no-build$([ "$FRESH" = 1 ] && echo ' (the data is already emptied)')")"
fi

# What the new-user copy is told about Codex and Claude Code. The app passes
# its environment on to the tool that runs the VM, which is what looks for them.
TOOLS_NOTE=""
if [ "$NEW_USER" = 1 ]; then
  if [ "$SIGNED_OUT" = 1 ]; then
    # Each tool keeps its sign-in in its settings folder, so an empty folder
    # is a tool nobody has signed in to. The real folders are not read.
    mkdir -p "$DEV_HOME/tools/codex" "$DEV_HOME/tools/claude"
    export CODEX_HOME="$DEV_HOME/tools/codex" CLAUDE_CONFIG_DIR="$DEV_HOME/tools/claude"
    unset AGENT_OS_HIDE_TOOLS
    TOOLS_NOTE="Codex and Claude Code are installed and start signed out (their settings: $DEV_HOME/tools)"
  elif [ "$WITH_TOOLS" = 1 ]; then
    # Nothing hidden and nothing redirected: the copy is empty, the tools are real.
    unset AGENT_OS_HIDE_TOOLS
    TOOLS_NOTE="this Mac's own Codex and Claude Code, with their real sign-ins"
  else
    export AGENT_OS_HIDE_TOOLS="codex,claude"
    TOOLS_NOTE="Codex and Claude Code are shown as not installed"
  fi
fi

say "Opening $APP_NAME on $DEV_HOME"
mkdir -p "$DEV_HOME/logs"
LOG="$DEV_HOME/logs/agentos-vm.log"
touch "$LOG"
seen="$(wc -l <"$LOG" | tr -d ' ')"
# Started as this shell's own program, not through `open`: macOS asks a newly
# named app for permission to reach the local network, which is where the VM
# is, and until someone answers, the app cannot reach its own VM ("sign-in did
# not come up"). This way it uses the permission the terminal already has.
# It is started detached, the way a daemon is: the launcher returns at once and
# the app, two forks down in a session of its own, belongs to nobody. A coding
# agent's session stops what it started when it ends, and on 2026-11-24 that
# stopped the app twice, the second time in a session of its own. How it was
# found is not known. It had stayed this script's child while the script
# waited for the VM below, so now it is never this script's child for longer
# than the launcher takes to exit.
# (`exec { program } list`: with a plain one-item list Perl would split the
# path at its spaces.)
AGENT_OS_HOME="$DEV_HOME" nohup /usr/bin/perl -MPOSIX -e '
  defined(my $first = fork()) or die "cannot fork: $!\n";
  exit 0 if $first;                 # the launcher: done
  POSIX::setsid();                  # a session of its own
  defined(my $second = fork()) or die "cannot fork: $!\n";
  exit 0 if $second;                # the session leader leaves; the app is adopted by launchd
  exec { $ARGV[0] } @ARGV or die "cannot start $ARGV[0]: $!\n";
' "$APP/Contents/MacOS/AgentOS" >/dev/null 2>&1 </dev/null

# Say what the VM says until the app is up, or has failed.
deadline=$((SECONDS + 900))
while :; do
  total="$(wc -l <"$LOG" | tr -d ' ')"
  if [ "$total" -gt "$seen" ]; then
    lines="$(sed -n "$((seen + 1)),${total}p" "$LOG")"
    seen="$total"
    printf '%s\n' "$lines" | sed 's/^[^ ]* /  /'
    case "$lines" in
      *"Agent OS is running"*) break ;;
      *"the VM tool ended"*) die "the app did not start. Its log: $LOG, and each container's next to it." ;;
    esac
  fi
  [ -n "$(app_pids_of "$APP_NAME")" ] || die "$APP_NAME closed before it started. Its log: $LOG"
  [ "$SECONDS" -lt "$deadline" ] || die "still starting after 15 minutes. Its log: $LOG"
  sleep 1
done

echo
echo "$APP_NAME is running: http://127.0.0.1:${PORTS[0]}"
echo "  data:  $DEV_HOME"
echo "  logs:  $DEV_HOME/logs"
web_from="$(built_from "$DEV_HOME" web)"
echo "  runs:  web app: ${web_from:-not recorded (built before 2026-12-08)}"
echo "         agent computer: $(built_from "$DEV_HOME" computer | grep . || echo "not recorded (built before 2026-12-08)")"
# The folder is shared: a run that built nothing opened what the last build left.
case "$web_from" in
  *" from $ROOT") ;;
  *) [ "$NEW_USER" = 0 ] && [ "$NO_BUILD" = 0 ] ||
    echo "         That web app is not this checkout's: local/mac/dev.sh --web-only builds this checkout's." ;;
esac
[ -z "$TOOLS_NOTE" ] || echo "  tools: $TOOLS_NOTE"
[ -z "$OLD_NOTE" ] || echo "$OLD_NOTE"
echo "  stop:  local/mac/dev.sh --stop   (or Quit from its menu bar icon)"
