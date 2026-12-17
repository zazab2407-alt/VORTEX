import re
lines = open(r"F:\vortex\products\_review\logs\client-test8.txt", encoding="utf-8", errors="replace").read().splitlines()
out = []
for l in lines:
    if re.search(r"^ℹ (tests|pass|fail|cancelled|skipped) ", l) or l.startswith("✖") or re.match(r"^test at ", l):
        out.append(l)
open(r"F:\vortex\products\_review\logs\client-test8-summary.txt", "w", encoding="utf-8").write("\n".join(out) + "\n")
print(len(out), "lines")
