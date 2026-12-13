#!/usr/bin/env bash
# Make a release: the folder a Mac fills itself from at its first start.
#
#   local/mac/release.sh --out <folder>             from the images Docker has now
#   local/mac/release.sh --out <folder> --build     build the web app's and the
#                                                    agent computer's image first
#   local/mac/release.sh --out <folder> --kernel <file>   use this kernel, download nothing
#   local/mac/release.sh --out <folder> --only web,computer
#                                                    export only these images again; the
#                                                    rest, the kernel and the start-up image
#                                                    stay as the release in <folder> has them
#   local/mac/release.sh --out <folder> --min-app <version>
#                                                    this release needs at least that Mac app.
#                                                    Not remembered: pass it at every release that
#                                                    needs it ("When a release needs the newer app"
#                                                    in vm/README.md says when, and which version)
#   local/mac/release.sh --out <folder> --no-notices
#                                                    leave the licence list out (a release made
#                                                    this way cannot be published)
#
# The folder holds `release.json` and `blobs/sha256/<hash>` (see
# vm/Sources/agentos-vm/Release.swift). Put it anywhere a web address reaches,
# or leave it on this Mac, and give the address to the app:
#
#   agentos-vm up --home <folder> --release <address or folder>
#   AGENT_OS_RELEASE=<address or folder> open "Agent OS.app"
#
# Running it again into the same folder adds only what changed: files are
# named by their contents, so the ones a new build shares with the last stay.
#
# What goes in: the Linux kernel, the VM's own start-up image, the five images
# of the data stack, the web app's image and the agent computer's. All for
# Apple chips.
#
# The list also says which release it is: a build number that only goes up
# (the minute it was made), the commit, and the newest release notes. A Mac
# that runs an older build is offered this one as an update, and fetches only
# the files it does not have (vm/Sources/agentos-vm/Update.swift). So keep
# making releases into the same folder, on a machine that still has Docker's
# build cache: a layer that is built again from nothing is a different file,
# and every Mac would download it again. --only skips the images that did not
# change, which keeps them the very same files.
#
# A release also says whose software it contains: notices.py lists every
# package in the images with its licence, and the list travels with the
# release as one more file (NOTICES.txt). It reads the images Docker has, so
# with --only the images that are kept must still be the ones Docker has.
#
# AGENT_OS_WEB_IMAGE and AGENT_OS_RUNTIME_IMAGE can name a specific pair of
# local builds. Both default to the images used by local/mac/dev.sh.
# Needs Docker (with "Use containerd for pulling and storing images" on) and
# full Xcode, to build the tool that fetches the start-up image.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
WEB_IMAGE="${AGENT_OS_WEB_IMAGE:-agent-os-web:local}"
COMPUTER_IMAGE="${AGENT_OS_RUNTIME_IMAGE:-agent-os-runtime:local}"
# Skopeo v1.20.0. Pin the encoder so unchanged layers keep their hash across
# releases and across the images that share them.
SKOPEO="quay.io/skopeo/stable@sha256:47853bb9fb24202af9110531ebd6e43c5f97701254ca290596640290d17942f4"
# shellcheck source=local/mac/kernel.sh
. "$HERE/kernel.sh"

OUT="" BUILD=0 KERNEL="" ONLY="" MIN_APP="" NOTICES_WANTED=1
while [ $# -gt 0 ]; do
  case "$1" in
    --out) [ $# -ge 2 ] || { echo "--out needs a folder" >&2; exit 2; }; OUT="$2"; shift ;;
    --kernel) [ $# -ge 2 ] || { echo "--kernel needs a file" >&2; exit 2; }; KERNEL="$2"; shift ;;
    --only) [ $# -ge 2 ] || { echo "--only needs image names, like web,computer" >&2; exit 2; }; ONLY="$2"; shift ;;
    --min-app) [ $# -ge 2 ] || { echo "--min-app needs a version" >&2; exit 2; }; MIN_APP="$2"; shift ;;
    --build) BUILD=1 ;;
    --no-notices) NOTICES_WANTED=0 ;;
    -h | --help) awk 'NR > 1 { if (!/^#/) exit; sub(/^# ?/, ""); print }' "${BASH_SOURCE[0]}"; exit 0 ;;
    *) echo "release.sh: unknown option $1 (see --help)" >&2; exit 2 ;;
  esac
  shift
done

