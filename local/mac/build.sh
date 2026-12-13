#!/usr/bin/env bash
# Build "Agent OS.app": the Mac shell, with the tool that runs the VM packed
# inside it (local/mac/vm). Needs full Xcode, for the macOS 26 SDK.
#
#   local/mac/build.sh        -> local/mac/build/Agent OS.app
#
# The app is self-contained apart from the kernel and the images. Built with
# the address of a release (local/mac/release.sh), it fetches them itself at
# its first launch, into ~/Library/Application Support/Agent OS:
#
#   AGENT_OS_RELEASE_URL=https://…/release.json local/mac/build.sh
#
# Built without one, its folder is filled by hand (see vm/README.md), or the
# release is named when the app is opened (AGENT_OS_RELEASE=<address or folder>).
# No Docker is needed to run it.
#
# That address is also where the app looks for newer releases and updates
# itself from (vm/Sources/agentos-vm/Update.swift). It only uses a list from
# the web that is signed with our key, when it is built with the key's public
# half:
#
#   AGENT_OS_RELEASE_KEY=<public key> AGENT_OS_RELEASE_URL=https://… local/mac/build.sh
#
# (`agentos-vm release-key new` makes the pair; publish.sh signs with the
# private half.) Built with no key, the app takes a list as it comes, which is
# for development only: package.sh refuses to make a public build that way.
#
# The app replaces itself with Sparkle (https://sparkle-project.org): built
# with both an address and a key, it looks for a newer app in `appcast.xml`
# beside the release list (or at AGENT_OS_APPCAST_URL), and installs only an
# installer signed with that same key. publish.sh writes and signs it. A
# development build has no address or no key, carries Sparkle unused, and is
# updated by building it again. Sparkle is fetched once, at the version and
# checksum in sparkle.sh, into local/.state/sparkle.
#
# CFBundleVersion is the build's time (UTC, AGENT_OS_APP_BUILD to choose it):
# Sparkle offers an app whose number is higher, and two builds of the same
# agent computer version are still in order.
#
# It is signed for this Mac only, unless AGENT_OS_SIGN_IDENTITY names a
# "Developer ID Application" certificate: then it is signed for any Mac, with
# the hardened runtime Apple's notary asks for. local/mac/package.sh does the
# whole of that: build, sign, disk image, notarize.
#
# To work on the app, use local/mac/dev.sh: it builds the web image too and
# opens the app on a development folder.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# dev.sh builds a second app under another name and identifier, so macOS keeps
# its window and web data (cookies, saved drafts) apart from the real app's.
APP_NAME="${AGENT_OS_APP_NAME:-Agent OS}"
BUNDLE_ID="${AGENT_OS_BUNDLE_ID:-sh.agent-os.local}"
APP="$HERE/build/$APP_NAME.app"
export DEVELOPER_DIR="${DEVELOPER_DIR:-/Applications/Xcode.app/Contents/Developer}"
# "-" is a signature for this Mac only.
SIGN="${AGENT_OS_SIGN_IDENTITY:--}"
# The app carries the version of the agent computer it was built with.
VERSION="${AGENT_OS_APP_VERSION:-$(/usr/bin/python3 -c 'import json, sys; print(json.load(open(sys.argv[1]))["version"])' "$HERE/../../apps/mastra-runtime/package.json")}"
BUILD_NUMBER="${AGENT_OS_APP_BUILD:-$(date -u +%Y%m%d%H%M)}"

# Where a newer app is announced, and the key its installer must be signed
# with: both, or Sparkle stays off.
RELEASE_URL="${AGENT_OS_RELEASE_URL:-}"
RELEASE_KEY="${AGENT_OS_RELEASE_KEY:-}"
APPCAST_URL="${AGENT_OS_APPCAST_URL:-}"
if [ -z "$APPCAST_URL" ] && [ -n "$RELEASE_URL" ]; then APPCAST_URL="${RELEASE_URL%/*}/appcast.xml"; fi
APP_UPDATES=""
if [ -n "$APPCAST_URL" ] && [ -n "$RELEASE_KEY" ]; then
  # Checks by itself every three hours (10800 s; Sparkle's own default is a
  # day), as often as the VM tool looks for a release (`lookEvery` in
  # Update.swift). The installer is checked against the key before it is
  # opened, not only before it is installed.
  APP_UPDATES="  <key>SUFeedURL</key><string>$APPCAST_URL</string>
  <key>SUPublicEDKey</key><string>$RELEASE_KEY</string>
  <key>SUEnableAutomaticChecks</key><true/>
  <key>SUScheduledCheckInterval</key><integer>10800</integer>
  <key>SUVerifyUpdateBeforeExtraction</key><true/>"
fi

# 1. The tool that runs the VM.
(cd "$HERE/vm" && swift build -c release)
TOOL_BUILD="$HERE/vm/.build/release"

# Sparkle, fetched once and checked against its checksum (sparkle.sh).
SPARKLE="$("$HERE/sparkle.sh")"

rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources" "$APP/Contents/Frameworks"

cat >"$APP/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key><string>$APP_NAME</string>
  <key>CFBundleDisplayName</key><string>$APP_NAME</string>
  <key>CFBundleIdentifier</key><string>$BUNDLE_ID</string>
  <key>CFBundleExecutable</key><string>AgentOS</string>
  <key>CFBundleIconFile</key><string>AgentOS</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>$VERSION</string>
  <key>CFBundleVersion</key><string>$BUILD_NUMBER</string>
  <key>LSMinimumSystemVersion</key><string>26.0</string>
  <key>NSHighResolutionCapable</key><true/>
  <key>CFBundleAllowMixedLocalizations</key><true/>
  <key>AgentOSRelease</key><string>$RELEASE_URL</string>
  <key>AgentOSReleaseKey</key><string>$RELEASE_KEY</string>
