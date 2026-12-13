import assert from "node:assert/strict";
import test from "node:test";

import { INTRO_PAGE_PATH, introPageSeed } from "@/lib/projects/intro-page";
import { scaffoldProjectIntro, type IntroScaffoldFetch } from "@/lib/projects/intro-scaffold";

type Call = { tenantId: string; path: string; init: { method: string; body: string; passive: boolean } };

function fetchReturning(
  response: () => Response | Promise<Response>,
): { fetchImpl: IntroScaffoldFetch; calls: Call[] } {
  const calls: Call[] = [];
  const fetchImpl: IntroScaffoldFetch = async (tenantId, path, init) => {
    calls.push({ tenantId, path, init });
    return { response: await response() };
  };
  return { fetchImpl, calls };
}

const input = {
  tenantId: "tenant-1",
  projectId: "proj-1",
  name: "Q3 Launch",
  description: "Everything for the September launch.",
  actor: "project-manager",
  actorKind: "agent" as const,
};

test("introPageSeed mirrors the Overview button: name as title, description as body", () => {
  assert.deepEqual(introPageSeed({ name: "Q3 Launch", description: "Launch work." }), {
    title: "Q3 Launch",
    body: "Launch work.",
  });
  assert.deepEqual(introPageSeed({ name: null, description: undefined }), { title: "", body: "" });
});

test("writes pages/intro.md create-only through the runtime page PUT, credited to the agent", async () => {
  const { fetchImpl, calls } = fetchReturning(() => Response.json({ path: INTRO_PAGE_PATH }));
  const result = await scaffoldProjectIntro(input, fetchImpl);

  assert.deepEqual(result, { status: "created", path: INTRO_PAGE_PATH });
  assert.equal(calls.length, 1);
  const call = calls[0]!;
  assert.equal(call.tenantId, "tenant-1");
  assert.equal(call.path, `/v1/projects/proj-1/pages/${INTRO_PAGE_PATH}`);
  assert.equal(call.init.method, "PUT");
  // An active write: a passive fetch would answer "asleep" instead of writing.
  assert.equal(call.init.passive, false);
  assert.deepEqual(JSON.parse(call.init.body), {
    frontmatter: { type: "Page", title: "Q3 Launch" },
    body: "Everything for the September launch.",
    expected_hash: null,
    actor: "project-manager",
    actor_kind: "agent",
  });
});

test("a Project without a description still gets an intro, with an empty body", async () => {
  const { fetchImpl, calls } = fetchReturning(() => Response.json({}));
  await scaffoldProjectIntro({ ...input, description: null }, fetchImpl);
  assert.equal(JSON.parse(calls[0]!.init.body).body, "");
});

test("losing the create race (409) reports the intro as existing, not as a failure", async () => {
  const { fetchImpl } = fetchReturning(() =>
    Response.json({ error: "file was modified since it was read", current_hash: "abc" }, { status: 409 }),
  );
  assert.deepEqual(await scaffoldProjectIntro(input, fetchImpl), {
    status: "exists",
    path: INTRO_PAGE_PATH,
  });
});

test("a runtime error is reported, never thrown — Project creation must not fail on it", async () => {
  const { fetchImpl } = fetchReturning(() => new Response("bundle locked", { status: 500 }));
  const result = await scaffoldProjectIntro(input, fetchImpl);
  assert.equal(result.status, "failed");
  assert.match((result as { reason: string }).reason, /^500 bundle locked$/);

  const throwing: IntroScaffoldFetch = async () => {
    throw new Error("runtime unreachable");
  };
  assert.deepEqual(await scaffoldProjectIntro(input, throwing), {
    status: "failed",
    path: INTRO_PAGE_PATH,
    reason: "runtime unreachable",
  });
});

test("the agent's own intro becomes the page body; the title stays the Project name", async () => {
  const { fetchImpl, calls } = fetchReturning(() => Response.json({ path: INTRO_PAGE_PATH }));
  const result = await scaffoldProjectIntro(
    { ...input, intro: "  ## Why\n\nEverything for the September launch, in one place.\n" },
    fetchImpl,
  );
  assert.deepEqual(result, { status: "created", path: INTRO_PAGE_PATH });
  const body = JSON.parse(calls[0]!.init.body);
  assert.equal(body.frontmatter.title, "Q3 Launch");
  assert.equal(body.body, "## Why\n\nEverything for the September launch, in one place.");
});

test("a blank or absent intro falls back to the name-and-description seed", async () => {
  for (const intro of ["   ", "", null, undefined]) {
    const { fetchImpl, calls } = fetchReturning(() => Response.json({}));
    await scaffoldProjectIntro({ ...input, intro }, fetchImpl);
    assert.equal(JSON.parse(calls[0]!.init.body).body, "Everything for the September launch.");
  }
});
