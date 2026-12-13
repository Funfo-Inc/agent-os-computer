# html-design — patterns

Copy the shell, then drop in the shape that fits the content. Every snippet
assumes the token block from `SKILL.md` §3 is on the page. Classes are short on
purpose — a chat block has 32 KB to spend, and half of that should be content.

## Document shell (standalone file)

```html
<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Acme × Lucy — placement conversation</title>
<style>
:root{--bg:#fff;--fg:#1c1c1e;--muted:#6b7280;--card:#f6f6f8;--line:#e4e4e7;--accent:#2f6fed;--accent-soft:#e8f0fe;--accent-line:#c7d7fb;--ok:#15803d;--warn:#b45309;--bad:#b91c1c}
html.dark{--bg:#1c1c1f;--fg:#fafafa;--muted:#a1a1aa;--card:#26262b;--line:#3f3f46;--accent:#7aa5f8;--accent-soft:#1f2a44;--accent-line:#2f3f66;--ok:#4ade80;--warn:#fbbf24;--bad:#f87171}
@media (prefers-color-scheme:dark){html:not(.light){--bg:#1c1c1f;--fg:#fafafa;--muted:#a1a1aa;--card:#26262b;--line:#3f3f46;--accent:#7aa5f8;--accent-soft:#1f2a44;--accent-line:#2f3f66;--ok:#4ade80;--warn:#fbbf24;--bad:#f87171}}
*{box-sizing:border-box}
body{margin:0;padding:24px;background:var(--bg);color:var(--fg);font:14px/1.6 ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif}
.wrap{max-width:840px;margin:0 auto}
.eyebrow{color:var(--accent);font-size:11px;font-weight:700;letter-spacing:.08em;text-transform:uppercase}
h1{font-size:22px;font-weight:700;letter-spacing:-.01em;margin:4px 0 6px}
.sub{color:var(--muted);margin:0 0 18px}
h2{font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.08em;color:var(--muted);margin:20px 0 8px}
.card{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:12px 14px}
.status{margin-top:18px;background:color-mix(in srgb,var(--accent) 10%,var(--bg));border:1px solid var(--accent-line);border-radius:14px;padding:12px 14px}
.status b{display:block;margin-bottom:4px}
.legend{display:flex;gap:14px;flex-wrap:wrap;font-size:12px;color:var(--muted);margin:0 0 16px}
.pip{display:inline-block;width:9px;height:9px;border-radius:50%;margin-right:6px;vertical-align:-1px}
@media (max-width:520px){body{padding:14px}h1{font-size:19px}}
</style>
</head>
<body><main class="wrap">
<div class="eyebrow">Acme Kyoto · Summer internship</div>
<h1>Conversation between Acme and Lucy Grant</h1>
<p class="sub">Reconstructed from 5 forwarded emails · June – August 2026</p>
<!-- legend, sections, status -->
</main></body>
</html>
```

For a profile card (`agent-profile`), send only what goes inside `<body>` plus
the `<style>` (drop the doctype/head and the `@media` twin, keep `html.dark`).

## Message thread

Two parties: left and right. More than two: all left, name coloured per party.

```html
<style>
.day{display:flex;align-items:center;gap:10px;color:var(--muted);font-size:11px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;margin:18px 0 10px}
.day:before,.day:after{content:"";flex:1;border-top:1px solid var(--line)}
.msg{max-width:78%;margin:0 0 10px;background:var(--card);border:1px solid var(--line);border-radius:14px;padding:10px 13px}
.msg.right{margin-left:auto;background:var(--accent-soft);border-color:var(--accent-line)}
.msg .hd{display:flex;justify-content:space-between;gap:12px;font-size:12px;margin-bottom:4px}
.msg .who{font-weight:700;color:var(--p1)}
.msg.right .who{color:var(--p2)}
.msg .at{color:var(--muted);white-space:nowrap}
.msg p{margin:0 0 6px}.msg p:last-child{margin:0}
.msg details{margin-top:6px;font-size:12px;color:var(--muted)}
.msg summary{cursor:pointer}
:root{--p1:#6b4eff;--p2:#007f63}html.dark{--p1:#a996ff;--p2:#52d5ad}
</style>
<div class="day">Thu 18 Jun 2026</div>
<div class="msg"><div class="hd"><span class="who">Hana Sato · Acme</span><span class="at">17:37</span></div>
<p>Could we meet again next week at the suggested time frame?</p>
<details><summary>Quoted earlier message</summary><p>…</p></details></div>
<div class="msg right"><div class="hd"><span class="who">Lucy Grant</span><span class="at">18:02</span></div>
<p>That time works for me, I look forward to meeting with you then!</p></div>
```

## Timeline rail

