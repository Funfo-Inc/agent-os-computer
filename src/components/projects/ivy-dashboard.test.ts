import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { test } from "node:test";
import { JSDOM } from "jsdom";

test("Ivy's embedded dashboard queries all history, keeps plans separate and excludes incomplete reviews", async (t) => {
  const html = await readFile(
    "apps/mastra-runtime/default-skills/ai-visibility/assets/project-dashboard.html",
    "utf8",
  );
  const gapSql = await readFile(
    "apps/mastra-runtime/default-skills/ai-visibility/assets/content-gaps.sql",
    "utf8",
  );
  const ns = "ivy-0123456789abcdef",
    revision = "a".repeat(24);
  const initSql = createRequire(import.meta.url)("sql.js/dist/sql-asm.js");
  const { Database } = await initSql();
  const db = new Database();
  t.after(() => db.close());
  db.run(
    "CREATE TABLE rows (table_id TEXT, cells TEXT, created_at TEXT, id TEXT DEFAULT '000000000000000000000001')",
  );
  const insert = db.prepare("INSERT INTO rows (table_id,cells,created_at) VALUES (?,?,?)");
  const today = new Date().toISOString();
  insert.run([
    ns + "-prompts",
    JSON.stringify({
      revision,
      brand: "funfo",
      prompt: "おすすめは？",
      engine: "google-ai-mode",
      settings: "{}",
      business_value: "high",
    }),
    today,
  ]);
  for (let i = 0; i < 602; i++) {
    insert.run([
      ns + "-runs",
      JSON.stringify({
        revision,
        prompt: "おすすめは？",
        engine: "google-ai-mode",
        settings: "{}",
        prompt_id: "000000000000000000000001",
        started_at: today,
        status: i === 600 ? "pending" : i === 601 ? "needs_review" : "answered",
        brand_scores: [
          {
            name: "funfo",
            own: true,
            mentioned: i < 300,
            domain_cited: i < 150,
            position: i < 300 ? (i < 60 ? 1 : 2) : null,
          },
          { name: "スマレジ", own: false, mentioned: true, domain_cited: i < 450, position: i < 60 ? 2 : 1 },
        ],
        citations: JSON.stringify(["https://smaregi.jp/qr"]),
        mentioned: i < 300,
        domain_cited: i < 150,
        position: i < 300 ? (i < 60 ? 1 : 2) : null,
      }),
      today,
    ]);
  }
  insert.run([ns + "-runs", JSON.stringify({ revision: "older", status: "answered", mentioned: 1 }), today]);
  insert.free();
  const errors: string[] = [];
  const dom = new JSDOM(
    html
      .replace('"__GAP_QUERY__"', () => JSON.stringify(gapSql))
      .replaceAll("__NAMESPACE__", ns)
      .replaceAll("__LOCALE__", "ja"),
    {
      runScripts: "dangerously",
      beforeParse(window) {
        window.postMessage = (message: { type: string; id: string; sql: string }) => {
          assert.equal(message.type, "funfo:embed-query");
          let rows: unknown[][] = [],
            columns: string[] = [];
          try {
            const result = db.exec(message.sql)[0];
            rows = result?.values ?? [];
            columns = result?.columns ?? [];
          } catch (error) {
            errors.push(String(error));
          }
          queueMicrotask(() =>
            window.dispatchEvent(
              new window.MessageEvent("message", {
                source: window as unknown as Window,
                data: { type: "funfo:embed-result", id: message.id, columns, rows, error: errors[0] },
              }),
            ),
          );
        };
      },
    },
  );
  t.after(() => dom.window.close());
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(errors, []);
  const { document } = dom.window;
  assert.deepEqual(
    Array.from(document.querySelectorAll("article strong"), (e) => e.textContent),
    ["50.0%", "25.0%", "10.0%", "1.8"],
  );
  assert.match(
    document.getElementById("status")!.textContent!,
    /600 確認済みの回答 · 1 確認待ち · 1 取得失敗または保留/,
  );
  assert.equal(document.querySelector("#breakdown tbody tr td:nth-child(3)")!.textContent, "600");
  assert.match(document.querySelector("#breakdown tbody")!.textContent!, /Google AI Mode/);
  assert.equal(document.querySelectorAll("#benchmark-scope option").length, 2);
  const rivals = document.querySelectorAll("#benchmark tbody tr");
  assert.deepEqual(
    Array.from(rivals[1]!.querySelectorAll("td"), (c) => c.textContent),
    ["スマレジ", "600", "100.0%", "75.0%", "90.0%", "1.1"],
  );
  assert.match(document.getElementById("opportunities")!.textContent!, /高.*540 \/ 600/);
});
