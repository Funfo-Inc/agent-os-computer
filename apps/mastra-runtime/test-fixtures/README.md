# Projects retrieval fixtures — seed bundle + golden set

Test fixtures for the **Projects search/indexer** (Phase 1 deliverable in
[docs/architecture/projects.md](../../../docs/architecture/projects.md) §6.2 / §11):

- **`projects-seed/`** — a seeded OKF bundle (19 `.md` files): a realistic bilingual
  (Japanese-primary, some English) small-business workspace for the fictional company
  つばめ商会 (Tsubame Shokai, an import-goods wholesaler). Layout follows §4.1:
  reserved `index.md` + `log.md`, `pages/` (6 documents), and two Table collections —
  `customers/` and `invoices/` — each with a `_schema.md` (`type: Collection`) and
  typed row files whose frontmatter are the cells (§4.2). All names, companies,
  emails, and numbers are fictional.
- **`golden-set.json`** — 31 golden queries (28 positive + 3 negative controls) to run
  against the indexed bundle.

## Golden-set schema

Each entry:

```json
{
  "id": "ja-con-03",
  "query": "パスワードの規則",
  "locale": "ja" | "en",
  "quadrant": "identifier" | "conceptual",
  "expect": ["pages/security-policy.md"],        // paths (relative to the bundle root) that MUST appear in top-k
  "lane_expectation": "lexical" | "semantic" | "either",
  "notes": "…"
}
```

`lane_expectation` records which lane the entry was authored to be reachable by. The set
predates the removal of the semantic lane (2026-07-21), and the field is kept because it
still carries that intent: `lexical` + `either` are what the surviving BM25 lane is
accountable for, while the 9 `semantic` entries were written to need embeddings and are
now expected to miss. Held out of the headline number rather than deleted — they document
what lexical-only retrieval gives up, and they are the measurement to re-run if a semantic
lane is ever reconsidered. Entries with `expect: []` are **negative controls**: nothing
relevant exists in the corpus.

Quadrant coverage (positives): JA×identifier 7 · EN×identifier 7 · JA×conceptual 8 ·
EN×conceptual 6, plus 3 negatives (2 conceptual, 1 identifier).

## Measurement procedure (per §6.2)

Run it — no keys, no network, in-memory LibSQL:

```bash
cd apps/mastra-runtime
pnpm exec tsx scripts/eval-projects-search.ts
```

[`scripts/eval-projects-search.ts`](../scripts/eval-projects-search.ts) indexes
`projects-seed/` through the production `indexBundle`, runs every golden query through the
production `searchProject` at **k = 10**, and prints:

1. **A group × quadrant recall@10 matrix** — `lexical+either` (the lane's remit, and the
   headline number), broken out per expectation, then the held-out `semantic` rows.
   `recall@10` = fraction of an entry's `expect` paths present in the top 10.
2. **Per-query misses**, so a regression names itself.
3. **The negative controls** as a false-positive check — a config that returns confident
   results for `neg-*` (especially `CUST-9999`, one edit from a real id) is over-eager.

What the numbers mean:

- **`lexical+either` is the number to watch.** As of the lexical-only rewrite it sits at
  95%, with one known miss: `ja-con-06` (支払いが遅れている請求書はどれ) needs paraphrase
  matching that BM25 does not do. Treat a drop below that as a regression.
- **A miss on `ja-id-*` means segmentation or NFKC is broken**, not that weights need
  tuning — those entries are pure lexical mechanics (§6.2).
- **The `semantic` group is expected to be partial** (~56%): those entries were authored
  for the removed embedding lane. What lands there anyway does so by lexical overlap.

## What each fixture exercises

| Search feature | Fixture files / queries |
|---|---|
| 1–2-char CJK segmentation (税, 顧客, 売上, 残高) | bodies of `pages/billing.md`, `customers/_schema.md`, `pages/onboarding.md`, `pages/meeting-notes-2026-06-12.md`, `invoices/inv-2026-0121.md` — queries `ja-id-01..04` |
| NFKC width normalization (全角/半角) | ＡＢＣ商事 (full-width) in `pages/meeting-notes-2026-06-12.md` vs ABC商事 (half-width) in `customers/abc-trading.md`; full-width digits 税率１０％ in `invoices/inv-2026-0114.md` — query `ja-id-05` |
| Identifier lookups in frontmatter cells | `customer_id: CUST-0042`, `invoice_id: INV-…`, emails, `mrr: 42000`, `owner: sato` — queries `en-id-01..07` |
| Field-weighted BM25 (title/tags/frontmatter > body) | `customers/_schema.md` title 顧客 (`ja-id-02`); owner cell vs schema options (`en-id-07`) |
| Katakana loanword ↔ kanji synonym | ミーティング (`pages/meeting-notes-2026-06-12.md`) vs 会議 (`pages/onboarding.md`) — `ja-con-02`; キャンセル (`customers/hoshino-ryokan.md`) vs 解約 (`pages/refund-policy.md`) — `ja-con-07` / `ja-id-06` |
| Cross-locale JA→EN | `pages/security-policy.md` (English) found by `ja-con-03`, `ja-con-04` |
| Cross-locale EN→JA | `pages/refund-policy.md`, `pages/support-hours.md`, `pages/billing.md`, `pages/onboarding.md` found by `en-con-01`, `en-con-02`, `en-con-04`, `en-con-06` |
| JA→JA paraphrase (wording absent from doc) | 払い戻し vs 返金 — `ja-con-01`; 支払いが遅れている vs 支払期日超過/未入金 — `ja-con-06` |
| Table rows as frontmatter + body (§4.2) | all files in `customers/` and `invoices/`; one `relations:` block in `customers/sakura-foods.md` |
| Edges graph (Markdown links + `relations:`) | pages ↔ pages; rows ↔ pages; rows ↔ rows (customer ↔ invoice both directions) — used by `project_neighbors` / backlinks tests, not scored by the golden set |
| False-positive resistance | `neg-01..03`, incl. `CUST-9999` (one edit from real ids) |

## Notes

- Bundle content is written to the AGENTS.md naming rule for agent/user-visible content:
  no framework/provider/internal-format names appear inside `projects-seed/`.
- The golden set assumes the whole bundle is indexed as **one project**; paths in
  `expect` are relative to `projects-seed/`.
- `log.md` and `index.md` are reserved files and are intentionally plain (no
  frontmatter). They are **never indexed** — `indexBundle` filters them out, so the eval
  reports 17 indexed files out of the bundle's 19, and neither their text nor their
  outgoing links can appear in results. No golden entry expects them.
