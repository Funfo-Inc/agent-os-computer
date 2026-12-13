"""Render a self-contained, offline visibility report from reviewed captures."""
from collections import defaultdict
from datetime import datetime, timedelta
from html import escape
from urllib.parse import urlsplit
from zoneinfo import ZoneInfo

COPY = {
    "en": ["AI search visibility", "Brand mentions", "Own-domain citations", "Mentioned first", "Average mention position",
           "answers", "unavailable", "ranked mentions", "Prompt and settings", "Evidence", "Seven-day mention rate",
           "Observed days only. Each point pools the answers from that day and the previous six calendar days.",
           "Source", "Mention order", "Shortlist position", "No answer", "Reported cost", "attempts without cost", "Unresolved positions"],
    "ja": ["AI検索での露出", "ブランド言及率", "自社ドメイン引用率", "最初に言及された割合", "平均言及順位",
           "回答", "取得できず", "順位を確認できた言及", "質問と計測条件", "回答の根拠", "直近7日間のブランド言及率",
           "観測日のみを表示。各点は当日を含む過去7日間の回答全体から集計しています。",
           "引用元", "言及順", "比較表・一覧の順位", "回答なし", "確認できた費用", "費用不明の試行", "順位不明の言及"],
    "zh-CN": ["AI 搜索可见度", "品牌提及率", "官网引用率", "首位提及率", "平均提及位置",
              "个回答", "次未取得回答", "次可确定位置的提及", "问题与采样设置", "回答依据", "近七天品牌提及率",
              "仅显示有采样的日期。每个点汇总当天及前六个自然日的回答。",
              "引用来源", "提及顺序", "推荐表或列表中的位置", "无回答", "已知费用", "次费用未知", "次提及的位置未知"],
}
ENGINE = {"chatgpt-search": "ChatGPT Search", "google-ai-mode": "Google AI Mode", "claude-web-search": "Claude web-search API"}


def day_of(row, zone):
    text = row["started_at"].replace(" +", "+").replace(" -", "-").replace("Z", "+00:00")
    return datetime.fromisoformat(text).astimezone(zone).date()


