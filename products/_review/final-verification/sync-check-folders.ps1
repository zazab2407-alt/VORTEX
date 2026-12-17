Set-Location 'F:\vortex'
foreach ($d in 'products\_review\sheets','products\_review\originals','products\_review\investigation','products\_review\visual-verification','products\_review\regen','products\_review\restored') {
  $files = Get-ChildItem -LiteralPath $d -Recurse -File
  "== $d : " + $files.Count + " files"
  $files | Group-Object Extension | ForEach-Object { '   ext ' + $_.Name + ' : ' + $_.Count }
}
"== root package.json present: " + (Test-Path 'package.json')
"== root package-lock.json tracked: " + ((git ls-files package-lock.json) -ne $null)
"== git ls-files count of client/src/data:" + (git ls-files client/src/data).Count
