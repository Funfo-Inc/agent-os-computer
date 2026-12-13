import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

/**
 * The browser's launcher (browser-launcher.sh), run for real with a stand-in
 * for Chromium that reports what it was started with.
 *
 * Why it matters: the loopback proxy recognises an agent's browser by reading
 * its processes, which the kernel allows only for a process that is not
 * hidden, and the server's `LD_PRELOAD` hides whatever inherits it
 * (nodumpable.c). The first build of the proxy left that inherited, and every
 * browser was turned away (`ERR_SOCKS_CONNECTION_FAILED`) on the real agent
 * computer while every test passed, because no test started the browser the
 * way the server does.
 */

const TEMPLATE = join(dirname(fileURLToPath(import.meta.url)), "..", "browser-launcher.sh");

/** What the system or the shell adds on its own, on a Mac or on Linux. */
const ADDED_BY_THE_SYSTEM = new Set(["__CF_USER_TEXT_ENCODING", "_", "PWD", "SHLVL", "OLDPWD"]);

function launch(
  env: Record<string, string>,
  args: string[],
  density = "--force-device-scale-factor=2",
): { args: string[]; env: Record<string, string> } {
  const folder = mkdtempSync(join(tmpdir(), "agent-os-launcher-"));
  try {
    const chrome = join(folder, "chrome");
    writeFileSync(
      chrome,
      `#!/usr/bin/env node\nprocess.stdout.write(JSON.stringify({ args: process.argv.slice(2), env: process.env }));\n`,
    );
    chmodSync(chrome, 0o755);
    const launcher = join(folder, "agent-os-chromium");
    writeFileSync(
      launcher,
      readFileSync(TEMPLATE, "utf8").replaceAll("@CHROME@", chrome).replaceAll("@DENSITY@", density),
    );
    chmodSync(launcher, 0o755);
    const run = spawnSync("sh", [launcher, ...args], { env, encoding: "utf8" });
    assert.equal(run.status, 0, run.stderr);
    const seen = JSON.parse(run.stdout) as { args: string[]; env: Record<string, string> };
    for (const name of ADDED_BY_THE_SYSTEM) delete seen.env[name];
    return seen;
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

/** A server's environment: what a browser needs, and what it must never get. */
const SERVER_ENV = {
  PATH: process.env.PATH ?? "/usr/bin:/bin",
  HOME: "/home/mastra",
  DISPLAY: ":99",
  XAUTHORITY: "/tmp/agent-os-x11.abc/Xauthority",
  LANG: "en_US.UTF-8",
  LC_ALL: "C.UTF-8",
  TZ: "Asia/Tokyo",
  XDG_RUNTIME_DIR: "/tmp/run",
  FONTCONFIG_PATH: "/etc/fonts",
  // What hides a process (nodumpable.c). The path names nothing, so nothing loads.
  LD_PRELOAD: "/nonexistent/agent-os-nodumpable.so",
  FUNFO_GATEWAY_SECRET: "gateway-secret",
  MASTRA_ENCRYPTION_KEY: "store-key",
  OPENAI_API_KEY: "sk-secret",
  NODE_OPTIONS: "",
  // A name no shell can read, and a value with lines that look like variables.
  "npm_config_some-key": "secret-in-an-odd-name",
  NOTES: "first line\nDISPLAY=:1\nSTOLEN=yes\nXDG_MADE_UP=1",
};

const PROXY = "socks5://127.0.0.1:32829";

test("with the proxy, the browser gets the proxy flags and none of the server's environment", () => {
  const seen = launch({ ...SERVER_ENV, AGENT_OS_BROWSER_LOOPBACK_PROXY: PROXY }, ["--no-sandbox", "--user-data-dir=/p"]);
  assert.deepEqual(seen.args, [
    "--force-device-scale-factor=2",
    `--proxy-server=${PROXY}`,
    "--proxy-bypass-list=*;<-loopback>",
    "--no-sandbox",
    "--user-data-dir=/p",
  ]);
  assert.deepEqual(seen.env, {
    PATH: SERVER_ENV.PATH,
    HOME: "/home/mastra",
    DISPLAY: ":99",
    XAUTHORITY: "/tmp/agent-os-x11.abc/Xauthority",
    LANG: "en_US.UTF-8",
    LC_ALL: "C.UTF-8",
    TZ: "Asia/Tokyo",
    XDG_RUNTIME_DIR: "/tmp/run",
    FONTCONFIG_PATH: "/etc/fonts",
  });
});

test("with the proxy, the browser is not hidden: what hides the server is not passed on", () => {
  const seen = launch({ ...SERVER_ENV, AGENT_OS_BROWSER_LOOPBACK_PROXY: PROXY }, []);
  assert.equal("LD_PRELOAD" in seen.env, false);
});

test("without the proxy, the browser starts as it always did: same environment, no proxy flags", () => {
  const seen = launch(SERVER_ENV, ["--no-sandbox"]);
  assert.deepEqual(seen.args, ["--force-device-scale-factor=2", "--no-sandbox"]);
  assert.equal(seen.env.LD_PRELOAD, SERVER_ENV.LD_PRELOAD);
  assert.equal(seen.env.FUNFO_GATEWAY_SECRET, "gateway-secret");
});

test("the plain-density launcher adds no density flag, and arguments keep their spaces", () => {
  const withProxy = launch({ ...SERVER_ENV, AGENT_OS_BROWSER_LOOPBACK_PROXY: PROXY }, ["--window-name=two words", ""], "");
  assert.deepEqual(withProxy.args, [
    `--proxy-server=${PROXY}`,
    "--proxy-bypass-list=*;<-loopback>",
    "--window-name=two words",
    "",
  ]);
  assert.deepEqual(launch(SERVER_ENV, ["--window-name=two words"], "").args, ["--window-name=two words"]);
});

test("a value with spaces, quotes and a dollar sign reaches the browser unchanged", () => {
  const home = `/home/it's "mine" $HOME \`x\``;
  const seen = launch({ ...SERVER_ENV, HOME: home, AGENT_OS_BROWSER_LOOPBACK_PROXY: PROXY }, []);
  assert.equal(seen.env.HOME, home);
});
