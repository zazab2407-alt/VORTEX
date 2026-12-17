import re
def pick(path, pats):
    try:
        L = open(path, encoding="utf-8", errors="replace").read().splitlines()
    except FileNotFoundError:
        return [f"{path}: missing"]
    return [l for l in L if any(re.search(p, l) for p in pats)]
out = []
out += ["== client tests"] + pick(r"F:\vortex\products\_review\logs\client-test_upload.txt", [r"^ℹ (tests|pass|fail) ", r"✖"])
out += ["== tsc (empty = ok)"] + open(r"F:\vortex\products\_review\logs\tsc_upload.txt", encoding="utf-8", errors="replace").read().splitlines()[-5:]
out += ["== check:images"] + pick(r"F:\vortex\products\_review\logs\check_upload.txt", [r"All \d+", r"problem", r"REVIEW"])
out += ["== server email"] + pick(r"F:\vortex\products\_review\logs\server_upload.txt", [r"^ℹ (tests|pass|fail) ", r"✖"])
open(r"F:\vortex\products\_review\logs\upload_summary.txt", "w", encoding="utf-8").write("\n".join(out) + "\n")
