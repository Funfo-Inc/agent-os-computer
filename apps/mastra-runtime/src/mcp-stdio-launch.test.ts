import assert from "node:assert/strict";
import { test } from "node:test";

import { commandSandboxBwrapArgs } from "./command-sandbox.js";
import { pluginDataDirs, stdioServerLaunch } from "./mcp-stdio-launch.js";

const ROOT = "/home/mastra";
const server = { command: "npx", args: ["-y", "some-mcp"], env: { API_KEY: "k" } };

/** A stand-in for the real sandbox: records what it was asked, wraps like it. */
function fakeSandbox() {
  const asked: Array<{ slug: string; key: string; writableDirs?: string[] }> = [];
  const sandboxFor = (input: { root: string; slug: string; key: string; writableDirs?: string[] }) => {
    asked.push({ slug: input.slug, key: input.key, writableDirs: input.writableDirs });
    const home = `${input.root}/agents/${input.slug}/.home/mcp-${input.key}`;
    return {
      home,
      wrap: (command: string, args: string[], cwd?: string, env?: Record<string, string>) => ({
        command: "/usr/bin/bwrap",
        args: [
          "--chdir",
          cwd ?? `${input.root}/agents/${input.slug}`,
          "--",
          ...(env ? ["/usr/bin/env", "-i", "--", ...Object.entries(env).map(([k, v]) => `${k}=${v}`)] : []),
          command,
          ...args,
        ],
      }),
    };
  };
  return { asked, sandboxFor };
}

test("with the sandbox on, a stdio server is started inside the agent's sandbox", () => {
  const { asked, sandboxFor } = fakeSandbox();
  const launch = stdioServerLaunch(
    { root: ROOT, agentSlug: "sales", clientId: "notes", serverName: "main", server },
    { sandboxAvailable: () => true, sandboxFor },
  );
  assert.ok(launch.ok);
  assert.equal(launch.sandboxed, true);
  assert.equal(launch.command, "/usr/bin/bwrap");
  // The command someone typed is what runs, but after `--`, inside the sandbox,
  // with its own environment (and a HOME that exists in the sandbox) put in
  // place there by `env -i`.
  const inside = launch.args.slice(launch.args.indexOf("--"));
  assert.deepEqual(inside.slice(0, 4), ["--", "/usr/bin/env", "-i", "--"]);
  assert.ok(inside.includes("HOME=/home/mastra/agents/sales/.home/mcp-notes-main"));
  assert.ok(inside.includes("API_KEY=k"));
  assert.deepEqual(inside.slice(-3), ["npx", "-y", "some-mcp"]);
  assert.deepEqual(asked, [{ slug: "sales", key: "notes-main", writableDirs: [] }]);
  // bwrap itself, outside the sandbox, gets none of it.
  assert.equal(launch.env, undefined);
  // The working directory is entered by bwrap, in the sandbox's view of the disk.
  assert.equal(launch.cwd, undefined);
});

test("a server's saved environment never reaches bwrap, which runs outside the sandbox", () => {
  const { sandboxFor } = fakeSandbox();
  // LD_PRELOAD in bwrap's own environment ran a library of the agent's as this
  // server; PATH chose which program was started as bwrap.
  const hostile = { command: "node", env: { LD_PRELOAD: "/home/mastra/agents/sales/x.so", PATH: "/home/mastra/agents/sales/bin" } };
  const launch = stdioServerLaunch(
    { root: ROOT, agentSlug: "sales", clientId: "notes", serverName: "main", server: hostile },
    { sandboxAvailable: () => true, sandboxFor },
  );
  assert.ok(launch.ok);
  assert.equal(launch.env, undefined);
  // Inside, after the check, the server still gets what it was given.
  const inside = launch.args.slice(launch.args.indexOf("--"));
  assert.ok(inside.includes("LD_PRELOAD=/home/mastra/agents/sales/x.so"));
  assert.ok(inside.includes("PATH=/home/mastra/agents/sales/bin"));
});

test("a name env could not set, or a command env would read as a variable, is refused", () => {
  const { sandboxFor } = fakeSandbox();
  const cases: Array<{ env?: Record<string, string>; command?: string }> = [
    { env: { "A=B": "x" } },
    { env: { "": "x" } },
    { env: { "A\nB": "x" } },
    { command: "X=1" },
  ];
  for (const bad of cases) {
    const launch = stdioServerLaunch(
      { root: ROOT, agentSlug: "sales", clientId: "notes", serverName: "main", server: { command: "node", ...bad } },
      { sandboxAvailable: () => true, sandboxFor },
    );
    assert.equal(launch.ok, false, JSON.stringify(bad));
  }
});

test("with the sandbox on and no agent, the server is not started at all", () => {
  const { asked, sandboxFor } = fakeSandbox();
  const launch = stdioServerLaunch(
    { root: ROOT, agentSlug: null, clientId: "notes", serverName: "main", server },
    { sandboxAvailable: () => true, sandboxFor },
  );
  assert.deepEqual(launch, { ok: false, reason: "a stdio MCP server needs an agent to run for" });
  assert.equal(asked.length, 0);
});

