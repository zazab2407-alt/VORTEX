import importlib.util, shutil, os, glob
print("playwright:", importlib.util.find_spec("playwright") is not None)
for exe in ["chrome.exe", "msedge.exe", "chromium"]:
    print(exe, shutil.which(exe))
print("npm:", shutil.which("npm"), " node:", shutil.which("node"))
print("client node_modules:", os.path.isdir(r"F:\vortex\client\node_modules"))
print("fallback build script:", glob.glob(r"F:\vortex\server\scripts\*ortrait*") + glob.glob(r"F:\vortex\server\scripts\*allback*"))
