#!/usr/bin/env bash
# Make the file people download: "Agent OS.app" in a disk image, signed and
# notarized so macOS opens it on any Mac.
#
#   local/mac/package.sh                           a disk image for this Mac only (not signed for others)
#   local/mac/package.sh --sign "Developer ID Application: Example Inc. (ABCDE12345)" \
#                        --notary-profile agent-os   signed, notarized, ready to publish
#   ... --release-url <address>                    where the app fetches its kernel and images,
#                                                  and later its updates
#                                                  (default: the public download address)
#   ... --release-key <public key>                 the app only uses a release list signed with
#                                                  this key (default: $AGENT_OS_RELEASE_KEY)
#   ... --out <folder>                             where the disk image goes (default: local/.state/dist)
#
# The steps, in order: build the app with the release address inside it
# (build.sh), sign it, put it in a disk image with a link to Applications,
# sign the image, send it to Apple's notary and wait, and attach Apple's
# answer to the image so it opens with no network. The app it built
# (local/mac/build/Agent OS.app) is removed once it is in the image.
#
# Once per Mac that packages, before the first signed run:
#   1. Install the "Developer ID Application" certificate in the login
#      keychain (Xcode -> Settings -> Accounts -> Manage Certificates).
#      `security find-identity -v -p codesigning` then lists its name.
#   2. Save the notary sign-in under a name of your choice:
#        xcrun notarytool store-credentials agent-os \
#          --apple-id <apple id> --team-id <team id> --password <app-specific password>
#      The password stays in the keychain. This script is only given the name.
#
#   3. The release key. Every release list is signed (publish.sh), and the
#      app is built with the key's public half, so that nobody who gets into
#      the file store can hand a Mac other images. Make the pair once:
#        local/mac/vm/.build/release/agentos-vm release-key new
#      Keep the private half in 1Password as AGENT_OS_RELEASE_SIGNING_KEY (a
#      line in .env.tpl makes scripts/with-secrets.sh provide it), and pass
#      the public half here. A build that is signed for other Macs must have
#      it: this script stops without. The same key signs a newer app's
#      installer: the app updates itself with Sparkle, from appcast.xml beside
#      the release list (build.sh, publish.sh).
#      Never make a second pair for an app people already have: their app
#      would refuse every later release, and every later app.
#
# Then publish the image and the release together:
#   scripts/with-secrets.sh local/mac/publish.sh --release <folder> --installer <image> --apply
#
# Needs full Xcode. Only the unsigned path has been run (2026-11-27): no
# Developer ID certificate existed yet.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
export DEVELOPER_DIR="${DEVELOPER_DIR:-/Applications/Xcode.app/Contents/Developer}"

SIGN="-" PROFILE="" RELEASE_URL="https://www.agent-os.sh/api/downloads/mac/release.json" OUT="$ROOT/local/.state/dist"
RELEASE_KEY="${AGENT_OS_RELEASE_KEY:-}"
while [ $# -gt 0 ]; do
  case "$1" in
    --sign) [ $# -ge 2 ] || { echo "--sign needs a certificate's name" >&2; exit 2; }; SIGN="$2"; shift ;;
    --notary-profile) [ $# -ge 2 ] || { echo "--notary-profile needs a name" >&2; exit 2; }; PROFILE="$2"; shift ;;
    --release-url) [ $# -ge 2 ] || { echo "--release-url needs an address" >&2; exit 2; }; RELEASE_URL="$2"; shift ;;
    --release-key) [ $# -ge 2 ] || { echo "--release-key needs a public key" >&2; exit 2; }; RELEASE_KEY="$2"; shift ;;
    --out) [ $# -ge 2 ] || { echo "--out needs a folder" >&2; exit 2; }; OUT="$2"; shift ;;
    -h | --help) awk 'NR > 1 { if (!/^#/) exit; sub(/^# ?/, ""); print }' "${BASH_SOURCE[0]}"; exit 0 ;;
    *) echo "package.sh: unknown option $1 (see --help)" >&2; exit 2 ;;
  esac
  shift
done

say() { printf '\n== %s\n' "$*"; }
die() { printf '\npackage.sh: %s\n' "$*" >&2; exit 1; }

[ -z "$PROFILE" ] || [ "$SIGN" != "-" ] || die "--notary-profile needs --sign: Apple notarizes only what a Developer ID signed"
# An app for other Macs downloads what it runs. Without the key it would run
# whatever the list at its address names.
[ "$SIGN" = "-" ] || [ -n "$RELEASE_KEY" ] ||
  die "a build for other Macs needs --release-key <public key> (see \"The release key\" in --help)"
if [ "$SIGN" != "-" ]; then
  security find-identity -v -p codesigning | grep -F -q "\"$SIGN\"" ||
    die "no certificate named \"$SIGN\" in the keychain. \`security find-identity -v -p codesigning\` lists the ones there."
fi

say "Building Agent OS"
AGENT_OS_RELEASE_URL="$RELEASE_URL" AGENT_OS_RELEASE_KEY="$RELEASE_KEY" AGENT_OS_SIGN_IDENTITY="$SIGN" "$HERE/build.sh"
APP="$HERE/build/Agent OS.app"
VERSION="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$APP/Contents/Info.plist")"

say "Making the disk image"
mkdir -p "$OUT"
OUT="$(cd "$OUT" && pwd)"
IMAGE="$OUT/Agent-OS-$VERSION.dmg"
STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT
# -c: a clone, so the copy takes no time and no room.
cp -cR "$APP" "$STAGE/Agent OS.app"
# What a person drags the app onto.
ln -s /Applications "$STAGE/Applications"
rm -f "$IMAGE"
hdiutil create -quiet -volname "Agent OS" -srcfolder "$STAGE" -fs HFS+ -format UDZO "$IMAGE"
# The disk image now holds the app, so the build copy goes. It has the
# installed app's id, so left in the checkout it shows as a second "Agent OS"
# in Spotlight and Launchpad, and opening it runs a release that did not come
# through an update on the person's own folder.
rm -rf "$APP"

if [ "$SIGN" != "-" ]; then
  say "Signing the disk image"
  codesign --force --timestamp --sign "$SIGN" "$IMAGE"
fi

if [ -n "$PROFILE" ]; then
  say "Sending it to Apple's notary (a few minutes)"
  xcrun notarytool submit "$IMAGE" --keychain-profile "$PROFILE" --wait ||
    die "the notary did not accept it. \`xcrun notarytool log <id> --keychain-profile $PROFILE\` says why."
  say "Attaching Apple's answer"
  xcrun stapler staple "$IMAGE"
  # What macOS itself will decide when someone opens it.
  spctl --assess --type open --context context:primary-signature --verbose=2 "$IMAGE" ||
    die "macOS would still refuse this image"
fi

echo
echo "Disk image: $IMAGE ($(du -h "$IMAGE" | cut -f1 | tr -d ' '))"
if [ "$SIGN" = "-" ]; then
  echo "  Signed for this Mac only: another Mac will refuse to open it."
elif [ -z "$PROFILE" ]; then
  echo "  Signed, not notarized: another Mac will warn before opening it."
else
  echo "  Signed and notarized."
fi
echo "  its release: $RELEASE_URL"
