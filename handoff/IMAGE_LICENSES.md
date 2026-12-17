# Image licences and sources

## Update 2026-12-07 (supersedes the counts below where they differ)

Current state of the 40 products, from the registries and `npm run check:images`:

- **21 products** show a verified AI-generated photo from `client/public/images/products/demo/<slug>.webp` (`VERIFIED_PHOTOS`). Each has a record in `server/src/seed/demoImages.json` with its source, licence note and the product it is used by.
- **3 products** show an approved real photo from `client/public/images/products/fallback/<slug>.webp` (`current-swim-shorts`, `pace-running-tights`, `hydra-shaker-bottle`). The owner confirmed these are AI-generated. They are documented in `server/src/seed/fallbackLedger.json` (status `approved`, source, licence note, hash, review date). The owner states they were generated with Google Gemini and that the licence is legal and covers commercial use (owner statements, 2026-12-13); these statements are recorded as the owner's own words and the developer did not verify the Gemini terms independently.
- **4 products** show their approved stored photo (`APPROVED_PRODUCT_PHOTOS`).
- **How the counts reconcile (checked 2026-12-07 from the registries):** 21 + 3 + 4 + 12 = 40 products, with no product counted twice. `APPROVED_STORED_SLUGS` lists 5 slugs, but `hydra-shaker-bottle` is also in the reviewed-fallback list, and the reviewed fallback photo wins, so only 4 products show a stored photo. `npm run check:images` reports **22** approved photos because it counts image *files*: the 21 verified primary photos plus the 1 extra orange Hydra photo. The 3 reviewed fallback photos are documented in `fallbackLedger.json` and are not part of that 22. `demoImages.json` holds 78 records: 56 Wikimedia Commons (46 product photos + 10 site images) and 22 AI-generated (21 verified + the orange Hydra photo).
- **Generator correction (owner statement, 2026-12-13):** the 22 AI photos recorded in `demoImages.json` and the 3 approved fallback photos were generated with Google Gemini, not ChatGPT / OpenAI. Any older mention of ChatGPT / OpenAI further down this file is superseded by this line. `server/tests/seed.test.mjs` now expects the Gemini owner-statement record format.
- **12 products** show their original VORTEX placeholder (`client/public/images/products/placeholders/<slug>.webp`, 1000x1250, "Product photo coming soon"): `momentum-tech-hoodie`, `nova-training-shorts`, `sprint-split-shorts`, `aero-half-zip-pullover`, `lotus-wide-leg-pants`, `grounding-yoga-mat`, `pacific-swim-cap` (no photo yet) and five owner photos rejected on review: `cadence-crop-tee` (pink, catalogue has white and olive), `balance-pilates-bodysuit` (sage green, catalogue has black and navy), `lagoon-two-piece-set` (teal full-length leggings, catalogue has navy and sand), `riptide-training-swim-trunks` (navy with teal stripes, catalogue has black, orange and grey), `tide-racerback-swimsuit` (large wave emblem and TIDE logotype that look like a third-party brand mark).
- **Extra photo:** `/images/products/demo/hydra-shaker-bottle-orange.webp` (orange is a catalogue colour of Hydra Shaker Bottle) is shown after the primary black photo in the gallery. It was copied unchanged from `products/products/ai/hydra-shaker-bottle.webp` and recorded in `demoImages.json` under the existing owner-confirmed ChatGPT / OpenAI record format (it comes from the owner's `ai` folder, the batch covered by the owner's 2026-12-05 confirmation; its individual generation record is not kept).
- **Numbered files** (`<slug>2.webp`, `<slug>3.webp`) in the fallback folder are the owner's placeholders. They are never shown as product photos, never approved, and are not changed.
- **Stealth Windrunner Jacket** keeps the existing client image (with reflective details). The different version in `products/products/ai` was not used.
- A photo that is new or changed in `fallback` stays unreviewed (the placeholder is shown) until it is looked at and recorded in the ledger; a changed hash alone never approves it. The check runs only when `npm run check:images` / `npm test` / `npm run build` is run.
- Audit copies of the files that were replaced or restored are in `products/_review` (`restored/`, `fallbackLedger.before-2026-12-07.json`, `demoImages.before-2026-12-07.json`).

