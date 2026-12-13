# Agent OS

Agent OS powers a computer where your team and AI agents work together, with a
browser, files, tools and shared knowledge.

## Download the Mac app

**[Download Agent OS for Mac](https://www.agent-os.sh/api/downloads/mac/Agent-OS.dmg)**

It is free, and it needs a Mac with Apple silicon and macOS 26 or later.

The Mac app is all of Agent OS in one download. Your agents, chats and files
stay on your Mac. You bring the AI model: the ChatGPT plan you are signed in
to on that Mac, or your own API key.

1. Open `Agent-OS.dmg` and drag **Agent OS** to Applications.
2. Open Agent OS. The first start downloads about 2 GB and sets itself up, so
   keep about 11 GB of disk space free for it.
3. A short welcome creates your agent computer and asks how its agents should
   think. Then send an agent your first message.

Your agents work while the app is running. Closing the window leaves it
running in the menu bar. When a new version is ready, a button in the app
installs it.

You don't need anything else in this repository to use the app. The rest of
this page is for running Agent OS another way, or for reading and changing
it: the repository holds the web app, the agent computer the agents work on,
the database schema, and the Mac app itself.

## Other ways to run it

- **One machine with Docker.** `local/up.sh` starts the web app, the database,
  sign-in, file storage and the agent computer on one machine (below).
- **The Mac app, built from this source** (below).
- **Agent OS Cloud**, our hosted service for teams: one agent computer that
  everyone signs in to. See [agent-os.sh](https://www.agent-os.sh).

## Run it with Docker

You need Docker, Node 22 and pnpm 10.

```bash
pnpm install

# Once: build the agent computer image for this machine's chip (a few minutes).
docker build -t agent-os-runtime:local apps/mastra-runtime

local/up.sh      # start everything, then print the address
local/down.sh    # stop everything; your data is kept
```

Then open <http://127.0.0.1:3100>. The first time, a short welcome creates
your agent computer and asks how its agents should think: the ChatGPT plan you
are signed in to on this machine, or an API key. More in
[`local/README.md`](local/README.md).

## Build the Mac app yourself

```bash
local/mac/build.sh
open "local/mac/build/Agent OS.app"
```

The app starts the whole stack in one Linux VM on macOS's own virtualization;
no Docker needed. How it works: [`local/mac/vm/README.md`](local/mac/vm/README.md).

## What is where

| Folder | What it is |
|---|---|
| `src/` | The web app (Next.js): chat, agents, Projects, settings, and the API the agent computer talks to. |
| `apps/mastra-runtime/` | The agent computer: the server the agents run in, their tools, and the skills they start with. |
| `supabase/migrations/` | The database schema (Postgres; sign-in through GoTrue, data access through PostgREST). |
| `local/` | Running everything on one machine, and the Mac app (`local/mac/`). |

## Licence

Agent OS is free software under the
[GNU Affero General Public License, version 3](LICENSE). If you run a modified
version as a service for other people, the AGPL asks you to offer them its
source code.

Organisations that can't accept the AGPL can buy a commercial licence from
Funfo Inc.: write to [weichai.st@gmail.com](mailto:weichai.st@gmail.com).

The material Agent OS includes from other projects, and their licences, is
listed in [`NOTICE`](NOTICE). The name and logo are covered by
[`TRADEMARKS.md`](TRADEMARKS.md).

## Contributing

Issues are welcome. Pull requests are not accepted yet: what to put in an
issue, and why, is in [`CONTRIBUTING.md`](CONTRIBUTING.md). Report security
problems privately, as described in [`SECURITY.md`](SECURITY.md).
