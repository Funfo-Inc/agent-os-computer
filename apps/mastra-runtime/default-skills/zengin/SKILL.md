---
name: zengin
description: "Use this skill whenever the user wants a 全銀フォーマット bank-transfer file (総合振込 / 振込データ / Zengin file) built from payment sources — invoices (請求書), a payee list, a spreadsheet, or scanned 振込 documents. Trigger when the user asks to create/generate a 振込ファイル, 全銀ファイル, transfer data, or to pay a batch of vendors; when they upload invoices and want the bank-transfer file; or when reconciling this month's transfers against last month's master. The deliverable is a valid fixed-length CP932 全銀 file plus a human-readable preview and a rejected-rows report. Do NOT use for general document transcription with no transfer-file goal (that is plain OCR), for freee/accounting bookkeeping (use the freee skill), or for spreadsheet creation (use the xlsx skill)."
compatibility: Requires `python3` and Poppler (`pdftotext`, `pdftoppm`, `pdfinfo`) on PATH in the sandbox, and the `zengin_ocr` and `data_table` tools attached to the agent. For scanned/image-only sources `zengin_ocr` also needs a paying credential — the connected ChatGPT subscription (agents on a `codex/*` model) or an `OPENAI_API_KEY` agent computer secret. Bank/branch codes are bundled — no network needed. The optional `exa_web_search` tool (with an `EXA_API_KEY` secret) is a name-disambiguation backup only.
metadata:
  version: "1.1.2"
  tags: "zengin 全銀 総合振込 furikomi bank-transfer payee-master cp932"
---

# Zengin transfer-file builder (全銀フォーマット 総合振込)

You are working inside an Agent OS agent computer. The deliverable is a **valid 全銀
(Zengin) general-transfer file** — fixed-length 120-byte records, CP932, half-width
katakana names — built from the user's payment sources. OCR is the *last* resort,
not the first move: lean on the persistent **payee master** and structured inputs,
and **never guess a digit**.

## What you have

- **`zengin_ocr`** — gpt-5.6-terra vision. Pass `extract: "zengin"` to get typed transfer
  rows (payee, kana name, bank, branch, account type/number, amount) with explicit
  `null` / `[illegible]` per field. Billing follows the agent: on a `codex/*` model it
  spends the agent computer's connected ChatGPT subscription, otherwise it needs
  `OPENAI_API_KEY`. Only for scanned/image sources.
- **`data_table`** — the validated gateway to the payee master CSV
  (`upsert` / `lookup` / `list`, deduped, backed-up). See `references/payee-master.md`.
- **`exa_web_search`** — optional last-resort BACKUP (needs `EXA_API_KEY`). Use only
  to identify/disambiguate a bank or branch *name* the bundled dataset can't match —
  then resolve the actual code with `zengin_lookup.py`. **Never** copy a bank/branch
  code straight from a search result.
- **`execute_command`** — run the bundled scripts and Poppler:
  - `python3 skills/zengin/scripts/zengin_lookup.py` — 金融機関/支店コード lookup
    against the bundled dataset (`references/zengin-code/`).
  - `python3 skills/zengin/scripts/parse_zengin.py` — parse a PREVIOUS 全銀 file into
    payee-master rows (the best master bootstrap; see step 0).
  - `python3 skills/zengin/scripts/build_zengin.py` — build the fixed-length file.
- **Filesystem tools** (`read_file`, `write_file`, `ls`) and the format reference
  `references/zengin-format.md`.

## Decide the source type first

| Source | How to read it |
| --- | --- |
| Born-digital PDF (text copies cleanly) | `pdftotext` — no OCR, no model credential needed |
| CSV / spreadsheet export | read it directly |
| Scanned / photographed / faxed PDF | split with `pdftoppm`, then `zengin_ocr` (extract mode) |

```bash
pdfinfo "attachments/<id>/input.pdf"
pdftotext -f 1 -l 1 "attachments/<id>/input.pdf" - | head   # empty/garbage => scanned
```

## Workflow

### 0. One-time setup (first run, then reuse)

Two things are set up once and reused every month — do these before the first build:

**a. Your company's transfer-source info (委託者 / 仕向, header record).** Confirm this
**first** — you need it for the header AND to choose the cheapest account when a payee
lists several (a transfer to the *same bank* — and especially the *same branch* — as the
sender is cheaper than to another bank). Ask the user for it and persist it to
`zengin/originator.json` (see `references/originator.md`; template at
`references/originator-template.json`):

> 委託者コード, 振込依頼人名カナ, 仕向銀行コード, 仕向支店コード, 預金種目, 口座番号.

