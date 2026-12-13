import assert from "node:assert/strict";
import test from "node:test";

import { addSpecialist } from "./add-from-client";

const office = { slug: "office", provision: { kind: "instant" } } as const;
const lark = { slug: "lark", provision: { kind: "cli", toolKey: "lark-cli" } } as const;

test("adding an instant specialist posts to its add route", async () => {
  await addSpecialist(async (url, init) => {
    assert.equal(url, "/api/agents/specialists/office/add");
    assert.equal(init?.method, "POST");
    return Response.json({ ok: true }, { status: 201 });
  }, office);
});

test("adding a CLI specialist installs its tool and waits for the result", async () => {
  const stages: string[] = [];
  await addSpecialist(async (url, init) => {
    assert.equal(url, "/api/integrations/runtime-tools/lark-cli/install");
    assert.equal(init?.method, "POST");
    assert.deepEqual(JSON.parse(String(init?.body)), { createAgent: true, upgradePlan: false, update: false });
    return new Response('data: {"type":"stage","stage":"install"}\n\ndata: {"type":"result","ok":true}\n\n');
  }, lark, (stage) => stages.push(stage));
  assert.deepEqual(stages, ["install"]);
});

test("a failed or interrupted install cannot mark a specialist as added", async () => {
  await assert.rejects(
    addSpecialist(async () => new Response('data: {"type":"result","ok":false,"error":"download failed"}\n\n'), lark),
    /download failed/,
  );
  await assert.rejects(
    addSpecialist(async () => new Response('data: {"type":"stage","stage":"done"}\n\n'), lark),
    /closed before reporting a result/,
  );
});

test("both add paths preserve server errors for retry", async () => {
  for (const template of [office, lark]) {
    await assert.rejects(
      addSpecialist(async () => Response.json({ error: "already in progress" }, { status: 409 }), template),
      /already in progress/,
    );
  }
});
