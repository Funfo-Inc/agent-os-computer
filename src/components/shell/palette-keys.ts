/**
 * Keys in the ⌘K palette's search box, apart from the component so they can
 * be tested without a DOM. The highlighted row is an index into the rows in
 * the order they are shown, across sections.
 */
export type PaletteKeyAction =
  | { kind: "move"; index: number }
  | { kind: "run"; index: number }
  | null;

export function paletteKeyAction(
  key: string,
  { active, count, composing }: { active: number; count: number; composing: boolean },
): PaletteKeyAction {
  // While an input method is composing, Enter confirms the conversion and the
  // arrows pick a candidate: none of them are ours.
  if (composing || count === 0) return null;
  const current = Math.min(Math.max(active, 0), count - 1);
  switch (key) {
    // Both ends wrap, so the last row is one ↑ away from the top.
    case "ArrowDown":
      return { kind: "move", index: (current + 1) % count };
    case "ArrowUp":
      return { kind: "move", index: (current - 1 + count) % count };
    case "Enter":
      return { kind: "run", index: current };
    default:
      return null;
  }
}

/**
 * True for a key an input method is still handling. Safari sends the Enter
 * that ends a Japanese conversion with `isComposing` false, but keyCode 229.
 */
export function isImeKey(event: { isComposing: boolean; keyCode: number }): boolean {
  return event.isComposing || event.keyCode === 229;
}
