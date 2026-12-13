import assert from "node:assert/strict";
import { bannedWords } from "./hosting-names.js";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import {
  BWRAP,
  COMMANDS_OFF_NOTE,
  agentCommandSandbox,
  commandMode,
  commandSandboxArgs,
  commandSandboxAvailable,
  commandSandboxBwrapArgs,
  commandSandboxStatus,
  pinnedCommand,
  prepareVisitorLarkConfig,
  resetCommandSandboxProbeForTests,
} from "./command-sandbox.js";
import { pinPlainFolderSync } from "./agent-config-file.js";
import { agentLarkConfigHome, sharedSkillsPath } from "./config.js";
import { LARK_BOT_TOKEN_FILE } from "./lark-bot-token.js";

const paths = {
  root: "/home/mastra",
  agentRoot: "/home/mastra/agents/alpha",
  home: "/home/mastra/agents/alpha/.home",
  hostTmp: "/tmp/agent-os-sandbox/alpha",
  projectDirs: ["/home/mastra/projects/p1"],
};

/** [flag, src, dest] triples for every bind-style op. */
function binds(args: string[]): Array<[string, string, string]> {
  const out: Array<[string, string, string]> = [];
  args.forEach((flag, i) => {
    const [src, dest] = [args[i + 1], args[i + 2]];
    if (/^--(ro-)?bind(-try)?$/.test(flag) && src && dest) out.push([flag, src, dest]);
  });
  return out;
}

test("the volume is hidden before anything on it is bound back", () => {
  const args = commandSandboxBwrapArgs(paths);
  const hide = args.findIndex((arg, i) => arg === "--tmpfs" && args[i + 1] === paths.root);
  assert.ok(hide > 0, "tmpfs over the volume root");
  for (const [flag, , dest] of binds(args)) {
    if (dest.startsWith(`${paths.root}/`)) {
      assert.ok(args.indexOf(dest) > hide, `${flag} ${dest} comes after the mask`);
    }
  }
});

test("only the agent's own folder, its projects and the tool dirs come back", () => {
  const volumeBinds = binds(commandSandboxBwrapArgs(paths)).filter(([, , dest]) => dest.startsWith(`${paths.root}/`));
  assert.deepEqual(
    volumeBinds.map(([flag, , dest]) => `${flag} ${dest.slice(paths.root.length + 1)}`),
    [
      "--ro-bind-try bin",
      "--ro-bind-try opt",
      "--ro-bind-try sf-cli",
      "--ro-bind-try aws-cli",
      "--ro-bind-try skills",
      "--ro-bind-try plugins",
      "--bind agents/alpha",
      "--bind-try projects/p1",
    ],
  );
  // Everything else on the volume stays behind the tmpfs: mastra.db and the
  // trace store (data/), the secrets store, agents.json, other agents.
  for (const [, src] of volumeBinds) {
    assert.ok(!/\/(data|config|\.funfo|plugin-data)(\/|$)|agents\.json/.test(src), src);
  }
});

test("the agent's Lark keyring comes back at the data dir its commands are given, and nothing else of .lark-data", () => {
  const larkStore = {
    source: "/home/mastra/.lark-data/stores/app-cli_a",
    target: "/home/mastra/.lark-data/by-agent/alpha",
  };
  const larkBinds = binds(commandSandboxBwrapArgs({ ...paths, larkStore })).filter(([, src]) => src.includes("/.lark-data"));
  assert.deepEqual(larkBinds, [["--bind-try", larkStore.source, larkStore.target]]);
});

test("procfs is the host's, bound: a fresh procfs mount is refused in the cloud's containers", () => {
  const args = commandSandboxBwrapArgs(paths);
  assert.ok(!args.includes("--proc"));
  assert.deepEqual(binds(args).find(([, src]) => src === "/proc"), ["--bind", "/proc", "/proc"]);
});

