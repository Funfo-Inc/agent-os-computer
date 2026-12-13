# syntax=docker/dockerfile:1

FROM node:24-bookworm-slim AS build

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY tsconfig.json ./
COPY src ./src
COPY default-skills ./default-skills
RUN npm run build

# Compile the non-dumpable LD_PRELOAD shim (nodumpable.c). Built in this
# throwaway build stage so the runtime image carries only the resulting .so,
# never a C toolchain. See nodumpable.c / docs/runtime-sandbox-security.md.
COPY nodumpable.c ./
RUN apt-get update \
  && apt-get install -y --no-install-recommends gcc libc6-dev \
  && gcc -shared -fPIC -O2 -Wall -o /tmp/agent-os-nodumpable.so nodumpable.c \
  && rm -rf /var/lib/apt/lists/*

# (Removed) A `latexml` build stage lived here — LaTeXML (LaTeX → HTML5/MathML)
# baked for every tenant, retired in 0.49.0 with the `latex-to-html` default
# skill (see RETIRED_DEFAULT_SKILL_IDS in src/skill-bootstrap.ts). LaTeX
# conversion is not a default capability; tenants who need one pip-install a
# converter into a venv. NOTE if it ever comes back: it cannot be tenant- or
# volume-installed — LaTeXML is CPAN Perl whose XS prereqs (XML::LibXML/LibXSLT)
# need apt + a compiler, and Debian's `latexml` package hard-depends on a
# ~600 MB TeX distribution, so bake from CPAN like before (git history has the
# working stage + smoke test).

# node:24 (active LTS to 2028), still on bookworm on purpose: the Debian release
# pins the apt stack (LibreOffice, ffmpeg, poppler) AND system Python at 3.11 —
# and tenant venvs on the volume hard-code that Python version, so a Debian-base
# bump orphans every tenant's installed packages. Moving to trixie is a
# deliberate breaking release, not a routine bump; the Node major matters the
# same way for tenants' project-local npm installs (native prebuilds are
# ABI-pinned to the major).
FROM node:24-bookworm-slim AS runtime

ENV NODE_ENV=production \
    PORT=8080 \
    # The agent computer's folder (the volume). Agent OS Cloud mounts it here;
    # the Mac app and the Docker local edition mount it at /home/agentos and set
    # MASTRA_ROOT and LARK_CONFIG_HOME to match (src/root-move.ts).
    MASTRA_ROOT=/home/mastra \
    MASTRA_SANDBOX_ISOLATION=none \
    # Mastra sends usage telemetry by default since core 1.42; the runtime
    # never triggers it today, but keep a future code path from phoning home
    # (or scanning the full trace history to build a metrics payload).
    MASTRA_TELEMETRY_DISABLED=1 \
    LARK_CONFIG_HOME=/home/mastra/.config/lark \
    # /opt/agent-os/cli/bin holds the built-in CLIs (gws, lark-cli, codex; see
    # the builtin-clis step below). It sits AFTER the volume's bin, so a newer
    # copy from Settings → CLI → Update takes their place.
    PATH=/home/mastra/bin:/opt/agent-os/cli/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin \
    # Playwright/Chromium for the browser tools (@mastra/agent-browser). The
    # browser binary MUST live outside /home/mastra: that path is the per-tenant
    # block volume, which is mounted at runtime and SHADOWS anything baked into
    # the image there (same lesson as the LibreOffice stack). /ms-playwright is
    # on the image's ephemeral layer, so the binary survives an image re-pull and
    # is never hidden by the volume. The runtime process reads this env to locate it.
    PLAYWRIGHT_BROWSERS_PATH=/ms-playwright

WORKDIR /app

# Base tooling + the baked spreadsheet stack. `tini` is the entrypoint init;
# `curl` is used by runtime-tool installers (e.g. lark-cli) to fetch binaries.
#
# NOTE: deliberately no `sudo`. The image used to ship `sudo` + a passwordless-
# apt sudoers rule so the `mastra` user could apt-install on-demand tools. That
# was a prompt-injection → root escalation path (a crafted package's root
# `postinst` runs as root), so it's removed. Anything that previously needed an
# on-demand apt install is BAKED IN instead (spreadsheet stack here, `gh` below).
#
# `poppler-utils` (`pdftoppm`, `pdfinfo`, `pdftotext`) is baked in for the same
# reason: it's a dynamically-linked tool (needs libpoppler), so an on-demand
# install wouldn't survive an image re-pull / scale-to-zero. The OCR specialist's
# `scanned-pdf` skill uses `pdftoppm` to split a scanned PDF into one image per
# page before the `gpt_ocr` tool transcribes each page with gpt-5.5 vision.
#
# The office-document stack — LibreOffice Calc/Writer/Impress + Python
# pandas/openpyxl + CJK fonts (~748 MB, of which Writer+Impress are ~83 MB) —
# is BAKED IN because it cannot survive otherwise:
# an on-demand apt install lands in the ephemeral container filesystem (/usr), so
# an image re-pull or a scale-to-zero wake would wipe it. Unlike a single static
# binary (lark-cli, which lives on the persistent volume), LibreOffice is a
# dynamically-linked app with system-library deps and can't be relocated to the
# volume. `python3` comes in as a dependency of `python3-pandas`.
#
# Writer and Impress join Calc for the Office specialist: they carry the filters
# `soffice --convert-to pdf/docx/pptx` needs, and they are what opens the legacy
# binary `.doc`/`.ppt` an agent may be handed. They share `libreoffice-core` with
# Calc, so the incremental cost is far below a second LibreOffice.
# `ffmpeg` (Debian's full build) is for `browser_record`, the browser tools'
# short-clip recording: the encode-time zoom-follows-the-action effect needs
# the `zoompan` filter, which Playwright's bundled minimal ffmpeg (crop/scale/
# pad + VP8 only) does not carry. Baked in for the usual reason: dynamically
# linked, so an on-demand install would not survive an image re-pull.
# `bubblewrap` is the per-agent command sandbox (MASTRA_SANDBOX_ISOLATION=bwrap,
# src/command-sandbox.ts). Debian ships it non-setuid, so it builds the sandbox
# in an unprivileged user namespace.
# `xauth` writes the cookie the shared browser display (Xvfb, see the
# entrypoint) requires, so agent commands can't attach to other agents' browsers.
RUN apt-get update \
  && apt-get install -y --no-install-recommends \
    ca-certificates \
    curl \
    tini \
    util-linux \
    bubblewrap \
    xauth \
    ffmpeg \
    poppler-utils \
    libreoffice-calc \
    libreoffice-writer \
    libreoffice-impress \
    python3-openpyxl \
    python3-pandas \
    python3-venv \
    fonts-noto-cjk \
  && rm -rf /var/lib/apt/lists/*

# `python3-venv` (in the block above) is the tenant package-install lane: it
# carries ensurepip's bundled pip/setuptools wheels, so `python3 -m venv` works
# and every venv an agent creates gets its own pip. Venvs live on the per-tenant
# volume (/home/mastra), so installed packages survive image re-pulls and
# scale-to-zero — but they hard-code the system Python version, which is one of
# the two reasons this image stays on bookworm (see the FROM comment above).
# No compiler ships in this image, so only packages with prebuilt wheels
# install; that is deliberate (the sandbox prompt says so to agents).

# Word/PowerPoint authoring libraries for the `docx` / `pptx` default skills —
# the writing half of the Office specialist (openpyxl above covers spreadsheets).
# ~31 MB with the lxml/Pillow/XlsxWriter wheels they pull in.
#
# Both come from pip rather than apt: bookworm's `python3-docx` is stuck at
# 0.8.11 and there is NO `python3-pptx` package at all. pip is installed, used,
# and then PURGED in the same layer: the running container deliberately has no
# SYSTEM pip, so the image's Python — which LibreOffice and the office default
# skills depend on — stays immutable no matter what agents install. Agent-side
# installs go through per-venv pip instead (python3-venv above); the purge
# cannot break venv creation because python3-venv depends on the pip/setuptools
# wheel packages directly, which autoremove therefore keeps. Versions are pinned
# so a rebuild of an old commit reproduces; `--break-system-packages` is
# required by PEP 668 on bookworm and is safe here: this is a single-purpose
# image, not a general-purpose system.
RUN apt-get update \
  && apt-get install -y --no-install-recommends python3-pip \
  && pip install --break-system-packages --no-cache-dir \
    python-docx==1.2.0 \
    python-pptx==1.0.2 \
  && apt-get purge -y python3-pip \
  && apt-get autoremove -y --purge \
  && rm -rf /var/lib/apt/lists/*

# `anydoc` (https://github.com/firecrawl/anydoc, MIT) — the reading half: one
# Rust binary that turns Word/PowerPoint/Excel/OpenDocument/RTF/EPUB/CSV and
# text PDFs into GitHub-Flavored Markdown locally, with no API key and no
# network call (~11 MB). The `doc-to-markdown` default skill drives it.
#
# Baked, not volume-installed, for the usual reason: it's a native binary on the
# ephemeral filesystem. npm's global prefix on node:24-* is /usr/local, which is
# already on the sandbox PATH (see ENV PATH above), so `anydoc` resolves from an
# agent's `execute_command` with no further wiring. Scripts are NOT skipped here
# (unlike the app's `npm ci` below): npm has to resolve the platform-specific
# optional dependency that carries the binary. chmod so the non-root `agentos`
# user can exec it, same as /ms-playwright.
RUN npm install -g @firecrawl/anydoc@0.1.3 \
  && chmod -R a+rX /usr/local/lib/node_modules/@firecrawl \
  && npm cache clean --force

# GitHub CLI (`gh`) + `git` — baked in like the spreadsheet stack above rather
# than on-demand `apt` tools. On-demand installs (a) don't survive an image
# re-pull or scale-to-zero and (b) required the passwordless-apt sudo rule we
# removed. Agents invoke both directly from the workspace shell; the `github`
# connection lane supplies their credential per agent at run time
# (GIT_CONFIG_GLOBAL / GH_CONFIG_DIR, written by `github_pull_token`).
# `git` is listed explicitly rather than left to `gh`'s dependency resolution —
# node:*-slim does not ship it, and repository work needs it unconditionally.
# Keyring + apt source are GitHub's documented Debian/Ubuntu install.
RUN curl -fsSL https://cli.github.com/packages/githubcli-archive-keyring.gpg \
      -o /usr/share/keyrings/githubcli-archive-keyring.gpg \
  && chmod go+r /usr/share/keyrings/githubcli-archive-keyring.gpg \
  && echo "deb [arch=$(dpkg --print-architecture) signed-by=/usr/share/keyrings/githubcli-archive-keyring.gpg] https://cli.github.com/packages stable main" \
      > /etc/apt/sources.list.d/github-cli.list \
  && apt-get update \
  && apt-get install -y --no-install-recommends gh git \
  && rm -rf /var/lib/apt/lists/*

# Built-in CLIs — Google Workspace (`gws`, ~20 MB), Lark (`lark-cli`, ~50 MB),
# Codex (`codex`, ~440 MB) and their skills (~7 MB); ~510 MB measured 2026-11-01
# — so every agent computer has what a person's
# Agent Manager reaches for first without an install. Same layout a Settings →
# CLI install writes on the volume (bin/, opt/, skills/), under /opt/agent-os/cli
# instead: the volume mounts over /home/mastra and would hide anything baked
# there. install.sh runs the catalog's own install scripts (generated into
# builtin-clis/<key>.sh) and fails the build unless every one reports success
# and runs. Each installs the latest release; this layer caches, so change
# BUILTIN_CLI_REFRESH to pick up newer ones. The skills/ packs are published to
# the library at boot (src/builtin-cli-skills.ts).
ARG BUILTIN_CLI_REFRESH=2026-11-01
COPY builtin-clis /tmp/builtin-clis/
RUN echo "built-in CLIs refreshed ${BUILTIN_CLI_REFRESH}" \
  && bash /tmp/builtin-clis/install.sh \
  && rm -rf /tmp/builtin-clis \
  && npm cache clean --force

# (Removed) LaTeXML's apt Perl prereqs (~90 MB), the /opt/latexml COPY +
# PERL5LIB, and the symlink + no-TeX smoke-test layer lived here — retired in
# 0.49.0 with the build stage above. `perl` itself still arrives as a
# dependency of `git`.

# Set ownership in the layer that creates each file. A later recursive chown
# makes Docker ship another copy of all the production dependencies.
#
# The server's user is `agentos`, uid and gid 1001: the number every volume's
# files are owned by. It was called `mastra` until 0.366.0; only the name
# changed, so nothing on a volume needs re-owning. Pinned, so the build fails
# rather than hand the volumes to a different number.
#
# Its home in /etc/passwd stays /home/mastra, the cloud's mount point: ssh and
# a few others read a home from there, not from HOME, and must keep finding
# what is on the volume. Where the volume is mounted elsewhere, the entrypoint
# sets it to that folder (src/root-move.ts). Both folders are made empty: a
# volume mounts over one of them, and the entrypoint may replace the other
# with a link only while it is empty.
RUN groupadd --gid 1001 agentos \
  && useradd --uid 1001 --gid 1001 --no-create-home --home-dir /home/mastra --shell /usr/sbin/nologin agentos \
  && install -d -o agentos -g agentos /home/mastra /home/agentos \
  && chown agentos:agentos /app
COPY --chown=agentos:agentos package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts \
  && npm cache clean --force \
  && chown -R agentos:agentos node_modules

# Headless Chromium for the browser tools, BAKED IN like the spreadsheet stack —
# the bits ship in every image and the per-tenant "Browser" integration just
# activates them (registers the tools for an agent + bumps the box to an 8 GB
# plan; see docs/runtime-tools.md). It can't be an on-demand volume install: a
# Playwright Chromium is a dynamically-linked app with system-library deps (like
# LibreOffice, unlike the single static lark-cli binary), so it would be wiped by
# an image re-pull / scale-to-zero if it landed on the container FS.
#
# `playwright-core` (transitive via @mastra/agent-browser) ships the install CLI.
# `--with-deps` apt-installs Chromium's shared libraries; this runs at BUILD time
# as root (the deliberate no-runtime-apt / no-sudo posture only governs the
# running container). PLAYWRIGHT_BROWSERS_PATH (set above) lands the binary at
# /ms-playwright, off the volume. chmod so the non-root `agentos` user can exec it.
RUN node node_modules/playwright-core/cli.js install --with-deps chromium \
  && chmod -R a+rx /ms-playwright \
  && rm -rf /var/lib/apt/lists/*

# The same Chromium at double pixel density, for the live view of an agent's
# browser in the app on a person's own computer (src/tools/browser-sharp.ts,
# which starts it only on a local edition), and at its own density for the
# switch that turns that down. The browser library takes the path of a program
# and no launch flags, so the flags live in these launchers
# (browser-launcher.sh, which says what else they do: the loopback proxy that
# opens a server on the Mac in the agent's browser, and the environment the
# browser then gets). Written at build time, by root: nothing an agent's
# command can change. The build fails if the bundled Chromium is not where
# this looks for it, or if a launcher is left with a blank to fill in.
COPY browser-launcher.sh /tmp/agent-os-browser-launcher.sh
RUN chrome="$(ls -d /ms-playwright/chromium-*/chrome-linux*/chrome | head -n 1)" \
  && test -x "$chrome" \
  && for launcher in agent-os-chromium:1 agent-os-chromium-2x:2; do \
    name="${launcher%%:*}"; scale="${launcher##*:}"; \
    density=""; if [ "$scale" != 1 ]; then density="--force-device-scale-factor=$scale"; fi; \
    sed -e "s|@CHROME@|$chrome|g" -e "s|@DENSITY@|$density|g" /tmp/agent-os-browser-launcher.sh > "/usr/local/bin/$name" \
    && chmod 0755 "/usr/local/bin/$name" \
    && sh -n "/usr/local/bin/$name" \
    && ! grep -q '@CHROME@\|@DENSITY@' "/usr/local/bin/$name" || exit 1; \
  done \
  && rm /tmp/agent-os-browser-launcher.sh

# archify — the diagram renderer the `archify` default skill drives: a pinned
# release unpacked at /opt/archify (off the volume, like /ms-playwright) behind
# an `archify` command on the sandbox PATH that runs its headless checks on the
# Chromium above. Plain Node, no npm install. The skill's SKILL.md comes along
# so the script can check the package paths it names (see install.sh).
COPY archify /tmp/archify-install/
COPY default-skills/archify/SKILL.md /tmp/archify-install/SKILL.md
RUN sh /tmp/archify-install/install.sh \
  && rm -rf /tmp/archify-install

COPY --from=build --chown=agentos:agentos /app/dist ./dist
COPY --from=build --chown=agentos:agentos /app/default-skills ./default-skills

# Non-dumpable shim — LD_PRELOAD'd into the Node server in the entrypoint below
# so a same-uid agent command can't read the server's /proc/<pid>/environ
# (which holds FUNFO_GATEWAY_SECRET). See nodumpable.c.
COPY --from=build /tmp/agent-os-nodumpable.so /usr/local/lib/agent-os-nodumpable.so

# CLI fronts the runtime puts first on agent commands' PATH (and only there:
# the container's own PATH, which the tool install scripts probe, doesn't
# include them). lark-cli: hands bot commands the agent's kept bot token
# instead of minting one per command (src/lark-bot-token.ts). claude: runs
# Claude Code on the agent's pasted token or on the sign-in the person made
# on this agent computer (src/cli-signin.ts), whichever the agent has.
# claude and codex: in the Agent OS app on a Mac, a command run from a folder
# the mac_folder_open tool opened runs on the Mac instead, through
# mac-folder-relay.mjs (docs/mac-coding-folder.md).
COPY --chmod=0755 shims/lark-cli /opt/agent-os/bin/lark-cli
COPY --chmod=0755 shims/claude /opt/agent-os/bin/claude
COPY --chmod=0755 shims/codex /opt/agent-os/bin/codex
# `COPY --chmod` gives the mode to the directories it creates too, so 0644 here
# made /opt/agent-os/lib a directory only root could open, and agent commands
# (never root) got "Cannot find module" for the relay (0.343.0). Make the
# directory first, then prove as the `agentos` user that the fronts and the
# relay are reachable: a check as root passes either way.
RUN install -d -m 0755 /opt/agent-os/lib
COPY --chmod=0644 shims/mac-folder-relay.mjs /opt/agent-os/lib/mac-folder-relay.mjs
RUN setpriv --reuid="$(id -u agentos)" --regid="$(id -g agentos)" --clear-groups \
      sh -c 'test -x /opt/agent-os/bin/claude && test -x /opt/agent-os/bin/codex && test -x /opt/agent-os/bin/lark-cli && test -r /opt/agent-os/lib/mac-folder-relay.mjs'

RUN mkdir -p /home/mastra/bin \
  && printf '%s\n' \
    '#!/usr/bin/env bash' \
    'set -euo pipefail' \
    '# The volume sat at /home/mastra everywhere until 0.366.0. Where it now sits' \
    '# elsewhere (the Mac app: /home/agentos), keep the old path as a link to it:' \
    '# chats, coding sessions, git worktrees and installed tools wrote it out in' \
    '# full. Only the empty mount-point folder this image made is ever replaced;' \
    '# a mount, or anything else found there, is left as it is.' \
    'legacy_root=/home/mastra' \
    'computer_root="${MASTRA_ROOT:-$legacy_root}"' \
    'if [ "$(id -u)" = "0" ] && [ "$computer_root" != "$legacy_root" ] && [ -d "$computer_root" ]; then' \
    '  if [ ! -L "$legacy_root" ] && ! mountpoint -q "$legacy_root"; then' \
    '    rmdir "$legacy_root/bin" 2>/dev/null || true' \
    '    if rmdir "$legacy_root" 2>/dev/null || [ ! -e "$legacy_root" ]; then' \
    '      ln -s "$computer_root" "$legacy_root" || echo "[entrypoint] WARNING: could not link $legacy_root to $computer_root" >&2' \
    '    else' \
    '      echo "[entrypoint] WARNING: $legacy_root is not empty; not linked to $computer_root" >&2' \
    '    fi' \
    '  fi' \
    '  # The home /etc/passwd names follows the volume (ssh reads it from there).' \
    '  if [ "$(getent passwd agentos | cut -d: -f6)" != "$computer_root" ]; then' \
    '    usermod --home "$computer_root" agentos || echo "[entrypoint] WARNING: could not set the home of agentos to $computer_root" >&2' \
    '  fi' \
    'fi' \
    '# The image starts as root (no USER directive) so per-agent uid isolation' \
    '# can drop each shell command to its own uid — that needs the server to hold' \
    '# CAP_SETUID. When uid isolation is OFF (the default), immediately drop the' \
    '# WHOLE runtime to the unprivileged `agentos` user so nothing runs as root and' \
    '# behavior matches the historical uid-1001 server. See uid-isolation.ts and' \
    '# docs/runtime-sandbox-security.md.' \
    'if [ "${MASTRA_SANDBOX_ISOLATION:-none}" != "uid" ] && [ "$(id -u)" = "0" ]; then' \
    '  # Resolve the uid/gid numerically — do not rely on setpriv accepting a' \
    '  # username for --reuid/--regid (version-dependent). A failure here would' \
    '  # brick the container on boot, so fail loudly if the agentos user is absent.' \
    '  agent_uid="$(id -u agentos)"; agent_gid="$(id -g agentos)"' \
    '  # Self-heal volume ownership while still root. The per-tenant volume' \
    '  # shadows the image at its mount point: a FRESH volume mounts root-owned' \
    '  # (this image has no USER directive, so the platform leaves it to root),' \
    '  # and root gateway execs / uid-isolation probing can leave non-agentos' \
    '  # paths behind on existing volumes. Either bricks the agentos-uid server' \
    '  # on boot (EACCES crash-loop). Re-own only offending entries (-h: never' \
    '  # follow agent-created symlinks) and tolerate failures — a partial heal' \
    '  # must not stop the boot.' \
    '  find "${MASTRA_ROOT:-/home/mastra}" -xdev ! -user "$agent_uid" -exec chown -h "$agent_uid:$agent_gid" {} + 2>/dev/null || true' \
    '  exec setpriv --reuid "$agent_uid" --regid "$agent_gid" --clear-groups --inh-caps=-all -- "$0" "$@"' \
    'fi' \
    'cd /app' \
    '# The image lists /home/mastra/bin for the cloud; where the volume has moved,' \
    '# its own bin (added next) takes that place, and the old name leaves PATH.' \
    'if [ "${MASTRA_ROOT:-/home/mastra}" != /home/mastra ]; then' \
    '  PATH="$(printf "%s" "$PATH" | sed -e "s#^/home/mastra/bin:##" -e "s#:/home/mastra/bin:#:#g" -e "s#:/home/mastra/bin\$##")"' \
    'fi' \
    'export PATH="${MASTRA_ROOT:-/home/mastra}/bin:$PATH"' \
    'export LARK_CONFIG_HOME="${LARK_CONFIG_HOME:-${MASTRA_ROOT:-/home/mastra}/.config/lark}"' \
    '# Headed Chromium (the browser_* tools run with headless:false for better' \
    '# stealth on login pages) needs an X server to draw into; a cloud host' \
    '# container has no display. Start a virtual framebuffer once and point' \
    '# Chromium at it via DISPLAY. Xvfb is already in the image (pulled by' \
    '# playwright install --with-deps chromium).' \
    'export DISPLAY="${DISPLAY:-:99}"' \
    '# Every agent browser draws on this one display, and agent commands share the' \
    '# network namespace that carries its abstract socket, so an open display' \
    '# lets any agent screenshot or drive another agent signed-in browser. Require' \
    '# a MIT-MAGIC-COOKIE kept in a private dir under the host /tmp, which the' \
    '# command sandbox never shows (each agent gets its own /tmp). Chromium finds' \
    '# it through XAUTHORITY, inherited from the server. If the cookie cannot be' \
    '# made, start the display open as before rather than fail the boot.' \
    'xvfb_auth=""' \
    'xauth_dir="$(mktemp -d /tmp/agent-os-x11.XXXXXX 2>/dev/null || true)"' \
    'if [ -n "$xauth_dir" ] && xauth -f "$xauth_dir/Xauthority" add "$DISPLAY" MIT-MAGIC-COOKIE-1 "$(mcookie)" >/dev/null 2>&1; then' \
    '  export XAUTHORITY="$xauth_dir/Xauthority"' \
    '  xvfb_auth="-auth $XAUTHORITY"' \
    'else' \
    '  echo "[entrypoint] WARNING: no X cookie; the browser display is open to every local client" >&2' \
    'fi' \
    '# The browser draws at double pixel density, in the cloud too since 0.370.0' \
    '# (src/tools/browser-sharp.ts), so its window is 2576 x 1862 pixels: give' \
    '# it a screen it fits on.' \
    'xvfb_screen="2880x2160x24"' \
    'Xvfb "$DISPLAY" $xvfb_auth -screen 0 "$xvfb_screen" -nolisten tcp >/dev/null 2>&1 &' \
    'xvfb_pid="$!"' \
    '# Drop Chromium profile locks left by the container we replaced. Chromium' \
    '# guards each user-data-dir with SingletonLock -> <hostname>-<pid>; the' \
    '# profiles live on the durable volume but the pod does not, so after any' \
    '# redeploy / scale-to-zero wake the lock names a host that no longer' \
    '# exists — and Chromium refuses to break a lock from another host ("The' \
    '# profile appears to be in use by another Chromium process ... on another' \
    '# computer"), so the first browse after every restart failed. Safe here and' \
    '# only here: this runs before the server starts, so no Chromium of ours can' \
    '# hold one. (browser.ts repeats the check per profile, liveness-aware, for' \
    '# the in-process supervisor-restart case.)' \
    '# Globbed at the two known profile layouts rather than a find over the' \
    '# volume: no walking user workspaces, and it keeps working if the tree' \
    '# under a profile ever gets deeper. Unmatched globs pass through literally' \
    '# in bash and `rm -f` treats them as a no-op, so a fresh volume is fine.' \
    'browser_root="${MASTRA_ROOT:-/home/mastra}"' \
    'rm -f "$browser_root"/.browser/profile/Singleton* "$browser_root"/agents/*/.config/browser/profile/Singleton*' \
    '# Node stops its heap at about 4 GB however big the box is, so a 16 GB agent' \
    '# computer ran out of JavaScript memory with most of its RAM free. Size the' \
    '# heap to half the box (src/heap-limit.ts): the helper prints the size in' \
    '# MiB, or nothing when Node already allows that much or NODE_OPTIONS sets' \
    '# one. Anything but a plain number keeps Node default rather than fail the boot.' \
    'heap_flag=""' \
    'heap_mb="$(node dist/heap-limit-cli.js 2>/dev/null || true)"' \
    'case "$heap_mb" in' \
    '  ""|*[!0-9]*) ;;' \
    '  *) heap_flag="--max-old-space-size=$heap_mb" ;;' \
    'esac' \
    'child=""' \
    'terminate() {' \
    '  if [ -n "$child" ]; then' \
    '    kill -TERM "$child" 2>/dev/null || true' \
    '    wait "$child" 2>/dev/null || true' \
    '  fi' \
    '  if [ -n "${xvfb_pid:-}" ]; then kill -TERM "$xvfb_pid" 2>/dev/null || true; fi' \
    '  exit 143' \
    '}' \
    'trap terminate TERM INT' \
    'while true; do' \
    '  (cd /app && LD_PRELOAD=/usr/local/lib/agent-os-nodumpable.so node $heap_flag dist/server.js) &' \
    '  child="$!"' \
    '  # `|| code=$?` keeps a non-zero child exit from tripping set -e, which' \
    '  # would kill this supervisor loop on the very crash it exists to restart.' \
    '  code=0' \
    '  wait "$child" || code="$?"' \
    '  child=""' \
    '  if [ "$code" -eq 0 ] || [ "$code" -eq 130 ] || [ "$code" -eq 143 ]; then' \
    '    exit "$code"' \
    '  fi' \
    '  echo "[runtime-entrypoint] server exited with $code; restarting in 2s" >&2' \
    '  sleep 2' \
    'done' \
    > /usr/local/bin/start-mastra-runtime \
  && chmod +x /usr/local/bin/start-mastra-runtime \
  && chown agentos:agentos /home/mastra/bin

# (Removed) The passwordless-apt sudoers rule for `mastra` lived here. It let a
# prompt-injected agent command escalate to root via apt/dpkg postinst scripts.
# On-demand apt tools are gone — `gh` and the spreadsheet stack are baked into
# the image above — so the rule (and the `sudo` package) are no longer needed.

# No `USER agentos` here — the container starts as root so per-agent uid isolation
# (MASTRA_SANDBOX_ISOLATION=uid) can drop each shell command to its own uid. When
# isolation is OFF the entrypoint immediately setpriv-drops the whole runtime to
# `agentos`, so the server + agent commands run as uid 1001 exactly as before.
#
# CONSEQUENCE (documented in docs/runtime-sandbox-security.md): because the image
# now starts as root, the cloud host's exec channel also runs as root instead
# of `agentos`. That channel requires the control plane's host API token
# (fully trusted; agents can't reach it), so it's not an agent-facing exposure —
# but the gateway-exec identity is root, not agentos, on this image.
EXPOSE 8080

ENTRYPOINT ["tini", "--"]
CMD ["start-mastra-runtime"]
