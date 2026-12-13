#!/bin/sh
# The agent's browser on a person's own computer: the bundled Chromium, at the
# pixel density of this launcher's name (src/tools/browser-sharp.ts). The
# Dockerfile fills in the browser's path and the density flag and installs
# this as root, so nothing an agent's command runs can change it.
#
# While the agent computer runs its loopback proxy (src/browser-loopback.ts),
# the browser sends `localhost` through it, and only that (`*;<-loopback>`:
# the later rule wins), which is how a server on the Mac opens here. It is
# then started without the server's environment, for one reason:
#
#   The proxy tells whose browser a connection comes from by reading the
#   browser's processes under /proc, and the kernel lets the server read only
#   a process that is not hidden. The server hides itself and every child
#   that inherits its LD_PRELOAD (nodumpable.c), the browser included, so with
#   that inherited the proxy could name no browser and refused them all. A
#   browser that is not hidden must hold nothing worth reading: it gets the
#   few variables a browser uses and none of the server's keys.
#
# Agent commands still cannot read this browser. They run in a sandbox with a
# user namespace of its own (src/command-sandbox.ts), and the kernel lets
# nothing in there look into a process outside it, hidden or not. The server
# starts the proxy only while that sandbox is on (server.ts), so without it
# this launcher starts the browser the old way, hidden.
#
# `exec` keeps the pipe the server drives the browser over.
if [ -n "$AGENT_OS_BROWSER_LOOPBACK_PROXY" ]; then
  set -- "@CHROME@" @DENSITY@ "--proxy-server=$AGENT_OS_BROWSER_LOOPBACK_PROXY" '--proxy-bypass-list=*;<-loopback>' "$@"
  # Only names a shell can read are looked at, so a variable with any other
  # name is left behind with the rest.
  for agent_os_name in $(env | sed -n 's/^\([A-Za-z_][A-Za-z0-9_]*\)=.*/\1/p'); do
    case "$agent_os_name" in
      DISPLAY | XAUTHORITY | HOME | USER | LOGNAME | PATH | TMPDIR | TZ | LANG | LANGUAGE | LC_* | XDG_* | FONTCONFIG_*)
        eval "agent_os_set=\${$agent_os_name+set}; agent_os_value=\${$agent_os_name-}"
        if [ -n "$agent_os_set" ]; then set -- "$agent_os_name=$agent_os_value" "$@"; fi
        ;;
    esac
  done
  exec env -i "$@"
fi
exec "@CHROME@" @DENSITY@ "$@"