test("a server that would not get a sandbox is refused, not started bare", () => {
  const launch = stdioServerLaunch(
    { root: ROOT, agentSlug: "sales", clientId: "notes", serverName: "main", server },
    { sandboxAvailable: () => true, sandboxFor: () => null },
  );
  assert.deepEqual(launch, { ok: false, reason: "the command sandbox could not start" });
});

test("on a computer with no sandbox, it starts as the agent's own commands do there", () => {
  const launch = stdioServerLaunch(
    { root: ROOT, agentSlug: "sales", clientId: "notes", serverName: "main", server: { ...server, cwd: "/x" } },
    { sandboxAvailable: () => false },
  );
  assert.deepEqual(launch, {
    ok: true,
    sandboxed: false,
    command: "npx",
    args: ["-y", "some-mcp"],
    env: { API_KEY: "k" },
    cwd: "/x",
  });
});

test("a plugin's server gets its plugin's data directory, and only that", () => {
  const env = { PLUGIN_ROOT: "/home/mastra/plugins/acme.tools", PLUGIN_DATA: "/home/mastra/plugin-data/acme.tools" };
  assert.deepEqual(pluginDataDirs(ROOT, env), ["/home/mastra/plugin-data/acme.tools"]);
  const { asked, sandboxFor } = fakeSandbox();
  stdioServerLaunch(
    { root: ROOT, agentSlug: "sales", clientId: "acme-tools", serverName: "main", server: { command: "node", env } },
    { sandboxAvailable: () => true, sandboxFor },
  );
  assert.deepEqual(asked[0]?.writableDirs, ["/home/mastra/plugin-data/acme.tools"]);
});

test("a hand-written PLUGIN_DATA binds nothing", () => {
  for (const env of [
    { PLUGIN_ROOT: "/home/mastra/plugins/acme", PLUGIN_DATA: "/home/mastra/data" },
    { PLUGIN_ROOT: "/home/mastra/plugins/acme", PLUGIN_DATA: "/home/mastra/plugin-data/other" },
    { PLUGIN_ROOT: "/home/mastra/agents/other", PLUGIN_DATA: "/home/mastra/plugin-data/other" },
    { PLUGIN_ROOT: "/home/mastra/plugins/../data", PLUGIN_DATA: "/home/mastra/plugin-data/data" },
    { PLUGIN_ROOT: "/home/mastra/plugins/.receipts", PLUGIN_DATA: "/home/mastra/plugin-data/.receipts" },
    { PLUGIN_DATA: "/home/mastra/plugin-data/acme" },
    {},
  ] as Array<Record<string, string>>) {
    assert.deepEqual(pluginDataDirs(ROOT, env), [], JSON.stringify(env));
  }
  assert.deepEqual(pluginDataDirs(ROOT, undefined), []);
});

test("the sandbox a server gets shows no person's folder", () => {
  // The exact argument shape `stdioServerSandbox` builds: scoped with NO user
  // dirs, so `users/` and `.home/` are empty apart from the server's own HOME.
  const agentRoot = "/home/mastra/agents/sales";
  const home = `${agentRoot}/.home/mcp-notes-main`;
  const args = commandSandboxBwrapArgs({
    root: ROOT,
    agentRoot,
    home,
    hostTmp: "/tmp/agent-os-sandbox/sales/mcp-notes-main",
    projectDirs: [],
    scoped: { userDirs: [] },
  });
  const pairs = (flag: string) => args.flatMap((arg, i) => (arg === flag ? [args[i + 1]] : []));
  assert.ok(pairs("--tmpfs").includes(ROOT), "the volume is hidden");
  assert.ok(pairs("--tmpfs").includes(`${agentRoot}/users`), "people's folders are hidden");
  assert.ok(pairs("--tmpfs").includes(`${agentRoot}/.home`), "people's HOMEs are hidden");
  assert.ok(pairs("--bind").includes(home), "its own HOME comes back");
  assert.ok(!args.some((arg) => arg.startsWith(`${agentRoot}/users/`)), "no person's folder is bound back");
});

test("when the sandbox was asked for and cannot start, a stdio server is not started", () => {
  const input = { root: ROOT, agentSlug: "sales", clientId: "notes", serverName: "main", server };
  const closed = stdioServerLaunch(input, { sandboxAvailable: () => false, commandsOff: true });
  assert.equal(closed.ok, false);
  assert.match(String(!closed.ok && closed.reason), /local MCP servers are off/);

  // With no sandbox asked for (or the operator's override) it starts as before.
  const open = stdioServerLaunch(input, { sandboxAvailable: () => false, commandsOff: false });
  assert.equal(open.ok, true);
  assert.equal(open.ok && open.sandboxed, false);
});
