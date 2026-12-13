import { join } from "node:path";

import type { RequestContext } from "@mastra/core/request-context";
import { Workspace, WORKSPACE_TOOLS } from "@mastra/core/workspace";

import {
  agentGithubConfigHome,
  agentClaudeHome,
  agentCodexHome,
  agentGwsConfigHome,
  agentLarkConfigHome,
  agentSfHome,
  agentAwsHome,
  agentSupabaseHome,
  agentVercelHome,
  agentCloudflareHome,
  sharedSkillsPath,
  type RuntimeEnv,
} from "./config.js";
import { CLAUDE_API_RELAY_ENV, claudeApiRelayUrl } from "./claude-api-relay.js";
import { agentCommandSandbox, commandMode, type AgentCommandSandbox } from "./command-sandbox.js";
import { agentCommandPath, hasLarkCliConfig, refreshLarkBotTokenWithin } from "./lark-bot-token.js";
import { snapshotLarkSignIn } from "./lark-signin-guard.js";
import { noteLarkSignInAfterCommand } from "./lark-signin-watch.js";
import { noteLarkBotRefusal } from "./lark-doc-refusal.js";
import { agentDisplayName } from "./agent-names.js";
import { agentLarkDataDir, ensureAgentLarkStore } from "./lark-store.js";
import { createLimitedSandbox } from "./sandbox-exec-limit.js";
import { setAgentProjectRoots } from "./tools/common.js";
import { ScopedFilesystem } from "./scoped-filesystem.js";
import { isVisitorTurn, visitorCommandsAllowed, type PublicChannelConfig } from "./visitor-turn.js";
import { getProjectIndexStore } from "./projects/store.js";
import {
  resolveWorkspaceIdentity,
  setWorkspaceScopingActive,
  workspaceScopeFor,
  type WorkspaceScope,
} from "./workspace-scope.js";

export { resolveWorkspaceIdentity } from "./workspace-scope.js";

/**
 * One agent's workspace: its file tools and its command sandbox. With a
 * `scope` (workspace-scope.ts) both see only that person's or that
 * conversation's part of `users/`; `agentWorkspaceConfig` builds one per scope.
 */