say() { printf '\n== %s\n' "$*"; }
die() { printf '\nrelease.sh: %s\n' "$*" >&2; exit 1; }

[ -n "$OUT" ] || die "--out <folder> is required"
[ -z "$KERNEL" ] || [ -f "$KERNEL" ] || die "--kernel: no file at $KERNEL"
command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1 || die "Docker is not running."
mkdir -p "$OUT/blobs/sha256"
OUT="$(cd "$OUT" && pwd)"
[ -z "$ONLY" ] || [ -f "$OUT/release.json" ] ||
  die "--only keeps the other images as the release in $OUT has them, and there is none yet. Run it once without --only."
[ -z "$ONLY" ] || [ -z "$KERNEL" ] || die "--only keeps the kernel the release has: leave --kernel out"
WORK="$OUT/.work"
rm -rf "$WORK"
mkdir -p "$WORK"
trap 'rm -rf "$WORK"' EXIT

# name=image for everything the VM runs, from the same files its tool reads.
images() {
  /usr/bin/python3 - "$HERE/vm/Sources/agentos-vm/Resources/stack.json" <<'PY'
import json, sys
for c in json.load(open(sys.argv[1]))["containers"]:
    print(f'{c["name"]}={c["image"]}')
PY
  local kong
  kong="$(grep -o 'public\.ecr\.aws/supabase/kong:[^"]*' "$HERE/vm/Sources/agentos-vm/Stack.swift" | head -1)"
  [ -n "$kong" ] || die "could not find the gateway's image in local/mac/vm/Sources/agentos-vm/Stack.swift"
  echo "gateway=$kong"
  echo "web=$WEB_IMAGE"
  echo "computer=$COMPUTER_IMAGE"
}

# The images this run exports: all of them, or the ones --only names.
exported() {
  local name image
  while IFS='=' read -r name image; do
    case ",$ONLY," in
      ,, | *",$name,"*) echo "$name=$image" ;;
    esac
  done < <(images)
}
if [ -n "$ONLY" ]; then
  NAMES=" $(images | cut -d= -f1 | tr '\n' ' ')"
  for name in ${ONLY//,/ }; do
    case "$NAMES" in
      *" $name "*) ;;
      *) die "--only: there is no image called $name (the names:$NAMES)" ;;
    esac
  done
fi

if [ "$BUILD" = 1 ]; then
  say "Building the web app and its image (a few minutes)"
  "$ROOT/local/vm/build-web-image.sh" "$WEB_IMAGE"
  say "Building the agent computer's image (several minutes)"
  docker build -t "$COMPUTER_IMAGE" "$ROOT/apps/mastra-runtime"
fi

# What Docker does not have: the others' images are pulled, ours are built.
while IFS='=' read -r name image; do
  docker image inspect "$image" >/dev/null 2>&1 && continue
  case "$name" in
    web | computer) die "the $name image ($image) is not built. Run this again with --build." ;;
    *)
      say "Pulling $image"
      docker pull --platform linux/arm64 "$image" ||
        die "$image could not be pulled. Supabase's registry limits anonymous downloads; try again later."
      ;;
  esac
done < <(exported)

