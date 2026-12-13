# Originator / 委託者 config (header record source)

The header record (ヘッダーレコード) of a 総合振込 file describes **your company**
as the transfer originator. You must collect this once and reuse it every month —
it does not change between runs (except `transfer_date`).

Persist it at the agent-level path `zengin/originator.json` (a template lives at
`skills/zengin/references/originator-template.json`). On first use, ask the user
for the fields below and write the file; on later runs, read it back and only ask
for the `transfer_date`.

| Field | 項目 | Ask? | Notes |
| --- | --- | --- | --- |
| `consignor_code` | 委託者コード | **ask** | 10 digits, assigned by your bank |
| `consignor_name` | 振込依頼人名カナ (委託者名) | **ask** | half-width katakana |
| `bank_code` | 仕向銀行コード | **ask** | 4 digits |
| `branch_code` | 仕向支店コード | **ask** | 3 digits |
| `account_type` | 預金種目 | **ask** | `1`=普通, `2`=当座 |
| `account_number` | 口座番号 | **ask** | up to 7 digits |
| `bank_name` | 仕向銀行名カナ | auto | filled from `bank_code` via the dataset; just confirm |
| `branch_name` | 仕向支店名カナ | auto | filled from `branch_code` via the dataset; just confirm |
| `transfer_date` | 取組日 | **per run** | `MMDD`; not stored |
| `type_code` | 種別コード | default | `21` (総合振込) |

`build_zengin.py` reads this JSON as `--originator`. If `bank_name` / `branch_name`
are omitted it fills them from the bundled zengin-code dataset by code, so you only
need the codes plus 委託者コード, 依頼人名カナ, 預金種目, and 口座番号.
