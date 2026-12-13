#!/usr/bin/env python3
"""List the other people's software a Mac release contains, with its licences.

    local/mac/notices.py --out <folder>
        [--web <image>] [--computer <image>]     the two images we build
        [--version <text>]                       printed at the top

A Mac release is a download of other people's software as much as ours: the
packages in the web app and the agent computer, a Debian system with a browser
and an office suite in it, Supabase's database images, a Linux kernel. Their
licences ask that whoever passes the software on says whose it is and under
which terms. This writes that down, from what is really in the images:

    <folder>/NOTICES.txt     for people: every component, then every licence text
    <folder>/notices.json    for programs: the same inventory, and `review`,
                             the entries a person should look at

It reads, and changes nothing:
  - the web app's packages, from this checkout's installed dependencies
    (`pnpm licenses list --prod`), which is everything the build can contain;
  - the agent computer's packages, system software, Python libraries, browser
    and built-in tools, from inside its image;
  - the data stack's images (their system packages, and for the database the
    software in its /nix store), from inside each image;
  - the Mac app's own Swift packages, from local/mac/vm/Package.resolved, and
    Sparkle, the framework the app updates itself with (local/mac/sparkle.sh).

It is an inventory, not legal advice. `review` lists what it could not settle:
a package with no licence stated, a licence that asks for more than a notice
(the GPL family), or terms that are not an open-source licence at all.

Needs Docker with the images present (release.sh has just used them), and the
repo's packages installed for the web app's list. python3 only, no packages.
"""

import argparse
import datetime
import hashlib
import json
import os
import re
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "..", ".."))

# What each image we do not build is, where it comes from, and its own licence
# (looked up at the project on 2026-11-29). What is inside it is listed from
# the image itself.
UPSTREAM = {
    "supabase/postgres": ("Supabase Postgres (PostgreSQL with extensions)", "https://github.com/supabase/postgres", "PostgreSQL"),
    "supabase/gotrue": ("Supabase Auth", "https://github.com/supabase/auth", "MIT"),
    "supabase/postgrest": ("PostgREST", "https://github.com/PostgREST/postgrest", "MIT"),
    "supabase/storage-api": ("Supabase Storage", "https://github.com/supabase/storage", "Apache-2.0"),
    "supabase/kong": ("Kong Gateway", "https://github.com/Kong/kong", "Apache-2.0"),
}

# The tools laid down in the agent computer's image by
# apps/mastra-runtime/builtin-clis (licences looked up on 2026-11-29).
BUILT_IN_TOOLS = [
    ("Google Workspace CLI", "/opt/agent-os/cli/bin/gws-bin --version", "https://github.com/googleworkspace/cli", "Apache-2.0"),
    ("Lark CLI", "/opt/agent-os/cli/bin/lark-cli --version", "https://github.com/larksuite/cli", "MIT"),
]

# Licences that ask for nothing beyond keeping their notice.
PERMISSIVE = re.compile(
    r"^(MIT|MIT-0|ISC|0BSD|BSD|BSD-[1-4]-Clause(-Clear)?|Apache-2\.0|Apache 2\.0|BlueOak-1\.0\.0|Unlicense|CC0-1\.0|"
    r"CC-BY-[34]\.0|Python-2\.0|PSF-2\.0|Zlib|WTFPL|PostgreSQL|BSL-1\.0|X11|Artistic-2\.0|AFL-2\.1|OFL-1\.1|Unicode-.*|"
    r"MPL-2\.0|HPND|MIT-CMU|public[- ]domain)$",
    re.IGNORECASE,
)
COPYLEFT = re.compile(r"(A|L)?GPL|SSPL|EUPL|OSL|CDDL|EPL", re.IGNORECASE)


def say(message):
    print(message, file=sys.stderr)


def run(arguments, **options):
    return subprocess.run(arguments, check=True, capture_output=True, text=True, **options).stdout


def in_image(image, script):
    """Run a shell script in a throwaway container of `image`, with no network."""
    return run(["docker", "run", "--rm", "--network", "none", "--entrypoint", "sh", image, "-c", script])


def has_image(image):
    return subprocess.run(["docker", "image", "inspect", image], capture_output=True).returncode == 0


# --- npm packages -----------------------------------------------------------

