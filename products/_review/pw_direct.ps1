$ErrorActionPreference = 'Continue'
$log = 'F:\vortex\products\_review\logs\pw_direct.txt'
'KILL_HUNG' | Out-File $log
Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -match 'playwright(\.js|-core)?.*install' -or $_.CommandLine -match 'playwright install' } | ForEach-Object {
  "killing $($_.ProcessId): $($_.CommandLine)" | Out-File -Append $log
  Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue
}
$cache = 'F:\vortex\products\_review\e2e\cache'
New-Item -ItemType Directory -Force -Path $cache | Out-Null
$zip = Join-Path $cache 'chromium-win64.zip'
'DOWNLOAD' | Out-File -Append $log
try {
  Invoke-WebRequest -Uri 'https://playwright-akamai.azureedge.net/builds/chromium/1134/chromium-win64.zip' -OutFile $zip -UseBasicParsing
  "downloaded $((Get-Item $zip).Length) bytes" | Out-File -Append $log
} catch {
  "DOWNLOAD_FAILED: $($_.Exception.Message)" | Out-File -Append $log
}
'PW_DIRECT_DONE' | Out-File -Append $log
