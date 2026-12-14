import json, collections
R = json.load(open(r"F:\vortex\products\_review\visual-verification\report.json", encoding="utf-8"))
for vp, d in R["viewports"].items():
    errs = d["log"].get("errorResponses", [])
    c = collections.Counter((e["status"], e["method"], e["path"]) for e in errs)
    print(vp, "error responses:", dict(c))
    print(vp, "search:", d.get("search"))
