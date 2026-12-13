# VM spike: the agent computer in Apple's built-in VM

A feasibility check for dropping Docker from the Mac app. It boots Linux
containers with Apple's Containerization framework, which runs each one in a
lightweight VM on macOS's own Virtualization framework.

Result on 2026-11-15 (macOS 27.2, Apple chip, Xcode 27.2):

- A small Linux container boots and runs in about 0.5 s.
- Our real agent computer image boots and answers `/health` in about 6 s, with
  `"commandSandbox":"active"`. The sandbox needs no special Docker settings
  here, because the container has a whole Linux kernel to itself.
- The container gets its own address on a private network (192.168.64.x) that
  the Mac can reach directly.
- First use of an image costs about 30 s, to unpack it onto a disk.

Not done yet: the web app and the data stack in the VM, data disks that
outlive a restart, and the Mac app starting all of this itself.

## Run it

Needs macOS 26 or later on an Apple chip, and full Xcode (not only the Command
Line Tools). Nothing is installed system-wide.

```bash
cd local/mac/vm-spike
export DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer

# 1. Build, and sign for virtualization (a local signature is enough).
swift build -c release
codesign --force --sign - --entitlements vz.entitlements .build/release/vmspike

# 2. A Linux kernel: the one Apple's own tools download by default (290 MB).
mkdir -p kernel && curl -SsL -o kernel/kata.tar.xz \
  https://github.com/kata-containers/kata-containers/releases/download/3.17.0/kata-static-3.17.0-arm64.tar.xz
tar -xf kernel/kata.tar.xz -C kernel
cp -L kernel/opt/kata/share/kata-containers/vmlinux.container ./vmlinux

# 3. A small container.
./.build/release/vmspike hello ./vmlinux ./state

# 4. Our agent computer image, exported from Docker in the standard layout.
mkdir -p runtime-oci && docker save agent-os-runtime:local | tar -x -C runtime-oci
./.build/release/vmspike runtime ./vmlinux ./state ./runtime-oci
```

## Notes for the real build

- `LinuxPod` in the framework runs several containers in one VM. That is the
  shape wanted: the web app, the database and the agent computer together.
- The VM's size is the `vm:` argument of `create`, not `config.memoryInBytes`.
  The spike left it at the default, so the agent computer saw about 1 GB.
- The init image tag follows the framework version (`vminit:0.54.0`).
- Memory a container frees is not handed back to the Mac until it restarts.
