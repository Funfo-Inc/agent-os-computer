"""Inspect saved DataForSEO captures and aggregate reviewed brand positions."""
import argparse
import json
import re
import sys
import unicodedata
from collections import defaultdict
from pathlib import Path
from urllib.parse import urlsplit



def read(path):
    return json.loads(Path(path).read_text(encoding="utf-8"))


def rows(value):
    return [item for item in value if isinstance(item, dict)] if isinstance(value, list) else []


def parts(items, field):
    return [item[field] for item in items if isinstance(item.get(field), str) and item[field].strip()]


def answer(engine, result):
    items = rows(result.get("items"))
    if engine == "chatgpt-search":
        texts = [i for i in items if i.get("type") == "chat_gpt_text"]
        body = "\n\n".join(parts(texts, "markdown")) or result.get("markdown")
        refs = rows(result.get("sources")) + [ref for i in texts for ref in rows(i.get("sources"))]
    elif engine == "google-ai-mode":
        overviews = [i for i in items if i.get("type") == "ai_overview"]
        body = "\n\n".join(i.get("markdown") or "\n\n".join(
            element.get("markdown") or element.get("text") or "" for element in rows(i.get("items"))
        ) for i in overviews)
        refs = [ref for i in overviews for block in [i, *rows(i.get("items"))] for ref in rows(block.get("references"))]
    elif engine == "claude-web-search":
        messages = [i for i in items if i.get("type") == "message"]
        sections = [s for msg in messages for s in rows(msg.get("sections")) if s.get("type") == "text"]
        # Sections split a sentence at citation boundaries. Only message breaks add whitespace.
        body = "\n\n".join("".join(parts([s for s in rows(msg.get("sections")) if s.get("type") == "text"], "text")) for msg in messages)
        refs = [ref for s in sections for ref in rows(s.get("annotations"))]
    else:
        raise ValueError(f"Unknown engine: {engine}")
    urls = list(dict.fromkeys(r["url"] for r in refs if isinstance(r.get("url"), str) and r["url"].startswith(("https://", "http://"))))
    return (body or "").strip(), urls


def host(value):
    parsed = urlsplit(value if "://" in value else "//" + value)
    return (parsed.hostname or "").rstrip(".").encode("idna").decode().lower()


def normalized(text):
    return unicodedata.normalize("NFKC", text).casefold()


def visible_text(body):
    # Retain a linked product name but discard numeric citation chips, source
    # host labels, image alt text and link destinations before matching a brand.
    text = re.sub(r"!\[[^\]]*\]\([^\n]*?\)", "", body)
    text = re.sub(r"\[\[\d+\]\]\(https?://[^\s)]*\)", "", text)
    def link(match):
        label = match[1]
        if re.fullmatch(r"(?:[\w-]+\.)+[\w-]+(?:\s*\+\d+)?", label) or label.startswith(("http://", "https://")):
            return ""
        return label
    text = re.sub(r"\[([^\]\n]+)\]\(https?://[^\s)]*\)", link, text)
    return re.sub(r"https?://[^\s)>]+", "", text)


def mentions(text, aliases):
    for alias in aliases:
        token = normalized(alias)
        left = r"(?<![a-z0-9_])" if re.match("[a-z0-9_]", token) else ""
        right = r"(?![a-z0-9_])" if re.search("[a-z0-9_]$", token) else ""
        if re.search(left + re.escape(token) + right, normalized(text)):
            return True
    return False


def inspect(path):
    return inspect_capture(read(path), path)


def inspect_capture(capture, path, keep_original=False):
    settings = capture["settings"]
    row = {k: capture[k] for k in ("prompt", "settings", "batch", "repeat", "started_at")}
    row.update(path=str(path), status=capture["status"], cost_usd=None)
    if capture["status"] != "received":
        row["detail"] = capture.get("detail")
        return row
    response = capture["response"]
    if not isinstance(response, dict):
        return {**row, "status": "unavailable", "detail": "Invalid response envelope"}
    tasks = rows(response.get("tasks"))
    task = tasks[0] if len(tasks) == 1 else {}
    row.update(task_id=task.get("id"), cost_usd=task.get("cost"), status="unavailable")
    results = rows(task.get("result"))
    if response.get("status_code") != 20000 or task.get("status_code") != 20000 or not results:
        row["detail"] = task.get("status_message") or response.get("status_message")
        return row
    result = results[0]
    body, urls = answer(settings["engine"], result)
    if body and task.get("id"):
        if keep_original:
            row["original_answer"] = body
        row.update(status="answered", answer=visible_text(body), citations=urls,
                   model=result.get("model") or result.get("model_name"), observed_at=result.get("datetime"))
    return row


def score(row, brand, reviews):
    text = row["answer"]
    review = reviews.get(row["task_id"], {})
    mentioned = mentions(text, brand["aliases"])
    # A name can also be an ordinary word, or the answer may spell it in a
    # previously unknown way. Require a literal piece of evidence to override.
    if "mentioned" in review and review["mentioned"] != mentioned:
        if type(review["mentioned"]) is not bool or not review.get("quote") or review["quote"] not in text:
            raise ValueError(f'{row["task_id"]}: mention override needs a literal answer quote')
        mentioned = review["mentioned"]
    position = review.get("position")
    shortlist = review.get("shortlist_position")
    if mentioned and "position" not in review:
        raise ValueError(f'{row["task_id"]}: review first-mention order; give a position or explicit null')
    for rank in (position, shortlist):
        if rank is not None and (not mentioned or type(rank) is not int or rank < 1):
            raise ValueError(f'{row["task_id"]}: invalid position')
    if mentioned and (not review.get("quote") or review["quote"] not in text):
        raise ValueError(f'{row["task_id"]}: quote the answer supporting the mention')
    cited = any(host(u) == d or host(u).endswith("." + d) for u in row["citations"] for d in brand["domains"])
    return {"mentioned": mentioned, "domain_cited": cited, "position": position, "shortlist_position": shortlist, "quote": review.get("quote")}


