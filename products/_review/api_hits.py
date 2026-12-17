import os, re
root = r"F:\vortex\client\src"
hits = []
for dp, _, fns in os.walk(root):
    for fn in fns:
        if not fn.endswith((".ts", ".tsx")):
            continue
        p = os.path.join(dp, fn)
        for i, line in enumerate(open(p, encoding="utf-8", errors="replace"), 1):
            if "/api/" in line or "api(" in line and "'/" in line:
                hits.append(f"{os.path.relpath(p, root)}:{i}: {line.strip()[:160]}")
open(r"F:\vortex\products\_review\logs\api_hits.txt", "w", encoding="utf-8").write("\n".join(hits) + "\n")
print(len(hits))
