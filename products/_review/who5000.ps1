$ErrorActionPreference = 'Continue'
$out = 'F:\vortex\products\_review\logs\port5000.txt'
Get-NetTCPConnection -LocalPort 5000 -State Listen -ErrorAction SilentlyContinue | ForEach-Object {
  $p = Get-CimInstance Win32_Process -Filter ("ProcessId=" + $_.OwningProcess)
  $par = Get-CimInstance Win32_Process -Filter ("ProcessId=" + $p.ParentProcessId)
  ("PID=" + $_.OwningProcess + " Name=" + $p.Name + " Created=" + $p.CreationDate) | Out-File -Append $out
  ("CMD=" + $p.CommandLine) | Out-File -Append $out
  ("PARENT=" + $p.ParentProcessId + " " + $par.Name + " " + $par.CommandLine) | Out-File -Append $out
}
'DONE' | Out-File -Append $out
