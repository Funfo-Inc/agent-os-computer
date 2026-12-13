import type { createTool } from "@mastra/core/tools";

/**
 * Keep passwords out of what the browser tools hand the model.
 *
 * Playwright's `ariaSnapshot()` (which `browser_snapshot` is built on) reports
 * a textbox's CURRENT VALUE, and for an `input[type=password]` that is the real
 * password, not the dots the page shows. So a full snapshot of a sign-in form
 * printed the password `browser_fill_secret` had just typed:
 *
 *   - textbox "パスワード" @e7: <the password>
 *
 * Seen live on note.com (2026-11-09): the login click hit a reCAPTCHA, the
 * agent took a full snapshot to see why, and the saved password went into the
 * thread, the span and the prompt sent to the model provider, which is
 * exactly what `browser_fill_secret` exists to prevent. `browser_evaluate` can
 * read an input's value the same way.
 *
 * Two layers, applied to the OUTPUT of `browser_snapshot` and
 * `browser_evaluate` before the model sees it:
 *
 *  1. Whatever is in a password field on the page right now (every frame,
 *     through open shadow roots), read just before and just after the call.
 *     This also covers a password the person typed during a takeover.
 *  2. Every saved website password on this agent computer, a backstop for a
 *     value that moved out of a password field (a page that copies it, a
 *     field the site made `type=text` to "show password").
 *
 * Found values are replaced with `PASSWORD_MASK`, which gives away nothing,
 * not even the length.
 */
export const PASSWORD_MASK = "[password hidden]";

/**
 * Values shorter than this are only masked where a snapshot shows a field's
 * value (the end of a `textbox …: value` line), not wherever the characters
 * occur: masking a 2-character string everywhere would shred the page text.
 */
export const MIN_GLOBAL_MASK_LENGTH = 4;

/**
 * Collects the non-empty values of password inputs in one document, through
 * open shadow roots. Runs inside the page (each frame), so it is a string.
 */
export const COLLECT_PASSWORD_VALUES_SCRIPT = `(() => {
  const out = [];
  const visit = (root) => {
    for (const input of root.querySelectorAll('input[type="password" i]')) {
      if (typeof input.value === "string" && input.value) out.push(input.value);
    }
    for (const el of root.querySelectorAll("*")) {
      if (el.shadowRoot) visit(el.shadowRoot);
    }
  };
  try { visit(document); } catch {}
  return out;
})()`;

type FrameLike = { evaluate(script: string): Promise<unknown> };
export type PasswordPageLike = FrameLike & { frames?: () => FrameLike[] };

/** Password-field values on a page, every frame. Never throws. */
export async function collectPagePasswordValues(page: PasswordPageLike | null): Promise<string[]> {
  if (!page) return [];
  let frames: FrameLike[];
  try {
    frames = typeof page.frames === "function" ? page.frames() : [page];
  } catch {
    frames = [page];
  }
  const found = new Set<string>();
  await Promise.all(
    frames.map(async (frame) => {
      try {
        const values = await frame.evaluate(COLLECT_PASSWORD_VALUES_SCRIPT);
        if (Array.isArray(values)) {
          for (const value of values) if (typeof value === "string" && value) found.add(value);
        }
      } catch {
        // A frame that navigated or detached mid-read has nothing to give.
      }
    }),
  );
  return [...found];
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Mask every secret in one string. Longest first, so a secret that contains another goes whole. */
export function redactSecretsInText(text: string, secrets: readonly string[]): string {
  let out = text;
  const ordered = [...new Set(secrets.filter((s) => typeof s === "string" && s))].sort(
    (a, b) => b.length - a.length,
  );
  for (const secret of ordered) {
    if (!out.includes(secret)) continue;
    if (secret.length >= MIN_GLOBAL_MASK_LENGTH) {
      out = out.split(secret).join(PASSWORD_MASK);
    } else {
      out = out.replace(new RegExp(`: ${escapeRegExp(secret)}$`, "gm"), `: ${PASSWORD_MASK}`);
    }
  }
  return out;
}

/** Mask secrets in every string inside a tool result (objects, arrays, nesting). */
export function redactSecretsInOutput<T>(output: T, secrets: readonly string[]): T {
  if (secrets.length === 0) return output;
  const walk = (value: unknown): unknown => {
    if (typeof value === "string") return redactSecretsInText(value, secrets);
    if (Array.isArray(value)) return value.map(walk);
    if (value && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype) {
      return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, walk(v)]));
    }
    return value;
  };
  return walk(output) as T;
}

type Tool = ReturnType<typeof createTool>;

export type RedactionSources = {
  /** The calling conversation's active page, or null when it has none. Must not open a tab. */
  page: (context: unknown) => PasswordPageLike | null;
  /** Every saved website password; failures resolve to []. */
  savedPasswords: () => Promise<string[]>;
};

/**
 * Wrap a browser tool so its result reaches the model with passwords masked.
 * Reads the page's password fields before AND after the call: before catches
 * a value on a page the call navigates away from, after catches one the call
 * itself put there.
 */
export function withPasswordRedaction<T extends Tool>(tool: T, sources: RedactionSources): T {
  const execute = tool.execute?.bind(tool);
  if (!execute) return tool;
  const wrapped = async (...args: unknown[]) => {
    const context = args[1];
    const before = await collectPagePasswordValues(safePage(sources, context));
    const result = await (execute as (...a: unknown[]) => Promise<unknown>)(...args);
    const [after, saved] = await Promise.all([
      collectPagePasswordValues(safePage(sources, context)),
      sources.savedPasswords().catch(() => [] as string[]),
    ]);
    return redactSecretsInOutput(result, [...before, ...after, ...saved]);
  };
  return Object.assign(Object.create(Object.getPrototypeOf(tool) as object) as T, tool, {
    execute: wrapped as T["execute"],
  });
}

function safePage(sources: RedactionSources, context: unknown): PasswordPageLike | null {
  try {
    return sources.page(context);
  } catch {
    return null;
  }
}
