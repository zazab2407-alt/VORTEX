# OWNER DECISIONS REQUIRED

Everything below is something the code cannot decide. Nothing here has been invented. Each item says what is missing and what it blocks.

## Launch blockers (must be resolved before a live store)

1. **Official store domain (`CLIENT_URL`, `PUBLIC_API_URL`).** Production refuses localhost, private networks and plain HTTP. Without the real https domain the server will not start in production, and order-email images cannot be linked.
2. **`VITE_SITE_URL`.** Not set, so `sitemap.xml` is not generated. Needs the same public domain.
3. **Sender address (`MAIL_FROM`).** The development default `no-reply@vortex.com` is not approved. Production refuses to start when SMTP is configured without `MAIL_FROM`. Decide the sender address and make sure the domain's DNS allows sending (SPF/DKIM).
4. **SMTP credentials.** Needed to prove a real send. No real SMTP send has been performed, so delivery is unverified.
5. **Business details (`STORE_EMAIL`, `STORE_PHONE`, `STORE_ADDRESS`).** Production warns while they are empty. The demo values are fictional and are refused in production.
6. **Return window (`RETURN_WINDOW_DAYS`), shipping flat rate (`SHIPPING_FLAT_RATE`), free-shipping threshold (`FREE_SHIPPING_THRESHOLD`).** Left unset on purpose. Their values are business decisions, and no default was invented.
7. **Currency and tax.** The currency defaults to USD and the locale to en-US; the store's real currency (and whether tax applies) must be confirmed. No tax rule exists in the code.
8. **Promo code (`PROMO_CODE`).** Optional. The demo codes `VORTEX10` and `WELCOME15` are refused in production. Decide whether a launch code exists.
9. **Official logo.** No VORTEX logo file exists in the repository. The store and emails use a text wordmark (VORTE + orange X), which is not an image. If an official logo exists, supply it as a file and it can replace the wordmark.

## Image and licence blockers (do not approve without evidence)

10. **AI-generated photos: generator and licence terms do not match.** The licence records cite OpenAI's Terms of Use, while the owner later stated the photos were generated with Google Gemini. Decide which is correct, then provide the terms that actually apply to the generator and keep the record matching the truth.
11. **Owner-only licence statements.** The owner's statements (2026-12-05, 2026-12-07, 2026-12-13, 2026-12-15) are recorded as the owner's own words. The developer has not verified any provider terms.
12. **The "Rolex" listing.** The owner's 2026-12-15 statement says a listed Rolex watch is genuine. A third-party luxury brand listed in a sportswear store needs proof of authorised supply, or it must be removed. This is a trademark and counterfeit risk.
13. **People in photos.** Some CC BY photos show identifiable people. Consent for commercial use of their likeness has not been checked for any photo.
14. **Ledger data defect.** `originalPixels` reads "undefinedxundefined" in all 56 records of `demoImages.json`. Do not rely on it; it needs regenerating from the files.
15. **Category images.** The owner states the category images are licensed, but no author, source or licence name was given, so none is recorded.

## Non-blocking decisions

16. **Return and refund policy text.** `data/policies.ts` contains the placeholder "The full terms are being finalised by the business." The owner must approve final policy text.
17. **Order-email photo credits.** CC BY credits appear automatically for shown photos. Confirm the attribution wording is acceptable.
18. **Email rendering in real clients.** Gmail, Outlook and mobile inboxes have not been tested. This requires an owner-provided test mailbox or the owner's approval to send test messages.

## Added in the latest review round

19. **Accept the at-least-once email risk?** The outbox can send a confirmation twice in rare cases (a crash after the mail server accepted it, or a database outage while recording the send). The order itself is never duplicated. The risk is documented in `handoff/EMAIL_OUTBOX.md`. Decide whether this is acceptable before launch, or whether a provider with idempotency keys is needed.
20. **The 63 files in `products/_review/`.** They are screenshots, one-off scripts, logs, a copy of an older ledger and an `e2e` folder. They are untracked and were not changed or deleted. Decide whether to keep them, archive them outside the repository, or commit them. Their owner is not recorded in the repository.
21. **`handoff/email-preview/`** holds generated HTML and text from a fictional order. Decide whether generated previews belong in the repository.
22. **Seeding workflow in the README.** The README recommends seeding `vortex_playground` as the safe demo database. Automated checks in this project never use that database. Decide whether the recommendation stays, or whether seeding should move to a `vortex_test_*` database for the demo.
23. **`ALLOW_LOCAL_REHEARSAL`.** The flag exists for rehearsing a production start on the owner's own computer. Confirm the owner wants it at all, or prefers that rehearsals never use production mode.
