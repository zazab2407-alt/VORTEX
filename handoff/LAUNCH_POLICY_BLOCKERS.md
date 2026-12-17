# VORTEX — Launch policy blockers

Status: OPEN. These business decisions are not made in the project. The storefront must not go live with the affected pages
until each item below is decided, written by the business, and checked by its legal advisor where one applies.

Nothing in this file is a policy. It records what is missing so that no one invents it.

## 1. What was found in the customer-facing UI

Found during the audit (`client/src`, `server/src`, configuration and handoff documents):

| Where | Customer-visible text | Action taken |
|---|---|---|
| `data/policies.ts` Returns: Return window | `[PLACEHOLDER: number of days ... or state that returns are not accepted]` | Section removed. No return period is stated anywhere. |
| `data/policies.ts` Returns: Which items can be returned | `[PLACEHOLDER: eligibility conditions ...]` | Section removed. |
| `data/policies.ts` Returns: How to request a return | `[PLACEHOLDER: step-by-step process ...]` | Section removed. Replaced by a neutral note to use the Contact page. |
| `data/policies.ts` Returns: Damaged or incorrect items | `[PLACEHOLDER: what to do ... time limit]` | Merged into the neutral Contact-page note. No time limit stated. |
| `data/policies.ts` Returns: How refunds are paid | `[PLACEHOLDER: refund method ... timing ... deductions]` | Section removed. No refund method, timing or deduction stated. |
| `data/policies.ts` Returns: intro | "The full terms are being finalised by the business." | Replaced with a plain description. |
| `data/policies.ts` FAQ: cancel | `[PLACEHOLDER: what the customer should do ... processing order]` | Replaced with the confirmed rule: no online cancellation once processing starts. |
| `data/policies.ts` FAQ: shipping | `[PLACEHOLDER: delivery areas, typical delivery times and courier]` | Removed. No delivery area, time or courier stated. |
| `data/policies.ts` FAQ: contact | `[PLACEHOLDER: expected reply time]` | Removed. |
| `data/policies.ts` Privacy: intro | "It is a draft until the business completes the placeholders below." | Replaced with a plain description. |
| `data/policies.ts` Privacy: Who we are | `[PLACEHOLDER: legal name, registered address, privacy contact]` | Section removed. |
| `data/policies.ts` Privacy: Advertising | `[PLACEHOLDER: confirm this before launch ...]` | Statement kept only as the verified fact that no advertising or analytics scripts are loaded. Needs legal confirmation (see section 3). |
| `data/policies.ts` Privacy: Why we use information | `[PLACEHOLDER: purposes ... legal basis]` | Section removed. |
| `data/policies.ts` Privacy: Who we share with | `[PLACEHOLDER: couriers, email, hosting ...]` | Section removed. |
| `data/policies.ts` Privacy: Retention | `[PLACEHOLDER: retention periods ...]` | Section removed. |
| `data/policies.ts` Privacy: Your rights | `[PLACEHOLDER: access, correction, deletion ...]` | Section removed. |
| `data/policies.ts` Privacy: Changes | `[PLACEHOLDER: how changes are announced, last updated date]` | Section removed. |
| `pages/Contact.tsx` intro | `[PLACEHOLDER: expected reply time and opening hours]` | Removed. |
| `pages/Contact.tsx` no contact details | "Contact details are not published yet." + `[PLACEHOLDER: business email, phone, address ... STORE_EMAIL ...]` (internal configuration names shown to customers) | Notice removed. The form still works; if no email is configured the form-unavailable message is shown instead. |
| `pages/Contact.tsx` after sending | `[PLACEHOLDER: what happens next]` | Removed. |
| `components/PolicyPage.tsx` | "Draft content. Highlighted [PLACEHOLDER] text must be replaced..." banner and yellow highlighting of placeholder text | Removed. The component renders approved text only. |

