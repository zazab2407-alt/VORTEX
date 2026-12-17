Set-Location 'F:\vortex'
$includes = @(
  'client', 'server', 'docs', 'handoff', '.nvmrc',
  'BACKUP_INFO.txt', 'PHASE7_HANDOFF.md', 'VORTEX_COMPLETE_AUDIT.md', 'VORTEX_PROGRESS.md', 'package-lock.json',
  'products/_visual_audit',
  'products/_review/final-verification', 'products/_review/investigation', 'products/_review/originals',
  'products/_review/sheets', 'products/_review/visual-verification', 'products/_review/regen', 'products/_review/restored'
)
$excludes = @(':(exclude)products/_review/final-verification/sync-*', ':(exclude)client/dist', ':(exclude)client/tsconfig.tsbuildinfo')
$args2 = @('add','-A','--dry-run','--') + $includes + $excludes
$out = & git @args2 2>&1
"dry-run lines: " + $out.Count
$out | Out-File -Encoding utf8 'C:\Users\ZIAD\vt_dryrun.txt'
$out | ForEach-Object { $_ -replace '^add ''?','' -replace '''$','' } | Group-Object { ($_ -split '/')[0..1] -join '/' } | Sort-Object Count -Descending | ForEach-Object { '  ' + $_.Name + ' : ' + $_.Count }
