$ErrorActionPreference = 'Continue'
# Starts (if not already running) a disposable single-node replica set on port 27099 in a temp dir; prints state.
$rootFile = 'F:\vortex\products\_perf_audit\rsroot.txt'
$root = if (Test-Path $rootFile) { (Get-Content $rootFile).Trim() } else { '' }
if (-not $root -or -not (Test-Path $root)) { $root = Join-Path $env:TEMP ('vortex_isolated_rs_' + (Get-Date -Format 'yyyyMMddHHmmss')); New-Item -ItemType Directory -Path "$root\data" | Out-Null; Set-Content $rootFile $root }
function Detach($cmd, $cwd) { (Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = $cmd; CurrentDirectory = $cwd }).ProcessId }
function Up($port) { (Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue | Measure-Object).Count -gt 0 }
$m = 'C:\Users\ZIAD\AppData\Local\Programs\mongosh\mongosh.exe'
if (-not (Up 27099)) {
  $null = Detach "`"C:\Program Files\MongoDB\Server\8.2\bin\mongod.exe`" --port 27099 --bind_ip 127.0.0.1 --dbpath `"$root\data`" --replSet vortexTestRs --oplogSize 128 --logpath `"$root\mongod.log`"" $root
  for ($i = 0; $i -lt 30 -and -not (Up 27099); $i++) { Start-Sleep 1 }
  Start-Sleep 3
  & $m 'mongodb://127.0.0.1:27099' --quiet --eval "try{rs.status().ok}catch(e){rs.initiate({_id:'vortexTestRs',members:[{_id:0,host:'127.0.0.1:27099'}]}).ok}" 2>&1 | Out-Null
  for ($i = 0; $i -lt 20; $i++) { $s = & $m 'mongodb://127.0.0.1:27099' --quiet --eval "print(rs.status().myState)" 2>&1; if ("$s" -match '^1$') { break }; Start-Sleep 1 }
}
"mongod up=$(Up 27099)"
