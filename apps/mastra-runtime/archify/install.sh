#!/bin/sh
# Bakes archify (https://github.com/tt-a1i/archify, MIT) into the image: the
# diagram renderer behind the `archify` default skill. It turns a JSON
# description into a checked, self-contained HTML page and verifies the page
# in a real headless browser before handing it over.
#
# Runs once at image build, as root, AFTER Playwright's Chromium is installed
# (the wrapper points at it). Next to this script the Dockerfile copies the
# skill's SKILL.md, whose /opt/archify paths are checked against what this
# version ships, so a version bump that moves a schema or guide breaks the
# build instead of the agent.
#
# Bumping: set ARCHIFY_VERSION + ARCHIFY_SHA256 (the release page lists the
# asset's digest), bump the runtime version, and diff upstream's SKILL.md
# against ours for anything worth carrying over.
set -eu

ARCHIFY_VERSION=3.2.0
ARCHIFY_SHA256=70e210265c59f24dcbdf2a502ff671104b5454e7ee7d3554aecd86bad32384f5
PREFIX=/opt/archify
HERE=$(cd "$(dirname "$0")" && pwd)

tmp=$(mktemp -d)
curl -fsSL -o "$tmp/archify.zip" \
  "https://github.com/tt-a1i/archify/releases/download/v$ARCHIFY_VERSION/archify.zip"
echo "$ARCHIFY_SHA256  $tmp/archify.zip" | sha256sum -c -
# No `unzip` in the image; system Python is already here for the office stack.
python3 -m zipfile -e "$tmp/archify.zip" "$tmp/x"
rm -rf "$PREFIX"
mv "$tmp/x/archify" "$PREFIX"
rm -rf "$tmp"

# The rendered gallery pages (~13 MB) are demos for people browsing the repo;
# the skill only reads the example candidates (*.json).
rm -f "$PREFIX"/examples/*.html

# Japanese viewer UI. Upstream bundles en / zh-CN / zh-TW / es / ko / ar and
# ships a reviewed ja catalog only as an example to paste into each diagram's
# `meta.translations` (~460 strings per diagram). Enroll it as a bundled
# catalog instead, topped up with the strings it lacks, so `meta.locale: "ja"`
# alone localizes the viewer. Only en's keys are kept: the renderer rejects
# unknown ones.
node - "$PREFIX" "$HERE/ja-catalog-additions.json" <<'EOF'
const fs = require("node:fs");
const path = require("node:path");
const [prefix, additionsFile] = process.argv.slice(2);
const read = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
const write = (file, value) => fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
const locales = path.join(prefix, "locales");
const en = read(path.join(locales, "en.json"));
const ja = { ...read(path.join(prefix, "examples/locales/ja.json")), ...read(additionsFile) };
const catalog = Object.fromEntries(Object.keys(en).filter((key) => key in ja).map((key) => [key, ja[key]]));
write(path.join(locales, "ja.json"), catalog);
const manifest = read(path.join(locales, "manifest.json"));
if (!manifest.catalogs.some((entry) => entry.locale === "ja")) {
  manifest.catalogs.push({ locale: "ja", file: "ja.json" });
}
write(path.join(locales, "manifest.json"), manifest);
const missing = Object.keys(en).filter((key) => !(key in catalog));
if (missing.length > 0) {
  console.warn(`archify: ${missing.length} ja viewer strings fall back to English: ${missing.join(", ")}`);
}
EOF

chmod -R a+rX "$PREFIX"

# The `archify` command agents run. Headless checks use the image's
# Playwright Chromium, launched with --no-sandbox as the browser tools launch
# it (Playwright's default): as the unprivileged `agentos` user, Chromium's own
# sandbox aborts with "No usable sandbox!" in this container. The page it
# opens is the agent's own render. Update checks are off: the version is
# pinned to the image, so a notice would offer an update nobody can install.
chrome=$(ls -d /ms-playwright/chromium-*/chrome-linux*/chrome 2>/dev/null | head -n 1)
if [ ! -x "$chrome" ]; then
  echo "archify: no Playwright Chromium under /ms-playwright" >&2
  exit 1
fi
cat > /usr/local/bin/archify <<EOF
#!/bin/sh
# archify $ARCHIFY_VERSION, baked by apps/mastra-runtime/archify/install.sh.
export ARCHIFY_CHROME="\${ARCHIFY_CHROME:-$chrome}"
export ARCHIFY_CHROME_NO_SANDBOX=1
export ARCHIFY_UPDATE_CHECK_DISABLED=1
exec node $PREFIX/bin/archify.mjs "\$@"
EOF
chmod 755 /usr/local/bin/archify

# Every package path the skill names must exist in this version.
grep -o '/opt/archify/[A-Za-z0-9._/-]*' "$HERE/SKILL.md" | sed 's/[.]*$//' | sort -u |
  while read -r named; do
    if [ ! -e "$named" ]; then
      echo "archify: SKILL.md names $named, which archify $ARCHIFY_VERSION does not ship" >&2
      exit 1
    fi
  done

archify doctor
