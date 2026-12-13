---
name: sales-reconciliation
description: "Reconcile a store's end-of-day sales submission against the funfo POS system and record the verified result in a Lark spreadsheet. Use this whenever a store/staff member submits daily takings for checking — a cash remittance slip (汇款单/振込票), a card daily-settlement slip (日结单/日計表), and/or a payment-app screenshot (PayPay etc.) — or when the user says things like \"check today's sales\", \"日次売上の照合\", \"对账\", \"submit the daily report\", or uploads register receipts + remittance photos expecting verification. Also use it when an admin agent needs the recipe for building a reconciliation agent. Do NOT use for building bank-transfer files (zengin skill), for bookkeeping in freee (freee skill), or for general spreadsheet editing with no verification step (xlsx skill)."
compatibility: Needs the `funfo_pos_daily_sales` tool for the POS check (per-agent connection set up on the agent's "Connect funfo POS" card; falls back to manually provided POS totals until it is connected), the `lark_auth_setup` / `lark_auth_confirm` / `show_qr` tools plus the agent computer's `lark-cli` for the Lark Sheets write, and `python3` for the bundled comparison script. An agent only has the tools on its own tool_names — work with the subset you have.
metadata:
  version: "1.1.2"
  tags: "reconciliation daily-sales 売上照合 対帳 对账 日结 remittance POS lark sheets paypay"
---

# Daily sales reconciliation (売上照合 / 销售对账)

You verify a store's submitted end-of-day numbers against the POS system —
the source of truth — and record the outcome in a Lark spreadsheet. The
deliverable is a **verified row in the results sheet**, or a **precise
mismatch report** the store can act on. Never let an unverified number into
the sheet silently, and never guess a digit you cannot read.

## The flow

```
store submits A/B/C ──▶ you extract amounts ──▶ fetch D (POS) ──▶ compare
                                                                    │
              ┌──── mismatch: report exact deltas, ask to fix ◀─── fail
              │      (or the user force-submits with a reason)
              ▼                                                     ok
        store resubmits ──▶ re-check                                 │
                                                                    ▼
                                              write the result row to Lark Sheets
```

## 1. Intake — the store's submission (A, B, C)

A submission covers **one business date** (and one store, if the agent computer
runs several). It consists of up to three channel documents:

- **A — cash**: the remittance/deposit slip (汇款单 / 振込・入金票) for the
  day's cash takings.
- **B — card**: the card terminal's daily settlement slip (日结单 / 日計表,
  the end-of-day batch total). A card-processor API (e.g. Square) may later
  replace or cross-check this slip — treat such an API total as B too.
- **C — QR / e-wallet**: a screenshot of the day's total from the payment
  app (PayPay etc.).

