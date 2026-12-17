Set-Location 'F:\vortex'
$lines = git status --porcelain=v1
"total entries: " + $lines.Count
"by code:"
$lines | ForEach-Object { $_.Substring(0,2) } | Group-Object | ForEach-Object { "  [" + $_.Name + "] " + $_.Count }
"by top folder:"
$lines | ForEach-Object {
  $p = $_.Substring(3).Trim('"')
  if ($p -match '^([^/]+)/') { $matches[1] } else { '(root) ' + $p }
} | Group-Object | Sort-Object Count -Descending | ForEach-Object { "  " + $_.Name + " : " + $_.Count }
"ignored (not in status, but present):"
git status --ignored --porcelain=v1 | Where-Object { $_ -like '!!*' } | ForEach-Object { "  " + $_ }
