# 全銀フォーマット 総合振込 — record layout (reference)

The 総合振込 (general transfer) file is a sequence of **fixed-length 120-byte
records**, encoded in **CP932 (Shift_JIS)**. Name fields use **half-width
katakana** (半角カナ). `build_zengin.py` produces this layout; this file documents
it so you can verify the output and understand rejections.

There are four record types, in order:

```
1 header  (ヘッダーレコード)        — exactly one
2 data    (データレコード)          — one per transfer
8 trailer (トレーラーレコード)      — exactly one
9 end     (エンドレコード)          — exactly one
```

Records are joined with CRLF by default (`--line-ending crlf`).

## Allowed characters in name fields

Half-width katakana (`ｱ`–`ﾝ`, `ﾞ`, `ﾟ`), digits `0-9`, uppercase `A-Z`, space, and
`( ) ｢ ｣ . - / ,`. Anything else (kanji, full-width punctuation, lowercase) is
**not** allowed — `build_zengin.py` converts what it can (hiragana→katakana,
full-width→half-width, lowercase→upper) and **rejects** a row whose name still
contains a disallowed character rather than dropping it silently.

## Header record (120 bytes)

| Pos | Len | Field | Notes |
| --- | --- | --- | --- |
| 1 | 1 | データ区分 | `"1"` |
| 2 | 2 | 種別コード | `"21"` (総合振込) |
| 4 | 1 | コード区分 | `"0"` (JIS) |
| 5 | 10 | 委託者コード | numeric, zero-padded |
| 15 | 40 | 委託者名 | half-width kana |
| 55 | 4 | 取組日 | `MMDD` |
| 59 | 4 | 仕向銀行番号 | originator bank code |
| 63 | 15 | 仕向銀行名 | half-width kana |
| 78 | 3 | 仕向支店番号 | originator branch code |
| 81 | 15 | 仕向支店名 | half-width kana |
| 96 | 1 | 預金種目 | `1`=普通 `2`=当座 |
| 97 | 7 | 口座番号 | numeric, zero-padded |
| 104 | 17 | ダミー | spaces |

## Data record (120 bytes) — one per transfer

| Pos | Len | Field | Notes |
| --- | --- | --- | --- |
| 1 | 1 | データ区分 | `"2"` |
| 2 | 4 | 被仕向銀行番号 | 金融機関コード |
| 6 | 15 | 被仕向銀行名 | half-width kana |
| 21 | 3 | 被仕向支店番号 | 支店コード |
| 24 | 15 | 被仕向支店名 | half-width kana |
| 39 | 4 | 手形交換所番号 | `"0000"` (unused) |
| 43 | 1 | 預金種目 | `1`=普通 `2`=当座 `4`=貯蓄 |
| 44 | 7 | 口座番号 | numeric, zero-padded |
| 51 | 30 | 受取人名 | half-width kana |
| 81 | 10 | 振込金額 | numeric, zero-padded, yen |
| 91 | 1 | 新規コード | `"0"` |
| 92 | 10 | 顧客コード1 | spaces |
| 102 | 10 | 顧客コード2 | spaces |
| 112 | 1 | 振込区分 | `"7"` (電信振込; `"8"` = 文書振込) |
| 113 | 1 | 識別表示 | space |
| 114 | 7 | ダミー | spaces |

## Trailer record (120 bytes)

| Pos | Len | Field | Notes |
| --- | --- | --- | --- |
| 1 | 1 | データ区分 | `"8"` |
| 2 | 6 | 合計件数 | count of data records |
| 8 | 12 | 合計金額 | sum of 振込金額 |
| 20 | 101 | ダミー | spaces |

## End record (120 bytes)

| Pos | Len | Field | Notes |
| --- | --- | --- | --- |
| 1 | 1 | データ区分 | `"9"` |
| 2 | 119 | ダミー | spaces |

## Verifying a built file

- Every record (line) must be **120 bytes** in CP932 (`build_zengin.py` asserts this).
- The trailer's 合計件数 must equal the number of data records, and 合計金額 the sum
  of their amounts — check both against the source before sending.
- The `.preview.txt` companion is a human-readable dump; the `.rejected.csv`
  companion lists every row that was left out and why.
