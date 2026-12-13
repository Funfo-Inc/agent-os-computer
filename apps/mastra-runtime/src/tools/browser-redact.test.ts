import { test } from "node:test";
import assert from "node:assert/strict";
import { createTool } from "@mastra/core/tools";
import { z } from "zod";

import {
  COLLECT_PASSWORD_VALUES_SCRIPT,
  PASSWORD_MASK,
  collectPagePasswordValues,
  redactSecretsInOutput,
  redactSecretsInText,
  withPasswordRedaction,
  type PasswordPageLike,
} from "./browser-redact.js";

const PW = "s3cret-Pass@99";

// The shape of the leak seen live on note.com's sign-in form.
const LEAKY_SNAPSHOT = [
  '    - form "メールアドレスでログイン":',
  '      - textbox "メールアドレス または note ID" @e6: person@example.com',
  `      - textbox "パスワード" @e7: ${PW}`,
  '      - link "パスワードを忘れた方" @e8:',
].join("\n");

test("a full snapshot of a sign-in form loses the password and keeps the rest", () => {
  const out = redactSecretsInText(LEAKY_SNAPSHOT, [PW]);
  assert.ok(!out.includes(PW));
  assert.match(out, new RegExp(`textbox "パスワード" @e7: \\[password hidden\\]`));
  assert.match(out, /person@example\.com/, "the username is an identifier and stays");
  assert.match(out, /パスワードを忘れた方/);
});

test("a very short password is masked only where a field shows its value", () => {
  const text = 'heading "abc news"\n- textbox "PIN" @e2: abc';
  const out = redactSecretsInText(text, ["abc"]);
  assert.equal(out, `heading "abc news"\n- textbox "PIN" @e2: ${PASSWORD_MASK}`);
});

test("a password that contains another is masked whole", () => {
  const out = redactSecretsInText("value: hunter2-extra", ["hunter2", "hunter2-extra"]);
  assert.equal(out, `value: ${PASSWORD_MASK}`);
});

test("every string in a nested result is scrubbed; no secrets leaves it untouched", () => {
  const result = { success: true, snapshot: LEAKY_SNAPSHOT, extra: [{ note: `typed ${PW}` }], n: 3 };
  const out = redactSecretsInOutput(result, [PW]);
  assert.ok(!JSON.stringify(out).includes(PW));
  assert.equal(out.n, 3);
  assert.equal(out.success, true);
  assert.equal(redactSecretsInOutput(result, []), result);
});

function fakeTool(output: unknown) {
  return createTool({
    id: "browser_snapshot",
    description: "fake",
    inputSchema: z.object({}),
    execute: async () => output,
  }) as ReturnType<typeof createTool>;
}

function fakePage(frameValues: unknown[][]): PasswordPageLike {
  const frames = frameValues.map((values) => ({ evaluate: async () => values }));
  return { evaluate: frames[0]!.evaluate, frames: () => frames };
}

test("the wrapper masks what is in the page's password fields and every saved password", async () => {
  const saved = "Saved-Elsewhere-123";
  const tool = withPasswordRedaction(
    fakeTool({ success: true, snapshot: `${LEAKY_SNAPSHOT}\n- text: ${saved}` }),
    {
      page: () => fakePage([[PW], ["", 42]]),
      savedPasswords: async () => [saved],
    },
  );
  const out = (await tool.execute!({} as never, {} as never)) as { snapshot: string; success: boolean };
  assert.equal(out.success, true);
  assert.ok(!out.snapshot.includes(PW));
  assert.ok(!out.snapshot.includes(saved));
});

test("the wrapper never breaks the tool when it can't read the page or the store", async () => {
  const tool = withPasswordRedaction(fakeTool({ success: true, snapshot: "plain" }), {
    page: () => {
      throw new Error("no tab");
    },
    savedPasswords: async () => {
      throw new Error("store unreadable");
    },
  });
  assert.deepEqual(await tool.execute!({} as never, {} as never), { success: true, snapshot: "plain" });
  assert.deepEqual(await collectPagePasswordValues(null), []);
  const broken: PasswordPageLike = {
    evaluate: async () => {
      throw new Error("detached");
    },
  };
  assert.deepEqual(await collectPagePasswordValues(broken), []);
});

// The real thing: Playwright's ariaSnapshot (what browser_snapshot is built on)
// prints a password field's value. Skips where no Chromium is installed.
test("in real Chromium, the snapshot shows the password and the wrapper hides it", async (t) => {
  let browser: { newPage(): Promise<unknown>; close(): Promise<void> } | null = null;
  try {
    const { chromium } = await import("playwright-core");
    browser = await chromium.launch({ headless: true });
  } catch (err) {
    t.skip(`no Chromium to launch here: ${(err as Error).message.split("\n")[0]}`);
    return;
  }
  try {
    type Page = PasswordPageLike & {
      setContent(html: string): Promise<void>;
      fill(selector: string, value: string): Promise<void>;
      frameLocator(selector: string): { locator(s: string): { fill(v: string): Promise<void> } };
      locator(selector: string): { ariaSnapshot(): Promise<string> };
      evaluate(script: string): Promise<unknown>;
    };
    const page = (await browser.newPage()) as Page;
    await page.setContent(`
      <form aria-label="ログイン">
        <label>メールアドレス <input type="email" id="email"></label>
        <label>パスワード <input type="password" id="pw"></label>
      </form>
      <div id="host"></div>
      <iframe srcdoc='<label>PIN <input type="password" id="pin"></label>'></iframe>
    `);
    await page.evaluate(`(() => {
      const root = document.getElementById("host").attachShadow({ mode: "open" });
      root.innerHTML = '<label>Shadow <input type="password" id="sh"></label>';
      root.getElementById("sh").value = "shadow-secret-77";
    })()`);
    await page.fill("#email", "person@example.com");
    await page.fill("#pw", PW);
    await page.frameLocator("iframe").locator("#pin").fill("frame-secret-55");

    const raw = await page.locator(":root").ariaSnapshot();
    assert.ok(raw.includes(PW), "Playwright prints the real password: this is the leak");

    const found = await collectPagePasswordValues(page);
    assert.deepEqual(
      [...found].sort(),
      [PW, "frame-secret-55", "shadow-secret-77"].sort(),
      "main page, iframe and shadow root",
    );
    assert.equal(typeof COLLECT_PASSWORD_VALUES_SCRIPT, "string");

    const snapshotTool = createTool({
      id: "browser_snapshot",
      description: "real ariaSnapshot",
      inputSchema: z.object({}),
      execute: async () => ({ success: true, snapshot: await page.locator(":root").ariaSnapshot() }),
    }) as ReturnType<typeof createTool>;
    const wrapped = withPasswordRedaction(snapshotTool, {
      page: () => page,
      savedPasswords: async () => [],
    });
    const out = (await wrapped.execute!({} as never, {} as never)) as { snapshot: string };
    assert.ok(!out.snapshot.includes(PW), out.snapshot);
    assert.ok(out.snapshot.includes(PASSWORD_MASK));
    assert.ok(out.snapshot.includes("person@example.com"));
  } finally {
    await browser.close();
  }
});
