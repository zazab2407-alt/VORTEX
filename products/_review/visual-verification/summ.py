import json
R = json.load(open(r"F:\vortex\products\_review\visual-verification\report.json", encoding="utf-8"))
out = []
for vp, d in R["viewports"].items():
    out.append(f"##### {vp}")
    out.append("SHOP:")
    for slug, v in d["shop"].items():
        out.append(f"  {slug}: {json.dumps(v)}")
    out.append(f"SEARCH: {d['search']}")
    out.append("DETAIL images:")
    for slug, v in d["detail"].items():
        out.append(f"  {slug}: {json.dumps(v['images'])}")
    out.append("REFRESH images:")
    for slug, v in d["refresh"].items():
        out.append(f"  {slug}: {json.dumps(v)}")
    lg = d["log"]
    bad = [r for r in lg["imageResponses"] if r["status"] >= 400]
    out.append(f"image responses: {len(lg['imageResponses'])}, bad: {bad}")
    out.append(f"failed requests: {lg['failed'][:6]}")
    out.append(f"console: {lg['console'][:8]}")
open(r"F:\vortex\products\_review\visual-verification\report_summary.txt", "w", encoding="utf-8").write("\n".join(out) + "\n")