test("own pid namespace and session, own /tmp, HOME recreated per command", () => {
  const args = commandSandboxBwrapArgs(paths);
  for (const flag of ["--unshare-user", "--unshare-pid", "--die-with-parent", "--new-session"]) {
    assert.ok(args.includes(flag), flag);
  }
  assert.deepEqual(binds(args).find(([, , dest]) => dest === "/tmp"), ["--bind-try", paths.hostTmp, "/tmp"]);
  assert.deepEqual(args.slice(-4), ["--perms", "0700", "--dir", paths.home]);
});

test("no sandbox off Linux: commands keep running as before", { skip: process.platform === "linux" }, () => {
  assert.equal(agentCommandSandbox({ root: "/home/mastra", slug: "alpha", projectDirs: [] }), null);
});

test("a scoped command gets only its person's or conversation's part of users/, and its own HOME", () => {
  const home = "/home/mastra/agents/alpha/.home/c-g1";
  const userDirs = ["/home/mastra/agents/alpha/users/u1/workspace/g1", "/home/mastra/agents/alpha/users/u2/workspace/g1"];
  const args = commandSandboxBwrapArgs({ ...paths, home, scoped: { userDirs } });
  assert.deepEqual(args.slice(args.indexOf(paths.agentRoot) + 2 + 3), [
    "--tmpfs", "/home/mastra/agents/alpha/users",
    "--bind-try", userDirs[0], userDirs[0],
    "--bind-try", userDirs[1], userDirs[1],
    "--tmpfs", "/home/mastra/agents/alpha/.home",
    "--bind", home, home,
  ]);
});

test("a failed probe is tried again before the sandbox is given up on", () => {
  resetCommandSandboxProbeForTests();
  let calls = 0;
  const flaky = () => {
    calls += 1;
    return calls < 3 ? { ok: false, reason: "probe exited 1: transient" } : { ok: true, reason: "probe passed" };
  };
  try {
    assert.equal(commandSandboxAvailable(flaky), true);
    assert.equal(calls, 3);
    // The answer is kept: no further probes.
    assert.equal(commandSandboxAvailable(flaky), true);
    assert.equal(calls, 3);

    resetCommandSandboxProbeForTests();
    calls = 0;
    const broken = () => {
      calls += 1;
      return { ok: false, reason: "probe exited 1: bwrap: No permissions" };
    };
    assert.equal(commandSandboxAvailable(broken), false);
    assert.equal(calls, 3, "three tries, then it counts as failed");
    assert.deepEqual(commandSandboxStatus(), { ok: false, reason: "probe exited 1: bwrap: No permissions" });

    // A platform that can never run it is asked once.
    resetCommandSandboxProbeForTests();
    calls = 0;
    const wrongPlatform = () => {
      calls += 1;
      return { ok: false, reason: "unsupported platform darwin" };
    };
    assert.equal(commandSandboxAvailable(wrongPlatform), false);
    assert.equal(calls, 1);
  } finally {
    resetCommandSandboxProbeForTests();
  }
});

test("commands are off when the sandbox was asked for and cannot start", () => {
  const works = () => true;
  const broken = () => false;
  // Not asked for: as it always was, whatever the probe would say.
  assert.equal(commandMode({ sandboxIsolation: "none" }, broken), "off");
  assert.equal(commandMode({ sandboxIsolation: "uid" }, broken), "off");
  // Asked for and working.
  assert.equal(commandMode({ sandboxIsolation: "bwrap" }, works), "sandboxed");
  // Asked for and broken: off, not unsandboxed.
  assert.equal(commandMode({ sandboxIsolation: "bwrap" }, broken), "closed");
  assert.equal(commandMode({ sandboxIsolation: "bwrap", sandboxFailOpen: false }, broken), "closed");
  // The operator's override brings back the old behaviour, and only then.
  assert.equal(commandMode({ sandboxIsolation: "bwrap", sandboxFailOpen: true }, broken), "unsandboxed");
  assert.equal(commandMode({ sandboxIsolation: "bwrap", sandboxFailOpen: true }, works), "sandboxed");
  // The note the agent gets names no internals.
  assert.doesNotMatch(COMMANDS_OFF_NOTE, bannedWords("bwrap", "mastra"));
  assert.match(COMMANDS_OFF_NOTE, /Settings → Overview/);
});

