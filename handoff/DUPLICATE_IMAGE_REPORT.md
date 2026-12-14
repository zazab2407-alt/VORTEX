# Duplicate image report (2026-12-13)

Exact duplicates by SHA-256. **Nothing was deleted, renamed, moved or overwritten.** `client/dist` is left out (it is a build copy).
695 image files were scanned: 130 groups of identical files, 213 copies beyond the first.

## Proposed cleanup (needs your approval, item by item)

| Kind of duplicate | Proposal | Condition before doing it |
|---|---|---|
| `client/public/images/products/fallback/<slug>.webp` equals `placeholders/<slug>.webp` | **Keep.** This is how a product with no reviewed photo is recorded; `check:images` and the ledger depend on it. | none |
| Anything in `client/public/images/products/new photos/` that matches a file elsewhere | **Keep. Off limits.** | never touched |
| `client/public/images/products/demo/` files named after products (`Aura Seamless Sports Bra.webp`, `Elevate Longline Bra.webp`, `Flux High-Waist Leggings.webp`, `Momentum Tech Hoodie.webp`) | Remove. They equal `photo-07`, `photo-45`, `photo-01`, `photo-17`, are not referenced by the code, and are published by every build. | your approval |
| Root `products/products/` (staging copies of `demo/` and `ai/` files) | Archive outside the repository. | check that no script you still use reads it |
| `products/_review/` screenshots and copies | Archive outside the repository. | keep the evidence you want first |
| `server/uploads/` identical uploads | Do not delete by hand. Use the admin's unused-upload removal, which refuses an image any product or category uses. | needs a look at the live database, which was not read |

Note: a CC BY credit follows the picture, not the file name. The four named copies above are CC BY photos.

## All groups

One line per group of identical files (paths are relative to the project).

