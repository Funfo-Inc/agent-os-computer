import assert from "node:assert/strict";
import { test } from "node:test";

import { SUPPORTED_LOCALES } from "@/lib/i18n/locales";

import { agentManagerCopy } from "./default-agents";
import {
  PERSONAL_EDITION_MANAGER_EDITS,
  personalEditionManagerInstructions,
} from "./personal-edition-manager";

for (const locale of SUPPORTED_LOCALES) {
  const cloud = agentManagerCopy(locale).instructions;
  const edits = PERSONAL_EDITION_MANAGER_EDITS[locale];

  test(`${locale}: every edited sentence is in the cloud prompt exactly once`, () => {
    for (const [sentence] of edits.sentences) {
      assert.equal(cloud.split(sentence).length - 1, 1, sentence);
    }
  });

  test(`${locale}: the group rules for a team are the cloud prompt's last section`, () => {
    assert.equal(cloud.split(edits.feedHeading).length - 1, 1);
    const after = cloud.slice(cloud.indexOf(edits.feedHeading) + edits.feedHeading.length);
    assert.equal(after.includes("\n## "), false);
  });

  test(`${locale}: the local prompt keeps the rest and loses the team's rules`, () => {
    const local = personalEditionManagerInstructions(cloud, locale);
    for (const [sentence, replacement] of edits.sentences) {
      assert.equal(local.includes(sentence), false, sentence);
      if (replacement) assert.equal(local.includes(replacement), true, replacement);
    }
    assert.equal(local.endsWith(edits.groups), true);
    // The work it is there for is untouched.
    for (const id of ["`agent_create`", "`agent_update`", "`agent_assessment`", "`personal-setup`", "`group_read`"]) {
      assert.equal(local.includes(id), true, id);
    }
    // Nothing about other people is left.
    for (const id of ["`member_list`", "`agent_share`"]) assert.equal(local.includes(id), false, id);
  });
}