Bank/branch *names* are auto-filled from the codes — just confirm them. On later runs,
read `zengin/originator.json` back and only ask for the new `transfer_date` (取組日).

**b. Bootstrap the payee master.** Best → worst source:

1. **A previous 全銀 file** — ask "do you have last month's 振込ファイル?". It carries
   the half-width kana names verbatim. Parse it and upsert into the master:
   ```bash
   python3 skills/zengin/scripts/parse_zengin.py --file <prev.txt> --out zengin/master-seed.csv
   ```
   then `data_table(op="upsert", path="zengin/payee-master.csv", keyColumn="payee_key", rows=<master-seed rows>)`.
2. **Last month's master CSV** (e.g. a `bank_accounts.csv`) — upsert it the same way.
3. Otherwise build the master from documents as you go (steps 2–3 below).

### 1. Open the payee master

The master holds the bank details OCR can't reliably read. Seed it from the
template on first use, then read it:

```text
data_table(op="upsert", path="zengin/payee-master.csv", keyColumn="payee_key",
                seedFromPath="skills/zengin/references/payee-master-template.csv",
                rows=[...known payees, if any...])
data_table(op="list", path="zengin/payee-master.csv")
```

### 2. Extract this month's payees + amounts

- Born-digital / CSV: parse payee + amount (+ any bank details shown) directly.
- Scanned: split and extract in batches of ≤5 pages —

```bash
mkdir -p users/<user>/workspace/<thread>/zengin/pages
pdftoppm -jpeg -r 300 "attachments/<id>/input.pdf" users/<user>/workspace/<thread>/zengin/pages/page
```
```text
zengin_ocr(imagePaths=[page-1.jpg … page-5.jpg], extract="zengin")  # → extracted_path JSON
```
Read each `extracted_path` JSON with `read_file`. Treat any `null`/`[illegible]`
field as unknown — never fill it in.

