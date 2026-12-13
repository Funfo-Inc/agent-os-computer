import assert from "node:assert/strict";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";

import {
  CLI_SIGN_IN_DRIVERS,
  CliSignInError,
  cliSignIn,
  hasCliSignIn,
  listGithubRepositories,
  plainOutput,
  resetCliSignInForTests,
  setCliSpawnerForTests,
  withoutGitUserSection,
  type CliSpawner,
} from "./cli-signin.js";
import { BWRAP } from "./command-sandbox.js";
import { agentClaudeHome, agentGithubConfigHome, type RuntimeEnv } from "./config.js";

let root: string;
let env: RuntimeEnv;

type Spawned = {
  command: string;
  args: string[];
  env: Record<string, string>;
  cwd: string;
  stdin: boolean;
  written: string[];
  killed: boolean;
  say: (chunk: string) => void;
  exit: (code: number | null) => void;
};

let spawned: Spawned[];
/** What a one-shot (status / logout / after-login) run prints, by its first arguments. */
let answers: Array<{ match: (args: string[]) => boolean; output: string; code: number }>;

const fakeSpawner: CliSpawner = (input) => {
  let resolve: (code: number | null) => void = () => undefined;
  const done = new Promise<number | null>((r) => {
    resolve = r;
  });
  const record: Spawned = {
    command: input.command,
    args: input.args,
    env: input.env,
    cwd: input.cwd,
    stdin: input.stdin,
    written: [],
    killed: false,
    say: input.onOutput,
    exit: (code) => resolve(code),
  };
  spawned.push(record);
  const answer = answers.find((candidate) => candidate.match(input.args));
  if (answer) {
    input.onOutput(answer.output);
    resolve(answer.code);
  }
  return {
    kill: () => {
      record.killed = true;
      resolve(null);
    },
    write: (line) => void record.written.push(line),
    done,
  };
};

function installClaude(): string {
  const binary = join(root, "opt", "claude-code", "node_modules", ".bin", "claude");
  mkdirSync(dirname(binary), { recursive: true });
  writeFileSync(binary, "");
  return binary;
}

function signedInFile(kind: "claude-code" | "github", slug = "cody"): string {
  const driver = CLI_SIGN_IN_DRIVERS[kind];
  const file = driver.credentialFile(driver.home(env, slug));
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, "{}");
  return file;
}

const tick = () => new Promise((resolve) => setImmediate(resolve));

const readdirNames = (dir: string): string[] => readdirSync(dir).sort();

/** The n-th process the code under test started. */
function run(index: number): Spawned {
  const record = spawned[index];
  assert.ok(record, `no process #${index} was started`);
  return record;
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "cli-signin-"));
  mkdirSync(join(root, "agents", "cody"), { recursive: true });
  env = { root, sandboxIsolation: "none" } as RuntimeEnv;
  spawned = [];
  answers = [];
  setCliSpawnerForTests(fakeSpawner);
});

afterEach(() => {
  resetCliSignInForTests();
  rmSync(root, { recursive: true, force: true });
});

test("status says not installed and signed out when Claude Code is not on the computer", async () => {
  const view = await cliSignIn({ env, kind: "claude-code", agentSlug: "cody", action: "status" });
  assert.deepEqual(view, { kind: "claude-code", installed: false, signedIn: false, account: null, session: null });
  assert.equal(spawned.length, 0);
});

test("status never starts the tool when it holds no sign-in file", async () => {
  installClaude();
  const view = await cliSignIn({ env, kind: "claude-code", agentSlug: "cody", action: "status" });
  assert.equal(view.installed, true);
  assert.equal(view.signedIn, false);
  assert.equal(spawned.length, 0);
});

test("status asks Claude Code who is signed in, in the agent's own config folder", async () => {
  const binary = installClaude();
  signedInFile("claude-code");
  answers.push({
    match: (args) => args[0] === "auth" && args[1] === "status",
    output: '{"loggedIn": true, "authMethod": "claude.ai", "email": "me@example.com", "subscriptionType": "max"}',
    code: 0,
  });
  const view = await cliSignIn({ env, kind: "claude-code", agentSlug: "cody", action: "status" });
  assert.equal(view.signedIn, true);
  assert.deepEqual(view.account, { name: "me@example.com", plan: "max" });
  assert.equal(run(0).command, binary);
  assert.deepEqual(run(0).args, ["auth", "status", "--json"]);
  assert.equal(run(0).env.CLAUDE_CONFIG_DIR, join(agentClaudeHome(root, "cody"), "config"));
  // Nothing of the server's own environment reaches the tool.
  assert.equal(run(0).env.FUNFO_GATEWAY_SECRET, undefined);
  assert.equal(run(0).env.CLAUDE_CODE_OAUTH_TOKEN, undefined);
});

