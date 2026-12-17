$ErrorActionPreference = 'Continue'
$log = 'F:\vortex\products\_review\logs\pw_node.txt'
New-Item -ItemType Directory -Force -Path 'F:\vortex\products\_review\e2e' | Out-Null
Set-Location 'F:\vortex\products\_review\e2e'
'INIT' | Out-File $log
npm init -y *>&1 | Out-File -Append $log
npm install --no-audit --no-fund playwright@1.47.2 *>&1 | Out-File -Append $log
npx playwright install chromium *>&1 | Out-File -Append $log
'PW_NODE_DONE' | Out-File -Append $log