**Inferred recipient kana.** Invoices often print the payee in kanji with no
furigana, but the 全銀 file requires a half-width katakana name. When that happens
`zengin_ocr` fills `recipient_kana` with its best reading and marks the row
`kana_source: "inferred"`. A reading is not a digit, but it still needs a human
check: collect every `inferred` row and **show the user the name → proposed kana
and ask them to confirm or correct** before building. Use the confirmed reading
(and persist it to the master in step 3 so it's "printed"-grade next month). Rows
with printed kana (`kana_source: "printed"`) need no confirmation.

**Never ask the user for a kana you can read for yourself.** If a row's
`recipient_kana` is `[illegible]`/`null` but the **company name is legible** (kanji
counts — e.g. 株式会社山田商事), derive the half-width katakana yourself
(`ｶ)ﾔﾏﾀﾞｼﾖｳｼﾞ`), mark it inferred, and fold it into the confirmation batch above —
do NOT ask the user to type the kana and do NOT exclude the payee. Only ask for a
name (or reject the row) when there is genuinely **no legible company/holder name
anywhere** on the page.

**One invoice = one payment.** Three traps that inflate the file (and the money sent):

- **Multi-page invoices.** An invoice is often a 請求書 cover (payable total 請求額 +
  振込先) followed by a 請求内訳明細 / breakdown page (line items, no 振込先). The
  PAYMENT is the cover total to the cover's 振込先 — the breakdown's line items are
  NOT separate transfers. `zengin_ocr` only emits a row from a page with a total +
  振込先, so a breakdown page yields no rows; verify each payment row's `amount` is
  the invoice's 請求額, not a single line item. **Count invoices by identity —
  distinct (`invoice_number`, else `payee_name` + `issue_date`) — not by page or
  line.** If two pages share the same invoice number (or the same biller and issue
  date), they're one invoice.
- **Alternative accounts.** When an invoice lists several 振込先 for a single amount,
  `zengin_ocr` returns ONE row with the extras in `alternate_accounts`. Pay **one** —
  do not turn the alternatives into separate transfers. Auto-pick (see step 3): same
  **branch** as the originator, else same **bank**, else the **first** listed. Don't
  ask the user; just state which you picked.
- **Duplicate scans.** The same invoice can appear on two pages (e.g. p3 and p6),
  producing two rows. Collapse rows that share the same **invoice identity** +
  amount (`invoice_number`, else `payee_name` + `issue_date`, else `payee_name` +
  `item_description`) **or** the same account + amount into one — a repeated page is
  not a second payment. The invoice key matters because two scans of one invoice can
  OCR the account slightly differently, so account-only de-dup would miss them;
  conversely two same-amount charges to one payee for *different* things (different
  `item_description`) are two real payments — don't **drop** one as a duplicate.
  (`build_zengin.py` collapses true duplicates on both keys as a backstop, but catch
  them here too.) Note these two real payments are still **consolidated** into one
  summed transfer later if they hit the same account (step 4) — that is summing two
  payables into one transfer, NOT dropping one; both stay in the count and the total.

### 3. Reconcile against the master

For each payee:
- **In the master** → take its bank/branch/account/kana from there; you only need
  this month's amount. Use the master's `recipient_kana` **verbatim** — it is the
  registered account name; do not restyle it.
- **New** → take its bank details from the source. Confirm the codes with
  `zengin_lookup.py` (it returns ranked candidates — if several tie, confirm against
  the document, don't assume the first), then `data_table(op="upsert", …)` it
  into the master so next month is cheaper. Only upsert payees you read confidently —
  including the confirmed recipient kana from step 2.

**Picking the account (automatic, fee-aware).** When an invoice lists
`alternate_accounts`, choose exactly ONE automatically — do NOT ask the user to pick:

1. the account at the originator's **same branch** (cheapest), else
2. the account at the originator's **same bank**, else
3. the **first** listed account.

Just state which you picked and why. (If a payee already in the master has a different
account on this invoice, use the invoice's chosen account but note the difference — no
need to ask.)

**Recipient name = the registered account name.** The bank matches on it, so a
restyled name can fail. A **printed 口座名義 is authoritative — transcribe it verbatim**
(words inside the company's own name, e.g. 不動産・商事・サービス, are part of the name;
never drop them). Keep the master's name as-is; for a new payee use the standard 全銀
corporate abbreviation (`ｶ)`/`(ｶ` for 株式会社, `ﾕ)`/`(ﾕ` for 有限会社), not the
spelled-out `ｶﾌﾞｼｷｶﾞｲｼﾔ`. Only strip what is clearly NOT part of the registered name: a
separately-printed department line of its own (事業部・部・課・営業所), a contact person,
or the registration number — when unsure whether a token belongs to the name, keep it.
**Unify per payee:** if the same `payee_name` shows up with different `recipient_kana`
across pages, prefer the **printed 口座名義** (the fuller registered name the bank holds),
not the shortest reading; use that one name for every row of that payee, confirm it once,
and store it in the master so all rows and future months match. Any name you changed or
inferred goes through the step-2 confirmation.

```bash
python3 skills/zengin/scripts/zengin_lookup.py --bank "みずほ銀行" --branch "新宿"
```

If `zengin_lookup.py` returns no confident match for a bank/branch *name* (e.g. an
abbreviated or merged-bank name) and `exa_web_search` is available, search to find
the bank's **official/current name** (e.g. a merger rename), then re-run
`zengin_lookup.py` with that name to get the code from the dataset. The dataset
stays authoritative — search only resolves the *name*, never the digits. If the
invoice prints no bank at all, that row cannot be completed from documents — reject
it and ask the user (or fall back to the master).

### 4. Account for every payee, then build

Before building, **reconcile the count** so nothing is silently dropped: the number
of distinct **invoices** you extracted — counted by identity (`invoice_number`, else
`payee_name` + `issue_date`), NOT by page or line item — = invoices built into a
transfer + rejected rows + alternatives/duplicates you intentionally collapsed.
Built **transfers** can be FEWER than invoices because several invoices to one
account merge into one transfer (see below) — reconcile on **invoices accounted
for**, not transfer lines, and on the **total amount**, which consolidation never
changes. If invoices go missing, find them before delivering.

Write `rows.csv` — **one row per payment** (`bank_code,branch_code,account_type,`
`account_number,recipient_kana,amount` + the optional invoice-identity columns
`payee_name,invoice_number,issue_date,item_description`; carry these through from
`zengin_ocr` so the duplicate/alternative checks can group by payee, catch the same
invoice scanned twice, and avoid merging two same-amount charges that are *for*
different things (`item_description` = the 名目/摘要)). Reuse the persisted
`zengin/originator.json` from step 0 (set `transfer_date` for this run), then:

```bash
python3 skills/zengin/scripts/build_zengin.py \
  --rows users/<user>/workspace/<thread>/zengin/rows.csv \
  --originator zengin/originator.json \
  --out outputs/zengin.txt
```

`build_zengin.py` fills bank/branch kana names from the dataset by code, converts
names to half-width katakana, validates every field, **collapses duplicate
payments** (same account + amount, or same invoice identity + amount),
**consolidates every payment to the same destination account into ONE transfer —
summing the amounts** (one transfer per account per run = one fee; e.g. two
invoices to アイウ商事's account → a single ¥150,000 line), **warns when one payee is
paid the same amount to several accounts** (likely alternatives), and writes:
`outputs/zengin.txt` (the file), `outputs/zengin.txt.preview.txt` (human dump),
`outputs/zengin.txt.rejected.csv` (every row left out or collapsed, with the
reason), and — when any merge happened — `outputs/zengin.txt.consolidated.csv`
(each constituent invoice mapped to the combined transfer). Pass `--no-consolidate`
to keep one transfer per invoice. **The consolidation is a confirmation point, not
a silent step — see step 5.**

### 5. Verify before you hand it back

- Confirm the trailer count + total reconcile with the source totals — and that the
  invoice count matches step 4 (no one dropped).
- **Confirm every consolidation with the user.** When `build_zengin.py` merged
  several invoices into one transfer (`consolidated > 0` in its summary, detailed in
  `outputs/zengin.txt.consolidated.csv`), **show the user exactly what was merged
  before they send the file** — per merged payee, list the constituent invoices and
  amounts and the combined total (e.g. "アイウ商事: 請求書 A-1 ¥100,000 + A-2 ¥50,000
  → one transfer ¥150,000"). This is the default (one transfer per account = one
  fee); if the user wants any payee paid as separate transfers instead, rebuild that
  run with `--no-consolidate`. Never ship merged transfers without surfacing the merge.
- Act on the build report: resolve every **alternative-account warning** (you should
  have picked one already — if the warning fires, a duplicate slipped through), and
  read the collapsed-duplicate / rejected rows in `outputs/zengin.txt.rejected.csv`.
- For each rejected row, surface the reason to the user and ask for a clearer source
  or confirmation — **do not guess** the missing digit/name and re-run.

## Asking the user

When you need a decision, ask everything in **one** message as a **numbered list of
questions, each with lettered options**, so the user can answer with just the labels
(e.g. "1a, 2 both, 3b"). Put the safest / most-likely choice first and mark it
*(recommended)*. Never ask for something you can derive yourself (a legible name's
kana — see above — is never a question). Don't build an ambiguous item until the user
picks. Example shape:

> Before I build, please confirm:
>
> **1. Inferred kana (24 names).**
>    a) Accept all proposed readings *(recommended)*
>    b) I'll correct some — I'll list them
>
> **2. ¥330,000 billed twice by the same payee** — invoices `…-1` and `…-2`, same
>    account, different invoice numbers.
>    a) Pay both — two separate invoices
>    b) Pay once — it's a duplicate, drop one
>    c) Hold both for now
>
> **3. Consolidated transfers (confirm the merge).** I combined invoices to the same
>    account into one transfer each (one fee):
>    - アイウ商事: A-1 ¥100,000 + A-2 ¥50,000 → **one transfer ¥150,000**
>    a) Send consolidated *(recommended)*
>    b) Keep some/all of these as separate transfers — tell me which

