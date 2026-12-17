$ErrorActionPreference = 'Continue'
$d = 'F:\vortex\products\_perf_audit'
powershell -ExecutionPolicy Bypass -File "$d\up.ps1"
function Detach($cmd, $cwd) { (Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = $cmd; CurrentDirectory = $cwd }).ProcessId }
$secret = -join ((48..57) + (97..122) | Get-Random -Count 64 | ForEach-Object { [char]$_ })
$env:VORTEX_SKIP_DOTENV = '1'; $env:MONGO_URI = 'mongodb://127.0.0.1:27099/rehearsal_prod_check?replicaSet=vortexTestRs'; $env:JWT_SECRET = $secret; $env:NODE_ENV = 'development'
$js = @'
const { connectDB, disconnectDB } = await import('file:///F:/vortex/server/src/config/db.js');
const { User } = await import('file:///F:/vortex/server/src/models/index.js');
await connectDB();
if (!(await User.findOne({ email: 'perf-user@example.test' }))) await User.create({ name: 'Perf User', email: 'perf-user@example.test', password: 'Perf-User-Pass-2026!x' });
await disconnectDB();
'@
Set-Content "$d\seed_user.mjs" $js
Push-Location F:\vortex\server; node "$d\seed_user.mjs" 2>&1 | Out-Null; Pop-Location
$pid2 = Detach "cmd.exe /c set VORTEX_SKIP_DOTENV=1&& set NODE_ENV=production&& set MONGO_URI=mongodb://127.0.0.1:27099/rehearsal_prod_check?replicaSet=vortexTestRs&& set ALLOW_LOCAL_REHEARSAL=1&& set JWT_SECRET=$secret&& set CLIENT_URL=https://localhost:5174&& set PORT=5098&& node src/index.js > $d\prodapi.out.txt 2> $d\prodapi.err.txt" 'F:\vortex\server'
for ($i = 0; $i -lt 25 -and -not ((Get-NetTCPConnection -LocalPort 5098 -State Listen -ErrorAction SilentlyContinue | Measure-Object).Count -gt 0); $i++) { Start-Sleep 1 }
"prod api listening: " + ((Get-NetTCPConnection -LocalPort 5098 -State Listen -ErrorAction SilentlyContinue | Measure-Object).Count -gt 0)
Get-Content "$d\prodapi.out.txt" | ForEach-Object { ($_ -replace $secret, '***') } | Select -Last 6
Get-Content "$d\prodapi.err.txt" | ForEach-Object { ($_ -replace $secret, '***') } | Select -Last 6
node "$d\prodcheck.mjs" 2>&1
$code = $LASTEXITCODE
foreach ($x in (Get-NetTCPConnection -LocalPort 5098 -State Listen -ErrorAction SilentlyContinue)) { $w = Get-CimInstance Win32_Process -Filter "ProcessId=$($x.OwningProcess)"; if ($w.CommandLine -match 'src[\\/]index.js') { Stop-Process -Id $x.OwningProcess -Force; "stopped prod api" } }
& "C:\Users\ZIAD\AppData\Local\Programs\mongosh\mongosh.exe" "mongodb://127.0.0.1:27099/rehearsal_prod_check?replicaSet=vortexTestRs" --quiet --eval "db.dropDatabase().ok" 2>&1 | Out-Null
"prodcheck exit: $code"


