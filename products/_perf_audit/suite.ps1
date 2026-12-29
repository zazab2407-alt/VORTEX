param([string]$Files = '')
# Runs the server test suite (or the given test files) against a disposable single-node replica set started IN THIS PROCESS TREE
# (Start-Process keeps it attached to this call, so it cannot be closed under the tests). Stopped and deleted at the end. Only vortex_test_* databases are used.
$root = Join-Path $env:TEMP ('vortex_isolated_rs_' + (Get-Date -Format 'yyyyMMddHHmmss')); New-Item -ItemType Directory -Path "$root\data" | Out-Null
$p = Start-Process -FilePath 'C:\Program Files\MongoDB\Server\8.2\bin\mongod.exe' -ArgumentList @('--port','27099','--bind_ip','127.0.0.1','--dbpath',"$root\data",'--replSet','vortexTestRs','--oplogSize','128','--logpath',"$root\mongod.log") -PassThru -WindowStyle Hidden
$m = 'C:\Users\ZIAD\AppData\Local\Programs\mongosh\mongosh.exe'
for ($i = 0; $i -lt 30 -and -not ((Get-NetTCPConnection -LocalPort 27099 -State Listen -ErrorAction SilentlyContinue | Measure-Object).Count -gt 0); $i++) { Start-Sleep 1 }
Start-Sleep 3
& $m 'mongodb://127.0.0.1:27099' --quiet --eval "rs.initiate({_id:'vortexTestRs',members:[{_id:0,host:'127.0.0.1:27099'}]}).ok" 2>&1 | Out-Null
for ($i = 0; $i -lt 20; $i++) { $s = & $m 'mongodb://127.0.0.1:27099' --quiet --eval "print(rs.status().myState)" 2>&1; if ("$s" -match '^1$') { break }; Start-Sleep 1 }
"replica set state: $s"
Push-Location F:\vortex\server
$env:MONGO_TEST_URI = 'mongodb://127.0.0.1:27099/vortex_test?replicaSet=vortexTestRs'
$o = "$env:TEMP\vx_suite_out.txt"
if ($Files) { node --import ./tests/setup/hermetic.mjs --test ($Files -split ',') *> $o } else { npm test *> $o }
"EXIT=$LASTEXITCODE"
Remove-Item Env:\MONGO_TEST_URI
Pop-Location
Get-Content $o | Where-Object { $_ -match '(tests|suites|pass|fail|cancelled|skipped) \d+$' }
$t = Get-Content $o -Raw; $i = $t.IndexOf('failing tests'); if ($i -ge 0) { $t.Substring($i, [Math]::Min(3000, $t.Length - $i)) }
"non-test dbs on the disposable instance: " + (& $m 'mongodb://127.0.0.1:27099/?replicaSet=vortexTestRs' --quiet --eval "print(db.adminCommand({listDatabases:1}).databases.map(d=>d.name).filter(n=>!['admin','config','local'].includes(n)&&!n.startsWith('vortex_test_')).length)" 2>&1)
Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue; Start-Sleep 2; Remove-Item -LiteralPath $root -Recurse -Force -ErrorAction SilentlyContinue
