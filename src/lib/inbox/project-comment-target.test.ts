import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { projectCommentHref } from "./project-comment-target";

describe("projectCommentHref", () => {
  const project = "6b7a5cf5-6375-4dcb-99ad-4ff18d622ddc";

  it("opens the artifact with its discussion panel", () => {
    assert.equal(
      projectCommentHref("acme-hq", project, { anchorKind: "page", anchorRef: "guides/intro.md" }),
      `/acme-hq/projects/${project}/pages/guides/intro.md?discussion=1`,
    );
    assert.equal(
      projectCommentHref("acme-hq", project, { anchorKind: "table", anchorRef: "leads" }),
      `/acme-hq/projects/${project}/tables/~leads?discussion=1`,
    );
  });

  it("opens the Overview's dock for the project channel, never a topics view", () => {
    assert.equal(
      projectCommentHref("acme-hq", project, { anchorKind: "topic", anchorRef: "topic-1" }),
      `/acme-hq/projects/${project}/overview?discussion=1`,
    );
    // Pre-topics rows carry no anchor at all; they are the project channel too.
    assert.equal(
      projectCommentHref("acme-hq", project, { anchorKind: null, anchorRef: null }),
      `/acme-hq/projects/${project}/overview?discussion=1`,
    );
  });
});
