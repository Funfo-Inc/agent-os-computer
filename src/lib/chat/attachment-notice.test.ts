import assert from "node:assert/strict";
import { test } from "node:test";

import {
  ATTACHMENT_NOTICE_TAG,
  TEMPLATE_BLOCK_TAGS,
  collapseTemplateBlocks,
  isHiddenOnlyContent,
  isHiddenTemplateTag,
} from "@/components/chat/slash-command-templates";
import { unopenedAttachmentNotice } from "./attachment-notice";

test("nothing to say when every attached file opened, or none was attached", () => {
  assert.equal(unopenedAttachmentNotice(2, 2), null);
  assert.equal(unopenedAttachmentNotice(0, 0), null);
});

test("the agent is told how many of the attached files never reached it", () => {
  assert.match(unopenedAttachmentNotice(1, 0)!, /The file attached to this message could not be opened/);
  assert.match(unopenedAttachmentNotice(1, 0)!, /attach it again/);
  assert.match(unopenedAttachmentNotice(2, 0)!, /None of the 2 files attached to this message could be opened/);
  assert.match(unopenedAttachmentNotice(2, 0)!, /attach them again/);
  assert.match(unopenedAttachmentNotice(3, 2)!, /1 of the 3 files attached to this message could not be opened/);
  assert.match(unopenedAttachmentNotice(3, 2)!, /Tell the person which file is missing/);
});

test("the notice is plumbing: the bubble, the title and search never show it", () => {
  const notice = unopenedAttachmentNotice(2, 0)!;
  assert.ok(notice.startsWith(`<${ATTACHMENT_NOTICE_TAG}>`));
  assert.ok(isHiddenTemplateTag(ATTACHMENT_NOTICE_TAG));
  const message = `この会議の議事録を作成してください。 📎 a.webm 📎 b.webm\n\n${notice}`;
  assert.equal(
    collapseTemplateBlocks(message, TEMPLATE_BLOCK_TAGS),
    "この会議の議事録を作成してください。 📎 a.webm 📎 b.webm",
  );
  assert.equal(isHiddenOnlyContent(notice), true);
});
