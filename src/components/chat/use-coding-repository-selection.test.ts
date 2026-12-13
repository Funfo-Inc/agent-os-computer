import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { act, createElement, useLayoutEffect } from "react";
import { createRoot } from "react-dom/client";

import { appendCodingRepository, messageCodingRepository } from "@/lib/chat/coding-repository";
import { useCodingRepositorySelection } from "./use-coding-repository-selection";

test("new chats remember explicit picks per person, workspace and agent while existing threads keep their own pick", async (t) => {
  const dom = new JSDOM("<div></div>", { url: "https://app.test" });
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const root = createRoot(dom.window.document.querySelector("div")!);
  t.after(async () => {
    await act(() => root.unmount());
    for (const key of ["window", "document", "IS_REACT_ACT_ENVIRONMENT"]) Reflect.deleteProperty(globalThis, key);
    dom.window.close();
  });

  const defaults = { workspaceSlug: "home", viewerId: "alice", agentSlug: "ada", draftStorageKey: "hub" };
  type Options = Parameters<typeof useCodingRepositorySelection>[0];
  let current!: ReturnType<typeof useCodingRepositorySelection>;
  function Composer(props: Options) {
    const selection = useCodingRepositorySelection(props);
    useLayoutEffect(() => { current = selection; }, [selection]);
    return null;
  }
  async function open(overrides: Partial<Options> = {}) {
    const props = { ...defaults, ...overrides };
    await act(() => root.render(createElement(Composer, { ...props, key: props.draftStorageKey })));
    return current.repository;
  }
  const choose = (repo: string | null) => act(() => current.selectRepository(repo));

  assert.equal(await open(), null);
  await choose("Acme/docs");
  for (const other of [{ agentSlug: "cody" }, { agentSlug: "ada-clone" }, { workspaceSlug: "other" }, { viewerId: "bob" }]) {
    assert.equal(await open(other), null);
  }
  assert.equal(await open({ draftStorageKey: "new-thread" }), "Acme/docs");
  assert.equal(messageCodingRepository(appendCodingRepository("read it", current.repository, false)), "Acme/docs");
  assert.equal(await open({ draftStorageKey: "old-thread", threadRepository: null }), null);
  assert.equal(await open({ draftStorageKey: "old-thread", threadRepository: "Acme/old" }), "Acme/old");
  await act(() => current.restoreRepository("Acme/queued"));
  assert.equal(await open(), "Acme/docs");
  await open({ draftStorageKey: "old-thread", threadRepository: "Acme/old" });
  await choose("Acme/api");
  assert.equal(await open(), "Acme/api");
  await choose(null);
  assert.equal(await open({ draftStorageKey: "another-new-thread" }), null);
  assert.equal(await open({ draftStorageKey: "old-thread", threadRepository: "Acme/old" }), "Acme/old");
});
