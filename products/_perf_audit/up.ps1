$ErrorActionPreference = 'Continue'
$root = (Get-Content F:\vortex\products\_perf_audit\rsroot.txt).Trim()
$d = 'F:\vortex\products\_perf_audit'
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
if (-not (Up 5099)) {
  $extra = if ($env:API_EXTRA) { $env:API_EXTRA } else { 'set X_NOOP=1' }
  $null = Detach "cmd.exe /c set VORTEX_SKIP_DOTENV=1&& set MONGO_URI=mongodb://127.0.0.1:27099/vortex_test_perf_audit?replicaSet=vortexTestRs&& set JWT_SECRET=perf-audit-throwaway-secret-0123456789abcdef&& set NODE_ENV=development&& set CLIENT_URL=http://localhost:5174&& set PORT=5099&& set API_RATE_LIMIT=100000&& node src/index.js > $d\api.out.txt 2> $d\api.err.txt" 'F:\vortex\server'
  for ($i = 0; $i -lt 30 -and -not (Up 5099); $i++) { Start-Sleep 1 }
}
if (-not (Up 5174)) {
  $null = Detach "cmd.exe /c node F:\vortex\client\node_modules\vite\bin\vite.js preview --config $d\vite.preview.config.mjs > $d\preview.out.txt 2> $d\preview.err.txt" 'F:\vortex\client'
  for ($i = 0; $i -lt 20 -and -not (Up 5174); $i++) { Start-Sleep 1 }
}
$cnt = & $m 'mongodb://127.0.0.1:27099/vortex_test_perf_audit?replicaSet=vortexTestRs' --quiet --eval "print(db.products.countDocuments({}))" 2>&1
if ("$cnt".Trim() -eq '0') {
  $env:VORTEX_SKIP_DOTENV='1'; $env:MONGO_URI='mongodb://127.0.0.1:27099/vortex_test_perf_audit?replicaSet=vortexTestRs'; $env:JWT_SECRET='perf-audit-throwaway-secret-0123456789abcdef'; $env:NODE_ENV='development'
  Push-Location F:\vortex\server; node F:\vortex\products\_visual_audit\seed_audit.mjs 2>&1 | Select-String 'products' | ForEach-Object { "seeded: " + $_.Line }; Pop-Location
}
"mongod=$(Up 27099) api=$(Up 5099) preview=$(Up 5174)"