- `8ec8f9593b2f`: client/public/images/products/demo/apex-performance-tee.webp = client/public/images/products/new photos/apex-performance-tee.webp = products/products/ai/apex-performance-tee.webp
- `63c0680b9181`: client/public/images/products/demo/Aura Seamless Sports Bra.webp = client/public/images/products/demo/photo-07.webp = client/public/images/products/new photos/Aura Seamless Sports Bra.webp = products/_review/investigation/client__public__images__products__demo__photo-07.webp = products/products/demo/photo-07.webp
- `be3978c1863a`: client/public/images/products/demo/calm-oversized-crewneck.webp = products/products/ai/calm-oversized-crewneck.webp
- `a88faa178abb`: client/public/images/products/demo/core-duffel-bag.webp = client/public/images/products/new photos/core-duffel-bag.webp = products/products/ai/core-duffel-bag.webp
- `0b95cc08555a`: client/public/images/products/demo/drift-oversized-tee.webp = products/products/ai/drift-oversized-tee.webp
- `9a1eb79b2ad4`: client/public/images/products/demo/dryline-swim-towel.webp = products/products/ai/dryline-swim-towel.webp
- `59260f4cfd90`: client/public/images/products/demo/ease-mobility-shorts.webp = products/products/ai/ease-mobility-shorts.webp
- `fa30956eaf7f`: client/public/images/products/demo/Elevate Longline Bra.webp = client/public/images/products/demo/photo-45.webp = client/public/images/products/new photos/Elevate Longline Bra.webp = products/_review/investigation/client__public__images__products__demo__photo-45.webp = products/products/demo/photo-45.webp
- `3a300aead8cf`: client/public/images/products/demo/flow-studio-jumpsuit.webp = products/products/ai/flow-studio-jumpsuit.webp
- `e1cd9c7fa225`: client/public/images/products/demo/Flux High-Waist Leggings.webp = client/public/images/products/demo/photo-01.webp = client/public/images/products/new photos/Flux High-Waist Leggings.webp = products/_review/investigation/client__public__images__products__demo__photo-01.webp = products/products/demo/photo-01.webp
- `80e36810798c`: client/public/images/products/demo/hydra-shaker-bottle-orange.webp = products/products/ai/hydra-shaker-bottle.webp
- `9ca3861a67b5`: client/public/images/products/demo/insight-running-socks-3-pack.webp = products/products/ai/insight-running-socks-3-pack.webp
- `9fb60f0b97c3`: client/public/images/products/demo/lumen-reflective-vest.webp = products/products/ai/lumen-reflective-vest.webp
- `6451fcacfe3c`: client/public/images/products/demo/Momentum Tech Hoodie.webp = client/public/images/products/demo/photo-17.webp = client/public/images/products/new photos/Momentum Tech Hoodie.webp = products/_review/investigation/client__public__images__products__demo__photo-17.webp = products/products/demo/photo-17.webp
- `61b17bc4d49a`: client/public/images/products/demo/photo-02.webp = products/products/demo/photo-02.webp
- `52d49aede202`: client/public/images/products/demo/photo-03.webp = products/products/demo/photo-03.webp
- `161360e52237`: client/public/images/products/demo/photo-04.webp = products/products/demo/photo-04.webp
- `d06c7ef1c38e`: client/public/images/products/demo/photo-05.webp = client/public/images/products/new photos/Grip Training Gloves.webp = products/products/demo/photo-05.webp
- `2000b3e61383`: client/public/images/products/demo/photo-06.webp = products/products/demo/photo-06.webp
- `6da3654eea4d`: client/public/images/products/demo/photo-08.webp = products/products/demo/photo-08.webp
- `1bdfbfacce3b`: client/public/images/products/demo/photo-09.webp = products/products/demo/photo-09.webp
- `4eae99eb5954`: client/public/images/products/demo/photo-10.webp = products/products/demo/photo-10.webp
- `cb8d1d255320`: client/public/images/products/demo/photo-11.webp = products/products/demo/photo-11.webp
- `c7b4f978ec59`: client/public/images/products/demo/photo-12.webp = products/products/demo/photo-12.webp
- `a58e62cedb0a`: client/public/images/products/demo/photo-13.webp = products/products/demo/photo-13.webp
- `839684228abc`: client/public/images/products/demo/photo-14.webp = products/products/demo/photo-14.webp
- `cea7c9b24dd7`: client/public/images/products/demo/photo-15.webp = products/products/demo/photo-15.webp
- `6e1fc13038b8`: client/public/images/products/demo/photo-16.webp = products/products/demo/photo-16.webp
- `fd413f81b9c5`: client/public/images/products/demo/photo-18.webp = products/products/demo/photo-18.webp
- `d988d00e46ab`: client/public/images/products/demo/photo-19.webp = products/products/demo/photo-19.webp
- `04ced72033a7`: client/public/images/products/demo/photo-20.webp = products/products/demo/photo-20.webp
- `e8934b6059a1`: client/public/images/products/demo/photo-21.webp = products/products/demo/photo-21.webp
- `22a3f2e1e08c`: client/public/images/products/demo/photo-22.webp = products/products/demo/photo-22.webp
- `fba304700a2b`: client/public/images/products/demo/photo-23.webp = products/products/demo/photo-23.webp
- `f14c212448cf`: client/public/images/products/demo/photo-24.webp = products/products/demo/photo-24.webp
- `d8093c2fb734`: client/public/images/products/demo/photo-25.webp = products/products/demo/photo-25.webp
- `562e897aa5d3`: client/public/images/products/demo/photo-26.webp = products/products/demo/photo-26.webp
- `4e45a6fae574`: client/public/images/products/demo/photo-27.webp = products/products/demo/photo-27.webp
- `6bbe70f14515`: client/public/images/products/demo/photo-28.webp = products/products/demo/photo-28.webp
- `57d36b5554fb`: client/public/images/products/demo/photo-29.webp = products/products/demo/photo-29.webp
- `beada68cb16c`: client/public/images/products/demo/photo-30.webp = products/products/demo/photo-30.webp
- `59f02e135132`: client/public/images/products/demo/photo-31.webp = products/products/demo/photo-31.webp
- `da0c7d1c4f35`: client/public/images/products/demo/photo-32.webp = products/products/demo/photo-32.webp
- `e4171f5e7458`: client/public/images/products/demo/photo-33.webp = products/products/demo/photo-33.webp
- `825ed23acb23`: client/public/images/products/demo/photo-34.webp = products/products/demo/photo-34.webp
- `12c417a2341a`: client/public/images/products/demo/photo-35.webp = products/products/demo/photo-35.webp
- `78daa38f445d`: client/public/images/products/demo/photo-36.webp = products/products/demo/photo-36.webp
- `a81f5ddf794a`: client/public/images/products/demo/photo-37.webp = products/products/demo/photo-37.webp
- `f9e4ac6da481`: client/public/images/products/demo/photo-38.webp = products/products/demo/photo-38.webp
- `4eccbc2d1a49`: client/public/images/products/demo/photo-39.webp = products/products/demo/photo-39.webp
- `1a24254c56ca`: client/public/images/products/demo/photo-40.webp = products/products/demo/photo-40.webp
- `3c83bbcd9350`: client/public/images/products/demo/photo-41.webp = products/products/demo/photo-41.webp
- `cb17b269b01a`: client/public/images/products/demo/photo-42.webp = products/products/demo/photo-42.webp
- `21fc65bfcfc0`: client/public/images/products/demo/photo-43.webp = products/products/demo/photo-43.webp
- `64759f815390`: client/public/images/products/demo/photo-44.webp = products/products/demo/photo-44.webp
- `273f8c080eee`: client/public/images/products/demo/photo-46.webp = products/products/demo/photo-46.webp
- `8b0603909824`: client/public/images/products/demo/pose-lightweight-joggers.webp = products/products/ai/pose-lightweight-joggers.webp
- `43c44c511b1c`: client/public/images/products/demo/pulse-cropped-hoodie.webp = products/products/ai/pulse-cropped-hoodie.webp
- `50412fd5b32c`: client/public/images/products/demo/serene-yoga-top.webp = client/public/images/products/new photos/serene-yoga-top.webp = products/products/ai/serene-yoga-top.webp
- `4c366782e350`: client/public/images/products/demo/stealth-windrunner-jacket.webp = products/_review/originals/demo/stealth-windrunner-jacket.webp
- `e5c429f38357`: client/public/images/products/demo/stretch-band-set.webp = client/public/images/products/new photos/stretch-band-set.webp = products/_review/investigation/client__public__images__products__demo__stretch-band-set.webp = products/products/ai/stretch-band-set.webp
- `33007cdc85bc`: client/public/images/products/demo/stride-singlet.webp = products/products/ai/stride-singlet.webp
- `1aafcd950b2c`: client/public/images/products/demo/surge-training-shorts.webp = products/products/ai/surge-training-shorts.webp
- `a425cbd285fa`: client/public/images/products/demo/titan-compression-tank.webp = products/products/ai/titan-compression-tank.webp
- `cf6685cd4149`: client/public/images/products/demo/trail-runner-belt.webp = client/public/images/products/new photos/trail-runner-belt.webp = products/products/ai/trail-runner-belt.webp
- `3ac207fbf4b7`: client/public/images/products/demo/velocity-joggers.webp = client/public/images/products/new photos/velocity-joggers.webp = products/products/ai/velocity-joggers.webp
- `4faf0b301b3b`: client/public/images/products/demo/vortex-pro-cap.webp = client/public/images/products/new photos/vortex-pro-cap.webp
- `ff88ac95f90b`: client/public/images/products/demo/zephyr-running-jacket.webp = products/products/ai/zephyr-running-jacket.webp
- `59082a0bff8d`: client/public/images/products/fallback/aero-half-zip-pullover.webp = client/public/images/products/placeholders/aero-half-zip-pullover.webp
- `d332d13f3cca`: client/public/images/products/fallback/apex-performance-tee.webp = client/public/images/products/placeholders/apex-performance-tee.webp
- `a80ac0bbd91e`: client/public/images/products/fallback/aura-seamless-sports-bra.webp = client/public/images/products/placeholders/aura-seamless-sports-bra.webp
- `2a6ba2d15f32`: client/public/images/products/fallback/cadence-crop-tee.webp = products/_review/restored/cadence-crop-tee.owner-photo-as-placeholder.webp
- `ed766be0f94a`: client/public/images/products/fallback/calm-oversized-crewneck.webp = client/public/images/products/placeholders/calm-oversized-crewneck.webp
- `f9c115dfc8c0`: client/public/images/products/fallback/core-duffel-bag.webp = client/public/images/products/placeholders/core-duffel-bag.webp
- `e5164c81be08`: client/public/images/products/fallback/drift-oversized-tee.webp = client/public/images/products/placeholders/drift-oversized-tee.webp
- `ec93a5bb16a2`: client/public/images/products/fallback/dryline-swim-towel.webp = client/public/images/products/placeholders/dryline-swim-towel.webp
- `95657db787aa`: client/public/images/products/fallback/ease-mobility-shorts.webp = client/public/images/products/placeholders/ease-mobility-shorts.webp
- `a762e3983ff6`: client/public/images/products/fallback/elevate-longline-bra.webp = client/public/images/products/placeholders/elevate-longline-bra.webp
- `bf75fb9447c7`: client/public/images/products/fallback/flow-studio-jumpsuit.webp = client/public/images/products/placeholders/flow-studio-jumpsuit.webp
- `2f95f494f3a6`: client/public/images/products/fallback/flux-high-waist-leggings.webp = client/public/images/products/placeholders/flux-high-waist-leggings.webp
- `fd7b20df1ce3`: client/public/images/products/fallback/grip-training-gloves.webp = client/public/images/products/placeholders/grip-training-gloves.webp
- `e681eb7d3a63`: client/public/images/products/fallback/grounding-yoga-mat.webp = client/public/images/products/placeholders/grounding-yoga-mat.webp
- `1d794d8d37f4`: client/public/images/products/fallback/insight-running-socks-3-pack.webp = client/public/images/products/placeholders/insight-running-socks-3-pack.webp
- `8823c71bbdb1`: client/public/images/products/fallback/lagoon-two-piece-set.webp = client/public/images/products/new photos/lagoon-two-piece-set.webp = products/_review/investigation/client__public__images__products__fallback__lagoon-two-piece-set.webp
- `32effc7f7b02`: client/public/images/products/fallback/lagoon-two-piece-set3.webp = client/public/images/products/new photos/_variants/lagoon-two-piece-set3.webp = products/_review/investigation/client__public__images__products__fallback__lagoon-two-piece-set3.webp
- `35c38c120f76`: client/public/images/products/fallback/lotus-wide-leg-pants.webp = client/public/images/products/placeholders/lotus-wide-leg-pants.webp
- `080338a328e3`: client/public/images/products/fallback/lumen-reflective-vest.webp = client/public/images/products/placeholders/lumen-reflective-vest.webp
- `b76fb0fc05aa`: client/public/images/products/fallback/momentum-tech-hoodie.webp = client/public/images/products/placeholders/momentum-tech-hoodie.webp
- `b3c9818f21d0`: client/public/images/products/fallback/nova-training-shorts.webp = client/public/images/products/placeholders/nova-training-shorts.webp
- `df6dd30be043`: client/public/images/products/fallback/pacific-swim-cap.webp = client/public/images/products/placeholders/pacific-swim-cap.webp
- `66afcf4a6d8f`: client/public/images/products/fallback/pose-lightweight-joggers.webp = client/public/images/products/placeholders/pose-lightweight-joggers.webp
- `ad42dd260c97`: client/public/images/products/fallback/pulse-cropped-hoodie.webp = client/public/images/products/placeholders/pulse-cropped-hoodie.webp
- `c90fb7f34abb`: client/public/images/products/fallback/serene-yoga-top.webp = client/public/images/products/placeholders/serene-yoga-top.webp
- `64eae8c49a97`: client/public/images/products/fallback/sprint-split-shorts.webp = client/public/images/products/placeholders/sprint-split-shorts.webp
- `5cc5f97faa8f`: client/public/images/products/fallback/stealth-windrunner-jacket.webp = client/public/images/products/placeholders/stealth-windrunner-jacket.webp
- `99f5d5ed4c24`: client/public/images/products/fallback/stretch-band-set.webp = client/public/images/products/placeholders/stretch-band-set.webp
- `ea42c5eb0708`: client/public/images/products/fallback/stride-singlet.webp = client/public/images/products/placeholders/stride-singlet.webp
- `f6458757c2ba`: client/public/images/products/fallback/surge-training-shorts.webp = client/public/images/products/placeholders/surge-training-shorts.webp
- `f4373c70b7c7`: client/public/images/products/fallback/titan-compression-tank.webp = client/public/images/products/placeholders/titan-compression-tank.webp
- `97ada1e5b395`: client/public/images/products/fallback/trail-runner-belt.webp = client/public/images/products/placeholders/trail-runner-belt.webp
- `aa8a7ebb4ed0`: client/public/images/products/fallback/velocity-joggers.webp = client/public/images/products/placeholders/velocity-joggers.webp
- `00fb67f0bdfc`: client/public/images/products/fallback/vortex-pro-cap.webp = client/public/images/products/placeholders/vortex-pro-cap.webp
- `db42fb3c196a`: client/public/images/products/fallback/zephyr-running-jacket.webp = client/public/images/products/placeholders/zephyr-running-jacket.webp
- `f901a5e2470b`: client/public/images/products/new photos/drift-oversized-tee-sm.webp = products/products/ai/drift-oversized-tee-sm.webp
- `0cd96a3c4747`: client/public/images/products/new photos/dryline-swim-towel-sm.webp = products/products/ai/dryline-swim-towel-sm.webp
- `998a4670c031`: client/public/images/products/new photos/ease-mobility-shorts-sm.webp = products/products/ai/ease-mobility-shorts-sm.webp
- `a43e8afe4db1`: client/public/images/products/new photos/lumen-reflective-vest-sm.webp = products/products/ai/lumen-reflective-vest-sm.webp
- `b8935f7e84d8`: client/public/images/products/new photos/pose-lightweight-joggers-sm.webp = products/products/ai/pose-lightweight-joggers-sm.webp
- `c0d12164d0bf`: client/public/images/products/new photos/surge-training-shorts-sm.webp = products/products/ai/surge-training-shorts-sm.webp
- `5f47467dc494`: client/public/images/products/placeholder.webp = products/products/placeholder.webp
- `81eee8edee6d`: client/public/images/products/placeholders/balance-pilates-bodysuit.webp = products/_review/restored/balance-pilates-bodysuit.HEAD.webp
- `295ab6a3febe`: client/public/images/products/placeholders/cadence-crop-tee.webp = products/_review/originals/placeholders/cadence-crop-tee.original.webp = products/_review/regen/placeholders/cadence-crop-tee.webp = products/_review/restored/cadence-crop-tee.HEAD.webp
- `457141daeb14`: client/public/images/products/placeholders/current-swim-shorts.webp = products/_review/restored/current-swim-shorts.HEAD.webp
- `e43af3abdc5d`: client/public/images/products/placeholders/hydra-shaker-bottle.webp = products/_review/restored/hydra-shaker-bottle.HEAD.webp
- `ccbdcc8be421`: client/public/images/products/placeholders/lagoon-two-piece-set.webp = products/_review/restored/lagoon-two-piece-set.HEAD.webp
- `9271f2fc21bf`: client/public/images/products/placeholders/pace-running-tights.webp = products/_review/restored/pace-running-tights.HEAD.webp
- `78a419224ce6`: client/public/images/products/placeholders/riptide-training-swim-trunks.webp = products/_review/restored/riptide-training-swim-trunks.HEAD.webp
- `3c66060bdbce`: client/public/images/products/placeholders/tide-racerback-swimsuit.webp = products/_review/restored/tide-racerback-swimsuit.HEAD.webp
- `0e2518ff78b3`: products/_review/e2e/shots/A-admin-form-before.png = products/_review/e2e/shots/B-admin-form-after-upload.png
- `a751495fe69a`: products/_review/e2e/shots/desktop-admin-dashboard.png = products/_review/e2e/shots/desktop-admin-product-form-lagoon.png = products/_review/e2e/shots/desktop-admin-products.png = products/_review/e2e/shots/desktop-cart.png = products/_review/e2e/shots/desktop-checkout.png = products/_review/e2e/shots/desktop-pdp-cadence-unreviewed-landscape.png = products/_review/e2e/shots/desktop-pdp-grip-approved-stored.png = products/_review/e2e/shots/desktop-pdp-hydra-approved-stored.png = products/_review/e2e/shots/desktop-pdp-lagoon.png = products/_review/e2e/shots/desktop-pdp-pace-pending-real.png = products/_review/e2e/shots/desktop-pdp-pacific-placeholder.png = products/_review/e2e/shots/desktop-pdp-stealth-verified-real.png = products/_review/e2e/shots/desktop-pdp-titan-verified-real.png = products/_review/e2e/shots/desktop-shop.png
- `0ad371d3ece3`: products/_review/e2e/shots/mobile-admin-dashboard.png = products/_review/e2e/shots/mobile-admin-product-form-lagoon.png = products/_review/e2e/shots/mobile-admin-products.png = products/_review/e2e/shots/mobile-cart.png = products/_review/e2e/shots/mobile-checkout.png = products/_review/e2e/shots/mobile-pdp-cadence-unreviewed-landscape.png = products/_review/e2e/shots/mobile-pdp-grip-approved-stored.png = products/_review/e2e/shots/mobile-pdp-hydra-approved-stored.png = products/_review/e2e/shots/mobile-pdp-lagoon.png = products/_review/e2e/shots/mobile-pdp-pace-pending-real.png = products/_review/e2e/shots/mobile-pdp-pacific-placeholder.png = products/_review/e2e/shots/mobile-pdp-stealth-verified-real.png = products/_review/e2e/shots/mobile-pdp-titan-verified-real.png = products/_review/e2e/shots/mobile-shop.png
- `4e23f2ec07ba`: products/_review/hover-mobile-after-leave.png = products/_review/hover-mobile-during.png
- `c3c546678d4a`: products/_visual_audit/shots/desktop-hover-hydra-shaker-bottle-before.png = products/_visual_audit/shots/desktop-hover-hydra-shaker-bottle-left.png
- `3d05c671251f`: products/_visual_audit/shots/desktop-hover-stealth-windrunner-jacket-before.png = products/_visual_audit/shots/desktop-hover-stealth-windrunner-jacket-left.png
- `f8c6863d17d3`: server/uploads/products/11207dc4c9d1cfec7473d8579f34643c.webp = server/uploads/products/1479e0affc06142732d5eea1e632b958.webp = server/uploads/products/1a9d4d255bb8d80497be64209dabcf8a.webp = server/uploads/products/1e2d02bdb7ce98541871eadc7581eb85.webp = server/uploads/products/20ed123238a69215d44a17cab0154cdf.webp = server/uploads/products/2825b02ae9f82e09e24cbd635f00f350.webp = server/uploads/products/4f5f676db64523a373fc912227ca4e5d.webp = server/uploads/products/5161477aedca8733918aad41df213ac2.webp = server/uploads/products/523bdd65b311cffc8098428fce79ab56.webp = server/uploads/products/561ddc79208d893d46c8e56d4c5f91ea.webp = server/uploads/products/57f9088c43544c174e0e3c8608a728c4.webp = server/uploads/products/5a2d202ec576b0078d9bfb15d185e862.webp = server/uploads/products/5deb5f558b6a21faf322e650edfc97fa.webp = server/uploads/products/61924fcb907414d4d7476808db7f28b5.webp = server/uploads/products/637f23dc084d5d9afd7954722d2825f4.webp = server/uploads/products/710deb105c8e3d4a3df264f4251636d4.webp = server/uploads/products/81dd982ea6a86811065bc288e1e8514c.webp = server/uploads/products/89a031854b522a38326febf726472e54.webp = server/uploads/products/9376964182c613ac548505ed0eb39413.webp = server/uploads/products/9b5d3b6116f21e1dc225f6432d1b5b69.webp = server/uploads/products/bcd3481215be8f8fb449f13eb32a1091.webp = server/uploads/products/d2a49a75643f2dc3a88769cf10ec5e26.webp = server/uploads/products/d80d0284d03317262ead85520a1016d6.webp = server/uploads/products/ddaee7ccd752c42eadf7d364377b4a68.webp = server/uploads/products/e06af2f406c5c1f7818e6cf87fc618c2.webp = server/uploads/products/e213725c325de90b546f85b1398eef3b.webp = server/uploads/products/e3da8e69832c00ef93727beabde095d4.webp = server/uploads/products/f2bffba5a60a9fe4b89d9714e1c97251.webp = server/uploads/products/f31aeab2ffe8fe33aa7c5ebb1ee54fa9.webp = server/uploads/products/f3a99c70f369eba5291cfe0ba7111be5.webp = server/uploads/products/f6e9cbcfe00b3c9149a079d6af6bbf77.webp = server/uploads/products/fee89e3a66fe472caa98c5f106cef6b8.webp
- `50bb463eb3fb`: server/uploads/products/1aea0e25c401c872691ef3d094b41894.webp = server/uploads/products/a9597da888cad43a455b54a463ff53c9.webp
- `99cc72ee0c54`: server/uploads/products/3a2662af8e03fdab6c67c98c4d005583.webp = server/uploads/products/3ad1515fb21e6904ad72c6f1206a06a0.webp = server/uploads/products/94b2b373535f0cc12cdb678051a27e5b.webp = server/uploads/products/981bbf83a5cedd1d31c7e12dea75dde7.webp = server/uploads/products/f2b584fdfac409fd9b0f32bbe4fd4927.webp
- `d8fd70b4f61e`: server/uploads/products/3c435613da9876ebfc5e4935b179fa09.webp = server/uploads/products/91c6c0cd121f99fd561439308aade7ac.webp = server/uploads/products/ac116162eb58b340a788f126e7062908.webp = server/uploads/products/cba8525005e2eeab2a882e6106c08613.webp
- `4b227c886003`: server/uploads/products/8998b59f8c047b71831eba78af3b8ef4.webp = server/uploads/products/d28cda2005d0ee07bcefdd4519338051.webp
- `855dd5ae006e`: server/uploads/products/b86e470102c8b6d817b3e43db752cf74.webp = server/uploads/products/d027e17b8bdc45c7128f22693fc26857.webp
