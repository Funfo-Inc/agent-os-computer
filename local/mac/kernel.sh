# The Linux kernel the VM boots: the one Apple's own container tools download
# by default. Sourced by dev.sh and release.sh, so both use the same file.
KERNEL_URL="https://github.com/kata-containers/kata-containers/releases/download/3.17.0/kata-static-3.17.0-arm64.tar.xz"
KERNEL_SHA256="647c7612e6edf789d5e14698c48c99d8bac15ad139ffaa1c8bb7d229f748d181"
KERNEL_IN_ARCHIVE="opt/kata/share/kata-containers/vmlinux.container"

# fetch_kernel_into <file> <scratch folder>: download the archive (290 MB),
# check it, and write the kernel in it to <file>. The scratch folder is removed.
fetch_kernel_into() {
  local to="$1" cache="$2"
  mkdir -p "$cache"
  curl -fSL --progress-bar -o "$cache/kata.tar.xz" "$KERNEL_URL"
  echo "$KERNEL_SHA256  $cache/kata.tar.xz" | shasum -a 256 -c - >/dev/null || {
    echo "the downloaded kernel archive is not the expected file ($cache/kata.tar.xz)" >&2
    return 1
  }
  # The name in the archive is a link to the kernel file next to it.
  tar -xf "$cache/kata.tar.xz" -C "$cache" "./$(dirname "$KERNEL_IN_ARCHIVE")/vmlinux*"
  cp -L "$cache/$KERNEL_IN_ARCHIVE" "$to"
  rm -rf "$cache"
}