test("a sign-in shows the tool's own words, takes one code, and ends when the tool exits", async () => {
  installClaude();
  const started = await cliSignIn({ env, kind: "claude-code", agentSlug: "cody", action: "start" });
  assert.deepEqual(started.session, { state: "running", output: "", takesCode: true });
  const login = run(0);
  assert.deepEqual(login.args, ["auth", "login"]);
  assert.equal(login.stdin, true);

  login.say("If the browser didn't open, visit: \u001b[1mhttps://claude.com/cai/oauth/authorize?code=true\u001b[0m\n");
  login.say("Paste code here if prompted > ");
  const waiting = await cliSignIn({ env, kind: "claude-code", agentSlug: "cody", action: "status" });
  assert.equal(waiting.signedIn, null);
  assert.equal(
    waiting.session?.output,
    "If the browser didn't open, visit: https://claude.com/cai/oauth/authorize?code=true\nPaste code here if prompted > ",
  );

  await cliSignIn({ env, kind: "claude-code", agentSlug: "cody", action: "input", text: "  abc#def  " });
  assert.deepEqual(login.written, ["abc#def\n"]);

  signedInFile("claude-code");
  answers.push({
    match: (args) => args[1] === "status",
    output: '{"loggedIn": true, "email": "me@example.com", "subscriptionType": "pro"}',
    code: 0,
  });
  login.exit(0);
  await tick();
  const done = await cliSignIn({ env, kind: "claude-code", agentSlug: "cody", action: "status" });
  assert.equal(done.session?.state, "succeeded");
  assert.equal(done.signedIn, true);
});

test("a second start while one is running does not start another", async () => {
  installClaude();
  await cliSignIn({ env, kind: "claude-code", agentSlug: "cody", action: "start" });
  await cliSignIn({ env, kind: "claude-code", agentSlug: "cody", action: "start" });
  assert.equal(spawned.length, 1);
});

test("a code is one line, and only while a sign-in waits for it", async () => {
  installClaude();
  await assert.rejects(
    cliSignIn({ env, kind: "claude-code", agentSlug: "cody", action: "input", text: "abc" }),
    (error: unknown) => error instanceof CliSignInError && error.status === 409,
  );
  await cliSignIn({ env, kind: "claude-code", agentSlug: "cody", action: "start" });
  for (const bad of ["", "a\nb", "x".repeat(2_001)]) {
    await assert.rejects(
      cliSignIn({ env, kind: "claude-code", agentSlug: "cody", action: "input", text: bad }),
      (error: unknown) => error instanceof CliSignInError && error.status === 400,
    );
  }
  assert.deepEqual(run(0).written, []);
});

test("cancel stops the tool and a failed exit is reported as failed", async () => {
  installClaude();
  await cliSignIn({ env, kind: "claude-code", agentSlug: "cody", action: "start" });
  const cancelled = await cliSignIn({ env, kind: "claude-code", agentSlug: "cody", action: "cancel" });
  assert.equal(run(0).killed, true);
  assert.equal(cancelled.session?.state, "cancelled");

  await cliSignIn({ env, kind: "claude-code", agentSlug: "cody", action: "start" });
  run(1).exit(1);
  await tick();
  const failed = await cliSignIn({ env, kind: "claude-code", agentSlug: "cody", action: "status" });
  assert.equal(failed.session?.state, "failed");
});

test("sign out runs the tool's own logout only when it holds a sign-in", async () => {
  installClaude();
  await cliSignIn({ env, kind: "claude-code", agentSlug: "cody", action: "signout" });
  assert.equal(spawned.length, 0);

  const file = signedInFile("claude-code");
  answers.push({
    match: (args) => args[1] === "logout",
    output: "Successfully logged out\n",
    code: 0,
  });
  const promise = cliSignIn({ env, kind: "claude-code", agentSlug: "cody", action: "signout" });
  rmSync(file);
  const view = await promise;
  assert.deepEqual(run(0).args, ["auth", "logout"]);
  assert.equal(view.signedIn, false);
  assert.equal(view.session, null);
});

test("the per-agent tools need an agent that exists here", async () => {
  await assert.rejects(
    cliSignIn({ env, kind: "claude-code", agentSlug: null, action: "status" }),
    (error: unknown) => error instanceof CliSignInError && error.status === 400,
  );
  await assert.rejects(
    cliSignIn({ env, kind: "github", agentSlug: "nobody", action: "status" }),
    (error: unknown) => error instanceof CliSignInError && error.status === 404,
  );
});