# An export's files go under their hashes; its index stays for the list.
keep_files() { # <name>
  local blob
  for blob in "$WORK/$1"/blobs/sha256/*; do
    if [ -f "$OUT/blobs/sha256/$(basename "$blob")" ]; then rm -f "$blob"; else mv "$blob" "$OUT/blobs/sha256/"; fi
  done
}

skopeo() { # <output folder> <skopeo command...>
  local output="$1"
  shift
  docker run --rm --network none -e GOMAXPROCS=2 \
    -v "$WORK/export:/input:ro" -v "$output:/output" "$SKOPEO" \
    --override-os linux --override-arch arm64 "$@"
}

while IFS='=' read -r name image; do
  say "Exporting the $name image ($image)"
  mkdir -p "$WORK/export" "$WORK/$name"
  docker save "$image" | tar -x -C "$WORK/export"
  [ -f "$WORK/export/index.json" ] ||
    die "Docker's export of $image has no index.json. Turn on \"Use containerd for pulling and storing images\" in Docker's settings."
  # Keep one independently reusable blob per layer. The Mac VM reads OCI
  # zstd layers directly and needs no extra software or second download.
  source_config=$(skopeo "$WORK/$name" inspect --raw --config oci:/input | shasum -a 256 | cut -d' ' -f1)
  skopeo "$WORK/$name" copy --image-parallel-copies 2 \
    --format oci --dest-compress-format zstd --dest-compress-level 19 \
    oci:/input "oci:/output:$image"
  # Converting older Docker manifests can drop settings such as Healthcheck.
  # Use the original export whenever the config did not survive byte for byte.
  if [ ! -f "$WORK/$name/blobs/sha256/$source_config" ]; then
    say "Keeping the original $name image to preserve its configuration"
    rm -rf "$WORK/$name"
    mv "$WORK/export" "$WORK/$name"
  fi
  docker image history --platform linux/arm64 --human=false --format '{{.Size}}' "$image" >"$WORK/$name/layer-sizes"
  # Which build Docker exported, so a later --only can tell whether Docker
  # still has the image this release keeps.
  docker image inspect "$image" --format '{{.Id}}' >"$WORK/$name/docker-id"
  rm -rf "$WORK/export"
  keep_files "$name"
done < <(exported)

if [ -z "$ONLY" ]; then
  # The VM's own start-up image. Docker cannot fetch it (it is not built the way
  # Docker expects), so the tool that boots from it does.
  say "Fetching the VM's own start-up image"
  export DEVELOPER_DIR="${DEVELOPER_DIR:-/Applications/Xcode.app/Contents/Developer}"
  (cd "$HERE/vm" && swift build -c release >/dev/null) || die "the tool that runs the VM did not build (local/mac/vm)"
  "$HERE/vm/.build/release/agentos-vm" start-up-image --out "$WORK/vminit" ||
    die "the VM's start-up image could not be fetched"
  keep_files vminit

  if [ -z "$KERNEL" ]; then
    say "Downloading a Linux kernel (290 MB)"
    KERNEL="$WORK/vmlinux"
    fetch_kernel_into "$KERNEL" "$WORK/kernel" || die "the kernel could not be downloaded"
  fi
fi

# The version is read from the image itself, not from this checkout: without
# --build the image may be an older build than the files here.
VERSION="$(docker run --rm --entrypoint cat "$COMPUTER_IMAGE" /app/package.json |
  /usr/bin/python3 -c 'import json, sys; print(json.load(sys.stdin)["version"])')" ||
  die "could not read the agent computer's version from $COMPUTER_IMAGE"
[ -n "$VERSION" ] || die "could not read the agent computer's version from $COMPUTER_IMAGE"
# With --only and the agent computer left alone, the release still carries the
# agent computer it had, whatever Docker has built since.
case ",$ONLY," in
  ,, | *,computer,*) ;;
  *) VERSION="$(/usr/bin/python3 -c 'import json, sys; print(json.load(open(sys.argv[1]))["version"])' "$OUT/release.json")" ;;
esac

# Whose software the release contains (notices.py). It reads the images Docker
# has now. An image this run kept from the last release must be the same build
# Docker has, or the list would describe something else.
NOTICES_FILE=""
if [ "$NOTICES_WANTED" = 1 ]; then
  if [ -n "$ONLY" ]; then
    while IFS='=' read -r name image; do
      case ",$ONLY," in *",$name,"*) continue ;; esac
      kept="$(/usr/bin/python3 -c '
import json, sys
for image in json.load(open(sys.argv[1]))["images"]:
    if image["name"] == sys.argv[2]:
        print(image.get("dockerId", ""))' "$OUT/release.json" "$name")"
      [ -z "$kept" ] || [ "$kept" = "$(docker image inspect "$image" --format '{{.Id}}' 2>/dev/null)" ] ||
        die "the release keeps the $name image as it was, and Docker now has another build of $image, so the licence list would not match. Export it too (--only ...,$name), or pass --no-notices."
    done < <(images)
  fi
  say "Listing the licences of what is inside"
  "$HERE/notices.py" --out "$WORK/notices" --web "$WEB_IMAGE" --computer "$COMPUTER_IMAGE" --version "$VERSION" ||
    die "the licence list could not be made (local/mac/notices.py). --no-notices leaves it out, for a release that will not be published."
  NOTICES_FILE="$WORK/notices/NOTICES.txt"
  cp "$WORK/notices/NOTICES.txt" "$WORK/notices/notices.json" "$OUT/"
fi

# Which release this is. The build number is the minute it was made (UTC), so
# it goes up by itself and needs no counter kept anywhere.
BUILD_NUMBER="$(date -u +%Y%m%d%H%M)"
COMMIT="$(git -C "$ROOT" rev-parse --short=12 HEAD 2>/dev/null || true)"
[ -z "$COMMIT" ] || [ -z "$(git -C "$ROOT" status --porcelain 2>/dev/null)" ] || COMMIT="$COMMIT+changes"
# The newest release notes, for "What's new" on a Mac that is offered this
# release. Left out when this checkout has no dependencies installed.
NOTES="$WORK/notes.json"
(cd "$ROOT" && node --import tsx local/mac/release-notes.mts "$VERSION" >"$NOTES" 2>/dev/null) || {
  echo "  note: the release notes could not be read (run pnpm install); the list goes without them" >&2
  echo "[]" >"$NOTES"
}

say "Writing the list"
/usr/bin/python3 - "$OUT" "$WORK" "$KERNEL" "$VERSION" "$BUILD_NUMBER" "$COMMIT" "$MIN_APP" "$NOTES" "$ONLY" "$NOTICES_FILE" <<'PY'
import hashlib, json, os, shutil, sys

out, work, kernel, version, build, commit, min_app, notes_path, only, notices_path = sys.argv[1:11]
# With --only, what this run did not export stays as the last release had it.
previous = None
if os.path.isfile(os.path.join(out, "release.json")):
    with open(os.path.join(out, "release.json")) as file:
        previous = json.load(file)
blobs = os.path.join(out, "blobs", "sha256")


def sha256(path):
    digest = hashlib.sha256()
    with open(path, "rb") as file:
        for chunk in iter(lambda: file.read(1 << 20), b""):
            digest.update(chunk)
    return digest.hexdigest()


def blob(name):
    path = os.path.join(blobs, name)
    if not os.path.isfile(path):
        sys.exit(f"release.sh: an image names the file {name[:12]}…, and the export does not hold it")
    return {"sha256": name, "bytes": os.path.getsize(path)}


def reachable(digest, seen):
    """Every file an image's index leads to: indexes, manifests, settings, layers."""
    name = digest.removeprefix("sha256:")
    if name in seen:
        return
    seen.add(name)
    path = os.path.join(blobs, name)
    if not os.path.isfile(path) or os.path.getsize(path) > 4 << 20:
        return  # a layer, or a file for another chip that the export left out
    try:
        document = json.load(open(path))
    except (ValueError, UnicodeDecodeError):
        return
    if not isinstance(document, dict):
        return
    for child in document.get("manifests", []) + document.get("layers", []):
        reachable(child["digest"], seen)
    if "config" in document and isinstance(document["config"], dict) and "digest" in document["config"]:
        reachable(document["config"]["digest"], seen)


def mac_index(layout):
    # The VM records an image index's digest on its installed disk. Give it
    # that index up front, so the recorded digest is also the release's.
    def document(descriptor):
        with open(os.path.join(blobs, descriptor["digest"].removeprefix("sha256:"))) as file:
            return json.load(file)

    manifest, = layout["manifests"]
    config = document(document(manifest)["config"])
    platform = {"os": config["os"], "architecture": config["architecture"]}
    if platform != {"os": "linux", "architecture": "arm64"}:
        sys.exit(f"release.sh: a Mac release needs linux/arm64, got {platform}")
    annotations = manifest.pop("annotations", {})
    manifest["platform"] = platform
    index_type = "application/vnd.oci.image.index.v1+json"
    layout["mediaType"] = index_type
    data = json.dumps(layout, sort_keys=True, separators=(",", ":")).encode()
    name = hashlib.sha256(data).hexdigest()
    path = os.path.join(blobs, name)
    if not os.path.isfile(path):
        temp = os.path.join(work, name + ".tmp")
        with open(temp, "wb") as file:
            file.write(data)
        os.replace(temp, path)
    return {**layout, "manifests": [{
        "mediaType": index_type,
        "digest": "sha256:" + name, "size": len(data), "annotations": annotations,
    }]}


images = []
for name in sorted(os.listdir(work)):
    index_path = os.path.join(work, name, "index.json")
    if not os.path.isfile(index_path):
        continue
    index_text = open(index_path).read()
    index = json.loads(index_text)
    if index["manifests"][0]["mediaType"] in (
        "application/vnd.oci.image.manifest.v1+json", "application/vnd.docker.distribution.manifest.v2+json",
    ):
        index = mac_index(index)
        index_text = json.dumps(index, separators=(",", ":"))
    digest = index["manifests"][0]["digest"]
    seen = set()
    for manifest in index["manifests"]:
        reachable(manifest["digest"], seen)
    # Only what the export holds: an index may also name builds for other chips.
    held = sorted(n for n in seen if os.path.isfile(os.path.join(blobs, n)))
    image = {"name": name, "digest": digest, "index": index_text, "blobs": [blob(n) for n in held]}
    if name != "vminit":
        with open(os.path.join(work, name, "layer-sizes")) as sizes:
            image["unpackedBytes"] = sum(int(size) for size in sizes)
        with open(os.path.join(work, name, "docker-id")) as docker_id:
            image["dockerId"] = docker_id.read().strip()
    images.append(image)

if not only:
    kernel_hash = sha256(kernel)
    if not os.path.isfile(os.path.join(blobs, kernel_hash)):
        shutil.copyfile(kernel, os.path.join(blobs, kernel_hash))
    kernel_entry = {"sha256": kernel_hash, "bytes": os.path.getsize(kernel)}
else:
    kernel_entry = previous["kernel"]

# --only: the images this run left alone, exactly as they were.
if only:
    made = {image["name"] for image in images}
    kept = [image for image in previous["images"] if image["name"] not in made]
    images = sorted(images + kept, key=lambda image: image["name"])
    print("  kept from the last release: " + ", ".join(image["name"] for image in kept))
if previous and int(build) <= int(previous.get("build") or 0):
    sys.exit(f"release.sh: this release's build number ({build}) is not higher than the last one's "
             f"({previous['build']}). Wait a minute and run it again.")

release = {
    "format": 1,
    "version": version,
    "build": int(build),
    "kernel": kernel_entry,
    "images": images,
}
if commit:
    release["commit"] = commit
if min_app:
    release["minApp"] = min_app
with open(notes_path) as file:
    notes = json.load(file)
if notes:
    release["notes"] = notes
# The licence list is one more file of the release, named by its hash like the
# rest, so a Mac fetches it with the images and the list's signature covers it.
if notices_path:
    notices_hash = sha256(notices_path)
    if not os.path.isfile(os.path.join(blobs, notices_hash)):
        shutil.copyfile(notices_path, os.path.join(blobs, notices_hash))
    release["notices"] = {"sha256": notices_hash, "bytes": os.path.getsize(notices_path)}
with open(os.path.join(out, "release.json.tmp"), "w") as file:
    json.dump(release, file, indent=1, sort_keys=True)
os.replace(os.path.join(out, "release.json.tmp"), os.path.join(out, "release.json"))

# Every file must be what its name says, or no Mac will accept it.
wanted = {release["kernel"]["sha256"]} | {b["sha256"] for image in images for b in image["blobs"]}
if "notices" in release:
    wanted.add(release["notices"]["sha256"])
for name in sorted(wanted):
    if sha256(os.path.join(blobs, name)) != name:
        sys.exit(f"release.sh: the file {name[:12]}… is not what its name says. Remove {out} and run this again.")
# What an earlier release used and this one does not.
unused = sorted(set(os.listdir(blobs)) - wanted)

total = sum(os.path.getsize(os.path.join(blobs, name)) for name in wanted)
print(f"  Agent OS {version} (build {build}): {len(images)} images, {len(wanted)} files, {total / (1 << 30):.2f} GB to download")
if previous:
    before = {previous["kernel"]["sha256"]} | {b["sha256"] for image in previous["images"] for b in image["blobs"]}
    new = sum(os.path.getsize(os.path.join(blobs, name)) for name in wanted - before)
    print(f"  A Mac on the last release ({previous['version']}, build {previous.get('build', '?')}) downloads {new / (1 << 20):.0f} MB to update.")
for image in images:
    size = sum(b["bytes"] for b in image["blobs"])
    print(f"    {image['name']:<9} {size / (1 << 20):>8.0f} MB   {image['digest'][:19]}…")
if unused:
    size = sum(os.path.getsize(os.path.join(blobs, name)) for name in unused)
    print(f"  {len(unused)} files ({size / (1 << 20):.0f} MB) are from an earlier release and no longer named.")
    print("  They stay, so a Mac still filling itself from that release can finish.")
PY

echo
echo "Release: $OUT/release.json"
echo "  try it: local/mac/vm/.build/release/agentos-vm setup --home <an empty folder> --release $OUT"
