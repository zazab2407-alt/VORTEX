/**
 * What the order confirmation page says about the confirmation email. `emailSent` is the server's answer:
 * true = the mail server accepted the message; false = it did not (or email is not set up);
 * undefined = we no longer know (the page was opened again later). Only `true` may claim that an email was sent.
 */
export interface EmailNotice { tone: 'sent' | 'warning' | 'info'; text: string }

export function emailNotice(emailSent: boolean | undefined, email?: string): EmailNotice {
  const address = email?.trim();
  if (emailSent === true) return { tone: 'sent', text: address ? `A confirmation email was sent to ${address}.` : 'A confirmation email was sent to the address you gave us.' };
  if (emailSent === false) return { tone: 'warning', text: `Your order is placed, but we could not confirm that a confirmation email was sent${address ? ` to ${address}` : ''}. Please save your order number now.` };
  return { tone: 'info', text: 'Please keep your order number. Do not rely on an email to find it again.' };
}
