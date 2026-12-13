import assert from "node:assert/strict";
import { test } from "node:test";

import { toolDisplayName } from "./tool-display-name";

test("framework-prefixed agent computer tools read as plain verbs", () => {
  assert.equal(toolDisplayName("mastra_workspace_edit_file"), "Edit File");
  assert.equal(toolDisplayName("mastra_workspace_execute_command"), "Execute Command");
  assert.equal(toolDisplayName("workspace_read_file"), "Read File");
});

test("ordinary tool ids become words; acronyms stay upper-case", () => {
  assert.equal(toolDisplayName("table_row_update"), "Table Row Update");
  assert.equal(toolDisplayName("pdf_read"), "PDF Read");
  assert.equal(toolDisplayName(""), "Tool call");
  assert.equal(toolDisplayName("mastra_workspace_"), "Tool call");
});

test("no label ever carries the framework name (it must not reach a person)", () => {
  for (const id of ["mastra_workspace_write_file", "mastra_messages", "mastra_workspace_delete"]) {
    assert.doesNotMatch(toolDisplayName(id).toLowerCase(), /mastra/, id);
  }
});

test("a memory write reads as the Memory it updates, translated", () => {
  assert.equal(toolDisplayName("updateWorkingMemory"), "Update memory");
  const ja: Record<string, string> = { "Update memory": "メモリを更新" };
  assert.equal(toolDisplayName("updateWorkingMemory", (key) => ja[key] ?? key), "メモリを更新");
});

test("opening a folder on the Mac reads as what it does, not the id word by word", () => {
  assert.equal(toolDisplayName("mac_folder_open"), "Open the folder on the Mac");
  const ja: Record<string, string> = { "Open the folder on the Mac": "Mac のフォルダーを開く" };
  assert.equal(toolDisplayName("mac_folder_open", (key) => ja[key] ?? key), "Mac のフォルダーを開く");
});
