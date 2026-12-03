/**
 * What the order confirmation page says about the confirmation email.
 *
 * The server sends the email in the background, so right after checkout it answers `emailStatus: 'queued'` ("being sent now").
 * That is NOT a failure and must not look like one. `emailStatus` is the precise answer; `emailSent` is the older yes/no answer
 * (true only when delivery is KNOWN to have succeeded) and is used when no `emailStatus` is available.
 *   - 'queued'          -> a neutral "we are sending it" note (nothing is claimed as sent, nothing is called a failure)
 *   - 'sent' / true     -> the only answers that may say an email was sent
 *   - 'failed' / 'not_configured' / false -> a warning that asks the customer to keep the order number
 *   - nothing known     -> the page was opened again later: keep the order number, do not rely on email
 */
export type EmailStatus = 'queued' | 'sent' | 'failed' | 'not_configured';
export interface EmailNotice { tone: 'sent' | 'warning' | 'info'; text: string }

export function emailNotice(emailSent: boolean | undefined, email?: string, emailStatus?: EmailStatus): EmailNotice {
  const address = email?.trim();
  const to = address ? ` to ${address}` : '';
  const known = emailStatus ?? (emailSent === true ? 'sent' : emailSent === false ? 'failed' : undefined);
  if (known === 'queued') return { tone: 'info', text: `We are sending a confirmation email${to}. If it does not arrive within a few minutes, check your spam folder. You can always track your order with your order number.` };
  if (known === 'sent') return { tone: 'sent', text: address ? `A confirmation email was sent to ${address}.` : 'A confirmation email was sent to the address you gave us.' };
  if (known === 'failed' || known === 'not_configured') return { tone: 'warning', text: `Your order is placed, but we could not confirm that a confirmation email was sent${to}. Please save your order number now.` };
  return { tone: 'info', text: 'Please keep your order number. Do not rely on an email to find it again.' };
}
