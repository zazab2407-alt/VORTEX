/**
 * Content for the FAQ, Privacy Policy and Returns & Refunds pages.
 *
 * RULES:
 * - Only text that is confirmed (by the business or by the software's actual behaviour) belongs here. Never write a return
 *   period, refund condition, delivery time, courier, retention period or legal claim until the business has approved it.
 *   Those decisions are tracked as launch blockers in handoff/LAUNCH_POLICY_BLOCKERS.md, not as placeholder text here.
 * - Customer-facing text must not contain drafting notes, unfilled markers, unfinished-task wording or statements that terms are not final.
 *   tests/policyContent.test.mjs enforces this.
 * - Business contact details (email, phone, address) are NOT written here. They come from the server settings and are
 *   shown on the Contact page.
 */

export interface PolicySection {
  heading: string;
  paragraphs: string[];
}

export interface PolicyDoc {
  eyebrow: string;
  title: string;
  intro: string;
  sections: PolicySection[];
}

export const FAQ_DOC: PolicyDoc = {
  eyebrow: 'Help',
  title: 'Frequently asked questions',
  intro: 'Answers to the most common questions about shopping with VORTEX.',
  sections: [
    {
      heading: 'How do I pay?',
      paragraphs: [
        'We accept Cash on Delivery only. Pay the courier in cash when your order arrives. Online payment is not available yet.',
      ],
    },
    {
      heading: 'Do I need an account to order?',
      paragraphs: [
        'No. You can check out as a guest. An account lets you see all your orders in one place and saves your details for next time.',
      ],
    },
    {
      heading: 'Can I cancel my order?',
      paragraphs: [
        'Yes, while the order is pending or confirmed. Log in and open the order, or use Track Order with your order number and the email you used at checkout.',
        'Once an order is being processed it can no longer be cancelled online.',
      ],
    },
    {
      heading: 'How do I track my order?',
      paragraphs: [
        'Open Track Order and enter your order number and the email address you used at checkout. Logged-in customers can also see their orders under My Account.',
      ],
    },
    {
      heading: 'How does shipping work?',
      paragraphs: [
        'The shipping cost is shown at checkout. Orders at or above the free-shipping threshold shown in the store ship free.',
      ],
    },
    {
      heading: 'How do discount codes work?',
      paragraphs: [
        'Enter the code in your cart and press Apply. The code is checked when you apply it. Some codes have a minimum order amount or an expiry date.',
      ],
    },
    {
      heading: 'Where are my cart and wishlist saved?',
      paragraphs: [
        'Your cart and applied discount code are stored in your browser on this device. They will not appear on another device.',
        'You need to sign in to save a wishlist. It is stored with your account, not just in your browser.',
      ],
    },
    {
      heading: 'I have another question.',
      paragraphs: [
        'Please use the Contact page to send us a message.',
      ],
    },
  ],
};

export const PRIVACY_DOC: PolicyDoc = {
  eyebrow: 'Legal',
  title: 'Privacy policy',
  intro: 'This page explains what personal information the VORTEX website handles.',
  sections: [
    {
      heading: 'What information we collect',
      paragraphs: [
        'Account details: your name, email address and password (stored only as a one-way hash), plus any phone number and address you add to your profile.',
        'Order details: your name, email, phone number, shipping address, the items you ordered and any order note you write.',
        'Wishlist: if you are signed in, the products you save are stored with your account.',
        'Contact messages: the name, email, topic and message you send us. These are sent by email and are not stored in our database.',
      ],
    },
    {
      heading: 'How we use your information',
      paragraphs: [
        'We use it to process and deliver your orders, to send you messages about them and to answer you when you contact us. Payment is cash on delivery, so this website does not collect card details.',
      ],
    },
    {
      heading: 'Your choices',
      paragraphs: [
        'To ask what personal information we hold about you, or to have it corrected or deleted, contact us using the details on the Contact page.',
      ],
    },
    {
      heading: 'Cookies and browser storage',
      paragraphs: [
        'Logging in uses a cookie named vortex_token. It is marked httpOnly, so page scripts cannot read it, and it is needed to keep you logged in.',
        'Your cart, applied discount code and the details of your most recent order are kept in your browser so the store works between page visits. You can clear them by clearing your browser storage.',
      ],
    },
    {
      heading: 'Advertising and analytics',
      paragraphs: [
        'This website does not load advertising or analytics scripts.',
      ],
    },
    {
      heading: 'Security',
      paragraphs: [
        'Passwords are stored as one-way hashes. Login uses an httpOnly cookie. Access to the admin area is limited to store administrators.',
      ],
    },
  ],
};

export const RETURNS_DOC: PolicyDoc = {
  eyebrow: 'Help',
  title: 'Returns & refunds',
  intro: 'How cancellations work at VORTEX, and how to contact us about returns and refunds.',
  sections: [
    {
      heading: 'Cancelling before delivery',
      paragraphs: [
        'You can cancel an order while it is pending or confirmed. Once cancelled, the items return to stock and no payment is due, because orders are paid in cash on delivery.',
      ],
    },
    {
      heading: 'Returns',
      paragraphs: [
        'You may return an item within 14 days of receiving it. The item must be unused and still have its tags.',
      ],
    },
    {
      heading: 'Faulty items',
      paragraphs: [
        'If an item is faulty, you may return it within 30 days of receiving it.',
      ],
    },
    {
      heading: 'Refunds',
      paragraphs: [
        'Refunds are paid by bank transfer within 14 working days.',
      ],
    },
    {
      heading: 'Delivery',
      paragraphs: [
        'Delivery usually takes 2 to 5 business days. The shipping cost is shown at checkout before you place your order.',
      ],
    },
    {
      heading: 'How to ask for a return or report a problem',
      paragraphs: [
        'Contact us through the Contact page and include your order number. Do the same if an item arrived damaged or is not the one you ordered.',
      ],
    },
  ],
};
