export type SendShortcut = "enter" | "mod-enter";

export const DEFAULT_SEND_SHORTCUT: SendShortcut = "mod-enter";
export const SEND_SHORTCUT_STORAGE_KEY = "agent-os:chat-send-shortcut";

export function parseSendShortcut(value: unknown): SendShortcut {
  return value === "enter" ? "enter" : DEFAULT_SEND_SHORTCUT;
}

type EnterEvent = {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  repeat: boolean;
  isComposing: boolean;
  keyCode: number;
};

type ComposerState = {
  menuOpen: boolean;
  isRunning: boolean;
  /** A draft is ready to wait behind the reply in progress. */
  canQueue: boolean;
  queueBlocked: boolean;
  /**
   * The draft can also go into the reply in progress, a steer
   * (docs/chat-follow-up-steer.md): words only, a reply this person started.
   */
  canSteer?: boolean;
};

/**
 * "native" leaves IME confirmation alone; "menu" delegates to the caret menu.
 * All other Enter events bypass CopilotKit's built-in Enter-to-send handler.
 * A send shortcut never doubles as Stop, even when the draft is empty.
 *
 * While a reply runs, the send gesture queues the draft behind it ("queue"),
 * and the send gesture plus one more key sends it into the reply ("steer"):
 * ⌘/Ctrl+Enter where Enter sends, ⌘/Ctrl+Shift+Enter where ⌘/Ctrl+Enter
 * sends. Those keys are a new line when no reply is running, or when the
 * draft cannot be steered, as they always were.
 */
export function composerEnterAction(
  event: EnterEvent,
  shortcut: SendShortcut,
  state: ComposerState,
): "native" | "menu" | "newline" | "ignore" | "send" | "queue" | "steer" {
  if (event.key !== "Enter" || event.isComposing || event.keyCode === 229) {
    return "native";
  }
  if (state.menuOpen) return "menu";
  const modified = event.metaKey || event.ctrlKey;
  if (
    state.isRunning &&
    state.canQueue &&
    state.canSteer &&
    modified &&
    !event.altKey &&
    (shortcut === "enter" ? !event.shiftKey : event.shiftKey)
  ) {
    return event.repeat || state.queueBlocked ? "ignore" : "steer";
  }
  if (event.shiftKey || event.altKey) return "newline";
  if (shortcut === "mod-enter" ? !modified : modified) return "newline";
  if (event.repeat || state.queueBlocked) return "ignore";
  if (state.isRunning) return state.canQueue ? "queue" : "ignore";
  return "send";
}

/** The keys that steer, for a tooltip: what `composerEnterAction` reads. */
export function steerShortcutLabel(shortcut: SendShortcut, modifierLabel: string): string {
  // `modifierLabel` is "⌘ Enter" or "Ctrl+Enter" (use-send-shortcut.ts).
  if (shortcut === "enter") return modifierLabel;
  return modifierLabel.startsWith("⌘") ? "⌘ ⇧ Enter" : "Ctrl+Shift+Enter";
}
