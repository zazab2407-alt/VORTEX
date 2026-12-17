Set-Location 'F:\vortex'
"--- server/tests/productionConfig.test.mjs mongodb lines:"
Select-String -Path 'server/tests/productionConfig.test.mjs' -Pattern 'mongodb\+srv' | ForEach-Object { '  L' + $_.LineNumber + ': ' + $_.Line.Trim().Substring(0,[Math]::Min(160,$_.Line.Trim().Length)) }
"--- server/tests/emailPhotoCredit.test.mjs secret lines:"
Select-String -Path 'server/tests/emailPhotoCredit.test.mjs' -Pattern '(?i)secret' | ForEach-Object { '  L' + $_.LineNumber + ': ' + $_.Line.Trim().Substring(0,[Math]::Min(160,$_.Line.Trim().Length)) }
"--- server/tests/uploadsRateLimit.test.mjs secret lines:"
Select-String -Path 'server/tests/uploadsRateLimit.test.mjs' -Pattern '(?i)secret' | ForEach-Object { '  L' + $_.LineNumber + ': ' + $_.Line.Trim().Substring(0,[Math]::Min(160,$_.Line.Trim().Length)) }
"--- products/_review top-level sizes:"
Get-ChildItem -LiteralPath 'products\_review' -Directory | ForEach-Object { $s = (Get-ChildItem -LiteralPath $_.FullName -Recurse -File -ErrorAction SilentlyContinue | Measure-Object Length -Sum).Sum; '  ' + $_.Name + '  files=' + (Get-ChildItem -LiteralPath $_.FullName -Recurse -File -ErrorAction SilentlyContinue).Count + '  MB=' + [math]::Round($s/1MB,1) }
"--- products/_visual_audit:"
if (Test-Path 'products\_visual_audit') { $s=(Get-ChildItem -LiteralPath 'products\_visual_audit' -Recurse -File | Measure-Object Length -Sum).Sum; '  files=' + (Get-ChildItem -LiteralPath 'products\_visual_audit' -Recurse -File).Count + '  MB=' + [math]::Round($s/1MB,1); Get-ChildItem -LiteralPath 'products\_visual_audit' -Recurse -File | Group-Object Extension | ForEach-Object { '  ext ' + $_.Name + ' : ' + $_.Count } } else { '  (none)' }
"--- docs/ contents:"
Get-ChildItem -LiteralPath 'docs' -Recurse -File | ForEach-Object { '  ' + $_.FullName.Substring((Get-Location).Path.Length+1) + '  ' + $_.Length + 'B' }