# Walks every node_modules folder under the given roots and prints one line of
# JSON per package: its name, version, stated licence, and its licence file.
NODE_WALK = r"""
const fs = require("fs"), path = require("path");
const seen = new Set();
function licenceFile(dir) {
  let names; try { names = fs.readdirSync(dir); } catch { return null; }
  const file = names.find((name) => /^licen[sc]e([.-]|$)/i.test(name)) || names.find((name) => /^copying([.-]|$)/i.test(name));
  if (!file) return null;
  try { return fs.readFileSync(path.join(dir, file), "utf8").slice(0, 30000); } catch { return null; }
}
function pack(dir) {
  let meta; try { meta = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8")); } catch { meta = null; }
  if (meta && meta.name && meta.version) {
    const key = meta.name + "@" + meta.version;
    if (!seen.has(key)) {
      seen.add(key);
      let licence = meta.license || meta.licenses || null;
      if (Array.isArray(licence)) licence = licence.map((entry) => entry.type || entry).join(" OR ");
      if (licence && typeof licence === "object") licence = licence.type || null;
      console.log(JSON.stringify({ name: meta.name, version: meta.version, licence, text: licenceFile(dir) }));
    }
  }
  walk(path.join(dir, "node_modules"));
}
function walk(modules) {
  let entries; try { entries = fs.readdirSync(modules); } catch { return; }
  for (const entry of entries) {
    if (entry.startsWith(".")) continue;
    const dir = path.join(modules, entry);
    if (entry.startsWith("@")) {
      let scoped; try { scoped = fs.readdirSync(dir); } catch { continue; }
      for (const name of scoped) pack(path.join(dir, name));
    } else pack(dir);
  }
}
for (const root of process.argv.slice(1)) walk(root);
"""


def npm_in_image(image, roots):
    script = "node -e '%s' %s" % (NODE_WALK.replace("'", "'\\''"), " ".join(roots))
    return named([json.loads(line) for line in in_image(image, script).splitlines() if line.strip()])


def npm_of_checkout():
    """Every production dependency of the web app, as pnpm resolves it."""
    listing = json.loads(run(["pnpm", "licenses", "list", "--prod", "--json"], cwd=ROOT))
    packages = []
    for licence, entries in listing.items():
        for entry in entries:
            for index, version in enumerate(entry.get("versions") or []):
                paths = entry.get("paths") or []
                folder = paths[index] if index < len(paths) else (paths[0] if paths else None)
                packages.append({
                    "name": entry["name"],
                    "version": version,
                    "licence": None if licence == "Unknown" else licence,
                    "text": licence_file(folder) if folder else None,
                })
    return named(packages)


def licence_file(folder):
    try:
        names = sorted(os.listdir(folder))
    except OSError:
        return None
    # LICENSE before COPYING: a project with both (zstd) offers a choice, and
    # LICENSE holds the one that only asks for its notice.
    for pattern in (r"^licen[sc]e([.-]|$)", r"^copying([.-]|$)"):
        for name in names:
            if re.match(pattern, name, re.IGNORECASE):
                try:
                    with open(os.path.join(folder, name), encoding="utf-8", errors="replace") as file:
                        return file.read(30000)
                except OSError:
                    return None
    return None


# --- system packages --------------------------------------------------------

# Debian: each package, its version, and the licence names its copyright file
# gives ("License:" lines, the machine-readable format most packages use).
DPKG = r"""
command -v dpkg-query >/dev/null 2>&1 || exit 0
dpkg-query -W -f='${Package}\t${Version}\n' | while IFS="$(printf '\t')" read -r name version; do
  file="/usr/share/doc/$name/copyright"
  names=""
  [ -f "$file" ] && names="$(awk '/^License:/ { sub(/^License:[ \t]*/, ""); if ($0 != "") print }' "$file" | sort -u | tr '\n' ';')"
  printf '%s\t%s\t%s\n' "$name" "$version" "$names"
done
"""

# Alpine: its package database has a licence line per package.
APK = r"""
[ -f /lib/apk/db/installed ] || exit 0
awk -F: '
  /^P:/ { name = substr($0, 3) } /^V:/ { version = substr($0, 3) } /^L:/ { licence = substr($0, 3) }
  /^$/ { if (name != "") printf "%s\t%s\t%s\n", name, version, licence; name = ""; version = ""; licence = "" }
  END { if (name != "") printf "%s\t%s\t%s\n", name, version, licence }
' /lib/apk/db/installed
"""

