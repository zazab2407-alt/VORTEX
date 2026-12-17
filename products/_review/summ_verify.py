import re
def grep(path, pats):
    try:
        L = open(path, encoding="utf-8", errors="replace").read().splitlines()
    except FileNotFoundError:
        return ["missing: " + path]
    return [l for l in L if any(re.search(p, l) for p in pats)]
out = []
out += ["== client tests"] + grep(r"F:\vortex\products\_review\logs\verify_test2.txt", [r"^ℹ (tests|pass|fail|cancelled|skipped) ", r"✖"])
out += ["== tsc (empty=ok)"] + [l for l in open(r"F:\vortex\products\_review\logs\verify_tsc2.txt", encoding="utf-8", errors="replace").read().splitlines() if l.strip()]
out += ["== build"] + grep(r"F:\vortex\products\_review\logs\verify_build.txt", [r"built in", r"error", r"FALLBACK", r"failed"])
out += ["== diff check"] + [l for l in open(r"F:\vortex\products\_review\logs\verify_diff2.txt", encoding="utf-8", errors="replace").read().splitlines() if l.strip() and "CRLF" not in l][:5]
open(r"F:\vortex\products\_review\logs\verify_summary.txt", "w", encoding="utf-8").write("\n".join(out) + "\n")
