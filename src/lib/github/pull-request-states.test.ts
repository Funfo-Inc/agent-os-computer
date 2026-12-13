import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { before, beforeEach, test } from "node:test";

import type { PullAnswer, PullRef } from "@/lib/local/github-pulls";

// How often GitHub is asked about a chat's pull requests: the chat list looks
// at a row many times, and only an open pull request changes.

const require = createRequire(import.meta.url);
function stub(path: string, exports: unknown) {
  const id = require.resolve(path);
  require.cache[id] = { id, filename: id, loaded: true, exports, children: [], paths: [] } as unknown as NodeModule;
}
stub("server-only", {});
stub("../serverless/github-oauth", { mintGithubAccessToken: async () => ({ ok: false, status: 404, error: "none" }) });
stub("../local/github-pulls", { macPullRequestStates: async () => [] });

let states: typeof import("./pull-request-states");
before(async () => {
  delete process.env.RUNTIME_VM_PROVIDER;
  delete process.env.NEXT_PUBLIC_AGENT_OS_EDITION;
  states = await import("./pull-request-states");
});
beforeEach(() => states.clearPullRequestStateCache());

const scope = { tenantId: "t1", agentId: "a1", userId: "u1" };
const pull = { repository: "Acme-Inc/acme-agent-os", number: 1401 };

function github(answers: Record<number, PullAnswer["state"]>) {
  const asked: number[][] = [];
  const lookup = async (pulls: PullRef[]) => {
    asked.push(pulls.map((p) => p.number));
    return pulls.flatMap((p) => answers[p.number] ? [{ ...p, state: answers[p.number]! }] : []);
  };
  return { asked, lookup };
}

test("an open pull request is asked again after half a minute", async () => {
  const gh = github({ 1401: "open" });
  assert.deepEqual(await states.pullRequestStates(scope, [pull], gh.lookup, 0), [{ ...pull, state: "open" }]);
  assert.deepEqual(await states.pullRequestStates(scope, [pull], gh.lookup, 29_000), [{ ...pull, state: "open" }]);
  assert.equal(gh.asked.length, 1);
  await states.pullRequestStates(scope, [pull], gh.lookup, 31_000);
  assert.equal(gh.asked.length, 2);
});

test("a merged one is kept for an hour, and only the new pull request is asked about", async () => {
  const gh = github({ 1401: "merged", 1402: "open" });
  await states.pullRequestStates(scope, [pull], gh.lookup, 0);
  const both = await states.pullRequestStates(scope, [pull, { ...pull, number: 1402 }], gh.lookup, 10 * 60_000);
  assert.deepEqual(both.map((p) => p.state), ["merged", "open"]);
  assert.deepEqual(gh.asked, [[1401], [1402]]);
});

test("one GitHub could not answer is not asked again for a minute, and shows no state", async () => {
  const gh = github({});
  assert.deepEqual(await states.pullRequestStates(scope, [pull], gh.lookup, 0), []);
  assert.deepEqual(await states.pullRequestStates(scope, [pull], gh.lookup, 59_000), []);
  assert.equal(gh.asked.length, 1);
  const failing = async () => { throw new Error("network"); };
  assert.deepEqual(await states.pullRequestStates(scope, [{ ...pull, number: 7 }], failing, 0), []);
});

test("what one person's sign-in read is not handed to another", async () => {
  const gh = github({ 1401: "merged" });
  await states.pullRequestStates(scope, [pull], gh.lookup, 0);
  await states.pullRequestStates({ ...scope, userId: "u2" }, [pull], gh.lookup, 0);
  await states.pullRequestStates({ ...scope, agentId: "a2" }, [pull], gh.lookup, 0);
  assert.equal(gh.asked.length, 3);
});

test("the repository's case does not make it another pull request", async () => {
  const gh = github({ 1401: "merged" });
  await states.pullRequestStates(scope, [pull], gh.lookup, 0);
  const again = await states.pullRequestStates(scope, [{ repository: "acme-inc/ACME-agent-os", number: 1401 }], gh.lookup, 0);
  assert.deepEqual(again, [{ repository: "acme-inc/ACME-agent-os", number: 1401, state: "merged" }]);
  assert.equal(gh.asked.length, 1);
});
