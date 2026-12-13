import assert from "node:assert/strict";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import {
  ONBOARDING_COPY,
  onboardingBudgetApp,
  onboardingBudgetRows,
  onboardingIntroBody,
} from "./copy";
import {
  ONBOARDING_APP_PATH,
  ONBOARDING_TABLE_ID,
  memberOnboardingResources,
  type MemberOnboardingRow,
} from "./types";

test("every locale seeds the same real budget and valid live references", () => {
  for (const locale of ["en", "ja", "zh-CN"] as const) {
    const copy = ONBOARDING_COPY[locale];
    assert.deepEqual(
      Object.keys(copy).sort(),
      Object.keys(ONBOARDING_COPY.en).sort(),
    );
    assert.ok(
      Object.values(copy).every(
        (value) => typeof value !== "string" || value.trim(),
      ),
    );
    const rows = onboardingBudgetRows(locale);
    assert.equal(rows.length, 3);
    assert.equal(
      rows.reduce(
        (sum, row) =>
          sum +
          Number(row.cells[copy.quantity]) * Number(row.cells[copy.unitCost]),
        0,
      ),
      504,
    );
    const body = onboardingIntroBody(locale, ONBOARDING_TABLE_ID);
    assert.ok(body.includes(`table:${ONBOARDING_TABLE_ID}`));
    assert.ok(
      body.includes(`html:${ONBOARDING_APP_PATH}?table=${ONBOARDING_TABLE_ID}`),
    );
    assert.ok(!body.includes("{{"));
    const app = onboardingBudgetApp(locale, ONBOARDING_TABLE_ID);
    assert.ok(app.includes("event.source!==window.parent"));
    assert.ok(app.includes("t.id===config.tableId"));
    assert.ok(app.includes('currency:"USD"'));
    assert.ok(!app.includes("fetch("));
    assert.ok(
      !app.includes("504"),
      "App must read live rows, not contain a baked-in total",
    );
  }
});

test("resource refs are hidden until setup has completed", () => {
  const row = {
    setup_state: "preparing",
    project_id: "project",
    table_id: ONBOARDING_TABLE_ID,
  } as MemberOnboardingRow;
  assert.deepEqual(memberOnboardingResources(row), []);
  assert.deepEqual(
    memberOnboardingResources({ ...row, setup_state: "ready", table_id: null }),
    [],
  );
  const refs = memberOnboardingResources({ ...row, setup_state: "ready" });
  assert.equal(refs.length, 3);
  assert.ok(
    refs.every((ref) => ref.version === 1 && ref.projectId === "project"),
  );
});

test("the persisted App computes the same rounded cents as the Excel budget", () => {
  const app = onboardingBudgetApp("en", ONBOARDING_TABLE_ID);
  const script = app.match(/<script>([\s\S]*)<\/script>/)?.[1];
  assert.ok(script);
  const nodes = new Map<
    string,
    {
      textContent: string;
      hidden?: boolean;
      append: (...items: unknown[]) => void;
    }
  >();
  const node = () => ({
    textContent: "",
    hidden: false,
    append: () => {},
  });
  const parent = { postMessage: () => {} };
  let receive: (event: unknown) => void = () => {};
  const window = {
    parent,
    addEventListener: (_type: string, handler: typeof receive) => {
      receive = handler;
    },
  };
  runInNewContext(script, {
    window,
    Intl,
    document: {
      createElement: node,
      getElementById: (id: string) => {
        if (!nodes.has(id)) nodes.set(id, node());
        return nodes.get(id);
      },
    },
  });
  receive({
    source: parent,
    data: {
      type: "funfo:embed-data",
      tables: [
        {
          id: ONBOARDING_TABLE_ID,
          rows: [
            {
              cells: {
                Item: "Small amount",
                Quantity: 0.29,
                "Unit cost (USD)": 0.5,
              },
            },
          ],
        },
      ],
    },
  });
  assert.equal(nodes.get("total")?.textContent, "$0.15");
  assert.equal(nodes.get("waiting")?.hidden, true);
});
