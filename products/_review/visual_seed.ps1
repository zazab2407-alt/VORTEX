$ErrorActionPreference = 'Continue'
$env:MONGO_URI = 'mongodb://127.0.0.1:27017/vortex_visual_check'
$env:ADMIN_EMAIL = 'visual-check@example.test'
$env:ADMIN_NAME = 'Visual Check'
$env:ADMIN_PASSWORD = 'VisualCheck-2026-ok'
Set-Location 'F:\vortex\server'
$log = 'F:\vortex\products\_review\logs\visual_seed.txt'
'SEED' | Out-File $log
node src\seed\seed.js --force *>&1 | Out-File -Append $log
'ADMIN' | Out-File -Append $log
node src\seed\createAdmin.js *>&1 | Out-File -Append $log
'SEED_DONE' | Out-File -Append $log
