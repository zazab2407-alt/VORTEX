import json
R = json.load(open(r"F:\vortex\products\_review\e2e\results\report.json", encoding="utf-8"))
out = []
for p in R["pages"]:
    out.append(f"== [{p['viewport']}] {p['page']}  final={p.get('finalUrl','')}  status={p['status']}")
    imgs = p["images"].get("images", []) if isinstance(p["images"], dict) else []
    if isinstance(p["images"], dict) and "error" in p["images"]:
        out.append(f"   EVAL ERROR: {p['images']['error']}")
    for i in imgs:
        if not i["visible"]:
            continue
        out.append(f"   img src={i['src']} alt={i['alt'][:30]!r} natural={i['natural']} box={i['box']} fit={i['objectFit']} complete={i['complete']} fb={i['fallbackMarker']} whole={i['whole']}")
    for b in (p["images"].get("blocks", []) if isinstance(p["images"], dict) else []):
        out.append(f"   BLOCK label={b['label']!r} box={b['box']} wordmark={b['wordmarkText']!r} fits={b['wordmarkFits']}")
    bad = [r for r in p["imageResponses"] if r["status"] >= 400]
    if bad:
        out.append(f"   IMAGE HTTP ERRORS: {bad}")
    if p["failedRequests"]:
        out.append(f"   FAILED REQUESTS: {p['failedRequests'][:5]}")
    errs = [m for m in p["consoleMsgs"]]
    if errs:
        out.append(f"   CONSOLE ({len(errs)}): " + " | ".join(e[:160] for e in errs[:6]))
open(r"F:\vortex\products\_review\e2e\results\summary.txt", "w", encoding="utf-8").write("\n".join(out) + "\n")
print(len(out))
