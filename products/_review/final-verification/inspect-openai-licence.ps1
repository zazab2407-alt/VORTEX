$path = 'F:\vortex\server\src\seed\demoImages.json'
$data = Get-Content -LiteralPath $path -Raw | ConvertFrom-Json
$m = $data.records
$ai = $m | Where-Object { $_.licence -like 'OpenAI*' }
"OpenAI records: " + $ai.Count
"licence values: " + (($ai | Group-Object licence).Count)
"licenceText values: " + (($ai | Group-Object licenceText).Count)
"sample licence: " + $ai[0].licence
"sample licenceText: " + $ai[0].licenceText
"lines containing 'Owner checked OpenAI': " + ((Get-Content -LiteralPath $path | Select-String -SimpleMatch 'Owner checked OpenAI').Count)
"_about mentions: " + ((Get-Content -LiteralPath $path | Select-String -SimpleMatch '_about').Count)