# The database image keeps its software in a Nix store: folders named
# <hash>-<name>-<version>.
NIX = r"""
[ -d /nix/store ] || exit 0
ls /nix/store | sed -E 's/^[a-z0-9]{32}-//' | grep -E -- '-[0-9]' | grep -v -E '\.(drv|patch|sh|tar\..*|diff|lock|hs)$' | sort -u
"""


def system_packages(image):
    packages = []
    for script in (DPKG, APK):
        for line in in_image(image, script).splitlines():
            parts = line.split("\t")
            if len(parts) >= 2 and parts[0]:
                names = [name.strip() for name in re.split(r";", parts[2] if len(parts) > 2 else "") if name.strip()]
                packages.append({"name": parts[0], "version": parts[1], "licences": sorted(set(names))})
    return packages


def nix_packages(image):
    return [line.strip() for line in in_image(image, NIX).splitlines() if line.strip()]


PYTHON = r"""
for meta in /usr/lib/python3/dist-packages/*.dist-info/METADATA /usr/lib/python3/dist-packages/*.egg-info/PKG-INFO \
            /usr/lib/python3/dist-packages/*.egg-info /usr/local/lib/python3*/dist-packages/*.dist-info/METADATA; do
  [ -f "$meta" ] || continue
  awk -F': ' '/^Name:/ { name = $2 } /^Version:/ { version = $2 } /^License:/ { licence = $2 }
              /^License-Expression:/ { expression = $2 }
              /^Classifier: License ::/ { n = split($0, part, " :: "); classes = classes (classes == "" ? "" : " OR ") part[n] }
              /^$/ { exit } END { printf "%s\t%s\t%s\t%s\t%s\n", name, version, expression, licence, classes }' "$meta"
done
"""

# What Python's package index calls a licence, as its usual short name.
CLASSIFIERS = {
    "MIT License": "MIT", "BSD License": "BSD", "Apache Software License": "Apache-2.0",
    "Python Software Foundation License": "PSF-2.0", "ISC License (ISCL)": "ISC",
    "Historical Permission Notice and Disclaimer (HPND)": "HPND", "CMU License (MIT-CMU)": "MIT-CMU",
}


def python_packages(image):
    packages = []
    for line in in_image(image, PYTHON).splitlines():
        parts = line.split("\t")
        if len(parts) == 5 and parts[0]:
            expression, stated, classes = parts[2], parts[3], parts[4]
            classes = " OR ".join(CLASSIFIERS.get(name, name) for name in classes.split(" OR ") if name)
            # The licence expression is the field made for this. A free-text
            # "License:" is used when it is a name we know, else the classifiers.
            licence = expression or (stated if stated and judge(stated) is None else classes or stated)
            packages.append({"name": parts[0], "version": parts[1], "licence": licence or None})
    return sorted(packages, key=lambda package: package["name"].lower())


# --- the Mac app's own packages --------------------------------------------

def swift_packages():
    with open(os.path.join(HERE, "vm", "Package.resolved")) as file:
        pins = json.load(file)["pins"]
    packages = []
    for pin in sorted(pins, key=lambda pin: pin["identity"]):
        checkout = os.path.join(HERE, "vm", ".build", "checkouts", pin["identity"])
        text = licence_file(checkout)
        packages.append({
            "name": pin["identity"],
            "version": pin["state"].get("version") or pin["state"].get("revision", "")[:12],
            "source": pin["location"],
            "licence": spdx_of(text),
            "text": text,
        })
    # Sparkle is a framework in the app, not a Swift package: its own script
    # fetches it, and its LICENSE holds Sparkle's licence and those of the
    # code it carries (bsdiff, sais-lite, ed25519, and one more BSD text).
    script = os.path.join(HERE, "sparkle.sh")
    folder = subprocess.run([script], check=True, capture_output=True, text=True).stdout.strip()
    with open(os.path.join(folder, "LICENSE")) as file:
        text = file.read()
    with open(script) as file:
        version = re.search(r'^VERSION="([^"]+)"', file.read(), re.MULTILINE).group(1)
    packages.append({
        "name": "Sparkle",
        "version": version,
        "source": "https://github.com/sparkle-project/Sparkle",
        "licence": "MIT AND BSD-2-Clause AND Zlib",
        "text": text,
    })
    return packages