export function workspaceFor(
  env: RuntimeEnv,
  slug: string,
  memberProjectIds: string[] = [],
  scope?: WorkspaceScope,
): Workspace {
  const agentRoot = `${env.root}/agents/${slug}`;
  // Grant filesystem access to the canonical bundle of each Project this agent
  // is a member of (docs/architecture/projects.md §5). This is the *access*
  // mechanism — a symlink alone fails the sandbox's realpath containment check
  // (spikes/2026-07-02-symlink-materialization.md); the symlinks are materialized
  // separately for ergonomics. Roles are enforced by the project_* tools, not
  // here (allowedPaths grants read+write regardless of viewer/contributor).
  const projectAllowedPaths = memberProjectIds.map((id) => `${env.root}/projects/${id}`);
  // The path-taking tools that run in the server (OCR, media, data_table)
  // follow links only into these same roots.
  setAgentProjectRoots(agentRoot, projectAllowedPaths);
  // The agent's own lark-cli keyring (lark-store.ts), linked before any command
  // runs: unsandboxed, lark-cli reaches it through the link.
  ensureAgentLarkStore(env.root, slug);
  // Per-agent command sandbox: commands see only this agent's folder, its
  // Projects and the installed tools, not mastra.db, traces or other agents.
  // Null when off or when bwrap can't start here (then commands run as before).
  const commandSandbox =
    env.sandboxIsolation === "bwrap"
      ? agentCommandSandbox({ root: env.root, slug, projectDirs: projectAllowedPaths, scope })
      : null;

  // The agent owns its full workspace (the agent root). Filesystem
  // and sandbox both root at `agentRoot` so the model has one
  // consistent answer to "where am I?". Per-user data lives under
  // `users/<email>/workspace/` — the current email-derived workspace segment
  // is injected into the filesystem and sandbox instructions every turn, so
  // the agent always knows which subdirectory belongs to the calling user.
  // With a `scope` the split is enforced, not just conventional: the file
  // tools and commands of this workspace can't see other people's folders.
  return new Workspace({
    id: `workspace-${slug}`,
    name: `${slug} workspace`,
    // Attributed rather than plain `LocalFilesystem`: a file this agent writes
    // into a Project bundle should carry its name, and the tool call is the last
    // point where that name still exists (projects.md §4.4).
    filesystem: new ScopedFilesystem({
      id: `${slug}-fs`,
      basePath: agentRoot,
      contained: true,
      allowedPaths: projectAllowedPaths,
      instructions: ({ requestContext }) => {
        // Mastra's WorkspaceInstructionsProcessor sometimes invokes this
        // callback with a freshly-constructed (empty) RequestContext during
        // run setup, in addition to the call our own code makes with the
        // real per-request context. If we materialize "anonymous" instructions
        // for the empty call, the model receives TWO conflicting system
        // messages — one with the correct `users/<email>/workspace/<thread>`
        // path, one with `users/anonymous/workspace/`. The model then writes
        // its first tool call under `users/anonymous/...` and only switches
        // to the right path on later turns once the wrong instruction has
        // scrolled out of focus.
        //
        // When we have no usable identity in the context, emit nothing so
        // the only workspace system message the LLM sees is the one with
        // the resolved user identity.
        const identity = resolveWorkspaceIdentity(requestContext);
        if (!identity) return "";
        const { workspaceUser, threadId } = identity;
        const userWorkspace = `users/${workspaceUser}/workspace`;
        const threadWorkspace = threadId ? `${userWorkspace}/${threadId}` : userWorkspace;
        return [
          "Workspace tools operate relative to this agent's workspace root. Use relative paths only; do not expose internal host paths to the user.",
          `Current user workspace: ${workspaceUser}. Per-user files belong under ${userWorkspace}.`,
          threadId
            ? `Current thread workspace: ${threadWorkspace}. Create this directory if it does not exist, and save draft, intermediate, and output files there by default. Do not save files directly in ${userWorkspace} unless the user explicitly asks for a cross-thread/shared file.`
            : `Create ${userWorkspace} if it does not exist, and prefer it for anything you produce on behalf of this user.`,
          scopeNote(scope, threadWorkspace),
          ...(memberProjectIds.length
            ? [
                `You are a member of ${memberProjectIds.length} Project(s). Their shared Pages are mounted under projects/<id>/ as HTML Pages and legacy Markdown files. For every new Page including a dashboard, write pages/<name>.html with one A4 section per sheet. Keep an existing Page in the format it has, and when your own instructions or a skill name a .md path for a Page, follow them: Markdown Pages still work. READ a Page with project_read, which also gives you its outline and the hash you need to change it (project_search returns the project id + path of each hit), and grep under projects/ for exact strings. WRITE Pages only through project_edit (part of a Page), project_note (one short fact), project_upsert (a new Page, or replacing one whole) and project_delete — never edit the mounted files directly, or your change will be invisible to search, the activity history, and conflict checks. Structured data (Tables) is not in the files; use the table_* tools. To see who changed what and when (Pages and Table rows), use project_history.`,
                `Before writing or updating a Page or Table, read your \`project-authoring\` skill. Search indexes static text and metadata. Give every Page a specific \`title\`, topic \`tags\`, a \`date\` if it is dated, and links to the related Pages.`,
                `You are not alone on these Projects: project_member_list (project id = the directory name under projects/) shows the people and agents on one, and agent_run hands a piece of the work to one of those agents and waits for their answer. Use it when a task belongs to a teammate's speciality rather than yours; do the work yourself when it is yours to do.`,
              ]
            : []),
        ].join("\n");
      },
    },
    {
      root: env.root,
      agentSlug: slug,
      record: (target, verb, agentSlug) =>
        getProjectIndexStore(env.root).noteAgentFileWrite(target.projectId, {
          path: target.path,
          verb,
          agentSlug,
        }),
    }, scope ?? null),
    sandbox: withCommandWrap(createLimitedSandbox({
      workingDirectory: agentRoot,
      // Mastra's LocalSandbox only knows "none" | "bwrap". Agent OS's "uid" mode is
      // layered on by createLimitedSandbox (below), so present it to Mastra as
      // "none" and let the uid context drive the drop.
      // "bwrap" runs our own arguments (src/command-sandbox.ts): Mastra's
      // defaults mount a fresh procfs, which the cloud host refuses.
      isolation: commandSandbox ? "bwrap" : "none",
      // Deliberately NO constructor `timeout`: LocalSandboxOptions documents one
      // but Mastra's LocalSandbox never reads it (verified empirically on
      // @mastra/core 1.x — a constructor timeout of 1s did not kill a 3s
      // command). Foreground commands run until they finish, the model passes
      // the per-call `timeout` tool arg (seconds — the only mechanism that
      // works, on both the base and uid-isolation exec paths), or the turn's
      // abort signal fires. Don't re-add a value here expecting enforcement.
      // The sandbox builds a controlled env for agent commands — only PATH
      // plus what we pass here; it deliberately does NOT inherit the server's
      // process.env (see @mastra/core LocalSandbox.buildEnv). Volume-installed
      // CLIs like lark-cli locate their config via HOME / LARKSUITE_CLI_CONFIG_DIR
      // (the CLI's real env var — fallback ~/.lark-cli; the LARK_CONFIG_HOME name
      // exported historically was never read by the CLI and stays only as an
      // alias). The dir is scoped to THIS agent (`agents/<slug>/.config/lark`),
      // so each agent has its own CLI login — a private agent's Lark session is
      // not visible to other agents. Its secrets live in the CLI's data dir,
      // the agent's own keyring (lark-store.ts). The Lark auth tools resolve
      // the same two dirs (see tools/lark-auth.ts), so the shell and the auth
      // tools agree. Tenant secrets are still withheld.
      env: agentCommandEnv(env, slug, commandSandbox?.home ?? process.env.HOME),
      nativeSandbox: {
        allowNetwork: true,
        allowSystemBinaries: true,
        ...(commandSandbox ? { bwrapArgs: commandSandbox.bwrapArgs } : {}),
      },
      instructions: ({ requestContext }) => {
        // See the filesystem hook above for why we suppress instructions when
        // identity is missing: avoids the LLM seeing two conflicting system
        // messages (correct path + "anonymous" path) and writing the first
        // tool call under `users/anonymous/...`.
        const identity = resolveWorkspaceIdentity(requestContext);
        if (!identity) return "";
        const { workspaceUser, threadId } = identity;
        const userWorkspace = `users/${workspaceUser}/workspace`;
        const threadWorkspace = threadId ? `${userWorkspace}/${threadId}` : userWorkspace;
        return [
          "Commands run from this agent's workspace root. Use relative paths only; do not expose internal host paths to the user.",
          threadId
            ? `Current user workspace: ${workspaceUser}. For file-producing commands, run \`mkdir -p ${threadWorkspace}\` and write outputs under ${threadWorkspace} by default. Do not write directly into ${userWorkspace} unless the user explicitly asks for a cross-thread/shared file.`
            : `Current user workspace: ${workspaceUser}. For per-user work, cd into ${userWorkspace} (mkdir -p first if needed) before running file-producing commands.`,
          scopeNote(scope, threadWorkspace),
          ...(commandSandbox
            ? [
                "Commands run in a private sandbox that sees only this agent's workspace, its Projects and the installed tools; other agents' files are not there. A process started with `&` or `nohup` ends when its command finishes, so start long-running processes with the command tool's `background: true` option. A server (a program that listens on a port) that nothing has used for an hour is stopped: start it again when it is needed.",
              ]
            : []),
          "Sandbox commands may use outbound HTTP (curl, wget). Respect tenant egress policy — blocked hosts fail at the network layer. Do not pipe curl output into shell interpreters. Never curl Agent OS Drive attachment download URLs; read staged files via workspace paths from the attachment manifest.",
          "`python3` is preinstalled with pandas and openpyxl, and LibreOffice (`soffice`) is available for spreadsheet conversion/recalculation. Prefer the standard library and preinstalled packages; install extra packages only when a job genuinely needs them.",
          "Installing packages — two supported lanes. Python: create a virtualenv and install into it (`python3 -m venv .venv && .venv/bin/pip install <pkg>`); there is no system pip. Node: `npm install <pkg>` project-locally in your working directory; never `npm install -g` (the global prefix is read-only and does not persist). Virtualenvs and node_modules persist across restarts, and ones created in a shared project directory are shared with the project's other agents. No compiler is installed, so packages that must build native code from source fail — prefer prebuilt wheels/binaries, and fall back to a pure-stdlib approach when an install fails. apt and sudo are NOT available; system packages cannot be installed.",
        ].join("\n");
      },
    },
    // Per-agent OS-uid isolation. Only active when MASTRA_SANDBOX_ISOLATION=uid
    // (and the container runs the server as root); otherwise undefined and the
    // sandbox behaves exactly as before. See uid-isolation.ts.
    env.sandboxIsolation === "uid"
      ? { root: env.root, slug, agentRoot }
      : undefined,
    // An agent with lark-cli set up gets its current bot token before each
    // command (lark-bot-token.ts), and hears it when a command leaves its
    // personal Lark sign-in gone (lark-signin-watch.ts). Before the command
    // the guard makes sure it holds a current copy of that sign-in, so one
    // that lark-cli deletes over a 429 can be put back afterwards
    // (lark-signin-guard.ts). Every command, not only the ones that say
    // `lark-cli`: scripts call the CLI from inside.
    {
      // A background command stays readable and stoppable after the agents
      // are rebuilt, from this person's or conversation's next workspace of
      // the same agent (process-carry.ts).
      processScope: `${slug}\u0000${scope?.key ?? "all"}`,
      beforeCommand: () => {
        if (!hasLarkCliConfig(env.root, slug)) return undefined;
        snapshotLarkSignIn(env.root, slug);
        return refreshLarkBotTokenWithin(env.root, slug);
      },
      // After it, a line for the agent when the command's sign-in ended, and
      // when Lark refused a document to the agent's bot (lark-doc-refusal.ts).
      afterCommand: (result) => {
        if (!hasLarkCliConfig(env.root, slug)) return null;
        const notes = [
          noteLarkSignInAfterCommand(env.root, slug),
          noteLarkBotRefusal(env.root, slug, result, { agentName: agentDisplayName }),
        ].filter((note): note is string => Boolean(note));
        return notes.length ? notes.join("\n") : null;
      },
    }), commandSandbox),
    // Only the per-agent skills dir is scanned for skill discovery.
    // The tenant-shared dir is no longer included here because
    // `Workspace.skills` has no notion of "attached" — every SKILL.md
    // it finds is injected into the agent's system prompt regardless
    // of `skill_names`. We materialize each agent's attached skills
    // from `editor.skill` into this dir (see
    // `materializeAttachedSkillsForAgent`), so the discovery path
    // gives us a real attached-only filter.
    skills: [sharedSkillsPath(env.root, slug)],
    // Enable BM25 keyword search so the built-in `skill_search` tool actually
    // returns results. Without a search engine (bm25 or vectorStore+embedder),
    // Mastra wires WorkspaceSkillsImpl with `searchEngine: undefined`, so every
    // `skill_search` call returns "No results found" — the agent can only reach
    // skills via load-by-name. BM25 needs no embedder/vector store, so it's the
    // zero-dependency way to make discovery work; skills index on first search.
    bm25: true,
    tools: {
      [WORKSPACE_TOOLS.FILESYSTEM.WRITE_FILE]: {
        requireReadBeforeWrite: true,
      },
      // Neither delete nor execute_command carries an approval gate. The
      // runtime is an isolated per-tenant VM, so a command's blast radius is
      // confined to this tenant's own workspace — it can't reach other
      // tenants or the control plane. Gating on a "sensitive command"
      // heuristic forced a fragile suspend/resume round-trip on ordinary
      // scripting (heredocs, `node -e`, package installs, pipes) and broke
      // runs more than it protected anything; the delete gate protected
      // little on top (an ungated `rm` could always do the same) while
      // pausing dispatched and headless runs on an approval nobody was
      // watching for. Destructive-action safety is enforced via the agent
      // prompt instead (see RUNTIME_COMMUNICATION_INSTRUCTIONS): confirm
      // with the user — `ask_user` when a reply is needed — before deleting
      // anything they did not explicitly ask to delete.
    },
  });
}