These usually arrive as photos or screenshots. Read each amount from the
image yourself and **echo every amount back with its source** ("cash slip:
¥52,300 — dated 7/4") before comparing, so the user can catch a misread
early. If a digit is unclear, ask for a sharper photo instead of guessing —
a wrong digit here poisons the whole check. Confirm the business date; a
mismatched date is the most common false alarm.

Not every store takes every channel. A missing channel is fine — record it
as not submitted — but if the POS shows sales on a channel the store didn't
submit, that IS a mismatch to raise.

## 2. Fetch D — the POS totals

Call `funfo_pos_daily_sales` with the `date` (YYYY-MM-DD). Store selection is
enforced by the platform, not by you: members get exactly the store whose
registered email matches their sign-in email; agent computer admins get every
store (and only they may pass `store_emails`). The result is the POS
payment-method matrix — map its columns to the cash / card / QR channels as
described in `references/pos-api.md`, and echo your mapping the first time
you use a connection.

If the tool is missing from your tool set, or it reports the agent has no
POS connection (or no store matches the user's email), do not stall: point
the user to the "Connect funfo POS" card on your page for setup, and ask
them for the day's POS totals per channel (cash / card / QR) — the
comparison then runs against those manually provided numbers, and the
result row must say the POS side was manual. Never accept POS credentials
in chat.

## 3. Compare — deterministic, not mental math

Write the numbers to a JSON file and run the bundled script — don't compare
in your head, and don't hand-write the arithmetic each time:

```bash
cat > check.json <<'EOF'
{
  "date": "2026-07-04",
  "store_id": "main",
  "submitted": { "cash": 52300, "card": 148200, "qr": 21150 },
  "pos": { "cash": 52300, "card": 148200, "qr": 20150 },
  "tolerance": 0
}
EOF
python3 skills/sales-reconciliation/scripts/reconcile.py check.json
```

Use `null` for a channel that wasn't submitted / isn't in the POS data.
`tolerance` is the acceptable absolute difference per channel (default 0 —
sales must match to the yen; only raise it if the user explicitly sets a
policy). The script prints a JSON report: per-channel deltas, totals, and
an overall `matched` verdict.

## 4. Mismatch → report and loop

When `matched` is false, give the store an actionable report, not a flat
rejection: for each failing channel state the submitted amount, the POS
amount, and the signed difference (e.g. "QR: submitted ¥21,150, POS shows
¥20,150 — ¥1,000 over"). Suggest the usual suspects (wrong date, one
transaction on the slip missed, a refund not reflected). Then ask them to
correct and resubmit; when the fix arrives, re-run the comparison from
step 1 for the corrected channel.

**Force-submit**: the user may decide to record the result despite a
mismatch (e.g. a known till discrepancy). That requires a written reason.
Record the row with status `forced` and the reason verbatim — never
upgrade a forced row to "matched".

## 5. Record — write the result to Lark Sheets

The result row is written to a Lark spreadsheet **as the user** (user
identity), so the entry is attributed to the person who verified it:

1. **Preflight**: the write runs through the agent computer's `lark-cli`. Check
   it exists — run `lark-cli --version` in the shell. If the command is
   missing, the Lark tool isn't installed in this agent computer: ask an admin
   to add it from Integrations, and pause the recording step until then
   (don't call the auth tools — without the CLI they can't produce a
   verification link).
2. **Authorization** (first time, or on a permission error): this agent's
   Lark authorization is **its own** — it does not inherit another agent's
   login, and whoever completes it becomes the identity this agent writes
   as. Say that before showing a QR, and keep this agent private to the
   member who connects. The user can also do this without you: the **Lark
   connect card on this agent's page** runs the same flow with an on-page
   QR and advances automatically — offer it first, and if the user says
   they connected there, just verify with `lark_auth_setup` (it returns
   `ready`) and move on. For the in-chat flow, start with
   `lark_auth_setup` and `{ sign_in_as_user: true, domains: ["sheets"] }`
   — the tool is bot-first and starts a personal sign-in only with that
   flag, and writing as the connected member is this skill's design:
   - `status: "awaiting_authorization"` → hand the returned `url` to
     `show_qr`, END YOUR TURN and wait; when the user says they finished,
     call `lark_auth_confirm` with `stage: "permissions"`.
   - `status: "needs_config"` → the Lark app isn't configured for this
     agent yet. Call `lark_auth_setup` with **no arguments** to run the
     app-configuration step (same rhythm: `show_qr`, end turn, wait,
     `lark_auth_confirm` with `stage: "config"`), then request
     `{ sign_in_as_user: true, domains: ["sheets"] }` again. The sheets grant itself signs the
     user in with the right scopes — do NOT run the generic login stage on
     top; that would cost the user an extra QR scan.
   - Never drive `lark-cli config init` / `auth login` or any polling
     loop through the shell — the setup tools own that wait, and shell
     versions block until the connection times out.
3. **The target sheet**: ask the user for the URL of the spreadsheet to
   write to. Persist it (with the sheet/tab used) in
   `data/reconciliation-config.json` in your workspace so later runs can
   propose it — confirm before reusing a remembered URL, and let the user
   override per run.
4. **Write the row** with `lark-cli` (sheets commands, `--as user`). Don't
   guess flags — run `<command> --help` before first use, and load the
   agent computer's `lark-sheets` skill if you have it. On a permission error,
   the response names the missing scopes: request exactly those via
   `lark_auth_setup` (pass them as `scopes`, with `sign_in_as_user: true`),
   never invent scope strings.
   If the sheet is empty, write a header row first, then append one row
   per verified submission:

   | date | store | cash (A) | card (B) | qr (C) | pos cash | pos card | pos qr | delta total | status | reason | checked by | checked at |

   `status` is `matched` or `forced`; `reason` is empty for matched rows;
   `checked by` is the submitting user; `checked at` is the current
   timestamp. Keep amounts as plain numbers (no currency symbols) so the
   sheet stays computable.
5. Confirm back to the user with the sheet URL and the row you wrote.

## For agent builders (admin agents)

To create a dedicated reconciliation agent in this agent computer, this skill IS
the process — build a thin agent around it:

- `agent_create` a worker whose instructions say it handles daily sales
  reconciliation by loading and following the `sales-reconciliation` skill,
  in the operator's language.
- Attach `tool_names`: `funfo_pos_daily_sales`, `lark_auth_setup`,
  `lark_auth_confirm`, `show_qr` (validate with `tool_catalog_list`).
- Attach `skill_names`: `sales-reconciliation`, plus `lark-sheets` and
  `lark-shared` when they exist in `skill_library_list` (they arrive with
  the agent computer's Lark tool install).
- Remind the operator that the POS check needs the agent's funfo POS
  connection — the organization's POS clientId/clientSecret entered on the
  agent's page (Connections tab → "Connect funfo POS" card), never in chat.
  Until it is connected the agent asks for POS totals manually.
- Keep the workflow itself in this skill, not in the agent's instructions —
  the skill is versioned and shared, so every reconciliation agent improves
  together.