def spdx_of(text):
    """Which licence a text is, for a package that ships the text and no name."""
    if not text:
        return None
    if "Apache License" in text and "Version 2.0" in text:
        return "Apache-2.0"
    if "BSD License" in text or "Redistribution and use in source and binary forms" in text:
        return "BSD-3-Clause" if "Neither the name" in text or "nor the names of" in text else "BSD-2-Clause"
    if "Permission is hereby granted, free of charge" in text:
        return "MIT"
    if "Permission to use, copy, modify, and/or distribute this software" in text:
        return "ISC"
    return None


def named(packages):
    """A package that states no licence and ships a text we know: use the text."""
    for package in packages:
        if not package.get("licence"):
            package["licence"] = spdx_of(package.get("text"))
    return packages


# --- what a person should look at -------------------------------------------

def judge(licence):
    """None when a licence only asks for its notice; otherwise why to look."""
    if not licence or str(licence).strip().lower() in ("unknown", "unlicensed", "none"):
        return "no licence stated"
    text = str(licence).strip()
    if re.match(r"^see licen[sc]e in", text, re.IGNORECASE):
        return "its own terms, not a named licence"
    names = [name.strip(" ()") for name in re.split(r"\s+(?:OR|AND|WITH)\s+|/", text) if name.strip(" ()")]
    either = " OR " in text
    verdicts = ["copyleft" if COPYLEFT.search(name) else None if PERMISSIVE.match(name) else "not recognised" for name in names]
    if either and any(verdict is None for verdict in verdicts):
        return None  # A choice of licences, and one of them only asks for a notice.
    if "copyleft" in verdicts:
        return "copyleft: asks for more than a notice"
    if "not recognised" in verdicts:
        return "a licence this script does not recognise"
    return None


# --- writing it down --------------------------------------------------------

class Texts:
    """Every licence text once, numbered, however many packages share it."""

    def __init__(self):
        self.order = []
        self.number = {}

    def ref(self, text):
        if not text or not text.strip():
            return None
        key = hashlib.sha256(re.sub(r"\s+", " ", text).strip().encode()).hexdigest()
        if key not in self.number:
            self.order.append(text.strip())
            self.number[key] = len(self.order)
        return self.number[key]


