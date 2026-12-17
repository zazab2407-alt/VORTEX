import re
out = []
for name in ["server-email10.txt", "build10.txt", "diffcheck10.txt"]:
    L = open(r"F:\vortex\products\_review\logs\\" + name, encoding="utf-8", errors="replace").read().splitlines()
    out.append("== " + name)
    if name.startswith("server"):
        out += [l for l in L if re.search(r"^ℹ (tests|pass|fail) ", l)]
    elif name.startswith("build"):
        out += [l for l in L if "built in" in l or "error" in l.lower() or "failed" in l.lower()][-6:]
    else:
        out += [l for l in L if l.strip() and not l.startswith("warning: in the working copy")][:10] or ["(only CRLF warnings, no whitespace errors)"]
open(r"F:\vortex\products\_review\logs\summary10b.txt", "w", encoding="utf-8").write("\n".join(out) + "\n")