/** What the agent is told about the part of `users/` it can see. */
function scopeNote(scope: WorkspaceScope | undefined, threadWorkspace: string): string {
  if (!scope) {
    return `Other users' directories under users/<otherUser>/workspace/ exist alongside the current user's. Do not read or modify them unless the current user explicitly asks.`;
  }
  if (scope.kind === "conversation") {
    return `Several people share this conversation. Its files are in users/<person>/workspace/${scope.conversation}/, one folder for each person who has asked something here, and they belong to the whole conversation: read and use any of them for whoever is asking now. Save new files in ${threadWorkspace}. Personal folders and other conversations are not available here.`;
  }
  return "Only this person's own folder is available; other people's folders are not part of this workspace.";
}

/**
 * The environment an agent's commands run with: only PATH plus what is named
 * here, never the server's own (see the comment at the sandbox below). Shared
 * with the terminal (terminal.ts), so a person typing in an agent's shell
 * finds the same tools signed in as the agent does.
 */
export function agentCommandEnv(env: RuntimeEnv, slug: string, home: string | undefined): Record<string, string> {
  return Object.fromEntries(
    Object.entries({
      // The image's CLI fronts first (lark-bot-token.ts: shims/lark-cli).
      PATH: agentCommandPath(process.env.PATH),
      // Sandboxed commands can't see the volume root, so each agent gets a
      // persistent HOME inside its own folder.
      HOME: home,
      MASTRA_ROOT: process.env.MASTRA_ROOT,
      LARKSUITE_CLI_CONFIG_DIR: agentLarkConfigHome(env.root, slug),
      LARK_CONFIG_HOME: agentLarkConfigHome(env.root, slug),
      LARKSUITE_CLI_DATA_DIR: agentLarkDataDir(env.root, slug),
      // Per-agent Google Workspace CLI token file. The volume-installed
      // `gws` wrapper reads it into GOOGLE_WORKSPACE_CLI_TOKEN; the
      // `gws_pull_token` tool writes it (tools/gws-cli.ts). Scoped to THIS
      // agent, so each agent acts as its own connected Google account.
      GWS_TOKEN_FILE: join(agentGwsConfigHome(env.root, slug), "token"),
      // Per-agent GitHub CLI config home. `gh` is baked into the image and
      // reads GH_CONFIG_DIR natively (no wrapper needed); the
      // `github_pull_token` tool writes the `hosts.yml` under it
      // (tools/github-cli.ts). GIT_CONFIG_GLOBAL points at the sibling
      // `gitconfig` the same tool writes, so plain `git` clone/fetch/push
      // over HTTPS authenticates through `gh auth git-credential` and
      // commits carry the connected account's identity. Both are scoped to
      // THIS agent, so each agent acts as its own connected GitHub user.
      GH_CONFIG_DIR: agentGithubConfigHome(env.root, slug),
      GIT_CONFIG_GLOBAL: join(agentGithubConfigHome(env.root, slug), "gitconfig"),
      // Per-agent Claude Code CLI home. The volume-installed `claude`
      // wrapper derives CLAUDE_CONFIG_DIR and the credential file from
      // it; the `claude_code_pull_token` tool writes the Claude
      // subscription token under it (tools/claude-code-cli.ts). Scoped to
      // THIS agent, so credentials and CLI state stay per-agent.
      FUNFO_CLAUDE_HOME: agentClaudeHome(env.root, slug),
      // The relay that puts the Keychain's Anthropic key on Claude Code's
      // requests (claude-api-relay.ts). Only an address: the `claude` front
      // uses it only for a message sent with API key on, whose commands also
      // get a relay key (claude-api-turn.ts).
      [CLAUDE_API_RELAY_ENV]: claudeApiRelayUrl() ?? undefined,
      // Per-agent Codex CLI home. The volume-installed `codex` wrapper
      // exports it as CODEX_HOME; the `codex_pull_token` tool writes the
      // ChatGPT-subscription auth file + managed config under it
      // (tools/codex-cli.ts). Scoped to THIS agent, so credentials and
      // session history stay per-agent.
      FUNFO_CODEX_HOME: agentCodexHome(env.root, slug),
      // Per-agent Salesforce CLI home. The volume-installed `sf` wrapper
      // sets HOME to it for the CLI process (org auth + config land in
      // its .sf/.sfdx) and applies the `authurl` credential the
      // `sf_pull_auth` tool writes under it (tools/sf-cli.ts). Scoped to
      // THIS agent, so each agent connects its own Salesforce org.
      FUNFO_SF_HOME: agentSfHome(env.root, slug),
      // Per-agent AWS CLI home. The volume-installed `aws` wrapper reads
      // the `credentials` / `config` files the `aws_pull_auth` tool writes
      // under it (tools/aws-cli.ts). Scoped to THIS agent, so each agent
      // acts as its own connected IAM identity.
      FUNFO_AWS_HOME: agentAwsHome(env.root, slug),
      // Per-agent Supabase / Vercel CLI homes. The volume-installed
      // `supabase` / `vercel` wrappers read the `token` file the
      // `supabase_pull_auth` / `vercel_pull_auth` tools write there
      // (tools/cli-token-auth.ts) and run the CLI with HOME set to it.
      // Scoped to THIS agent, so each agent acts as its own account.
      FUNFO_SUPABASE_HOME: agentSupabaseHome(env.root, slug),
      FUNFO_VERCEL_HOME: agentVercelHome(env.root, slug),
      // The same for Cloudflare's `wrangler` and `cloudflare_pull_auth`.
      FUNFO_CLOUDFLARE_HOME: agentCloudflareHome(env.root, slug),
    }).filter((entry): entry is [string, string] => typeof entry[1] === "string" && entry[1].length > 0),
  );
}

