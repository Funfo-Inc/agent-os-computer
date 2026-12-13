#!/bin/bash
# Checks, on this Mac and with the output it has now, that the app hears what
# the Mac plays at the right speed: local/mac/checks/system-audio-check.swift
# built with the app's own SystemAudio.swift. It plays a quiet tone for about
# fifteen seconds. Worth running with Bluetooth earbuds connected, and on a
# Mac with a display that has microphones.
#
#   local/mac/check-system-audio.sh
#
# The program you run it from (Terminal, a coding tool) needs macOS's leave to
# record this Mac's sound and to use the microphone.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

command -v swiftc >/dev/null || { echo "swiftc is missing: install Xcode's command line tools." >&2; exit 1; }

# A tone as a WAV file: 440 Hz, 20 seconds, one channel, quiet.
/usr/bin/python3 - "$WORK/tone.wav" <<'PY'
import math, struct, sys, wave
rate = 44100
with wave.open(sys.argv[1], "wb") as out:
    out.setnchannels(1); out.setsampwidth(2); out.setframerate(rate)
    out.writeframes(b"".join(struct.pack("<h", int(3276 * math.sin(2 * math.pi * 440 * i / rate))) for i in range(rate * 20)))
PY

# The check has top-level statements, so it is the file named main.swift.
cp "$HERE/checks/system-audio-check.swift" "$WORK/main.swift"
swiftc -O -swift-version 5 -o "$WORK/check" "$HERE/SystemAudio.swift" "$WORK/main.swift" \
  -framework CoreAudio -framework AudioToolbox -framework AVFoundation
"$WORK/check" "$WORK/tone.wav"
