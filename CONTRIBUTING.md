# Contributing to Agent OS

Thank you for helping. Three things to know before you start.

## 1. Issues are welcome; pull requests are not accepted yet

Agent OS is developed in a private repository, and this one is published
from it. For now we don't take code from outside: a pull request is closed
with thanks and a request to open an issue instead. When that changes, this
page will say so.

What helps most is an issue: a bug you hit, something that is unclear, or a
change you would like to see. A change you would make in code is welcome as
an issue too: describe it, and we can make it here.

## 2. A good issue

- **What happened, and what you expected.** Steps to reproduce it, if you
  have them.
- **Where you run Agent OS:** the Mac app (with its version, from Settings),
  `local/up.sh` with Docker, or Agent OS Cloud.
- **What the page or the log said**, copied as text rather than a picture
  when you can.
- One problem per issue.

Report security problems privately, never in an issue: see
[`SECURITY.md`](SECURITY.md).

## 3. Changing the code yourself

The licence lets you change Agent OS and run your own copy (and asks you to
share the source of a changed copy you offer to other people as a service).
To check a change:

```bash
pnpm install
pnpm typecheck && pnpm test                 # the web app
npm --prefix apps/mastra-runtime ci
pnpm typecheck:runtime && npm --prefix apps/mastra-runtime test   # the agent computer
```

Rules the code keeps:

- **Never switch on Mastra's enterprise features** (its auth, RBAC or FGA, or
  anything that needs a Mastra licence key). They are under Mastra's own
  licence, not the Apache licence of the rest of Mastra, and Agent OS can't
  redistribute them.
- **The product is called "Agent OS"**, and the machine the agents work on is
  an "agent computer".
- **No secrets in the code.** Keys and tokens come from the environment.
- **User-facing text comes in English, Japanese and Simplified Chinese.**