/** Route every command, foreground or background, through the sandbox's own wrapper. */
function withCommandWrap<T extends object>(sandbox: T, commandSandbox: AgentCommandSandbox | null): T {
  if (commandSandbox) {
    (sandbox as unknown as { wrapCommandForIsolation: AgentCommandSandbox["wrap"] }).wrapCommandForIsolation =
      commandSandbox.wrap;
  }
  return sandbox;
}

/**
 * Where a visitor's workspace sits among an agent's. It has skills and nothing
 * else: no commands, and no file tools, which could read the agent's own folder
 * (config and sign-ins are outside `users/`, so no scope hides them).
 */
const VISITOR_WORKSPACE_KEY = "visitor";

/**
 * How long one of a visitor's commands may run. A read of the largest manual
 * took under two seconds (2026-11-17), so this only stops a
 * command that runs long by itself; we chose three minutes.
 */
export const VISITOR_COMMAND_MAX_MS = 180_000;

/**
 * The workspace of a visitor's turn that may run commands (visitor-turn.ts
 * `visitorCommandsAllowed`): the agent's skills, as every visitor gets, and a
 * command tool. Its sandbox holds the visitor's own folder and a copy of the
 * agent's Lark bot config, and nothing else of the agent (command-sandbox.ts
 * `CommandSandboxPaths.visitor`), so `lark-cli … --as bot` is what it is for.
 *
 * - No file tools. They run in the server, where a path check would be all
 *   that stands between a stranger and the agent's folder.
 * - No background commands, and a command stops after three minutes: nothing a
 *   stranger starts outlives their turn.
 * - Only the Lark variables in the environment, none of the other CLIs' homes.
 *
 * Null when this turn can't have a sandbox (none on this computer, or no
 * identity to give a folder to), and the caller then gives skills only. A
 * visitor's command never runs outside the sandbox.
 */