def metrics(group):
    valid = [r for r in group if r["status"] == "answered"]
    ranks = [r["position"] for r in valid if r["position"] is not None]
    counts = {"mentions": sum(r["mentioned"] for r in valid), "citations": sum(r["domain_cited"] for r in valid), "first": ranks.count(1)}
    unresolved = counts["mentions"] - len(ranks)
    rates = {name + "_pct": round(100 * n / len(valid), 1) if valid else None for name, n in counts.items()}
    if unresolved:
        rates["first_pct"] = None
    return {"attempts": len(group), "answers": len(valid), "missing": len(group) - len(valid), **counts,
            **rates, "unresolved_positions": unresolved,
            "ranked_mentions": len(ranks), "average_mention_position": round(sum(ranks) / len(ranks), 2) if ranks else None,
            "reported_cost_usd": round(sum(r["cost_usd"] for r in group if isinstance(r["cost_usd"], (int, float))), 6),
            "attempts_without_cost": sum(r["cost_usd"] is None for r in group)}


def report(paths, brand, reviews):
    if not all(isinstance(brand.get(k), list) and brand[k] and all(isinstance(v, str) and v.strip() for v in brand[k]) for k in ("aliases", "domains")):
        raise ValueError("Brand needs nonempty aliases and domains lists")
    brand = {**brand, "aliases": [a.strip() for a in brand["aliases"]], "domains": [host(d) for d in brand["domains"]]}
    if not all(brand["domains"]):
        raise ValueError("A brand domain is empty")
    records, seen = [], set()
    groups = defaultdict(list)
    for path in dict.fromkeys(paths):
        r = inspect(path)
        if r.get("task_id"):
            if r["task_id"] in seen:
                continue
            seen.add(r["task_id"])
        if r["status"] == "answered":
            r.update(score(r, brand, reviews))
            del r["answer"]  # The unmodified answer stays in the linked capture.
        group = json.dumps([r["prompt"], r["settings"]], sort_keys=True)
        groups[group].append(r)
        records.append(r)
    return {"summary": metrics(records), "by_configuration": [
        {"prompt": g[0]["prompt"], "settings": g[0]["settings"], "observed_models": sorted({r["model"] for r in g if r.get("model")}), **metrics(g)}
        for g in groups.values()], "runs": records}


def score_project_answer(row, owner, competitors, review):
    names = {brand["name"] for brand in competitors}
    per_brand = {}
    for item in (review or {}).get("competitors", []):
        name = item["name"]
        if name not in names or name in per_brand:
            raise ValueError(f"Unknown or duplicate competitor in review: {name}")
        per_brand[name] = item
    results = []
    for index, target in enumerate([owner, *competitors]):
        name = target["name"]
        aliases = list(dict.fromkeys([name, *target["aliases"]]))
        domains = [host(d) for d in target["domains"]]
        if not all(domains):
            raise ValueError(f"{name}: invalid tracked domain")
        if review is None and mentions(row["answer"], aliases):
            row["status"] = "needs_review"
            return row
        observation = (review or {}) if index == 0 else per_brand.get(name, {})
        result = score(row, {"aliases": aliases, "domains": domains}, {row["task_id"]: observation})
        sources = [u for u in row["citations"] if any(host(u) == d or host(u).endswith("." + d) for d in domains)]
        if not domains:
            result["domain_cited"] = None
        results.append({**result, "name": name, "own": index == 0, "cited_urls": sources})
    ranks = [result["position"] for result in results if result["position"] is not None]
    if len(set(ranks)) != len(ranks):
        raise ValueError("Distinct brands cannot share a first-mention position in one answer")
    row.update({key: results[0][key] for key in ("mentioned", "domain_cited", "position", "shortlist_position", "quote")})
    row.update(brand_scores=results, status="answered")
    return row


def main():
    if sys.argv[1:] == ["project"]:
        args = json.load(sys.stdin)
        if "capture" in args:
            row = inspect_capture(args["capture"], args["path"], keep_original=True)
            if row["status"] == "answered":
                score_project_answer(row, args["brand"], args.get("competitors", []), None)
        else:
            row = score_project_answer(args["row"], args["brand"], args.get("competitors", []), args["review"])
        print(json.dumps(row, ensure_ascii=False))
        return
    import dashboard
    cli = argparse.ArgumentParser(description=__doc__)
    sub = cli.add_subparsers(dest="operation", required=True)
    sub.add_parser("inspect").add_argument("capture")
    summary = sub.add_parser("report")
    summary.add_argument("--brand", required=True)
    summary.add_argument("--reviews", required=True)
    summary.add_argument("--html", help="Also save a standalone evidence dashboard at this path")
    summary.add_argument("--locale", choices=dashboard.COPY, default="en")
    summary.add_argument("--timezone", default="UTC")
    summary.add_argument("captures", nargs="+")
    args = cli.parse_args()
    if args.operation == "inspect":
        result = inspect(args.capture)
    else:
        brand = read(args.brand)
        result = report(args.captures, brand, read(args.reviews))
        if args.html:
            html = dashboard.render(result, brand, args.locale, args.timezone, inspect)
            Path(args.html).write_text(html, encoding="utf-8")
    print(json.dumps(result, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    try:
        main()
    except (KeyError, OSError, ValueError) as error:
        sys.exit(str(error))