```html
<style>
.tl{position:relative;padding-left:24px;margin:0}
.tl:before{content:"";position:absolute;left:6px;top:8px;bottom:8px;border-left:2px solid var(--line)}
.ev{position:relative;margin:0 0 14px}
.ev:before{content:"";position:absolute;left:-23px;top:6px;width:10px;height:10px;border-radius:50%;background:var(--accent);box-shadow:0 0 0 3px var(--bg)}
.ev .when{font-size:11px;font-weight:700;color:var(--muted);letter-spacing:.06em;text-transform:uppercase;margin-bottom:3px}
.ev .body{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:9px 12px}
.ev.milestone:before{background:var(--ok)}
.ev.milestone .body{background:color-mix(in srgb,var(--ok) 9%,var(--bg));border-color:color-mix(in srgb,var(--ok) 35%,var(--line))}
</style>
<div class="tl">
<div class="ev"><div class="when">11 Aug 2026</div><div class="body"><b>Acme → Lucy</b> — asks for an updated résumé and a self-introduction video.</div></div>
<div class="ev milestone"><div class="when">20 Aug 2026</div><div class="body"><b>Placement confirmed</b> — Acme introduces Lucy to Agent OS; contract to follow.</div></div>
</div>
```

## Stat tiles

```html
<style>
.stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px}
.stat{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:10px 12px}
.stat .l{font-size:11px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:var(--muted)}
.stat .v{font-size:22px;font-weight:700;letter-spacing:-.01em;font-variant-numeric:tabular-nums;margin:2px 0}
.delta{display:inline-block;font-size:11px;font-weight:600;border-radius:999px;padding:1px 8px;background:color-mix(in srgb,var(--ok) 14%,var(--bg));color:var(--ok)}
.delta.down{background:color-mix(in srgb,var(--bad) 12%,var(--bg));color:var(--bad)}
</style>
<div class="stats">
<div class="stat"><div class="l">Emails</div><div class="v">6</div><span class="delta">5 in one case</span></div>
<div class="stat"><div class="l">Days open</div><div class="v">72</div><span class="delta down">−3 vs last intake</span></div>
</div>
```

## Comparison table

```html
<style>
.cmp{width:100%;border-collapse:separate;border-spacing:0;font-size:13px;border:1px solid var(--line);border-radius:12px;overflow:hidden}
.cmp th,.cmp td{padding:8px 10px;border-bottom:1px solid var(--line);text-align:left;vertical-align:top}
.cmp thead th{font-size:11px;text-transform:uppercase;letter-spacing:.06em;color:var(--muted);background:var(--card)}
.cmp tr:last-child td{border-bottom:0}
.cmp .pick{background:var(--accent-soft)}
.cmp .ok{color:var(--ok);font-weight:700}.cmp .no{color:var(--muted)}
</style>
<table class="cmp">
<thead><tr><th></th><th>Option A</th><th class="pick">Option B · recommended</th></tr></thead>
<tbody>
<tr><th>Setup</th><td class="ok">✓ none</td><td class="pick ok">✓ none</td></tr>
<tr><th>Works offline</th><td class="no">–</td><td class="pick ok">✓</td></tr>
</tbody>
</table>
```

## Data table

```html
<style>
.tbl{width:100%;border-collapse:collapse;font-size:13px}
.tbl th{position:sticky;top:0;background:var(--card);font-size:11px;text-transform:uppercase;letter-spacing:.06em;color:var(--muted);text-align:left;padding:8px 10px;border-bottom:1px solid var(--line)}
.tbl td{padding:7px 10px;border-bottom:1px solid var(--line)}
.tbl tr:nth-child(even) td{background:color-mix(in srgb,var(--card) 60%,var(--bg))}
.tbl .num{text-align:right;font-variant-numeric:tabular-nums;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px}
.tbl .empty{text-align:center;color:var(--muted);padding:24px}
.scroll{overflow-x:auto;border:1px solid var(--line);border-radius:12px}
</style>
<div class="scroll"><table class="tbl">
<thead><tr><th>Date</th><th>Item</th><th class="num">Amount</th></tr></thead>
<tbody><tr><td>2026-08-20</td><td>Placement confirmed</td><td class="num">—</td></tr></tbody>
</table></div>
```

Wide tables scroll inside `.scroll`; the page itself never scrolls sideways.

## Full-text document card (emails, letters, forwarded threads)

```html
<style>
.doc{background:var(--card);border:1px solid var(--line);border-radius:14px;overflow:hidden;margin:0 0 12px}
.doc .hd{display:grid;grid-template-columns:72px 1fr;gap:2px 10px;padding:10px 14px;background:color-mix(in srgb,var(--accent) 8%,var(--bg));border-bottom:1px solid var(--line);font-size:12px}
.doc .hd dt{color:var(--muted)}.doc .hd dd{margin:0;overflow-wrap:anywhere}
.doc .hd .subj{grid-column:1/-1;font-size:14px;font-weight:700;margin-top:4px}
.doc .body{padding:12px 14px;white-space:pre-wrap;overflow-wrap:anywhere}
.doc details{border-top:1px solid var(--line);padding:8px 14px;font-size:12px;color:var(--muted)}
.doc details[open]{color:var(--fg)}
.doc summary{cursor:pointer;font-weight:600;color:var(--muted)}
.idx{margin:0 0 16px;padding:0;list-style:none;display:grid;gap:4px;font-size:13px}
.idx a{color:var(--accent);text-decoration:none}
</style>
<ol class="idx"><li><a href="#d1">1 · Rescheduling our pre-placement meeting</a></li></ol>
<article class="doc" id="d1">
<dl class="hd"><dt>From</dt><dd>Hana Sato &lt;hsato@example.com&gt;</dd><dt>To</dt><dd>Lucy Grant</dd><dt>Date</dt><dd>Fri 19 Jun 2026, 20:31</dd><dd class="subj">Rescheduling Our Pre-Placement Meeting</dd></dl>
<div class="body">Dear Lucy,

Thank you again for your time today! …</div>
<details><summary>Signature</summary><div class="body">HANA SATO // ACME …</div></details>
<details><summary>Quoted earlier messages (3)</summary><div class="body">On Thu, Jun 18, 2026 …</div></details>
</article>
```

