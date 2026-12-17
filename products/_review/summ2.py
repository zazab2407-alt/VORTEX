import re, sys
def summarize(path):
    try:
        lines = open(path, encoding="utf-8", errors="replace").read().splitlines()
    except FileNotFoundError:
        return [f"{path}: NOT FOUND"]
    keep = [l for l in lines if re.search(r"^ℹ (tests|pass|fail) ", l) or l.startswith("✖") or re.match(r"^test at ", l)]
    return keep
for p in sys.argv[1:]:
    print("==", p.split("\\")[-1])
    for l in summarize(p):
        print(l)
