# Branch comparison: `project-sync/full-project` vs `main`

Measured with git on the local repository. Nothing was merged, committed, staged or checked out.

## Counts
- `main` commits not in the branch: **0**.
- Branch commits not in `main`: **37**.
- So the branch is **37 ahead, 0 behind**. A fast-forward is possible in principle.
- Diff against `main`: **926 files changed, 55,636 insertions, 1,250 deletions**.

## Commit history (branch-only, newest first, main excerpt)
Most recent: `bffd725` "Sync the full local VORTEX project (pending work from all sessions)". This is a single large sync commit, so the history is hard to review commit by commit.
Earlier branch commits cover: production refusing demo values, product-card placeholder rules, licence records, admin dashboard checks, shop filter and page-jump fixes, unisex filter, new-arrivals window, replica test runner.

## Merge risks
1. **Large uncommitted working state.** The working tree has about 21 modified tracked files plus about 75 untracked files that are not in any commit. A merge or checkout would not carry them, so the branch on `main` would not match the working copy.
2. **Untracked code that tracked code imports.** `server/src/config/storeDetails.js` (imported by `env.js`), `server/src/models/EmailOutbox.js` and `server/src/services/emailOutbox.js` (imported by the mailer and order flow) are untracked. A commit of the tracked files alone would not compile.
3. **Licence records changed meaning.** Commit `23e472a` and later commits edit licence records, and the owner's generator statement contradicts an earlier record (see OWNER_DECISIONS.md, item 10). Merging without resolving this carries the inaccuracy to `main`.
4. **Generated and review artefacts.** `products/_review/` contains 63 untracked files (screenshots, scripts, logs). They must not be merged into `main` unless the owner decides so.
5. **Rename/line-ending noise.** `git diff --check` reports CRLF warnings for `.gitignore`. Line-ending normalisation should be settled before the merge so the diff is readable.

## Merge readiness
**Not ready.** Reasons: uncommitted and untracked work must be committed (or excluded on purpose) first; the licence record contradiction is unresolved; the owner decisions in OWNER_DECISIONS.md are open. Recommended order: resolve licence records, decide what the 63 `_review` files are, commit the verified code in logical units, then review the 926-file diff before any merge. No merge has been performed.