test("with the sandbox asked for but broken, no sign-in runs", async () => {
  installClaude();
  const closed = { root, sandboxIsolation: "bwrap", sandboxFailOpen: false } as RuntimeEnv;
  // On a machine where bwrap works this starts; where it cannot, it must refuse.
  try {
    await cliSignIn({ env: closed, kind: "claude-code", agentSlug: "cody", action: "start" });
    assert.equal(run(0).command, BWRAP);
    // Only the tool's own config folder is bound for writing.
    const bind = run(0).args.indexOf("--bind", run(0).args.indexOf(root));
    assert.equal(run(0).args[bind + 1], agentClaudeHome(root, "cody"));
  } catch (error) {
    assert.ok(error instanceof CliSignInError && error.status === 409);
    assert.equal(spawned.length, 0);
  }
});

test("GitHub signs in with the device code and then wires git to it", async () => {
  const gh = CLI_SIGN_IN_DRIVERS.github;
  // `gh` is part of the image; pretend it is here.
  const original = gh.binary;
  gh.binary = () => "/usr/bin/gh";
  try {
    await cliSignIn({ env, kind: "github", agentSlug: "cody", action: "start" });
    const login = run(0);
    assert.deepEqual(login.args.slice(0, 7), ["auth", "login", "--hostname", "github.com", "--git-protocol", "https", "--web"]);
    assert.equal(login.stdin, false);
    assert.equal(login.env.GH_CONFIG_DIR, agentGithubConfigHome(root, "cody"));
    assert.equal(login.env.GIT_CONFIG_GLOBAL, join(agentGithubConfigHome(root, "cody"), "gitconfig"));
    await assert.rejects(
      cliSignIn({ env, kind: "github", agentSlug: "cody", action: "input", text: "abc" }),
      (error: unknown) => error instanceof CliSignInError && error.status === 400,
    );
    answers.push({ match: (args) => args[1] === "setup-git", output: "", code: 0 });
    answers.push({ match: (args) => args[0] === "api", output: "583231 octocat\n", code: 0 });
    login.exit(0);
    for (let i = 0; i < 6; i += 1) await tick();
    assert.deepEqual(run(1).args, ["auth", "setup-git", "--hostname", "github.com"]);
    assert.deepEqual(run(2).args.slice(0, 2), ["api", "user"]);
    // Commits carry the account's name and GitHub's private address.
    assert.equal(
      readFileSync(join(agentGithubConfigHome(root, "cody"), "gitconfig"), "utf8"),
      "[user]\n\tname = octocat\n\temail = 583231+octocat@users.noreply.github.com\n",
    );
  } finally {
    gh.binary = original;
  }
});

test("a leftover hosts.yml is not a GitHub sign-in made here; the relay's own sign-in is, until sign-out", async () => {
  const gh = CLI_SIGN_IN_DRIVERS.github;
  const original = gh.binary;
  gh.binary = () => "/usr/bin/gh";
  try {
    const home = agentGithubConfigHome(root, "cody");
    mkdirSync(home, { recursive: true });
    // What github_pull_token writes from a connection stored in the control plane.
    writeFileSync(join(home, "hosts.yml"), "github.com:\n  oauth_token: gho_x\n");
    assert.equal(hasCliSignIn(env, "github", "cody"), false);
    const before = await cliSignIn({ env, kind: "github", agentSlug: "cody", action: "status" });
    assert.equal(before.signedIn, false);
    assert.equal(spawned.length, 0);

    await cliSignIn({ env, kind: "github", agentSlug: "cody", action: "start" });
    answers.push({ match: (args) => args[1] === "setup-git", output: "", code: 0 });
    answers.push({ match: (args) => args[0] === "api", output: "1 octocat\n", code: 0 });
    run(0).exit(0);
    for (let i = 0; i < 6; i += 1) await tick();
    assert.equal(hasCliSignIn(env, "github", "cody"), true);

    // A second sign-in as another account rewrites the commit identity.
    writeFileSync(join(home, "gitconfig"), "[credential]\n\thelper = x\n[user]\n\tname = octocat\n\temail = old\n[gist]\n\tk = v\n");
    assert.equal(
      withoutGitUserSection(readFileSync(join(home, "gitconfig"), "utf8")),
      "[credential]\n\thelper = x\n[gist]\n\tk = v\n",
    );

    answers.length = 0;
    answers.push({ match: (args) => args[1] === "logout", output: "", code: 0 });
    answers.push({ match: (args) => args[1] === "status", output: "You are not logged into any GitHub hosts.", code: 1 });
    const out = await cliSignIn({ env, kind: "github", agentSlug: "cody", action: "signout" });
    assert.equal(out.signedIn, false);
    assert.equal(hasCliSignIn(env, "github", "cody"), false);
  } finally {
    gh.binary = original;
  }
});