Result: no `[PLACEHOLDER`, `TODO`, `TBD`, "draft" or "being finalised" text remains in customer-facing code. The test
`client/tests/policyContent.test.mjs` enforces this so it cannot come back unnoticed.

Also checked and found clean: no `lorem`, no `example.com` or demo contact details in the client, no analytics or advertising
scripts in `client/index.html` or the client source.

## 2. Business decisions required (launch blockers)

These cannot be written by a developer. Each one needs an owner decision, then the value goes into the server settings or the
policy content.

### Returns and refunds (`RETURN_WINDOW_DAYS` is empty)
1. Return window: how many days, or whether returns are accepted at all. Until decided, the storefront shows no return period.
2. Which items can be returned, and under what condition (unworn, tags, hygiene rules, final-sale items).
3. Return process: the exact steps and the contact channel the customer must use.
4. Damaged or incorrect items: what the customer must do, the time limit, and who pays return shipping.
5. Refund method (cash on delivery refund, bank transfer, store credit), timing, and any deductions.
6. Whether a customer can cancel after delivery (current behaviour: cancellation is only possible while the order is pending or confirmed).

### Shipping and delivery
7. Delivery areas, typical delivery times and courier. The shipping cost and free-shipping threshold are already configurable
   (`SHIPPING_FLAT_RATE`, `FREE_SHIPPING_THRESHOLD`).

### Business identity and contact (server settings)
8. `STORE_EMAIL`, `STORE_PHONE`, `STORE_ADDRESS` are empty. Without an email, the contact form shows "unavailable".
9. Expected reply time and opening hours for customer messages.
10. Legal name of the business and its registered address (required on the privacy policy).
11. The contact form also needs `CONTACT_TO` and working SMTP (`SMTP_*`). Confirm both before launch.

### Privacy policy (legal review required)
12. Legal basis and purpose for each type of information collected.
13. Recipients: couriers, email provider, hosting provider and any others.
14. Retention periods for orders, accounts and contact messages.
15. How customers request access, correction or deletion of their data, and who handles requests.
16. How changes to the policy are announced, and the "last updated" date.
17. Confirm the statement that the website loads no advertising or analytics scripts, and list any third-party tool added later.

### Promotions and demo data (configuration)
18. `PROMO_CODE`: when the variable is absent, development shows the demo coupon `VORTEX10`, and production shows no code.
    Set `PROMO_CODE` explicitly in production (or leave it empty) so no demo code appears by accident.
19. Product photography is demo material with licences listed in `handoff/IMAGE_LICENSES.md`. Replace or confirm the licences
    before launch (existing blocker ENG-01).

### Business wording
20. Final approval of every customer-facing policy sentence by the business owner.

## 3. Rules for future policy text

- Do not add a return period, refund condition, delivery time, courier name, retention period or legal claim without a
  documented decision in this file and the owner's approval.
- Do not add placeholder markers, drafting notes or "being finalised" statements to customer-facing pages.
- If a policy item is still undecided, leave the section out. An absent section is better than an invented one.
- Re-run `client` tests after any change to `data/policies.ts`.

## Fictional demo values (2026-12-14)

For previewing on a development machine only. They close none of the blockers above: the business still has to decide each one.

- Contact details and a 14-day return window: `server/src/config/demoValues.js` (fill empty settings only; never in production or tests).
- Sample returns, shipping, business identity and data retention text: `client/src/data/demoPolicies.ts` (dev server only; not in production builds).
- A production server refuses the demo email, phone and address.

## Decided by the owner (2026-12-15)

- Store contact details: in `server/store.local.json` (not committed). On a hosting service set the same names as environment variables.
- Returns 14 days (30 if faulty), refunds by bank transfer within 14 working days, delivery 2 to 5 business days: published in `client/src/data/policies.ts`. A lawyer has not reviewed the wording.
- Prices stay in USD; shipping stays 5 USD, free from 100 USD.
- Promo code WELCOME (the coupon still has to be created in Admin > Coupons).
