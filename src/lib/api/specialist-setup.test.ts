import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";
import { IVY_PLAN_STEPS } from "../specialists/ivy-setup";

test("Ivy reads only recognized steps from the viewer's setup thread without waking the computer", async () => {
  const require = createRequire(import.meta.url);
  let answer = Response.json({
    content: JSON.stringify([
      { content: "ブランドと公式サイト", status: "completed" },
      { content: "Some other task in this conversation", status: "completed" },
    ]),
  });
  const fetchFile = async (tenant: string, path: string, init: RequestInit & { passive?: boolean }) => {
    assert.equal(tenant, "acme");
    assert.equal(path, "/admin/agents/ai-visibility-123/workspace/file/read");
    assert.equal(init.passive, true);
    const folder = "users/person_example.com/workspace/chat-id";
    assert.deepEqual(JSON.parse(String(init.body)), { path: folder + "/.todos.json", confinedTo: folder });
    return { response: answer };
  };
  for (const [name, exports] of Object.entries({
    "server-only": {},
    "../runtime/client": { tenantRuntimeFetch: fetchFile },
  })) {
    const id = require.resolve(name);
    require.cache[id] = {
      id,
      filename: id,
      loaded: true,
      exports,
      children: [],
      paths: [],
    } as unknown as NodeModule;
  }
  const { readSetupChecklistProgress } = await import("./specialist-setup");
  const read = () =>
    readSetupChecklistProgress(
      { tenantId: "acme", userId: "id", userEmail: "person@example.com" },
      "ai-visibility-123",
      "chat-id",
      IVY_PLAN_STEPS,
    );
  assert.deepEqual(await read(), { brand: "completed" });
  answer = Response.json({ error: "file not found" });
  assert.equal(await read(), null);
  answer = new Response(null, { status: 503 });
  await assert.rejects(read);
});