test("start does not begin a sign-in over one that works", async () => {
  installClaude();
  signedInFile("claude-code");
  answers.push({
    match: (args) => args[1] === "status",
    output: '{"loggedIn": true, "email": "me@example.com"}',
    code: 0,
  });
  const view = await cliSignIn({ env, kind: "claude-code", agentSlug: "cody", action: "start" });
  assert.equal(view.signedIn, true);
  assert.equal(view.session, null);
  assert.equal(spawned.every((process) => process.args[1] !== "login"), true);
});

test("a Claude Code sign-in or sign-out here leaves no pasted token behind", async () => {
  installClaude();
  const token = join(agentClaudeHome(root, "cody"), "token");
  mkdirSync(agentClaudeHome(root, "cody"), { recursive: true });
  writeFileSync(token, "sk-ant-oat01-x\n");
  await cliSignIn({ env, kind: "claude-code", agentSlug: "cody", action: "start" });
  run(0).exit(0);
  for (let i = 0; i < 4; i += 1) await tick();
  assert.equal(existsSync(token), false);

  writeFileSync(token, "sk-ant-oat01-x\n");
  await cliSignIn({ env, kind: "claude-code", agentSlug: "cody", action: "signout" });
  assert.equal(existsSync(token), false);
});

test("a sign-out the tool did not carry out keeps everything, so it can be retried", async () => {
  installClaude();
  signedInFile("claude-code");
  const token = join(agentClaudeHome(root, "cody"), "token");
  writeFileSync(token, "sk-ant-oat01-x\n");
  answers.push({ match: (args) => args[1] === "logout", output: "boom", code: 1 });
  answers.push({ match: (args) => args[1] === "status", output: '{"loggedIn": true}', code: 0 });
  const view = await cliSignIn({ env, kind: "claude-code", agentSlug: "cody", action: "signout" });
  assert.equal(view.signedIn, true);
  assert.equal(existsSync(token), true);
});

test("reading what each tool says about its sign-in", () => {
  const { github } = CLI_SIGN_IN_DRIVERS;
  assert.deepEqual(github.readStatus("github.com\n  ✓ Logged in to github.com account octocat (/x/hosts.yml)\n"), {
    signedIn: true,
    account: { name: "octocat", plan: null },
  });
  assert.equal(github.readStatus("You are not logged into any GitHub hosts. To log in, run: gh auth login").signedIn, false);
  assert.equal(github.readStatus("").signedIn, null);
  assert.equal(CLI_SIGN_IN_DRIVERS["claude-code"].readStatus("not json").signedIn, null);
  assert.equal(CLI_SIGN_IN_DRIVERS["claude-code"].readStatus('{"loggedIn": false}').signedIn, false);
});

test("a sign-in belongs to one agent, and there is none without an agent", () => {
  assert.equal(hasCliSignIn(env, "claude-code", "cody"), false);
  assert.equal(hasCliSignIn(env, "claude-code", null), false);
  signedInFile("claude-code");
  assert.equal(hasCliSignIn(env, "claude-code", "cody"), true);
  assert.equal(hasCliSignIn(env, "claude-code", null), false);
  assert.equal(hasCliSignIn(env, "github", "cody"), false);
});

test("only Claude Code and GitHub are signed in here", async () => {
  assert.deepEqual(Object.keys(CLI_SIGN_IN_DRIVERS).sort(), ["claude-code", "github"]);
  await assert.rejects(
    cliSignIn({ env, kind: "claude-code", agentSlug: null, action: "status" }),
    (error: unknown) => error instanceof CliSignInError && error.status === 400,
  );
});

test("plainOutput drops terminal colours and bare carriage returns", () => {
  assert.equal(plainOutput("\u001b[32mok\u001b[0m\rnext\r\nline"), "ok\nnext\r\nline");
});

