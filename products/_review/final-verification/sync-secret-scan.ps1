Set-Location 'F:\vortex'
$lines = git status --porcelain=v1
$paths = $lines | Where-Object { $_.StartsWith('??') -or $_.StartsWith(' M') -or $_.StartsWith('M ') } | ForEach-Object { $_.Substring(3).Trim('"') }
$text = @()
foreach ($p in $paths) {
  if ($p -match '\.(png|jpe?g|webp|jfif|gif|ico|woff2?|ttf|zip|pdf)$') { continue }
  if (Test-Path -LiteralPath $p -PathType Leaf) { $text += $p }
  elseif (Test-Path -LiteralPath $p -PathType Container) { $text += (Get-ChildItem -LiteralPath $p -Recurse -File | ForEach-Object { $_.FullName.Substring((Get-Location).Path.Length+1) }) }
}
$patterns = 'BEGIN (RSA |OPENSSH |EC )?PRIVATE KEY','mongodb\+srv://[^/\s]*:[^@\s]+@','mongodb://[^/\s]*:[^@\s]+@','SMTP_PASS\s*=\s*\S+','(?i)api[_-]?key\s*[=:]\s*["'']?[A-Za-z0-9_\-]{16,}','(?i)secret\s*[=:]\s*["'']?[A-Za-z0-9_\-]{16,}','gmail\.com','bmgj','AKIA[0-9A-Z]{16}','ghp_[A-Za-z0-9]{20,}','sk-[A-Za-z0-9]{20,}'
"scanned text files: " + $text.Count
$hits = @()
foreach ($f in $text) {
  $c = Get-Content -LiteralPath $f -Raw -ErrorAction SilentlyContinue
  if ($null -eq $c) { continue }
  foreach ($pat in $patterns) { if ($c -match $pat) { $hits += ($f + '  <- ' + $pat) } }
}
"secret-pattern hits: " + $hits.Count
$hits | ForEach-Object { '  ' + $_ }