$APP_UPDATES
  <key>NSLocalNetworkUsageDescription</key>
  <string>Agent OS runs in a private virtual machine on this Mac and talks to it over a network only this Mac can see.</string>
  <key>NSMicrophoneUsageDescription</key>
  <string>Agent OS uses the microphone only while you record a meeting, dictate a message or are on a voice call with an agent.</string>
  <key>NSAudioCaptureUsageDescription</key>
  <string>Agent OS records the sound this Mac plays only while you record a meeting, so the other side of the meeting is in the recording.</string>
  <key>NSAppTransportSecurity</key>
  <dict>
    <key>NSAllowsLocalNetworking</key><true/>
  </dict>
</dict>
</plist>
PLIST

# 2. The shell.
swiftc -O -swift-version 5 \
  -o "$APP/Contents/MacOS/AgentOS" \
  "$HERE/AgentOS.swift" "$HERE/SystemAudio.swift" "$HERE/MeetingMicrophone.swift" "$HERE/MeetingPrompts.swift" "$HERE/MeetingPromptCard.swift" "$HERE/Places.swift" \
  "$HERE/StartProgress.swift" "$HERE/CloudComputerList.swift" "$HERE/AppWindow.swift" "$HERE/MacComputerList.swift" \
  "$HERE/RemotePrompt.swift" "$HERE/InboxWatch.swift" "$HERE/Notifications.swift" "$HERE/MacLanguage.swift" \
  "$HERE/vm/Sources/agentos-vm/CodingPolicy.swift" \
  -F "$SPARKLE" -framework Sparkle -Xlinker -rpath -Xlinker @executable_path/../Frameworks \
  -framework Cocoa -framework WebKit -framework CoreAudio -framework AudioToolbox -framework AVFoundation \
  -framework UserNotifications

# 3. Sparkle, the tool and the files it reads, inside the app.
ditto "$SPARKLE/Sparkle.framework" "$APP/Contents/Frameworks/Sparkle.framework"
# The app is not sandboxed, so Sparkle installs an update by itself: its two
# helper services are for sandboxed apps only, and what is not there needs no
# signature.
rm -rf "$APP/Contents/Frameworks/Sparkle.framework/Versions/B/XPCServices" \
  "$APP/Contents/Frameworks/Sparkle.framework/XPCServices"
cp "$TOOL_BUILD/agentos-vm" "$APP/Contents/MacOS/agentos-vm"
cp -R "$TOOL_BUILD"/*.bundle "$APP/Contents/Resources/"
# The icon: the brand mark on a plate. Drawn by make-icon.mjs from the web
# app's own icon file and kept in the repo, so a build needs no browser.
# Emma's profile mark, rasterized from specialistMarkSvg("meeting-minutes").
cp "$HERE/MeetingEmma.png" "$APP/Contents/Resources/"
cp "$HERE/AgentOS.icns" "$APP/Contents/Resources/AgentOS.icns"
# The mark itself, the web app's own file, for the page the window shows while
# Agent OS starts (StartProgress.swift).
cp "$HERE/../../src/app/icon.svg" "$APP/Contents/Resources/AgentOSMark.svg"

# The tool is signed first and by itself: it is the one that needs the right
# to run a VM. Built here and run here, a local signature is enough. For other
# Macs it is a Developer ID signature with the hardened runtime and Apple's
# timestamp, without which the notary refuses the app.
#
# The app itself is signed with the right to use the microphone
# (app.entitlements): the web app records meetings and dictation in the window,
# and the app reads what this Mac plays through a device of its own, which is
# an input like any other (SystemAudio.swift).
# The hardened runtime refuses the microphone to an app signed without it,
# whatever the person answers, and macOS asks the person at all only because
# of NSMicrophoneUsageDescription above.
#
# Sparkle is signed again, inside out, with the app's own signature: the
# hardened runtime loads only libraries signed by the same team, and its
# helper services were taken out.
SPARKLE_IN_APP="$APP/Contents/Frameworks/Sparkle.framework"
sign_sparkle() {
  codesign "$@" "$SPARKLE_IN_APP/Versions/B/Autoupdate"
  codesign "$@" "$SPARKLE_IN_APP/Versions/B/Updater.app"
  codesign "$@" "$SPARKLE_IN_APP"
}
if [ "$SIGN" = "-" ]; then
  sign_sparkle --force --sign -
  codesign --force --sign - --entitlements "$HERE/vm/vz.entitlements" "$APP/Contents/MacOS/agentos-vm"
  codesign --force --sign - --entitlements "$HERE/app.entitlements" "$APP"
else
  sign_sparkle --force --options runtime --timestamp --sign "$SIGN"
  codesign --force --options runtime --timestamp --sign "$SIGN" \
    --entitlements "$HERE/vm/vz.entitlements" "$APP/Contents/MacOS/agentos-vm"
  codesign --force --options runtime --timestamp --sign "$SIGN" \
    --entitlements "$HERE/app.entitlements" "$APP"
  codesign --verify --strict --deep "$APP"
fi

echo "Built: $APP ($VERSION)"
