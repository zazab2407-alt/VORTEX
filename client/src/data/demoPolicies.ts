/**
 * FICTIONAL sample text, shown only by the development server so the policy pages can be previewed with content.
 * It is NOT the store's policy and is left out of production builds. Approved text belongs in policies.ts.
 */
import type { PolicySection } from './policies';

export const DEMO_SECTIONS: Record<string, PolicySection[]> = {
  'Returns & refunds': [
    { heading: 'DEMO: return window (fictional)', paragraphs: ['Sample only: unused items with their tags may be returned within 14 days of delivery. Refunds are paid in cash within 7 business days.'] },
    { heading: 'DEMO: shipping (fictional)', paragraphs: ['Sample only: orders are delivered by Example Express, an invented courier, in 2 to 5 business days.'] },
  ],
  'Privacy policy': [
    { heading: 'DEMO: who we are (fictional)', paragraphs: ['Sample only: this store is run by VORTEX Demo Trading, an invented business at an invented address. Contact: demo@vortex.example.'] },
    { heading: 'DEMO: how long we keep data (fictional)', paragraphs: ['Sample only: order records are kept for 24 months and account data until you ask us to delete it.'] },
  ],
};