// --- A visitor's commands (visitor-turn.ts `visitorCommandsAllowed`) ---

const visitorPaths = {
  ...paths,
  home: "/home/mastra/agents/alpha/.home/visitor-p-line-U1",
  hostTmp: "/tmp/agent-os-sandbox/alpha/visitor-p-line-U1",
  projectDirs: [],
  visitor: {
    userDirs: ["/home/mastra/agents/alpha/users/line-U1"],
    skillsDir: "/home/mastra/agents/alpha/skills",
    larkConfig: {
      source: "/tmp/agent-os-sandbox/alpha/visitor-p-line-U1-lark",
      target: "/home/mastra/agents/alpha/.config/lark",
    },
  },
};

test("a visitor's commands see their own folder, the skills and the Lark bot config, and nothing else of the agent", () => {
  const args = commandSandboxBwrapArgs(visitorPaths);
  const volumeBinds = binds(args).filter(([, , dest]) => dest.startsWith(`${paths.root}/`));
  assert.deepEqual(
    volumeBinds.map(([flag, , dest]) => `${flag} ${dest.slice(paths.root.length + 1)}`),
    [
      "--ro-bind-try bin",
      "--ro-bind-try opt",
      "--ro-bind-try sf-cli",
      "--ro-bind-try aws-cli",
      "--ro-bind-try skills",
      "--ro-bind-try plugins",
      "--ro-bind-try agents/alpha/skills",
      "--bind-try agents/alpha/users/line-U1",
      "--bind agents/alpha/.home/visitor-p-line-U1",
      "--bind-try agents/alpha/.config/lark",
    ],
  );
  // The agent's folder itself is an empty directory on the volume's tmpfs,
  // never the real one: its other sign-ins, files people sent and every other
  // person's folder stay behind.
  assert.equal(binds(args).some(([, src, dest]) => src === paths.agentRoot || dest === paths.agentRoot), false);
  const dir = args.findIndex((arg, i) => arg === "--dir" && args[i + 1] === paths.agentRoot);
  assert.ok(dir > args.findIndex((arg, i) => arg === "--tmpfs" && args[i + 1] === paths.root));
  // The config the CLI finds is the visitor's copy, not the agent's folder.
  assert.deepEqual(
    binds(args).find(([, , dest]) => dest === visitorPaths.visitor.larkConfig.target),
    ["--bind-try", visitorPaths.visitor.larkConfig.source, visitorPaths.visitor.larkConfig.target],
  );
});

test("a visitor's commands get no Project and no Lark keyring, even when the caller passes them", () => {
  const args = commandSandboxBwrapArgs({
    ...visitorPaths,
    projectDirs: ["/home/mastra/projects/p1"],
    larkStore: { source: "/home/mastra/.lark-data/stores/app-cli_a", target: "/home/mastra/.lark-data/by-agent/alpha" },
  });
  const all = binds(args).flatMap(([, src, dest]) => [src, dest]);
  assert.equal(all.some((path) => path.includes("/projects/")), false, "no Project");
  assert.equal(all.some((path) => path.includes("/.lark-data")), false, "no keyring: no app secret, no personal sign-in");
});

