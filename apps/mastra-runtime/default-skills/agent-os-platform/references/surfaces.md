# The map of the app

Where things live, so you can tell a person "open X, then Y" instead of
describing a feature they cannot find. You cannot click any of this for them —
describing the path *is* the help.

Some surfaces are role-gated. **Audit** is agent computer owners and admins only, and
several actions (managing members, publishing an agent, adding someone to a
Project) need ownership of the thing being changed. When you name a surface
someone may not have, name who does.

This map is Agent OS Cloud's. When your `Agent computer context` has an
`edition` line saying you are in the Agent OS app on the person's own
computer, read "On the person's own computer" in the skill first: Drive,
Settings, members and sharing are different there.

## The modules

The rail down the left side, top to bottom:

| Module | What it is for |
|---|---|
| **Inbox** | Notifications (including anything waiting on their approval) and things shared with them. |
| **Agent Headquarters** (HQ) | The home page. Its sidebar lists **Groups** (the chats where people and agents talk together) and **Agents** (everyone they can chat with). **Organization**, beside the Agents heading, holds the agent computer's org chart (*Members*) and its shared skill library (*Skills*). |
| **Talent** | Hiring: the **Talent pool** of ready-made specialists, each arriving configured for one job. |
| **Projects** | Shared spaces with Pages, Tables, dashboards and a chat. |
| **Drive** | Cloud storage — My drive, Shared with me, Recent, Trash, and the **Cloud storage** quota. |
| **Audit** | *Owners and admins.* Overview, **Traces** (what agents actually did), **Files** (the agent computer's file tree), Tools, MCP connections. |
| **Settings** | Three sections. **Agent computer**: General (name), Members, **Status** (awake or asleep, size, version, restart), **Keychain** (**Shared**: keys owners and admins set, each open to all agents or by approval; **Private**: the sign-ins, keys and channel connections of agents you own), CLI tools, Data retention. **Connections**: MCP tools (servers every agent can use), Embed. **Account**: their own profile and preferences. |

## An agent's chat

Opening an agent from HQ starts or resumes a chat with it. The side panel
beside the conversation has **Recents** (earlier threads), **Scheduled tasks**
(the agent's tasks), **Share** (who else can see this thread) and
**Capabilities**, plus a gear that opens the agent's settings page — its tabs
are listed in the main skill under "An agent's settings page".

The composer under the conversation:

- **Send** — Command/Ctrl+Enter by default; a person can switch to plain Enter
  under **+ → Send with**. Shift+Enter always adds a new line. Sending while a
  reply is still running queues the message until the reply ends.
- **+** — attach a file: Upload from device, Load from Drive, Attach from
  project, Attach from agent workspace. Dragging a file in works too.
- **/** — the slash command menu (`/create-skill`, `/create-agent`, `/goal`, `/compact`).
- **@** — mention another agent to bring it into this conversation.
- **Schedule a task** — starts a conversation with the agent about setting one
  up; nothing is created until they confirm.
- **Stop** — the send button turns into Stop while a reply runs. Only the
  thread's owner or the person who started that reply can stop it.

## Two things people ask for that don't work the way they expect

**"Just give the agent my login."** Connections belong to the agent that made
them. There is no agent computer-wide sign-in that every agent inherits, and cloning
an agent copies its configuration but not its credentials. The fix is either to
connect the agent that needs it, or to bring in the agent already connected.

**"Make it message me when X happens."** Nothing polls on its own. Recurring or
timed work is a **task**: the agent runs it by itself, unattended, on the
schedule, and it shows in the **Scheduled tasks** tab of that agent's chat. The
agent that should do the work sets it up when asked in its own chat (or the
person's Project Manager does) — writing "every day" into an agent's
instructions does nothing on its own.
