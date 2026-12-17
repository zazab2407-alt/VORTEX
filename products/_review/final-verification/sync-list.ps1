Set-Location 'F:\vortex'
$lines = git status --porcelain=v1
"=== DELETED ==="
$lines | Where-Object { $_.StartsWith(' D') -or $_.StartsWith('D ') } | ForEach-Object { "  " + $_.Substring(3) }
"=== MODIFIED ==="
$lines | Where-Object { $_.StartsWith(' M') -or $_.StartsWith('M ') -or $_.StartsWith('MM') } | ForEach-Object { "  " + $_.Substring(3) }
"=== UNTRACKED (outside products/_review and products/_visual_audit) ==="
$lines | Where-Object { $_.StartsWith('??') -and ($_ -notlike '*products/_review/*') -and ($_ -notlike '*products/_visual_audit/*') } | ForEach-Object { "  " + $_.Substring(3) }
"=== UNTRACKED products/_review + _visual_audit: count ==="
($lines | Where-Object { $_.StartsWith('??') -and (($_ -like '*products/_review/*') -or ($_ -like '*products/_visual_audit/*')) }).Count