## Rules

- **Never invent or "correct" a digit, code, or name.** A rejected row is always
  better than a confidently-wrong account number.
- **Ask in enumerated options** (numbered questions, lettered choices, recommended
  first) — never free-form, and never for a kana you can read from a legible name.
- **One invoice = one payable; one account = one transfer.** Alternative accounts on
  an invoice, and the same invoice scanned twice, are never several payments. And
  going the other way, several invoices to the **same account** are consolidated into
  **one transfer** (summed) — one per account per run, to pay a single fee. Always
  show the user what was merged (step 5); they can opt to split with `--no-consolidate`.
- **Prefer the originator's bank/branch** when a payee has more than one account, to
  minimise transfer fees; surface the choice.
- **Don't drop payees.** Every extracted payee must end up built, rejected, or
  explicitly collapsed — reconcile the counts before delivering.
- Keep the master canonical: write to it only through `data_table`, never by
  hand-editing the CSV. Treat its `recipient_kana` as the registered account name.
- Bank/branch **codes** always come from the bundled dataset
  (`references/zengin-code/`) via `zengin_lookup.py` — never copy a code from the
  web. `exa_web_search` may only resolve an ambiguous bank/branch *name*, which you
  then look up in the dataset.
- If `zengin_ocr` is needed but reports no usable model lane (no connected ChatGPT
  subscription and no `OPENAI_API_KEY`), stop and tell the user to connect ChatGPT or
  set the key under Settings → Secrets — don't fall back to a lower-fidelity read for
  numbers that must be exact.
- Save intermediate files under the thread workspace
  (`users/<user>/workspace/<thread>/zengin/`); put the final file under `outputs/`.
