import re
def lines(path, pats):
    try:
        L = open(path, encoding="utf-8", errors="replace").read().splitlines()
    except FileNotFoundError:
        return ["missing"]
    return [l for l in L if any(re.search(p, l) for p in pats)]
out = []
out += ["== client"] + lines(r"F:\vortex\products\_review\logs\client-test-final.txt", [r"^ℹ (tests|pass|fail) ", r"✖"])
out += ["== tsc (empty=ok)"] + [l for l in open(r"F:\vortex\products\_review\logs\tsc-final.txt", encoding="utf-8", errors="replace").read().splitlines() if l.strip()]
out += ["== check"] + lines(r"F:\vortex\products\_review\logs\check-final.txt", [r"All \d+", r"problem", r"REVIEW", r"MISSING", r"FALLBACK"])
out += ["== server email"] + lines(r"F:\vortex\products\_review\logs\server-final.txt", [r"^ℹ (tests|pass|fail) ", r"✖"])
open(r"F:\vortex\products\_review\logs\final_summary.txt", "w", encoding="utf-8").write("\n".join(out) + "\n")
