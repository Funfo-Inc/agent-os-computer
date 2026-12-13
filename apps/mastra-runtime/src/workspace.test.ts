import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { resolveWorkspaceIdentity } from "./workspace.js";

// Request contexts are read via `.get(key)`; a Map matches that shape for
// both the control-plane chat path (user_email/user_id/session_id) and the
// channel path (core's single `channel` entry).
const ctx = (entries: Record<string, unknown>) =>
  new Map(Object.entries(entries));

describe("resolveWorkspaceIdentity", () => {
  it("prefers the signed-in user's email, with the session as thread", () => {
    assert.deepEqual(
      resolveWorkspaceIdentity(
        ctx({ user_email: "wei@example.com", user_id: "u-1", session_id: "s-1" }),
      ),
      { workspaceUser: "wei_example.com", threadId: "s-1" },
    );
  });

  it("falls back to user_id when no email is present", () => {
    assert.deepEqual(resolveWorkspaceIdentity(ctx({ user_id: "u-1" })), {
      workspaceUser: "u-1",
      threadId: "",
    });
  });

  it("derives a per-sender segment for channel DMs (no thread subdir)", () => {
    assert.deepEqual(
      resolveWorkspaceIdentity(
        ctx({
          channel: {
            platform: "lark",
            userId: "ou_abc123",
            channelId: "ou_abc123",
            isDM: true,
          },
        }),
      ),
      { workspaceUser: "lark-ou_abc123", threadId: "" },
    );
  });

  it("scopes channel group chats per chat via channelId", () => {
    assert.deepEqual(
      resolveWorkspaceIdentity(
        ctx({
          channel: {
            platform: "lark",
            userId: "ou_abc123",
            channelId: "oc_group9",
            isDM: false,
          },
        }),
      ),
      { workspaceUser: "lark-ou_abc123", threadId: "oc_group9" },
    );
  });

  it("web identity wins over a channel entry", () => {
    assert.deepEqual(
      resolveWorkspaceIdentity(
        ctx({
          user_id: "u-1",
          channel: { platform: "lark", userId: "ou_abc123", isDM: true },
        }),
      ),
      { workspaceUser: "u-1", threadId: "" },
    );
  });

  it("returns null for an empty or identity-less context", () => {
    assert.equal(resolveWorkspaceIdentity(undefined), null);
    assert.equal(resolveWorkspaceIdentity(ctx({})), null);
    // A channel entry without a sender id (or platform) is unusable.
    assert.equal(
      resolveWorkspaceIdentity(ctx({ channel: { platform: "lark" } })),
      null,
    );
    assert.equal(
      resolveWorkspaceIdentity(ctx({ channel: { userId: "ou_abc123" } })),
      null,
    );
  });

  it("sanitizes platform sender ids into safe path segments", () => {
    assert.deepEqual(
      resolveWorkspaceIdentity(
        ctx({
          channel: { platform: "lark", userId: "ou/../evil seg", isDM: true },
        }),
      ),
      { workspaceUser: "lark-ou_.._evil_seg", threadId: "" },
    );
  });
});
