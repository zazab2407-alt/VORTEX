$ErrorActionPreference = 'Stop'
$src = 'F:\vortex\server\scripts\build-fallbacks.mjs'
$dst = 'F:\vortex\server\scripts\_review_build_cadence_portrait.mjs'
$outDir = 'F:\vortex\products\_review\regen\placeholders'
$text = Get-Content -Raw -Encoding UTF8 $src
# 1) write only into the review folder, never the real fallback folder
$text = $text.Replace("const OUT = fileURLToPath(new URL('../../client/public/images/products/fallback/', import.meta.url));", "const OUT = 'F:/vortex/products/_review/regen/placeholders/';")
# 2) render only the Cadence product
$text = $text.Replace("for (const product of PRODUCTS) {", "for (const product of PRODUCTS.filter((p) => slugOf(p.name) === 'cadence-crop-tee')) {")
$text = $text.Replace("console.log(`Wrote ${PRODUCTS.length} fallbacks", "console.log(`Wrote cadence only: ${PRODUCTS.length} fallbacks")
Set-Content -Encoding UTF8 -Path $dst -Value $text
New-Item -ItemType Directory -Force -Path $outDir | Out-Null
Set-Location 'F:\vortex\server'
node $dst
'REGEN_DONE'