test("a visitor's Lark config is a copy holding the app and the bot token only, made again each time", () => {
  const root = mkdtempSync(join(tmpdir(), "visitor-lark-"));
  const dest = join(root, "copy");
  try {
    assert.equal(prepareVisitorLarkConfig(root, "alpha", dest, root), null, "no lark-cli set up: nothing to show");

    const source = agentLarkConfigHome(root, "alpha");
    mkdirSync(join(source, "logs"), { recursive: true });
    writeFileSync(join(source, "config.json"), '{"apps":[{"appId":"cli_a"}]}');
    writeFileSync(join(source, LARK_BOT_TOKEN_FILE), "APP_ID=cli_a\nTOKEN=t-1\n");
    writeFileSync(join(source, "logs", "today.log"), "what the agent's own commands did");
    writeFileSync(join(source, "update-state.json"), "{}");

    assert.equal(prepareVisitorLarkConfig(root, "alpha", dest, root)?.path, dest);
    assert.deepEqual(readdirSync(dest).sort(), [LARK_BOT_TOKEN_FILE, "config.json"].sort());
    assert.equal(readFileSync(join(dest, LARK_BOT_TOKEN_FILE), "utf8"), "APP_ID=cli_a\nTOKEN=t-1\n");

    // What a visitor's command did to its copy never reaches the agent's, and
    // the next command starts from the agent's again.
    writeFileSync(join(dest, "config.json"), "tampered");
    writeFileSync(join(source, LARK_BOT_TOKEN_FILE), "APP_ID=cli_a\nTOKEN=t-2\n");
    prepareVisitorLarkConfig(root, "alpha", dest, root);
    assert.equal(readFileSync(join(dest, "config.json"), "utf8"), '{"apps":[{"appId":"cli_a"}]}');
    assert.equal(readFileSync(join(source, "config.json"), "utf8"), '{"apps":[{"appId":"cli_a"}]}');
    assert.match(readFileSync(join(dest, LARK_BOT_TOKEN_FILE), "utf8"), /t-2/);

    // A link a visitor's command left under one of those names is deleted,
    // not followed: the server's copy must not land on the file it points at.
    const outside = join(root, "outside.db");
    writeFileSync(outside, "every member's conversations");
    rmSync(join(dest, "config.json"));
    symlinkSync(outside, join(dest, "config.json"));
    prepareVisitorLarkConfig(root, "alpha", dest, root);
    assert.equal(readFileSync(outside, "utf8"), "every member's conversations");
    assert.equal(lstatSync(join(dest, "config.json")).isSymbolicLink(), false);
    assert.equal(readFileSync(join(dest, "config.json"), "utf8"), '{"apps":[{"appId":"cli_a"}]}');

    // A token the agent no longer keeps is gone from the copy too.
    rmSync(join(source, LARK_BOT_TOKEN_FILE));
    prepareVisitorLarkConfig(root, "alpha", dest, root);
    assert.equal(existsSync(join(dest, LARK_BOT_TOKEN_FILE)), false);

    // The copy's folder itself swapped for a link (it sits beside an
    // unscoped sandbox's /tmp): nothing is written where the link points,
    // and there is no copy to show.
    const elsewhere = join(root, "elsewhere");
    mkdirSync(elsewhere);
    rmSync(dest, { recursive: true });
    symlinkSync(elsewhere, dest);
    assert.equal(prepareVisitorLarkConfig(root, "alpha", dest, root), null);
    assert.deepEqual(readdirSync(elsewhere), []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a visitor's sandbox needs someone to give a folder to, and keeps its own HOME apart from a member's", () => {
  const root = mkdtempSync(join(tmpdir(), "visitor-sandbox-"));
  resetCommandSandboxProbeForTests();
  commandSandboxAvailable(() => ({ ok: true, reason: "" }));
  try {
    assert.equal(agentCommandSandbox({ root, slug: "alpha", projectDirs: [], visitor: true }), null, "no scope");
    assert.equal(
      agentCommandSandbox({ root, slug: "alpha", projectDirs: [], visitor: true, scope: { kind: "none", key: "none" } }),
      null,
      "no identity",
    );
    const scope = { kind: "person" as const, key: "p-line-U1", person: "line-U1" };
    mkdirSync(sharedSkillsPath(root, "alpha"), { recursive: true });
    const visitor = agentCommandSandbox({ root, slug: "alpha", projectDirs: ["/x/projects/p1"], visitor: true, scope });
    const member = agentCommandSandbox({ root, slug: "alpha", projectDirs: [], scope });
    assert.ok(visitor && member);
    assert.equal(visitor.home, join(root, "agents", "alpha", ".home", "visitor-p-line-U1"));
    assert.notEqual(visitor.home, member.home);
    const wrapped = visitor.wrap("lark-cli docs +fetch --as bot").args;
    assert.equal(wrapped.includes("/x/projects/p1"), false, "a Project the agent is on is not a visitor's");
    assert.equal(wrapped.includes(sharedSkillsPath(root, "alpha")), true);
    assert.equal(
      binds(wrapped).some(([, src, dest]) => src === join(root, "agents", "alpha") || dest === join(root, "agents", "alpha")),
      false,
    );
    assert.deepEqual(wrapped.slice(-3), ["sh", "-c", "lark-cli docs +fetch --as bot"]);
    // The visitor's folder, HOME, /tmp and the skills are checked inside before the command.
    const check = wrapped.slice(wrapped.indexOf("--") + 1);
    assert.deepEqual(check.slice(0, 2), ["/bin/sh", "-c"]);
    assert.deepEqual(check[6]?.split("\n").sort(), [
      "/tmp",
      visitor.home,
      join(root, "agents", "alpha", "users", "line-U1"),
      sharedSkillsPath(root, "alpha"),
    ].sort());
  } finally {
    resetCommandSandboxProbeForTests();
    rmSync(root, { recursive: true, force: true });
  }
});

// bwrap follows links in what it is told to bind. A person's own commands can
// write `users/<person>/`, where a group conversation's folder is bound from,
// so a link left there took the next command of that conversation out of the
// agent's folder: to the Keychain file, to another agent's sign-ins.

function sandboxFor(root: string, scope: Parameters<typeof agentCommandSandbox>[0]["scope"], visitor = false) {
  resetCommandSandboxProbeForTests();
  commandSandboxAvailable(() => ({ ok: true, reason: "" }));
  const sandbox = agentCommandSandbox({ root, slug: "alpha", projectDirs: [], scope, visitor });
  assert.ok(sandbox);
  return sandbox;
}

function volume() {
  const root = mkdtempSync(join(tmpdir(), "sandbox-links-"));
  const agentRoot = join(root, "agents", "alpha");
  mkdirSync(join(root, "config"), { recursive: true });
  writeFileSync(join(root, "config", "runtime-secrets.enc.json"), "KEYCHAIN");
  mkdirSync(agentRoot, { recursive: true });
  return { root, agentRoot, done: () => (resetCommandSandboxProbeForTests(), rmSync(root, { recursive: true, force: true })) };
}

test("with nothing pinned a command line is left as it is", () => {
  assert.deepEqual(pinnedCommand([], ["sh", "-c", "ls"]), ["sh", "-c", "ls"]);
  assert.deepEqual(commandSandboxArgs(paths, ["--chdir", "/x"], ["ls"]).slice(-4), ["--chdir", "/x", "--", "ls"]);
});

test("pinned folders are checked inside the sandbox, ahead of the command", () => {
  const pinned = [
    { path: "/home/mastra/agents/alpha/users/alice", id: "2049:11" },
    { path: "/tmp", id: "2049:12" },
  ];
  const [shell, flag, script, name, want, count, list, ...argv] = pinnedCommand(pinned, ["sh", "-c", "ls"]);
  assert.deepEqual([shell, flag, name], ["/bin/sh", "-c", "agent-os-sandbox"]);
  assert.match(script ?? "", /\/usr\/bin\/stat -c %d:%i/);
  assert.match(script ?? "", /exec "\$@"$/);
  assert.equal(want, "2049:11\n2049:12\n");
  assert.equal(count, "1");
  assert.equal(list, "/home/mastra/agents/alpha/users/alice\n/tmp");
  assert.deepEqual(argv, ["sh", "-c", "ls"]);
  // After bwrap's own arguments, so the check runs with the binds already made.
  const args = commandSandboxArgs({ ...paths, pinned }, [], ["sh", "-c", "ls"]);
  assert.deepEqual(args.slice(args.indexOf("--") + 1, args.indexOf("--") + 3), ["/bin/sh", "-c"]);
});

test("a conversation of very many people still fits: the paths go in several arguments", () => {
  const pinned = Array.from({ length: 3000 }, (_, i) => ({
    path: `/home/mastra/agents/alpha/users/person-${String(i).padStart(60, "0")}/workspace/grp-42`,
    id: `2049:${i}`,
  }));
  const check = pinnedCommand(pinned, ["sh", "-c", "ls"]);
  const count = Number(check[5]);
  assert.ok(count > 1);
  const lists = check.slice(6, 6 + count);
  assert.ok(lists.every((list) => Buffer.byteLength(list) <= 64 * 1024));
  assert.deepEqual(lists.flatMap((list) => list.split("\n")), pinned.map((folder) => folder.path));
  assert.deepEqual(check.slice(6 + count), ["sh", "-c", "ls"]);
});

test("the check runs the command only when every folder is the one that was pinned", { skip: process.platform !== "linux" }, () => {
  const { root, agentRoot, done } = volume();
  try {
    const dir = join(agentRoot, "users", "alice", "workspace", "grp-42");
    const other = join(agentRoot, "users", "bob", "workspace", "grp-42");
    const pinned = [pinPlainFolderSync(agentRoot, dir, true)!, pinPlainFolderSync(agentRoot, other, true)!];
    const run = () => {
      const [command, ...args] = pinnedCommand(pinned, ["sh", "-c", "echo ran"]);
      return spawnSync(command!, args, { encoding: "utf8" });
    };
    assert.equal(run().stdout, "ran\n");
    // The path now leads to the Keychain's folder: what bwrap would have bound.
    rmSync(dir, { recursive: true });
    symlinkSync(join(root, "config"), dir);
    const refused = run();
    assert.equal(refused.status, 126);
    assert.equal(refused.stdout, "");
    assert.match(refused.stderr, /^This command was not run: a folder it works in was replaced/);
    // A real folder again, but another one than was pinned.
    rmSync(dir);
    mkdirSync(dir);
    assert.equal(run().status, 126);
    // Gone altogether.
    rmSync(dir, { recursive: true });
    assert.equal(run().status, 126);
  } finally {
    done();
  }
});

test("a link where another participant's conversation folder goes is not bound", () => {
  const { root, agentRoot, done } = volume();
  try {
    mkdirSync(join(agentRoot, "users", "alice", "workspace"), { recursive: true });
    symlinkSync(join(root, "config"), join(agentRoot, "users", "alice", "workspace", "grp-42"));
    mkdirSync(join(agentRoot, "users", "carol", "workspace", "grp-42"), { recursive: true });
    const scope = { kind: "conversation" as const, key: "c-grp-42--bob", person: "bob", conversation: "grp-42" };
    const wrapped = sandboxFor(root, scope).wrap("ls");
    assert.equal(wrapped.command, BWRAP);
    const userBinds = binds(wrapped.args)
      .map(([, src]) => src)
      .filter((src) => src.startsWith(join(agentRoot, "users")));
    assert.deepEqual(userBinds.sort(), [
      join(agentRoot, "users", "bob", "workspace", "grp-42"),
      join(agentRoot, "users", "carol", "workspace", "grp-42"),
    ]);
    assert.equal(wrapped.args.some((arg) => arg.includes(join("alice", "workspace", "grp-42"))), false);
  } finally {
    done();
  }
});

test("a link where the asker's own folder goes refuses the command, and says so without the computer's paths", () => {
  const { root, agentRoot, done } = volume();
  try {
    mkdirSync(join(agentRoot, "users", "bob", "workspace"), { recursive: true });
    symlinkSync(join(root, "config"), join(agentRoot, "users", "bob", "workspace", "grp-42"));
    const scope = { kind: "conversation" as const, key: "c-grp-42--bob", person: "bob", conversation: "grp-42" };
    const wrapped = sandboxFor(root, scope).wrap("cat runtime-secrets.enc.json");
    assert.notEqual(wrapped.command, "bwrap");
    assert.equal(wrapped.args.includes("cat runtime-secrets.enc.json"), false, "the command is not in what runs");
    const result = spawnSync(wrapped.command, wrapped.args, { encoding: "utf8" });
    assert.equal(result.status, 126);
    assert.equal(
      result.stderr,
      "This command was not run: `users/bob/workspace/grp-42` in this agent's folder is a link or a file where a folder belongs. Remove it, then run the command again.\n",
    );
    assert.equal(result.stderr.includes(root), false);
    assert.deepEqual(readdirSync(join(root, "config")), ["runtime-secrets.enc.json"]);
  } finally {
    done();
  }
});

test("a link where a scope's HOME goes refuses the command", () => {
  const { root, agentRoot, done } = volume();
  try {
    mkdirSync(join(agentRoot, ".home"), { recursive: true });
    symlinkSync(join(root, "config"), join(agentRoot, ".home", "p-alice"));
    const wrapped = sandboxFor(root, { kind: "person", key: "p-alice", person: "alice" }).wrap("ls");
    assert.notEqual(wrapped.command, "bwrap");
    assert.match(wrapped.args.at(-1) ?? "", /`\.home\/p-alice` in this agent's folder is a link/);
  } finally {
    done();
  }
});

test("a link where the skills are refuses a visitor's command", () => {
  const { root, agentRoot, done } = volume();
  try {
    // Any member's command can leave this; a visitor is a stranger.
    symlinkSync(join(root, "config"), sharedSkillsPath(root, "alpha"));
    const scope = { kind: "person" as const, key: "p-line-U1", person: "line-U1" };
    const wrapped = sandboxFor(root, scope, true).wrap("ls");
    assert.notEqual(wrapped.command, "bwrap");
    // With no skills folder at all, the command runs and nothing is bound for it.
    rmSync(sharedSkillsPath(root, "alpha"));
    const without = sandboxFor(root, scope, true).wrap("ls");
    assert.equal(without.command, BWRAP);
    assert.equal(without.args.includes(sharedSkillsPath(root, "alpha")), false);
    assert.ok(agentRoot);
  } finally {
    done();
  }
});

test("a visitor's Lark config is not copied from a link", () => {
  const { root, done } = volume();
  try {
    const source = agentLarkConfigHome(root, "alpha");
    mkdirSync(source, { recursive: true });
    // Left by a member's command: a visitor would have been handed a copy of the file it points at.
    symlinkSync(join(root, "config", "runtime-secrets.enc.json"), join(source, "config.json"));
    const dest = join(root, "visitor-lark");
    assert.equal(prepareVisitorLarkConfig(root, "alpha", dest, root), null);
    assert.equal(existsSync(dest), false);
    rmSync(join(source, "config.json"));
    writeFileSync(join(source, "config.json"), "{}");
    symlinkSync(join(root, "config", "runtime-secrets.enc.json"), join(source, LARK_BOT_TOKEN_FILE));
    assert.equal(prepareVisitorLarkConfig(root, "alpha", dest, root)?.path, dest);
    assert.deepEqual(readdirSync(dest), ["config.json"]);
  } finally {
    done();
  }
});

test("the arguments Mastra would use by itself start no sandbox", () => {
  const { root, done } = volume();
  try {
    // Only `wrap` checks the pinned folders, so nothing else may reach bwrap with a usable command line.
    const sandbox = sandboxFor(root, { kind: "person", key: "p-alice", person: "alice" });
    assert.equal(binds(sandbox.bwrapArgs).length, 0);
    assert.equal(sandbox.bwrapArgs.length, 1);
    assert.match(sandbox.bwrapArgs[0] ?? "", /^--agent-os-/);
  } finally {
    done();
  }
});