Email hero: `/images/email/hero.jpg` is a 1200x720 JPEG re-encoded from `/images/site/hero.webp` (Andrea Piacquadio, CC0, see the hero row above) by `server/scripts/build-email-assets.mjs`.

## Owner decision on image licensing

- **2026-12-05:** the project owner confirmed commercial use of the 21 AI-generated product images (ChatGPT / OpenAI image generation, under the OpenAI Terms of Use). The developer did not verify those terms independently; re-check them if they change.
- **2026-12-07:** the project owner stated that all VORTEX images are licensed for use and approved keeping the current images and using them commercially. No image was replaced or deleted.
- `server/tests/seed.test.mjs` accepts exactly two kinds of record: an allow-listed open licence with a Wikimedia Commons source page, or the OpenAI Terms of Use entry that carries the owner's dated confirmation, the OpenAI terms URL and the generation note. Any record without a licence and source fails the test.


## Current storefront status (read this first)

- **5 product photos are approved** after a visual check against the product. They are shown as they are: `aura-seamless-sports-bra`, `flux-high-waist-leggings`, `elevate-longline-bra`, `grip-training-gloves`, `hydra-shaker-bottle`.
- **35 products show their own placeholder** (`client/public/images/products/fallback/<slug>.webp`). Their stored photos are **not shown**, because a visual check found they do not match the product (for example a shoe for a bag, a treadmill for a jacket, a child for a running jacket). The files are kept on disk and nothing was deleted.
- **No replacement photos have been obtained yet.** The placeholders are temporary illustrations, not photographs.
- Earlier wording in this file said each product uses a matching photo. That was not true for those 35 products and is withdrawn.

What decides which photo a product shows is `client/src/utils/productImage.ts`:

- `APPROVED_PRODUCT_PHOTOS` lists the five products above, whose stored photo (from the database) is shown. Each was checked by eye against the product.
- `VERIFIED_PHOTOS` is a registry of photos served from `client/public/images/products/demo/<slug>.webp`, independent of what MongoDB stores. **It is empty today.** An entry is allowed only with the file present, a visual check, and a source and licence record for that exact file in `server/src/seed/demoImages.json`. `npm run check:images` and the tests fail otherwise.

