$m = (Get-Content -LiteralPath 'F:\vortex\server\src\seed\demoImages.json' -Raw | ConvertFrom-Json).records
$cc = @($m | Where-Object { $_.licence -like 'CC BY*' })
"CC BY records in ledger: " + $cc.Count
"all CC licences in ledger: " + @($m | Where-Object { $_.licence -like 'CC*' }).Count
$ccFiles = @($cc | ForEach-Object { $_.file })
$ts = Get-Content -LiteralPath 'F:\vortex\client\src\data\imageCredits.ts' -Raw
$inTs = @([regex]::Matches($ts, '"file":"([^"]+)"') | ForEach-Object { $_.Groups[1].Value })
"entries in imageCredits.ts: " + $inTs.Count
"CC BY files missing from credits page: " + @($ccFiles | Where-Object { $inTs -notcontains $_ }).Count
"CC BY files on the credits page but not in ledger: " + @($inTs | Where-Object { $ccFiles -notcontains $_ }).Count
"licence values of ledger CC BY: " + (($cc | ForEach-Object { $_.licence } | Sort-Object -Unique) -join ' | ')
"does Credits page list the artist and link to the source: " + ((Get-Content -LiteralPath 'F:\vortex\client\src\pages\Credits.tsx' -Raw) -match 'sourcePage' -and (Get-Content -LiteralPath 'F:\vortex\client\src\pages\Credits.tsx' -Raw) -match 'artist')
