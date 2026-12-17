$ErrorActionPreference = 'Continue'
$out = 'F:\vortex\products\_review\logs\port5173.txt'
$conns = Get-NetTCPConnection -LocalPort 5173 -State Listen -ErrorAction SilentlyContinue
if (-not $conns) { 'NO_LISTENER' | Out-File $out; exit }
foreach ($c in $conns) {
  $pid2 = $c.OwningProcess
  $p = Get-CimInstance Win32_Process -Filter "ProcessId=$pid2"
  "PID=$pid2 Name=$($p.Name) Created=$($p.CreationDate)" | Out-File -Append $out
  "CMD=$($p.CommandLine)" | Out-File -Append $out
  $parent = Get-CimInstance Win32_Process -Filter "ProcessId=$($p.ParentProcessId)"
  "PARENT=$($p.ParentProcessId) $($parent.Name) $($parent.CommandLine)" | Out-File -Append $out
}
'DONE' | Out-File -Append $out
