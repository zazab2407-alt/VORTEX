$ErrorActionPreference = 'Continue'
$log = 'F:\vortex\products\_review\logs\pw_install5.txt'
$dir = Get-ChildItem 'C:\Program Files\WindowsApps' -Filter 'PythonSoftwareFoundation*' -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $dir) { 'NO_PYTHON' | Out-File $log; exit }
$exe = Join-Path $dir.FullName 'python.exe'
"PY=$exe" | Out-File $log
& $exe -m pip install --quiet playwright *>&1 | Out-File -Append $log
& $exe -m playwright install chromium *>&1 | Out-File -Append $log
'PW5_DONE' | Out-File -Append $log
