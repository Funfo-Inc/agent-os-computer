# Payee master (振込先マスター) — schema & reconciliation

The payee master is the single highest-leverage asset in this workflow: it holds
the bank details that OCR can't reliably read (especially the half-width katakana
account-holder name). Once a payee is confirmed, future months only need to match
the payee + supply the new amount — no re-OCR of their account details.

## Where it lives

`zengin/payee-master.csv` — an **agent-level** path (NOT under `users/<user>/…`),
so it persists across threads and months. Maintain it ONLY through the
`data_table` tool (validated, deduped, backed-up). Do not hand-edit it.

A starter template ships at
`skills/zengin/references/payee-master-template.csv`; on first use, seed the master
from it (`data_table` `op:"upsert"` with `seedFromPath` pointing at the
template).

## Bootstrapping it (best → worst source)

1. **A previous 全銀 file** — the strongest seed: it carries the half-width kana
   account-holder names verbatim. Parse it with
   `python3 skills/zengin/scripts/parse_zengin.py --file <prev.txt> --out zengin/master-seed.csv`,
   then `data_table` `op:"upsert"` the rows.
2. **Last month's master CSV** (e.g. `bank_accounts.csv`) — upsert directly.
3. **OCR / extraction** from documents — last resort, per-payee as you process them.

`parse_zengin.py` seeds `payee_key` from the recipient kana and leaves `payee_name`
blank (the bank file has no kanji company name) — fill `payee_name` in from invoices
on the first matched run.

## Columns

| Column | Meaning |
| --- | --- |
| `payee_key` | Stable dedupe key — a normalized payee identifier (e.g. the company name without 株式会社/spaces). The `data_table` `keyColumn`. |
| `payee_name` | Payee/company name as it appears on invoices (請求元). |
| `bank_code` | 4-digit 金融機関コード. |
| `bank_name` | Bank name (kana) — optional; filled from the dataset by code. |
| `branch_code` | 3-digit 支店コード. |
| `branch_name` | Branch name (kana) — optional; filled from the dataset by code. |
| `account_type` | 普通 / 当座. |
| `account_number` | Account number (digits). |
| `recipient_kana` | Account-holder name in katakana (口座名義). |

## Reconciliation each run

1. Extract this month's payees + amounts from the source (the master fills
   everything except the amount).
2. For each extracted payee, `data_table` `op:"lookup"` on `payee_key`
   (or `payee_name`) to pull the stored bank details.
3. For payees NOT in the master, read their bank details from the document
   (`zengin_ocr` with `extract:"zengin"`), confirm the 金融機関/支店コード with
   `zengin_lookup.py`, and `op:"upsert"` them into the master so next month is
   cheaper.
4. Assemble the build rows (master details + this month's amount) and run
   `build_zengin.py`.

Never upsert a payee whose `recipient_kana`, codes, or account number you could
not read with confidence — leave it out and ask, rather than poisoning the master
with a guess.