def table(rows, texts):
    lines = []
    for row in sorted(rows, key=lambda row: (row["name"].lower(), str(row["version"]))):
        ref = texts.ref(row.get("text"))
        licence = row.get("licence") or "(no licence stated in the package)"
        lines.append("  %s %s    %s%s" % (row["name"], row["version"], licence, "    [text %d]" % ref if ref else ""))
    return lines


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--out", required=True)
    parser.add_argument("--web", default="agent-os-web:local")
    parser.add_argument("--computer", default="agent-os-runtime:local")
    parser.add_argument("--version", default="")
    options = parser.parse_args()
    os.makedirs(options.out, exist_ok=True)

    with open(os.path.join(HERE, "vm", "Sources", "agentos-vm", "Resources", "stack.json")) as file:
        stack = [(container["name"], container["image"]) for container in json.load(file)["containers"]]
    with open(os.path.join(HERE, "vm", "Sources", "agentos-vm", "Stack.swift")) as file:
        kong = re.search(r'public\.ecr\.aws/supabase/kong:[^"]*', file.read())
    if kong:
        stack.append(("gateway", kong.group(0)))
    with open(os.path.join(HERE, "kernel.sh")) as file:
        kernel_url = re.search(r'KERNEL_URL="([^"]+)"', file.read()).group(1)
    with open(os.path.join(HERE, "vm", "Sources", "agentos-vm", "Machine.swift")) as file:
        start_up = re.search(r'initImage = "([^"]+)"', file.read()).group(1)
    for image in [options.web, options.computer] + [image for _, image in stack]:
        if not has_image(image):
            sys.exit("notices.py: Docker has no image %s. Make the release first (local/mac/release.sh)." % image)

    texts = Texts()
    review = []

    def look(where, name, version, licence):
        why = judge(licence)
        if why:
            review.append({"where": where, "name": name, "version": version, "licence": licence, "why": why})

    say("  the Mac app's packages")
    swift = swift_packages()
    say("  the web app's packages")
    web = npm_of_checkout()
    web_system = system_packages(options.web)
    say("  the agent computer's packages")
    computer = npm_in_image(options.computer, ["/app/node_modules", "/usr/local/lib/node_modules", "/opt/agent-os/cli/opt", "/opt"])
    computer_system = system_packages(options.computer)
    computer_python = python_packages(options.computer)
    tools = []
    for name, command, source, licence in BUILT_IN_TOOLS:
        said = in_image(options.computer, "%s 2>/dev/null | head -1" % command).strip()
        tools.append({"name": name, "version": re.sub(r"^[^0-9]*", "", said) or "?", "source": source, "licence": licence})
    browser = in_image(options.computer, "ls /ms-playwright 2>/dev/null").split()
    node_licence = in_image(options.computer, "cat /usr/local/LICENSE 2>/dev/null | head -c 200000")
    ffmpeg_licence = in_image(options.computer, "cat /ms-playwright/ffmpeg-*/COPYING.LGPLv2.1 2>/dev/null | head -c 60000")
    say("  the data stack's images")
    images = []
    for name, image in stack:
        about = next((value for key, value in UPSTREAM.items() if "/%s:" % key in "/%s" % image), None)
        images.append({
            "name": name, "image": image,
            "what": about[0] if about else image, "source": about[1] if about else None, "licence": about[2] if about else None,
            "system": system_packages(image), "nix": nix_packages(image),
        })

    # Mastra's packages are Apache-2.0 except their `ee/` folders, which are
    # under the Mastra Enterprise License and may not be passed on.
    for folder in in_image(options.computer, "find /app/node_modules/@mastra -type d -name ee 2>/dev/null").split():
        review.append({
            "where": "agent computer", "name": folder.replace("/app/node_modules/", ""), "version": "",
            "licence": "Mastra Enterprise License",
            "why": "not an open-source licence: may not be redistributed without Mastra's word",
        })
    for package in swift:
        look("Mac app", package["name"], package["version"], package["licence"])
    for package in web:
        look("web app", package["name"], package["version"], package["licence"])
    for package in computer:
        look("agent computer", package["name"], package["version"], package["licence"])
    for package in computer_python:
        look("agent computer (Python)", package["name"], package["version"], package["licence"])

    lines = []
    add = lines.append
    title = "Agent OS for Mac%s: other people's software in this download" % (" " + options.version if options.version else "")
    add(title)
    add("=" * len(title))
    add("")
    add("Made on %s by local/mac/notices.py, from the images of this release." % datetime.date.today().isoformat())
    add("")
    add("Agent OS for Mac runs in a Linux virtual machine on your Mac. The download is")
    add("made of the parts below. Each belongs to its authors and comes to you under")
    add("its own licence, which this file names. The licence texts are at the end.")
    add("")
    add("Source code. Parts of this download are under the GNU General Public License")
    add("or the GNU Lesser General Public License: the Linux kernel, and Debian and")
    add("Alpine system software such as FFmpeg, Poppler, Git and util-linux. Their")
    add("source code is published by the projects named with each part: Debian")
    add("(https://snapshot.debian.org, by package name and version), Alpine")
    add("(https://git.alpinelinux.org/aports), and for the kernel the address given in")
    add("its section. None of it is changed by us.")
    add("")

    add("1. The Mac app")
    add("--------------")
    add("The app and the tool that runs the virtual machine are built with these Swift")
    add("packages.")
    add("")
    for package in swift:
        ref = texts.ref(package["text"])
        add("  %s %s    %s    %s%s" % (
            package["name"], package["version"], package["licence"] or "(licence not found)", package["source"],
            "    [text %d]" % ref if ref else ""))
    add("")

    add("2. The web app")
    add("--------------")
    add("npm packages (%d). The list is every package the build can contain." % len(web))
    add("")
    lines.extend(table(web, texts))
    add("")
    add("Its system (Debian, %d packages). Each package's copyright and licence text" % len(web_system))
    add("is in the image at /usr/share/doc/<package>/copyright.")
    add("")
    for package in web_system:
        add("  %s %s    %s" % (package["name"], package["version"], ", ".join(package["licences"]) or "see its copyright file"))
    add("")

    add("3. The agent computer")
    add("---------------------")
    add("npm packages (%d)." % len(computer))
    add("")
    lines.extend(table(computer, texts))
    add("")
    add("Python libraries (%d)." % len(computer_python))
    add("")
    for package in computer_python:
        add("  %s %s    %s" % (package["name"], package["version"], package["licence"] or "(no licence stated in the package)"))
    add("")
    add("Tools built in.")
    add("")
    for tool in tools:
        add("  %s %s    %s    %s" % (tool["name"], tool["version"], tool["licence"], tool["source"]))
    add("  Codex is in the npm list above (@openai/codex, Apache-2.0).")
    add("  Claude Code is not part of this download. When you add it, it is installed")
    add("  on your own disk from Anthropic, under Anthropic's terms.")
    add("")
    add("Browser: Chromium, as built and published by Playwright (%s)." % ", ".join(name for name in browser if name.startswith("chromium")))
    add("  Chromium is under a BSD-style licence and contains other software under")
    add("  their own licences. Both are listed at chrome://credits in the browser and at")
    add("  https://chromium.googlesource.com/chromium/src/+/main/LICENSE")
    add("  Playwright's own FFmpeg build is under the GNU Lesser General Public License,")
    add("  version 2.1%s. Its source: https://ffmpeg.org" % (" [text %d]" % texts.ref(ffmpeg_licence) if ffmpeg_licence.strip() else ""))
    add("")
    add("Node.js%s." % (" [text %d]" % texts.ref(node_licence) if node_licence.strip() else ""))
    add("")
    add("Its system (Debian, %d packages), which includes LibreOffice, FFmpeg, Poppler," % len(computer_system))
    add("Git and the fonts. Each package's copyright and licence text is in the image at")
    add("/usr/share/doc/<package>/copyright.")
    add("")
    for package in computer_system:
        add("  %s %s    %s" % (package["name"], package["version"], ", ".join(package["licences"]) or "see its copyright file"))
    add("")

    add("4. The data stack")
    add("-----------------")
    add("These images are other projects' own, passed on as they publish them.")
    add("")
    for image in images:
        add("%s: %s" % (image["name"], image["what"]))
        add("  image    %s" % image["image"])
        if image["source"]:
            add("  source   %s" % image["source"])
            add("  licence  %s" % image["licence"])
        if image["system"]:
            add("  system packages (%d):" % len(image["system"]))
            for package in image["system"]:
                add("    %s %s    %s" % (package["name"], package["version"], ", ".join(package["licences"]) or "see its copyright file"))
        if image["nix"]:
            add("  software in its Nix store (%d), each under its own project's licence:" % len(image["nix"]))
            for name in image["nix"]:
                add("    %s" % name)
        add("")

    add("5. The Linux kernel and the virtual machine's start-up image")
    add("------------------------------------------------------------")
    add("Linux kernel: the kernel Kata Containers publishes, unchanged.")
    add("  from     %s" % kernel_url)
    add("  licence  GPL-2.0-only WITH Linux-syscall-note")
    add("  source   https://github.com/kata-containers/kata-containers (the release above")
    add("           names the kernel version and its configuration), and https://kernel.org")
    add("")
    add("Start-up image: Apple's, for its Containerization framework.")
    add("  image    %s" % start_up)
    add("  source   https://github.com/apple/containerization")
    add("  licence  Apache-2.0")
    add("")

    add("6. Licence texts")
    add("----------------")
    add("Each text once. The lists above point here by number.")
    for number, text in enumerate(texts.order, 1):
        add("")
        add("[text %d]" % number)
        add("")
        add(text)
    add("")

    with open(os.path.join(options.out, "NOTICES.txt"), "w", encoding="utf-8") as file:
        file.write("\n".join(lines))

    def bare(rows):
        return [{key: value for key, value in row.items() if key != "text"} for row in rows]

    inventory = {
        "version": options.version or None,
        "made": datetime.date.today().isoformat(),
        "macApp": bare(swift),
        "web": {"npm": bare(web), "system": web_system},
        "computer": {"npm": bare(computer), "python": computer_python, "system": computer_system, "tools": tools, "browser": browser},
        "images": images,
        "kernel": kernel_url,
        "startUpImage": start_up,
        "review": sorted(review, key=lambda entry: (entry["why"], entry["where"], entry["name"])),
    }
    with open(os.path.join(options.out, "notices.json"), "w", encoding="utf-8") as file:
        json.dump(inventory, file, indent=1, sort_keys=True)

    size = os.path.getsize(os.path.join(options.out, "NOTICES.txt"))
    say("  NOTICES.txt: %d KB, %d licence texts" % (size // 1024, len(texts.order)))
    say("  packages: Mac app %d, web app %d, agent computer %d npm + %d Python + %d system, %d images" % (
        len(swift), len(web), len(computer), len(computer_python), len(computer_system), len(images)))
    say("  to look at: %d (the `review` list in notices.json)" % len(review))


if __name__ == "__main__":
    main()
