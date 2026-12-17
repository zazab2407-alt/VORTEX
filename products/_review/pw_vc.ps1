$ErrorActionPreference = 'Continue'
$log = 'F:\vortex\products\_review\logs\pw_vc.txt'
$dir = Join-Path $env:LOCALAPPDATA 'ms-playwright\chromium-1134\chrome-win'
'DIR_FILES' | Out-File $log
Get-ChildItem $dir -Filter '*.dll' | Where-Object { $_.Name -match 'msvcp|vcruntime|ucrt' } | ForEach-Object { $_.Name | Out-File -Append $log }
'SYS_VC' | Out-File -Append $log
Get-ChildItem "$env:WINDIR\System32" -Filter 'msvcp140.dll' -ErrorAction SilentlyContinue | ForEach-Object { $_.FullName | Out-File -Append $log }
Get-ChildItem "$env:WINDIR\System32" -Filter 'vcruntime140.dll' -ErrorAction SilentlyContinue | ForEach-Object { $_.FullName | Out-File -Append $log }
$vc = Join-Path $env:TEMP 'vc_redist.x64.exe'
Invoke-WebRequest -Uri 'https://aka.ms/vs/17/release/vc_redist.x64.exe' -OutFile $vc -UseBasicParsing
"VC_DOWNLOADED $((Get-Item $vc).Length)" | Out-File -Append $log
$p = Start-Process -FilePath $vc -ArgumentList '/install /quiet /norestart' -Wait -PassThru
"VC_EXIT $($p.ExitCode)" | Out-File -Append $log
'VC_DONE' | Out-File -Append $log
