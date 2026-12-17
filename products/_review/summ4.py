import re
L = open(r"F:\vortex\products\_review\logs\client-test10.txt", encoding="utf-8", errors="replace").read().splitlines()
out = [l for l in L if "not ok" in l or re.search(r"^ℹ (tests|pass|fail) ", l) or l.lstrip().startswith("✖")]
open(r"F:\vortex\products\_review\logs\summary10.txt", "w", encoding="utf-8").write("\n".join(out) + "\n")