def render(report, brand, locale, timezone, inspect):
    t = COPY[locale]
    zone = ZoneInfo(timezone)
    def fmt(v, suffix=""):
        return "—" if v is None else f"{v:g}{suffix}"

    def metric_cells(m):
        return [fmt(m["mentions_pct"], "%"), fmt(m["citations_pct"], "%"), fmt(m["first_pct"], "%"), fmt(m["average_mention_position"])]

    def config(settings):
        return " · ".join(str(v) for v in [
            ENGINE[settings["engine"]], settings.get("location_code"), settings.get("language_code"),
            *settings.get("client", {}).values(), settings.get("model_name"), settings.get("web_search_country_iso_code"),
            {True: "forced search", False: "auto search"}.get(settings.get("force_web_search")),
        ] if v is not None)

    total = report["summary"]
    numerators = [total["mentions"], total["citations"], total["first"]]
    cards = []
    for i, value in enumerate(metric_cells(total)):
        note = f'{numerators[i]} / {total["answers"]}' if i < 3 else f'{total["ranked_mentions"]} {t[7]}'
        cards.append(f'<article><span>{t[i+1]}</span><strong>{value}</strong><small>{note}</small></article>')
    groups = []
    for g in report["by_configuration"]:
        desc = escape(config(g["settings"]))
        cells = "".join(f'<td data-label="{label}">{v}</td>' for label, v in zip(t[1:5], metric_cells(g)))
        groups.append(f'<tr><th>{escape(g["prompt"])}<small>{desc}</small></th><td data-label="{t[5]}">{g["answers"]}/{g["attempts"]}</td>{cells}</tr>')
    days = defaultdict(list)
    evidence = []
    for r in report["runs"]:
        day = day_of(r, zone)
        if r["status"] == "answered":
            days[day].append(r)
            record = inspect(r["path"])
            links = " ".join(f'<a href="{escape(url, quote=True)}" rel="noreferrer">{escape(urlsplit(url).hostname or t[12])}</a>' for url in r["citations"])
            quote = f'<blockquote>{escape(r["quote"])}</blockquote>' if r.get("quote") else ""
            detail = f'<p>{t[13]} {fmt(r["position"])} · {t[14]} {fmt(r["shortlist_position"])}</p>{quote}<pre>{escape(record["answer"])}</pre>{links}'
        else:
            detail = f'<p>{t[15]} · {escape(str(r.get("detail") or r["status"]))}</p>'
        label = f'{day.isoformat()} · {config(r["settings"])} · #{r["repeat"]} · {r["prompt"]}'
        identifier = escape(str(r.get("task_id") or r["batch"]))
        evidence.append(f'<details><summary>{escape(label)}</summary><small>{identifier}</small>{detail}</details>')
    trends = []
    for day in sorted(days):
        window = [r for i in range(7) for r in days.get(day - timedelta(days=i), [])]
        n = sum(r["mentioned"] for r in window)
        trends.append(f'<li><time>{day.isoformat()}</time><meter min="0" max="1" value="{n / len(window)}"></meter><b>{n}/{len(window)}</b></li>')
    trend = f'<section><h2>{t[10]}</h2><p>{t[11]}</p><ul>{"".join(trends)}</ul></section>' if len(trends) > 1 else ""
    title = escape(brand["aliases"][0]) + " · " + t[0]
    return f"""<!doctype html><html lang="{locale}"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>{title}</title><style>
:root{{font:16px/1.5 system-ui,sans-serif;color:#153c37;background:#f3f8f5}}body{{max-width:1050px;margin:0 auto;padding:clamp(16px,4vw,48px)}}
h1{{font-size:clamp(25px,4vw,42px);line-height:1.15}}h2{{font-size:19px;margin-top:30px}}main{{display:grid;grid-template-columns:repeat(auto-fit,minmax(155px,1fr));gap:10px}}
article,section,details{{background:white;border:1px solid #c9d9d1;border-radius:10px;padding:14px}}strong,small{{display:block}}strong{{font-size:32px}}small,p{{color:#4d6159}}
section{{margin-top:18px}}section h2{{margin:0}}.scroll{{overflow-x:auto}}table{{border-collapse:collapse;width:100%;font-variant-numeric:tabular-nums}}th,td{{padding:9px;border-bottom:1px solid #dce6df;text-align:left}}th small{{font-weight:400}}
ul{{padding:0}}li{{display:flex;align-items:center;gap:12px;list-style:none}}meter{{flex:1;accent-color:#087462}}details{{margin:6px 0}}summary{{cursor:pointer}}pre{{white-space:pre-wrap;overflow-wrap:anywhere;font:inherit}}a{{color:#016a56;display:inline-block;margin:3px}}
blockquote{{border-inline-start:3px solid #78ab94;margin:8px 0;padding-inline-start:12px}}
@media(max-width:620px){{thead{{position:absolute;clip-path:inset(50%);width:1px;height:1px;overflow:hidden}}table,tbody,tr,td,th{{display:block}}
tbody tr{{padding:10px 0;border-bottom:1px solid #dce6df}}tbody th,tbody td{{border:0;padding:3px 0}}tbody td{{display:flex;justify-content:space-between;gap:12px}}tbody td::before{{content:attr(data-label);color:#4d6159}}}}
</style><h1>{title}</h1><p>{total["answers"]} {t[5]} · {total["missing"]} {t[6]} · {total["unresolved_positions"]} {t[18]} · {escape(timezone)}</p>
<main>{''.join(cards)}</main>{trend}<section class="scroll"><h2>{t[8]}</h2><table><thead><tr><th>{t[8]}</th><th>{t[5]}</th>{''.join(f'<th>{label}</th>' for label in t[1:5])}</tr></thead><tbody>{''.join(groups)}</tbody></table></section>
<h2>{t[9]}</h2>{''.join(evidence)}<p>{t[16]} USD {total['reported_cost_usd']:.6f} · {total['attempts_without_cost']} {t[17]}</p></html>"""