Build it from the source text, never by pasting the source text:

```python
import html, re
from urllib.parse import urlparse, parse_qs, unquote

def unwrap(url: str) -> str:
    """Link-protection wrappers → the address the sender actually wrote."""
    u = urlparse(url)
    q = parse_qs(u.query)
    if u.netloc.endswith("linkprotect.cudasvc.com") and q.get("a"):
        return unquote(q["a"][0])
    if u.netloc.endswith("safelinks.protection.outlook.com") and q.get("url"):
        return q["url"][0]
    m = re.match(r"https?://urldefense\.com/v3/__(.+?)__", url)
    return m.group(1) if m else url

QUOTE_START = re.compile(r"^(On .+ wrote:|-{5,} Forwarded message -{5,}|\*?差出人:\*?.*|From: .+)$", re.M)
SIG_START = re.compile(r"^(-- |─{8,}|HANA SATO // ACME)$", re.M)   # add the sender's own markers

def split(body: str) -> tuple[str, str | None, str | None]:
    """main text, signature, quoted history — each escaped, links unwrapped."""
    body = re.sub(r"<(https?://[^>]+)>", lambda m: "<" + unwrap(m.group(1)) + ">", body)
    quoted = None
    if (m := QUOTE_START.search(body)):
        body, quoted = body[:m.start()], body[m.start():]
    sig = None
    if (m := SIG_START.search(body)):
        body, sig = body[:m.start()], body[m.start():]
    esc = lambda s: html.escape(s.strip()) if s and s.strip() else None
    return esc(body) or "", esc(sig), esc(quoted)
```

The reader still gets every byte — the signature and the quoted history are one
click away — but the page opens on the sentences that matter.

## Pills, pips, chips, legend

```html
<style>
.pill{display:inline-block;border-radius:999px;padding:2px 9px;font-size:11px;font-weight:600;background:var(--accent-soft);color:var(--accent);border:1px solid var(--accent-line)}
.pill.ok{background:color-mix(in srgb,var(--ok) 14%,var(--bg));color:var(--ok);border-color:color-mix(in srgb,var(--ok) 35%,var(--line))}
.pill.warn{background:color-mix(in srgb,var(--warn) 14%,var(--bg));color:var(--warn);border-color:color-mix(in srgb,var(--warn) 35%,var(--line))}
.pill.bad{background:color-mix(in srgb,var(--bad) 12%,var(--bg));color:var(--bad);border-color:color-mix(in srgb,var(--bad) 35%,var(--line))}
.row{display:flex;align-items:center;gap:10px;padding:8px 0;border-bottom:1px solid var(--line)}
.row:last-child{border-bottom:0}.row .grow{flex:1}
</style>
<div class="legend"><span><i class="pip" style="background:var(--p1)"></i>Acme</span><span><i class="pip" style="background:var(--p2)"></i>Lucy</span></div>
<div class="row"><i class="pip" style="background:var(--ok)"></i><span class="grow">Safety inspection form</span><span class="pill ok">Completed</span></div>
<div class="row"><i class="pip" style="background:var(--warn)"></i><span class="grow">Internship contract</span><span class="pill warn">Not seen</span></div>
```

## Steps along a rail

```html
<style>
.steps{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:10px;counter-reset:s}
.step{position:relative;background:var(--card);border:1px solid var(--line);border-radius:12px;padding:12px 12px 12px 40px}
.step:before{counter-increment:s;content:counter(s);position:absolute;left:12px;top:11px;width:20px;height:20px;border-radius:50%;background:var(--accent-soft);color:var(--accent);border:1px solid var(--accent-line);font-size:11px;font-weight:700;display:grid;place-items:center}
.step b{display:block;margin-bottom:2px}
.step span{font-size:12px;color:var(--muted)}
</style>
<div class="steps">
<div class="step"><b>Interview</b><span>Acme rehearses with the student</span></div>
<div class="step"><b>Materials</b><span>résumé + intro video</span></div>
<div class="step"><b>Placement</b><span>host confirmed, contract sent</span></div>
</div>
```

## Print (files only)

```html
<style>
@media print{body{padding:0;background:#fff;color:#000}.card,.doc,.msg,.ev .body{break-inside:avoid;box-shadow:none}details{display:block}details>*{display:block}summary{display:none}}
</style>
```

Printing opens every fold so the paper copy is complete.