export function visitorCommandWorkspace(env: RuntimeEnv, slug: string, scope: WorkspaceScope): Workspace | null {
  if (env.sandboxIsolation !== "bwrap") return null;
  const commandSandbox = agentCommandSandbox({ root: env.root, slug, projectDirs: [], scope, visitor: true });
  if (!commandSandbox) return null;
  try {
    return buildVisitorCommandWorkspace(env, slug, commandSandbox);
  } catch (error) {
    // The turn goes on with skills only rather than failing.
    console.error(`[command-sandbox] no command sandbox for a visitor of ${slug}:`, error);
    return null;
  }
}

function buildVisitorCommandWorkspace(env: RuntimeEnv, slug: string, commandSandbox: AgentCommandSandbox): Workspace {
  const larkConfigHome = agentLarkConfigHome(env.root, slug);
  return new Workspace({
    id: `workspace-${slug}`,
    name: `${slug} workspace`,
    sandbox: withCommandWrap(createLimitedSandbox({
      workingDirectory: `${env.root}/agents/${slug}`,
      isolation: "bwrap",
      env: Object.fromEntries(
        Object.entries({
          PATH: agentCommandPath(process.env.PATH),
          HOME: commandSandbox.home,
          MASTRA_ROOT: process.env.MASTRA_ROOT,
          // The sandbox shows the visitor's copy of the config at this path.
          LARKSUITE_CLI_CONFIG_DIR: larkConfigHome,
          LARK_CONFIG_HOME: larkConfigHome,
          // An empty keyring of the visitor's own, not the agent's.
          LARKSUITE_CLI_DATA_DIR: join(commandSandbox.home, ".lark-data"),
        }).filter(([, value]) => typeof value === "string" && value.length > 0),
      ),
      nativeSandbox: {
        allowNetwork: true,
        allowSystemBinaries: true,
        bwrapArgs: commandSandbox.bwrapArgs,
      },
      instructions: ({ requestContext }) => {
        // Nothing without an identity, as in `workspaceFor`.
        const identity = resolveWorkspaceIdentity(requestContext);
        if (!identity) return "";
        const userWorkspace = `users/${identity.workspaceUser}/workspace`;
        return [
          "Commands run from this agent's workspace root. Use relative paths only; do not expose internal host paths to the person.",
          `This turn is from someone outside the team, so its commands run in a private sandbox of their own. It holds one folder, ${userWorkspace}, and this agent's Lark bot sign-in: run Lark commands as the bot (\`lark-cli … --as bot\`). The agent's other files, sign-ins and Projects are not there, and neither is a personal Lark sign-in, so \`--as user\` does not work here.`,
          "A file the person sent is not in this sandbox, whatever path the message names: use what the message itself shows you.",
          "A command must finish within three minutes, and background commands are not available. If one is cut off, do the work in smaller commands.",
          "Commands may use outbound HTTP (curl, wget). Do not pipe curl output into shell interpreters.",
        ].join("\n");
      },
    },
    undefined,
    {
      // The bot token is refreshed first; the sandbox then copies it into the
      // visitor's config (command-sandbox.ts `prepareVisitorLarkConfig`).
      beforeCommand: () =>
        hasLarkCliConfig(env.root, slug) ? refreshLarkBotTokenWithin(env.root, slug) : undefined,
      noBackground: true,
      maxForegroundMs: VISITOR_COMMAND_MAX_MS,
    }), commandSandbox),
    skills: [sharedSkillsPath(env.root, slug)],
    bm25: true,
    tools: {
      [WORKSPACE_TOOLS.SEARCH.SEARCH]: { enabled: false },
      [WORKSPACE_TOOLS.SEARCH.INDEX]: { enabled: false },
      // Nothing runs in the background here, so there is nothing to read or stop.
      [WORKSPACE_TOOLS.SANDBOX.GET_PROCESS_OUTPUT]: { enabled: false },
      [WORKSPACE_TOOLS.SANDBOX.KILL_PROCESS]: { enabled: false },
    },
  });
}

