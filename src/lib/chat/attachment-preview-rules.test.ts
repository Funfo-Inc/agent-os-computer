import assert from "node:assert/strict";
import { test } from "node:test";

import {
  fileTokenLikePattern,
  followsItsAgent,
  isPageMedia,
  postedByItsOwner,
  previewReason,
  type PreviewFile,
  type PreviewProbes,
} from "./attachment-preview-rules";

const OWNER = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const AGENT = "33333333-3333-4333-8333-333333333333";
const FILE_ID = "8f1c2d3e-aaaa-4bbb-8ccc-1234567890ab";

function file(over: Partial<PreviewFile> = {}): PreviewFile {
  return {
    id: FILE_ID,
    ownerUserId: OWNER,
    ownerAgentId: null,
    origin: "user_upload",
    mimeType: "application/pdf",
    onboarding: false,
    ...over,
  };
}

/** Probes that all say no unless named, and record which were asked. */
function probes(yes: Array<keyof PreviewProbes> = []): { probes: PreviewProbes; asked: string[] } {
  const asked: string[] = [];
  const probe = (name: keyof PreviewProbes) => async () => {
    asked.push(name);
    return yes.includes(name);
  };
  return {
    asked,
    probes: {
      canUseItsAgent: probe("canUseItsAgent"),
      inConversationCallerCanOpen: probe("inConversationCallerCanOpen"),
      driveShared: probe("driveShared"),
      inProjectWithOwnerOrAgent: probe("inProjectWithOwnerOrAgent"),
      postedWhereCallerCanSee: probe("postedWhereCallerCanSee"),
    },
  };
}

test("the owner opens their own file without a single lookup", async () => {
  const { probes: p, asked } = probes();
  assert.equal(await previewReason(file(), OWNER, p), "owner");
  assert.deepEqual(asked, []);
});

test("a member with no reason to see a file is refused, whatever its kind", async () => {
  for (const mimeType of ["application/pdf", "image/png", "video/mp4", null]) {
    assert.equal(await previewReason(file({ mimeType }), OTHER, probes().probes), null);
  }
});

test("each reason opens the file by itself", async () => {
  assert.equal(await previewReason(file(), OTHER, probes(["inConversationCallerCanOpen"]).probes), "conversation");
  assert.equal(await previewReason(file(), OTHER, probes(["driveShared"]).probes), "drive");
  assert.equal(await previewReason(file(), OTHER, probes(["postedWhereCallerCanSee"]).probes), "post");
  assert.equal(
    await previewReason(file({ ownerAgentId: AGENT, origin: "channel_inbound" }), OTHER, probes(["canUseItsAgent"]).probes),
    "agent",
  );
  assert.equal(
    await previewReason(file({ mimeType: "image/png" }), OTHER, probes(["inProjectWithOwnerOrAgent"]).probes),
    "project",
  );
});

test("a shared Project opens pictures and videos only, never a document", async () => {
  for (const mimeType of ["image/jpeg", "IMAGE/PNG", "video/mp4"]) {
    assert.equal(await previewReason(file({ mimeType }), OTHER, probes(["inProjectWithOwnerOrAgent"]).probes), "project");
  }
  for (const mimeType of ["application/pdf", "text/csv", "audio/mpeg", "application/zip", null]) {
    const { probes: p, asked } = probes(["inProjectWithOwnerOrAgent"]);
    assert.equal(await previewReason(file({ mimeType }), OTHER, p), null);
    assert.ok(!asked.includes("inProjectWithOwnerOrAgent"), "a document never asks about Projects");
  }
});

test("a file with no agent on it never asks about an agent", async () => {
  const { probes: p, asked } = probes(["canUseItsAgent"]);
  assert.equal(await previewReason(file(), OTHER, p), null);
  assert.ok(!asked.includes("canUseItsAgent"));
});

