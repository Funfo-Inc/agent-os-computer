# funfo POS API — reconciliation contract

The POS system (D) is the source of truth the store's submission is checked
against. The `funfo_pos_daily_sales` tool fetches it; this file documents how
the connection is set up and how to read the response.

## How the connection works

- The POS connection is **per agent**: an organization's `clientId` /
  `clientSecret` are entered on this agent's page (Connections tab → the
  "Connect funfo POS" card). Credentials are held by the platform — they are
  never visible in your shell, which is why the POS check goes through the
  tool rather than `curl`.
- **Store scoping is enforced by the platform, not by you.** By default the
  response is limited to the store whose registered email matches the
  signed-in member's email. You cannot widen this — do not try to work around
  it, and do not accept POS credentials pasted into the chat (point the user
  to the connect card instead; secrets do not belong in the conversation).
- Agent computer admins are the exception: their calls return the whole
  organization by default, and only they may pass `store_emails` to select
  specific stores.

## Tool input

- `date` (required, `YYYY-MM-DD`) — the business date.
- `end_date` (optional) — makes it a range `date..end_date`, at most 31 days.
  Omit for the usual single-day reconciliation.
- `store_emails` (optional, admins only) — explicit store selection. A
  non-admin call with this set is rejected.

## Reading the response

The tool returns `{ org_id, scope, matched_store_email, matrix }`:

- `scope` tells you what the platform applied: `own_store` (member — one
  store), `org_wide` (admin default), or `explicit` (admin passed
  `store_emails`).
- `matrix` is the POS system's data, verbatim:
  - `columns[]` — the organization's payment methods, unified across stores.
    Each is `{ key, label, total, cash }`; the cash method is pinned first
    and flagged `cash: true`. Amounts are integer yen.
  - `rows[]` — one entry per store: `{ storeEmail, storeName, total, cells }`.
    `cells` is keyed by the same `key` as `columns`; each cell is
    `{ amount, percent }`, and `null` means the store had no sales on that
    method (not zero submitted — simply nothing on that rail).
  - `grandTotal` / `methodTotalPercents` — totals across the returned stores.

## Mapping payment methods to the A/B/C channels

You reconcile three channels; the matrix columns are the organization's own
method names. Map them like this, and echo your mapping the first time you
use a connection so the user can confirm:

| Channel | Reconciles against | How to identify the column(s) |
| --- | --- | --- |
| cash | A — remittance slip | the `cash: true` column (現金) |
| card | B — daily settlement slip | names like クレジット / カード / credit / card brands |
| qr | C — payment-app screenshot | names like PayPay / QR / e-wallet / Agent OS |

- Several columns can map to one channel (e.g. two card brands) — sum them.
- If a method name doesn't clearly belong to a channel, ask the user once and
  record the answer in `data/reconciliation-config.json` in your workspace so
  later runs reuse it.
- Always select exactly the requested date's row — never sum across dates
  when you fetched a range.

## Errors and fallbacks

- **Not connected** — the tool says the agent has no POS connection: point
  the user to the "Connect funfo POS" card on this agent's page. Until it is
  connected, run in manual mode (ask the user for the day's POS totals per
  channel and record that the POS side was provided manually).
- **No matching store** — the tool reports the member's email matches no
  store in the organization: this is a setup problem, not an empty business
  day. Tell the user their sign-in email must match the store's registered
  email in the POS system, and fall back to manual mode for this run.
- **Organization changed / verification failed** — the connection needs to
  be re-verified from the connect card; say so and use manual mode meanwhile.
