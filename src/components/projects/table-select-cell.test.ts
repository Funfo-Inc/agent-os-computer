import assert from "node:assert/strict";
import { test } from "node:test";

import { GridCellKind } from "@glideapps/glide-data-grid";

import { isSelectCell, selectCellRenderer, type SelectCell } from "./table-select-cell";

const cell = (value: string, options: string[] = ["これから", "完了"]): SelectCell => ({
  kind: GridCellKind.Custom,
  data: { kind: "select-cell", value, options },
  copyData: value,
  allowOverlay: true,
});

test("isSelectCell matches only the select payload", () => {
  assert.equal(isSelectCell(cell("完了")), true);
  assert.equal(
    isSelectCell({ kind: GridCellKind.Text, data: "完了", displayData: "完了", allowOverlay: true }),
    false,
  );
  assert.equal(
    isSelectCell({
      kind: GridCellKind.Custom,
      data: { kind: "other-cell" },
      copyData: "",
      allowOverlay: true,
    }),
    false,
  );
});

test("paste accepts an existing option, trimmed", () => {
  const next = selectCellRenderer.onPaste?.(" 完了 ", cell("これから").data);
  assert.equal(next?.value, "完了");
});

test("paste rejects values outside the options", () => {
  assert.equal(selectCellRenderer.onPaste?.("done", cell("これから").data), undefined);
});

test("pasting the current value is a no-op", () => {
  assert.equal(selectCellRenderer.onPaste?.("完了", cell("完了").data), undefined);
});

test("pasting empty clears the value", () => {
  const next = selectCellRenderer.onPaste?.("", cell("完了").data);
  assert.equal(next?.value, "");
});

test("delete clears the value and copy text", () => {
  const next = selectCellRenderer.onDelete?.(cell("完了"));
  assert.equal(next?.data.value, "");
  assert.equal(next?.copyData, "");
});
