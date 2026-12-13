import assert from "node:assert/strict";
import test from "node:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { WorkspaceFetchProvider } from "@/lib/api/workspace-fetch-context";
import { chatKeys } from "@/lib/query/keys";
import { useAgentCandidates } from "./project-hooks";

test("the project member picker offers only agents the caller can run", () => {
  const client = new QueryClient();
  const workspaceSlug = "team";
  client.setQueryData(chatKeys.runtimeAgents(workspaceSlug), { agents: [
    { slug: "mine", is_owner: true, run_visibility: "private", can_run: true },
    { slug: "shared-with-me", is_owner: false, run_visibility: "private", can_run: true },
    { slug: "shared-with-everyone", run_visibility: "public", can_run: true },
    { slug: "someone-elses", run_visibility: "private", can_run: false },
    { slug: "admins-only", run_visibility: "admins", can_run: false },
    { slug: "missing-verdict" },
  ] });

  function Candidates() {
    return useAgentCandidates(true).agents.map((agent) => agent.slug).join(", ");
  }
  const view = createElement(WorkspaceFetchProvider, {
    value: { workspaceSlug }, children: createElement(Candidates),
  });
  assert.equal(renderToStaticMarkup(createElement(QueryClientProvider, { client }, view)),
    "mine, shared-with-me, shared-with-everyone");
});
