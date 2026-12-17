$out = 'F:\vortex\products\_review\visual-verification\proc_check.txt'
New-Item -ItemType Directory -Force -Path 'F:\vortex\products\_review\visual-verification' | Out-Null
foreach ($p in 27576, 24084) {
  $x = Get-CimInstance Win32_Process -Filter ("ProcessId=" + $p)
  ("PID=" + $p + " CMD=" + $x.CommandLine) | Out-File -Append $out
}
'DONE' | Out-File -Append $out