test("a personal onboarding file is its owner's alone", async () => {
  const all: Array<keyof PreviewProbes> = [
    "canUseItsAgent",
    "inConversationCallerCanOpen",
    "driveShared",
    "inProjectWithOwnerOrAgent",
    "postedWhereCallerCanSee",
  ];
  const { probes: p, asked } = probes(all);
  const onboarding = file({ onboarding: true, mimeType: "image/png", ownerAgentId: AGENT });
  assert.equal(await previewReason(onboarding, OTHER, p), null);
  assert.deepEqual(asked, []);
  assert.equal(await previewReason(onboarding, OWNER, p), "owner");
});

test("a file with neither an owner nor an agent can be opened where it is shown, but not by a shared Project", async () => {
  const ownerless = file({ ownerUserId: null, mimeType: "image/png" });
  const { probes: p, asked } = probes(["inProjectWithOwnerOrAgent"]);
  assert.equal(await previewReason(ownerless, OTHER, p), null);
  assert.ok(!asked.includes("inProjectWithOwnerOrAgent"));
  assert.equal(await previewReason(ownerless, OTHER, probes(["inConversationCallerCanOpen"]).probes), "conversation");
});

test("a picture an agent made can be opened through a Project that agent is on", async () => {
  const made = file({ ownerUserId: null, ownerAgentId: AGENT, origin: "agent_generated", mimeType: "image/png" });
  assert.equal(await previewReason(made, OTHER, probes(["inProjectWithOwnerOrAgent"]).probes), "project");
});

test("media from a chat channel follows its agent; a file the agent made follows it only when it is the agent owner's", () => {
  assert.equal(followsItsAgent(file(), OWNER), false, "no agent on the file");
  const inbound = file({ ownerAgentId: AGENT, origin: "channel_inbound" });
  assert.equal(followsItsAgent(inbound, OWNER), true);
  assert.equal(followsItsAgent(inbound, null), true, "an agent without an owner still has channel conversations");
  const made = file({ ownerAgentId: AGENT, origin: "agent_generated" });
  assert.equal(followsItsAgent(made, OWNER), true);
  assert.equal(followsItsAgent(made, OTHER), false, "made in another member's conversation with a shared agent");
  assert.equal(followsItsAgent(made, null), false);
});

test("a post counts only when the file's owner, or the agent that made it, wrote it", () => {
  assert.equal(postedByItsOwner({ authorId: OWNER, agentId: null }, file()), true);
  assert.equal(postedByItsOwner({ authorId: OTHER, agentId: null }, file()), false, "someone else typed the id");
  assert.equal(postedByItsOwner({ authorId: null, agentId: AGENT }, file({ ownerAgentId: AGENT })), true);
  assert.equal(postedByItsOwner({ authorId: null, agentId: AGENT }, file()), false, "an agent posting a person's file");
  assert.equal(postedByItsOwner({ authorId: null, agentId: null }, file({ ownerUserId: null })), false);
});

test("only a plain id reaches the search pattern", () => {
  assert.equal(fileTokenLikePattern(FILE_ID), `%<file:${FILE_ID}%`);
  assert.equal(fileTokenLikePattern(FILE_ID.toUpperCase()), `%<file:${FILE_ID}%`);
  assert.equal(fileTokenLikePattern("%"), null);
  assert.equal(fileTokenLikePattern(`${FILE_ID}%`), null);
  assert.equal(fileTokenLikePattern("not-an-id"), null);
});

test("pictures and videos are page media; everything else is not", () => {
  assert.equal(isPageMedia("image/webp"), true);
  assert.equal(isPageMedia("video/quicktime"), true);
  assert.equal(isPageMedia("application/pdf"), false);
  assert.equal(isPageMedia("text/html"), false);
  assert.equal(isPageMedia(null), false);
});

test("lookups run cheapest first and stop at the first yes", async () => {
  const { probes: p, asked } = probes(["driveShared"]);
  await previewReason(file({ ownerAgentId: AGENT, mimeType: "image/png" }), OTHER, p);
  assert.deepEqual(asked, ["canUseItsAgent", "inConversationCallerCanOpen", "driveShared"]);
});