test("repository listing requires this agent’s own GitHub sign-in and pages through its gh", async () => {
  const driver = CLI_SIGN_IN_DRIVERS.github;
  const binary = driver.binary;
  driver.binary = () => "/usr/bin/gh";
  try {
    assert.deepEqual(await listGithubRepositories(env, "cody", 1), { connected: false, repositories: [] });
    assert.equal(spawned.length, 0);
    signedInFile("github");
    answers.push({ match: (args) => args.includes("user/repos?sort=pushed&per_page=100&page=2"), code: 0, output: '["Acme/widget"]' });
    assert.deepEqual(await listGithubRepositories(env, "cody", 2), { connected: true, repositories: ["Acme/widget"] });
    assert.equal(run(0).env.GH_CONFIG_DIR, agentGithubConfigHome(root, "cody"));
    await assert.rejects(listGithubRepositories(env, "cody", 0), /Invalid page/);
  } finally {
    driver.binary = binary;
  }
});

// The tool's folder is one the agent's own commands can write. A link planted
// there must never have this server write, read or remove what it points at.
function keychainFile(): string {
  const file = join(root, "config", "runtime-secrets.enc.json");
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, "KEYCHAIN");
  return file;
}

async function githubSignInCompletes(): Promise<void> {
  // The planted marker reads as a sign-in made here, so `gh` is asked first.
  answers.push({ match: (args) => args[1] === "status", output: "You are not logged in to any GitHub hosts.", code: 1 });
  await cliSignIn({ env, kind: "github", agentSlug: "cody", action: "start" });
  answers.push({ match: (args) => args[1] === "setup-git", output: "", code: 0 });
  answers.push({ match: (args) => args[0] === "api", output: "583231 octocat\n", code: 0 });
  const login = spawned.find((record) => record.args[1] === "login");
  assert.ok(login, "the sign-in was not started");
  login.exit(0);
  for (let i = 0; i < 6; i += 1) await tick();
}

test("a GitHub sign-in replaces links planted as its marker and git config, and writes through neither", async () => {
  const gh = CLI_SIGN_IN_DRIVERS.github;
  const original = gh.binary;
  gh.binary = () => "/usr/bin/gh";
  try {
    const keychain = keychainFile();
    const other = join(root, "agents", "ada-notes.txt");
    writeFileSync(other, "[user]\n\tname = ada\n[secret]\n\tvalue = not-codys\n");
    const home = agentGithubConfigHome(root, "cody");
    mkdirSync(home, { recursive: true });
    symlinkSync(keychain, join(home, ".signed-in-on-this-computer"));
    symlinkSync(other, join(home, "gitconfig"));

    await githubSignInCompletes();

    assert.equal(readFileSync(keychain, "utf8"), "KEYCHAIN");
    assert.equal(readFileSync(other, "utf8"), "[user]\n\tname = ada\n[secret]\n\tvalue = not-codys\n");
    assert.equal(lstatSync(join(home, ".signed-in-on-this-computer")).isSymbolicLink(), false);
    // The link's target was not read into the agent's git config either.
    assert.equal(
      readFileSync(join(home, "gitconfig"), "utf8"),
      "[user]\n\tname = octocat\n\temail = 583231+octocat@users.noreply.github.com\n",
    );
  } finally {
    gh.binary = original;
  }
});

test("no sign-in starts in a tool folder that is a link to another place", async () => {
  const gh = CLI_SIGN_IN_DRIVERS.github;
  const original = gh.binary;
  gh.binary = () => "/usr/bin/gh";
  try {
    keychainFile();
    mkdirSync(join(root, "agents", "cody", ".config"), { recursive: true });
    symlinkSync(join(root, "config"), agentGithubConfigHome(root, "cody"));
    await assert.rejects(
      cliSignIn({ env, kind: "github", agentSlug: "cody", action: "start" }),
      (error: unknown) => error instanceof CliSignInError && error.status === 409,
    );
    assert.equal(spawned.length, 0);
    assert.deepEqual(readdirNames(join(root, "config")), ["runtime-secrets.enc.json"]);
  } finally {
    gh.binary = original;
  }
});

test("a Claude Code sign-out removes no token through a linked folder", async () => {
  installClaude();
  // Ada's pasted token, which Cody's commands cannot reach by themselves.
  const adas = join(agentClaudeHome(root, "ada"), "token");
  mkdirSync(dirname(adas), { recursive: true });
  writeFileSync(adas, "sk-ant-oat01-adas\n");
  mkdirSync(join(root, "agents", "cody", ".config"), { recursive: true });
  symlinkSync(agentClaudeHome(root, "ada"), agentClaudeHome(root, "cody"));
  await cliSignIn({ env, kind: "claude-code", agentSlug: "cody", action: "signout" });
  assert.equal(readFileSync(adas, "utf8"), "sk-ant-oat01-adas\n");
});
