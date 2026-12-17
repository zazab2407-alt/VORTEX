import re
L = open(r"F:\vortex\products\_review\logs\client-test9.txt", encoding="utf-8", errors="replace").read().splitlines()
out = []
for l in L:
    if "not ok" in l or re.search(r"(tests|pass|fail) \d+", l) or l.lstrip().startswith("✖"):
        out.append(l)
open(r"F:\vortex\products\_review\logs\summary9-client.txt", "w", encoding="utf-8").write("\n".join(out) + "\n")