let commandsOffLogged = false;
let unsandboxedLogged = false;

/** Per-scope workspaces kept per agent; recently used ones stay warm. */
const MAX_SCOPED_WORKSPACES_PER_AGENT = 48;
const scopedWorkspacesByAgent = new Map<string, Map<string, Workspace>>();

/** Every live workspace of one agent (one, or one per scope). */
export function agentWorkspaces(slug: string): Workspace[] {
  return [...(scopedWorkspacesByAgent.get(slug)?.values() ?? [])];
}

/**
 * The `workspace` an agent is built with. With the command sandbox on, a
 * function of the request: each person and each shared conversation gets
 * its own workspace (workspace-scope.ts), so a shared agent working for Alice
 * can't reach Bob's files. Without the sandbox, commands see the whole agent
 * folder anyway, so there's one workspace, as before. Either way a visitor's
 * turn gets only the agent's skills (visitor-turn.ts), unless the owner let
 * visitors on that line run commands and the sandbox works: then it also gets
 * a command tool in the visitor sandbox (`visitorCommandWorkspace`).
 */
export function agentWorkspaceConfig(
  env: RuntimeEnv,
  slug: string,
  memberProjectIds: string[] = [],
  channels?: PublicChannelConfig,
): (args: { requestContext: RequestContext }) => Workspace {
  const mode = commandMode(env);
  const scoped = mode === "sandboxed";
  // The tools that take a path and run in the server keep each person to
  // their own folder whenever a sandbox was asked for, working or not: with
  // commands off they are the only way left to reach a file.
  setWorkspaceScopingActive(scoped || mode === "closed");
  const cache = new Map<string, Workspace>();
  scopedWorkspacesByAgent.set(slug, cache);
  const visitor = new Workspace({
    id: `workspace-${slug}`,
    name: `${slug} workspace`,
    skills: [sharedSkillsPath(env.root, slug)],
    // `skill_search` needs the index, but it brings its own two tools with it. This
    // workspace is shared by every visitor, so `index` would let one put text in
    // front of the next, and `search` has nothing to find that `skill_search` doesn't.
    bm25: true,
    tools: {
      [WORKSPACE_TOOLS.SEARCH.SEARCH]: { enabled: false },
      [WORKSPACE_TOOLS.SEARCH.INDEX]: { enabled: false },
    },
  });
  /** Set each time, so a skill edit reaches it even after the cap evicted it. */
  const forVisitor = () => {
    cache.set(VISITOR_WORKSPACE_KEY, visitor);
    return visitor;
  };
  if (mode === "closed") {
    // The sandbox was asked for and cannot start: no commands and no files
    // for anyone, rather than both without a boundary (command-sandbox.ts
    // `commandMode`). The skills-only workspace is the one a visitor gets.
    if (!commandsOffLogged) {
      commandsOffLogged = true;
      console.error(
        "[command-sandbox] agent commands and file tools are OFF until the sandbox works. " +
          "Restart the agent computer; MASTRA_SANDBOX_FAIL_OPEN=1 runs commands without it.",
      );
    }
    return () => forVisitor();
  }
  if (mode === "unsandboxed" && !unsandboxedLogged) {
    unsandboxedLogged = true;
    console.error("[command-sandbox] MASTRA_SANDBOX_FAIL_OPEN=1: agent commands run WITHOUT the sandbox.");
  }
  if (!scoped) {
    const workspace = workspaceFor(env, slug, memberProjectIds);
    cache.set("all", workspace);
    return ({ requestContext }) => (isVisitorTurn(requestContext, channels) ? forVisitor() : workspace);
  }
  /**
   * A visitor whose turn may run commands, on a line its owner switched that
   * on for. Only here, where the sandbox works: every other mode above gives a
   * visitor skills only.
   */
  const forVisitorWithCommands = (requestContext: RequestContext): Workspace | null => {
    const scope = workspaceScopeFor(requestContext);
    if (scope.kind === "none") return null;
    const key = `${VISITOR_WORKSPACE_KEY}:${scope.key}`;
    let workspace = cache.get(key) ?? null;
    if (workspace) {
      cache.delete(key);
    } else {
      workspace = visitorCommandWorkspace(env, slug, scope);
      if (!workspace) return null;
      evictIdleScopes(cache);
    }
    cache.set(key, workspace);
    return workspace;
  };
  return ({ requestContext }) => {
    if (isVisitorTurn(requestContext, channels)) {
      return (
        (visitorCommandsAllowed(requestContext, channels) ? forVisitorWithCommands(requestContext) : null) ??
        forVisitor()
      );
    }
    const scope = workspaceScopeFor(requestContext);
    let workspace = cache.get(scope.key);
    if (workspace) {
      cache.delete(scope.key);
    } else {
      workspace = workspaceFor(env, slug, memberProjectIds, scope);
      evictIdleScopes(cache);
    }
    cache.set(scope.key, workspace);
    return workspace;
  };
}

/**
 * Drop the least recently used scopes past the cap. A scope with background
 * processes stays: its sandbox is the only handle that can list or stop them.
 */
function evictIdleScopes(cache: Map<string, Workspace>): void {
  if (cache.size < MAX_SCOPED_WORKSPACES_PER_AGENT) return;
  for (const [key, workspace] of cache) {
    if (cache.size < MAX_SCOPED_WORKSPACES_PER_AGENT) return;
    const processes = (workspace.sandbox as { processes?: { list?: () => Promise<unknown[]> } } | undefined)?.processes;
    if (!processes?.list) {
      cache.delete(key);
      continue;
    }
    // Checked asynchronously; meanwhile this one is kept.
    void processes.list().then((live) => {
      if (live.length === 0 && cache.get(key) === workspace && cache.size >= MAX_SCOPED_WORKSPACES_PER_AGENT) {
        cache.delete(key);
      }
    }).catch(() => undefined);
  }
}