The database is not updated by this code. The sync script `server/scripts/sync-product-images.mjs` is prepared (it now uses the path `products/demo/<slug>.webp`, which the server's image validator accepts) but has **not** been run.

## Open licence obligations (not yet met)

- **Attribution is required and not displayed.** All five approved photos are CC BY 2.0 (photo-01 by Nenad Stojkovic; photo-05, 07, 10 and 45 by Shixart1985). CC BY requires crediting the author and linking the licence. The table below records this, but nothing on the storefront shows it. Add a credits notice (or replace these photos) before going live.
- **People in photos.** Some photos show identifiable people. The Creative Commons licence on a photo does not by itself prove the person agreed to commercial use of their image. This has not been checked for any photo.
- **Archived Unsplash images.** 16 files in `client/public/images/products/<slug>/` (core-duffel-bag, current-swim-shorts, hydra-shaker-bottle, pacific-swim-cap, riptide-training-swim-trunks, tide-racerback-swimsuit) were committed as retired "previously banned" images. They have no source or licence record, are not used by the storefront, and must not be used until one exists.

## Source of the photos on disk

All photos are demo content, hosted locally under `client/public/images/`. Nothing is hotlinked by the photo mappings.

The table below comes from `server/src/seed/demoImages.json`, which records the Commons source page, author and licence of each file. The ledger holds only CC0, public-domain and CC BY 2.0/4.0 licences (33 CC BY 2.0, 7 CC BY 4.0, 13 CC0, 3 public domain); no share-alike or non-commercial licence appears in it. Those details were taken from Commons metadata by an earlier session. They have not been re-verified file by file against the Commons pages in this review, and the ledger's `originalPixels` field is broken (it reads "undefinedxundefined" in all 56 records), so do not rely on it.

Attribution (CC BY) is recorded in the table. A credit notice on the storefront is not yet in place (see "Open licence obligations").

Photos: 46 product photos (photo-01..46) and 10 storefront photos. `server/src/seed/demoPhotos.js` still maps one photo to each product, but those mappings were made without checking the photo against the product. The storefront shows the stored photo for only the five approved products; the other 35 show a placeholder. Photos 06, 22, 26, 27, 38 and 40 are not mapped to any product.

| Local file | Photographer | Source page | Licence |
|---|---|---|---|
| `/images/products/demo/photo-01.webp` | Nenad Stojkovic | https://commons.wikimedia.org/wiki/File:Woman_doing_squat_workout_in_gym_with_barbell,_back_view.jpg | CC BY 2.0 ([link](https://creativecommons.org/licenses/by/2.0/)) |
| `/images/products/demo/photo-02.webp` | Nenad Stojkovic | https://commons.wikimedia.org/wiki/File:Woman_doing_squat_workout_in_gym_with_barbell.jpg | CC BY 2.0 ([link](https://creativecommons.org/licenses/by/2.0/)) |
| `/images/products/demo/photo-03.webp` | Samson Ssemakadde | https://commons.wikimedia.org/wiki/File:Gym_workout_machine.jpg | CC0 ([link](https://creativecommons.org/publicdomain/zero/1.0/)) |
| `/images/products/demo/photo-04.webp` | Samson Ssemakadde | https://commons.wikimedia.org/wiki/File:Gym_workout_machines.jpg | CC0 ([link](https://creativecommons.org/publicdomain/zero/1.0/)) |
| `/images/products/demo/photo-05.webp` | Shixart1985 | https://commons.wikimedia.org/wiki/File:Fitness_enthusiast_prepares_for_strength_training_workout_in_modern_gym_environment_closeup.jpg | CC BY 2.0 ([link](https://creativecommons.org/licenses/by/2.0/)) |
| `/images/products/demo/photo-06.webp` | Shixart1985 | https://commons.wikimedia.org/wiki/File:Individual_preparing_for_a_workout_in_a_modern_gym_environment.jpg | CC BY 2.0 ([link](https://creativecommons.org/licenses/by/2.0/)) |
| `/images/products/demo/photo-07.webp` | Shixart1985 | https://commons.wikimedia.org/wiki/File:Gym_workout_session_focusing_on_strength_training_with_a_female_athlete_using_gym_equipment_in_a_fitness_studio.jpg | CC BY 2.0 ([link](https://creativecommons.org/licenses/by/2.0/)) |
| `/images/products/demo/photo-08.webp` | Shixart1985 | https://commons.wikimedia.org/wiki/File:Close_up_of_hands_of_a_fit_woman_in_the_gym,_exercising_legs_doing_cardio_workout.jpg | CC BY 2.0 ([link](https://creativecommons.org/licenses/by/2.0/)) |
| `/images/products/demo/photo-09.webp` | Shixart1985 | https://commons.wikimedia.org/wiki/File:Innovative_fitness_tool_used_for_strength_training_in_a_gym_environment_during_a_workout_session.jpg | CC BY 2.0 ([link](https://creativecommons.org/licenses/by/2.0/)) |
| `/images/products/demo/photo-10.webp` | Shixart1985 | https://commons.wikimedia.org/wiki/File:Fitness_enthusiast_uses_unique_water_jug_for_exercise_in_modern_gym_during_evening_workout_session.jpg | CC BY 2.0 ([link](https://creativecommons.org/licenses/by/2.0/)) |
| `/images/products/demo/photo-11.webp` | Shixart1985 | https://commons.wikimedia.org/wiki/File:Fitness_equipment_in_a_modern_gym_with_various_machines_and_workout_space_during_the_morning_hours.jpg | CC BY 2.0 ([link](https://creativecommons.org/licenses/by/2.0/)) |
| `/images/products/demo/photo-12.webp` | Shixart1985 | https://commons.wikimedia.org/wiki/File:This_gym_room_showcases_various_workout_machines.jpg | CC BY 2.0 ([link](https://creativecommons.org/licenses/by/2.0/)) |
| `/images/products/demo/photo-13.webp` | Shixart1985 | https://commons.wikimedia.org/wiki/File:Person_preparing_to_lift_a_barbell_at_a_gym_with_water_bottle_nearby_during_a_workout_session.jpg | CC BY 2.0 ([link](https://creativecommons.org/licenses/by/2.0/)) |
| `/images/products/demo/photo-14.webp` | Shixart1985 | https://commons.wikimedia.org/wiki/File:Woman_exercises_at_a_gym_using_a_weight_machine_while_wearing_workout_clothes.jpg | CC BY 2.0 ([link](https://creativecommons.org/licenses/by/2.0/)) |
| `/images/products/demo/photo-15.webp` | ThoroughlyReviewed | https://commons.wikimedia.org/wiki/File:Fitness_model_shoulder_exercise_weight_training_(32004749753).jpg | CC BY 2.0 ([link](https://creativecommons.org/licenses/by/2.0/)) |
| `/images/products/demo/photo-16.webp` | Nenad Stojkovic | https://commons.wikimedia.org/wiki/File:Attractive_man_lifting_dumbbell_weight_for_exercise_in_fitness_gym.jpg | CC BY 2.0 ([link](https://creativecommons.org/licenses/by/2.0/)) |
| `/images/products/demo/photo-17.webp` | Nenad Stojkovic | https://commons.wikimedia.org/wiki/File:Close-up_Hand_holding_dumbbell_in_gym.jpg | CC BY 2.0 ([link](https://creativecommons.org/licenses/by/2.0/)) |
| `/images/products/demo/photo-18.webp` | Singlespeedfahrer | https://commons.wikimedia.org/wiki/File:Kurzhanteln_2_x_15_kg_2v2.jpg | CC0 ([link](https://creativecommons.org/publicdomain/zero/1.0/)) |
| `/images/products/demo/photo-19.webp` | Nenad Stojkovic | https://commons.wikimedia.org/wiki/File:Fit_young_man_caucasian_running_on_machine_treadmill_workout_in_gym.jpg | CC BY 2.0 ([link](https://creativecommons.org/licenses/by/2.0/)) |
| `/images/products/demo/photo-20.webp` | Nenad Stojkovic | https://commons.wikimedia.org/wiki/File:Young_man_running_on_treadmill_during_sports_training_in_a_gym.jpg | CC BY 2.0 ([link](https://creativecommons.org/licenses/by/2.0/)) |
| `/images/products/demo/photo-21.webp` | Larry D. Moore | https://commons.wikimedia.org/wiki/File:Exercise_Treadmill_Convey_Motion.jpg | CC BY 4.0 ([link](https://creativecommons.org/licenses/by/4.0/)) |
| `/images/products/demo/photo-22.webp` | W.carter | https://commons.wikimedia.org/wiki/File:Treadmill_from_Viking_Sport,_front.jpg | CC BY 4.0 ([link](https://creativecommons.org/licenses/by/4.0/)) |
| `/images/products/demo/photo-23.webp` | Wonderlane | https://commons.wikimedia.org/wiki/File:Jump_rope_-_cross_over_-_1.jpg | CC BY 2.0 ([link](https://creativecommons.org/licenses/by/2.0/)) |
| `/images/products/demo/photo-24.webp` | Staff Sgt. Andrew Porch | https://commons.wikimedia.org/wiki/File:Kettlebell_130418-A-EN604-688.jpg | Public domain ([link](https://commons.wikimedia.org/wiki/Commons:Public_domain)) |
| `/images/products/demo/photo-25.webp` | Corn cheese | https://commons.wikimedia.org/wiki/File:Fitness_bar_with_resistance_tube.jpg | CC0 ([link](https://creativecommons.org/publicdomain/zero/1.0/)) |
| `/images/products/demo/photo-26.webp` | Nenad Stojkovic | https://commons.wikimedia.org/wiki/File:Woman_on_a_yoga_mat_next_to_a_window_doing_lower_back_exercises_-_50401795697.jpg | CC BY 2.0 ([link](https://creativecommons.org/licenses/by/2.0/)) |
| `/images/products/demo/photo-27.webp` | Nenad Stojkovic | https://commons.wikimedia.org/wiki/File:Closeup_of_the_woman_on_a_yoga_mat_stretching_her_hips._(50398220748).jpg | CC BY 2.0 ([link](https://creativecommons.org/licenses/by/2.0/)) |
| `/images/products/demo/photo-28.webp` | Shixart1985 | https://commons.wikimedia.org/wiki/File:Top_view_of_a_woman_lying_on_the_yoga_mat.jpg | CC BY 2.0 ([link](https://creativecommons.org/licenses/by/2.0/)) |
| `/images/products/demo/photo-29.webp` | Shixart1985 | https://commons.wikimedia.org/wiki/File:A_woman_prepares_for_her_yoga_routine.jpg | CC BY 2.0 ([link](https://creativecommons.org/licenses/by/2.0/)) |
| `/images/products/demo/photo-30.webp` | Femivaco | https://commons.wikimedia.org/wiki/File:Yoga_mat_and_water_bottle_in_a_living_room.jpg | CC BY 4.0 ([link](https://creativecommons.org/licenses/by/4.0/)) |
| `/images/products/demo/photo-31.webp` | Shixart1985 | https://commons.wikimedia.org/wiki/File:A_woman_standing_on_a_yoga_mat_in_front_of_a_chair.jpg | CC BY 2.0 ([link](https://creativecommons.org/licenses/by/2.0/)) |
| `/images/products/demo/photo-32.webp` | Mimimccraney | https://commons.wikimedia.org/wiki/File:Hoka_Running_Shoe.jpg | CC0 ([link](https://creativecommons.org/publicdomain/zero/1.0/)) |
| `/images/products/demo/photo-33.webp` | RichardBH from Hamilton, Canada | https://commons.wikimedia.org/wiki/File:Pink_Running_Shoes_(8086978002).jpg | CC BY 2.0 ([link](https://creativecommons.org/licenses/by/2.0/)) |
| `/images/products/demo/photo-34.webp` | MarkBuckawicki | https://commons.wikimedia.org/wiki/File:Running_shoes_display_2.JPG | CC0 ([link](https://creativecommons.org/publicdomain/zero/1.0/)) |
| `/images/products/demo/photo-35.webp` | Andrea Piacquadio | https://commons.wikimedia.org/wiki/File:Women_in_Sport_Bra_and_Leggings_1,_by_Andrea_Piacquadio.jpg | CC0 ([link](https://creativecommons.org/publicdomain/zero/1.0/)) |
| `/images/products/demo/photo-36.webp` | Andrea Piacquadio | https://commons.wikimedia.org/wiki/File:Young_Woman_in_Red_Sport_Bra_by_Andrea_Piacquadio_-_1.jpg | CC0 ([link](https://creativecommons.org/publicdomain/zero/1.0/)) |
| `/images/products/demo/photo-37.webp` | Andrea Piacquadio | https://commons.wikimedia.org/wiki/File:Women_in_Sport_Bra_and_Leggings_5,_by_Andrea_Piacquadio.jpg | CC0 ([link](https://creativecommons.org/publicdomain/zero/1.0/)) |
| `/images/products/demo/photo-38.webp` | Rusty Clark - On the Air M-F 8am-noon from merritt usland FL | https://commons.wikimedia.org/wiki/File:Colorful_sports_bras_in_Walmart.jpg | CC BY 2.0 ([link](https://creativecommons.org/licenses/by/2.0/)) |
| `/images/products/demo/photo-39.webp` | Challahbai15 | https://commons.wikimedia.org/wiki/File:US_Army_physical_training_(PT)_formation_on_Fort_Lewis,_Washington.jpg | CC0 ([link](https://creativecommons.org/publicdomain/zero/1.0/)) |
| `/images/products/demo/photo-40.webp` | Official U.S. Navy Page from United States of America | https://commons.wikimedia.org/wiki/File:Sailors_perform_physical_fitness_training._(8408580084).jpg | Public domain ([link](https://commons.wikimedia.org/wiki/Commons:Public_domain)) |
| `/images/products/demo/photo-41.webp` | Shixart1985 | https://commons.wikimedia.org/wiki/File:Man_performs_push-ups_in_a_gym_during_a_fitness_session_in_the_early_evening,_demonstrating_strength_and_determination.jpg | CC BY 2.0 ([link](https://creativecommons.org/licenses/by/2.0/)) |
| `/images/products/demo/photo-42.webp` | Shixart1985 | https://commons.wikimedia.org/wiki/File:Man_resting_after_the_workout_in_the_gym.jpg | CC BY 2.0 ([link](https://creativecommons.org/licenses/by/2.0/)) |
| `/images/products/demo/photo-43.webp` | Nenad Stojkovic | https://commons.wikimedia.org/wiki/File:Fit_young_man_doing_deadlift_exercise_in_gym.jpg | CC BY 2.0 ([link](https://creativecommons.org/licenses/by/2.0/)) |
| `/images/products/demo/photo-44.webp` | Nenad Stojkovic | https://commons.wikimedia.org/wiki/File:Attractive_sporty_woman_doing_overhead_press_in_gym_with_barbell.jpg | CC BY 2.0 ([link](https://creativecommons.org/licenses/by/2.0/)) |
| `/images/products/demo/photo-45.webp` | Shixart1985 | https://commons.wikimedia.org/wiki/File:Woman_performing_strength_training_exercises_in_a_fitness_center.jpg | CC BY 2.0 ([link](https://creativecommons.org/licenses/by/2.0/)) |
| `/images/products/demo/photo-46.webp` | Nenad Stojkovic | https://commons.wikimedia.org/wiki/File:Tired_blonde_woman_in_the_gym._End_of_training.jpg | CC BY 2.0 ([link](https://creativecommons.org/licenses/by/2.0/)) |
| `/images/site/hero.webp` | Andrea Piacquadio | https://commons.wikimedia.org/wiki/File:Women_in_Sport_Bra_and_Leggings_by_Andrea_Piacquadio_-_1.jpg | CC0 ([link](https://creativecommons.org/publicdomain/zero/1.0/)) |
| `/images/site/men-banner.webp` | Nenad Stojkovic | https://commons.wikimedia.org/wiki/File:Fit_young_man_doing_deadlift_exercise_in_gym.jpg | CC BY 2.0 ([link](https://creativecommons.org/licenses/by/2.0/)) |
| `/images/site/women-banner.webp` | Andrea Piacquadio | https://commons.wikimedia.org/wiki/File:Women_in_Sport_Bra_and_Leggings_2,_by_Andrea_Piacquadio.jpg | CC0 ([link](https://creativecommons.org/publicdomain/zero/1.0/)) |
| `/images/site/promo.webp` | Shixart1985 | https://commons.wikimedia.org/wiki/File:Woman_with_long_curly_hair_sitting_on_yoga_mat_and_working_on_a_laptop.jpg | CC BY 2.0 ([link](https://creativecommons.org/licenses/by/2.0/)) |
| `/images/site/gallery-1.webp` | Larry D. Moore | https://commons.wikimedia.org/wiki/File:Abstract_Perspective_of_a_Treadmill_1.jpg | CC BY 4.0 ([link](https://creativecommons.org/licenses/by/4.0/)) |
| `/images/site/gallery-2.webp` | Larry D. Moore | https://commons.wikimedia.org/wiki/File:Abstract_Perspective_of_a_Treadmill_2.jpg | CC BY 4.0 ([link](https://creativecommons.org/licenses/by/4.0/)) |
| `/images/site/gallery-3.webp` | W.carter | https://commons.wikimedia.org/wiki/File:Treadmill_from_Viking_Sport,_side.jpg | CC BY 4.0 ([link](https://creativecommons.org/licenses/by/4.0/)) |
| `/images/site/gallery-4.webp` | Flame, not lame | https://commons.wikimedia.org/wiki/File:Cream_Colored_Bra_on_Bed.jpg | CC0 ([link](https://creativecommons.org/publicdomain/zero/1.0/)) |
| `/images/site/gallery-5.webp` | Spc. Eric Liesse | https://commons.wikimedia.org/wiki/File:Morning_Physical_Training_DVIDS100978.jpg | Public domain ([link](https://commons.wikimedia.org/wiki/Commons:Public_domain)) |
| `/images/site/gallery-6.webp` | W.carter | https://commons.wikimedia.org/wiki/File:Treadmill_from_Viking_Sport,_folded.jpg | CC BY 4.0 ([link](https://creativecommons.org/licenses/by/4.0/)) |

## Owner statement (2026-12-15)

The owner states that the images used by the store, including the category images, are licensed, and that the Rolex watch listed in the store is genuine. No author, source or licence name was given, so none is recorded here, and the developer has not verified either statement.
