$ErrorActionPreference = 'Continue'
$log = 'F:\vortex\products\_review\logs\pw_extract.txt'
$zip = 'F:\vortex\products\_review\e2e\cache\chromium-win64.zip'
$dest = Join-Path $env:LOCALAPPDATA 'ms-playwright\chromium-1134'
New-Item -ItemType Directory -Force -Path $dest | Out-Null
try {
  Expand-Archive -Path $zip -DestinationPath $dest -Force
  'EXTRACTED' | Out-File $log
} catch { "EXTRACT_FAILED: $($_.Exception.Message)" | Out-File $log }
Get-ChildItem -Path $dest -Recurse -Filter chrome.exe | ForEach-Object { $_.FullName | Out-File -Append $log }
& (Join-Path $dest 'chrome-win\chrome.exe') --version *>&1 | Out-File -Append $log
'EXTRACT_DONE' | Out-File -Append $log
