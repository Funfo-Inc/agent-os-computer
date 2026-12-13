// A command's working folder, looked at before the command starts
// (command-start-folder.ts): what the check says, and that every way a
// command starts uses it without making anything.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { after, test } from "node:test";

import { StartFolderError, sandboxStartFolder, startFolderProblem } from "./command-start-folder.js";
import { NO_BACKGROUND_MESSAGE, createLimitedSandbox } from "./sandbox-exec-limit.js";
import { makeUidExecuteCommand } from "./uid-isolation.js";

const work = mkdtempSync(join(tmpdir(), "start-folder-"));
after(() => rmSync(work, { recursive: true, force: true }));
mkdirSync(join(work, "site"));
writeFileSync(join(work, "notes.txt"), "x");
symlinkSync(join(work, "site"), join(work, "site-link"));

const MISSING = /^The command did not start: its working folder .* does not exist\. Nothing ran\. A command cannot make the folder it starts in\./;
const A_FILE = /is a file, not a folder\. Nothing ran\./;

test("the folder is worked out as the sandbox's own start works it out", () => {
  assert.equal(sandboxStartFolder(undefined, work), work, "no cwd: the working directory");
  assert.equal(sandboxStartFolder("", work), work);
  assert.equal(sandboxStartFolder("/elsewhere/x", work), "/elsewhere/x", "absolute: as given");
  assert.equal(sandboxStartFolder("site/a", work), join(work, "site/a"), "relative: under the working directory");
  assert.equal(sandboxStartFolder("../up", work), join(work, "..", "up"), "relative may climb out, as the start lets it");
  // A relative path the server already resolves into the working directory
  // is used as it resolves, not taken under it a second time.
  const fromHere = relative(process.cwd(), join(work, "site"));
  assert.equal(sandboxStartFolder(fromHere, work), join(work, "site"));
});

test("a folder, or a link to one, is fine; so is the sandbox's own folder, even before it exists", () => {
  assert.equal(startFolderProblem(join(work, "site"), work), null);
  assert.equal(startFolderProblem(join(work, "site-link"), work), null);
  assert.equal(startFolderProblem(join(work, "not-yet"), join(work, "not-yet")), null);
  assert.equal(startFolderProblem(`${join(work, "not-yet")}/`, join(work, "not-yet")), null);
});

test("a missing folder, a file, and a path through a file are each refused with the reason", () => {
  const missing = startFolderProblem(join(work, "site-copy"), work);
  assert.match(missing ?? "", MISSING);
  assert.ok(missing?.includes(join(work, "site-copy")), "names the folder");
  assert.match(missing ?? "", /`mkdir -p site && cd site && …`/, "and what to do instead");
  assert.doesNotMatch(missing ?? "", /bwrap|setpriv|mastra/i, "no names of the machinery");
  assert.match(startFolderProblem(join(work, "notes.txt"), work) ?? "", A_FILE);
  assert.match(startFolderProblem(join(work, "notes.txt", "sub"), work) ?? "", MISSING);
});

test("a foreground command with a missing folder is refused before anything runs, and the folder is not made", async () => {
  let hookRan = false;
  const sandbox = createLimitedSandbox({ workingDirectory: work }, undefined, {
    beforeCommand: () => {
      hookRan = true;
    },
  });
  await assert.rejects(
    () => sandbox.executeCommand!("mkdir -p site-copy && echo made", [], { cwd: "site-copy" }),
    (error: unknown) => error instanceof StartFolderError && MISSING.test(error.message),
  );
  assert.equal(existsSync(join(work, "site-copy")), false, "nothing made it");
  assert.equal(hookRan, false, "refused before the command's preparation");
  await assert.rejects(
    () => sandbox.executeCommand!("echo hi", [], { cwd: join(work, "notes.txt") }),
    (error: unknown) => error instanceof StartFolderError && A_FILE.test(error.message),
  );
});

test("a foreground command in a folder that is there runs as before, relative or absolute", async () => {
  const sandbox = createLimitedSandbox({ workingDirectory: work });
  for (const cwd of ["site", join(work, "site"), "site-link"]) {
    const result = await sandbox.executeCommand!("pwd", [], { cwd });
    assert.equal(result.exitCode, 0, cwd);
    assert.equal(realpathSync(result.stdout.trim()), realpathSync(join(work, "site")), cwd);
  }
});

test("the sandbox's own folder is made as it starts, as before", async () => {
  const own = join(work, "fresh-agent");
  const sandbox = createLimitedSandbox({ workingDirectory: own });
  const result = await sandbox.executeCommand!("pwd", []);
  assert.equal(result.exitCode, 0);
  assert.equal(realpathSync(result.stdout.trim()), realpathSync(own));
});

test("a background command with a missing folder is refused the same way", async () => {
  const sandbox = createLimitedSandbox({ workingDirectory: work });
  await assert.rejects(
    () => sandbox.processes!.spawn("echo hi", { cwd: "site-copy" }),
    (error: unknown) => error instanceof StartFolderError && MISSING.test(error.message),
  );
  // And one in a folder that is there still starts.
  const handle = await sandbox.processes!.spawn("pwd", { cwd: "site" });
  const result = await handle.wait();
  assert.equal(result.exitCode, 0);
});

test("where background commands are refused, that refusal still comes first", async () => {
  const sandbox = createLimitedSandbox({ workingDirectory: work }, undefined, { noBackground: true });
  await assert.rejects(() => sandbox.processes!.spawn("echo hi", { cwd: "site-copy" }), new RegExp(NO_BACKGROUND_MESSAGE.slice(0, 30)));
});

test("under uid isolation the command does not start, and says why as a failed launch does", async () => {
  // Reaches the check without root: the uid table and the agent folder are
  // made in a temporary root, and the change of owner fails quietly.
  const root = mkdtempSync(join(tmpdir(), "start-folder-uid-"));
  try {
    const agentRoot = join(root, "agents", "ada");
    const run = makeUidExecuteCommand({ root, slug: "ada", agentRoot, baseEnv: {} });
    const missing = await run("mkdir -p site-copy && echo made", [], { cwd: "site-copy" });
    assert.equal(missing.success, false);
    assert.equal(missing.exitCode, 126);
    assert.match(missing.stderr, MISSING);
    assert.ok(missing.stderr.includes(join(agentRoot, "site-copy")), "the folder as the uid start resolves it");
    assert.equal(existsSync(join(agentRoot, "site-copy")), false, "nothing made it");
    writeFileSync(join(agentRoot, "notes.txt"), "x");
    const file = await run("echo hi", [], { cwd: "notes.txt" });
    assert.equal(file.exitCode, 126);
    assert.match(file.stderr, A_FILE);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
