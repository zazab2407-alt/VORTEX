import { useState, type FormEvent } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { authService } from '../services/auth';
import { RESEND_NOTICE, tokenFromHash } from '../utils/emailVerification';
import Field from '../components/Field';

/**
 * The page the confirmation email links to. The token is in the URL fragment, so it never reaches a server log. Nothing is sent until
 * the customer presses the button: mail scanners that merely open links cannot use up the one-time link. Confirming does not log
 * anyone in; the customer logs in afterwards with the password they chose.
 */
export default function VerifyEmail() {
  useDocumentTitle('Confirm your email');
  const token = tokenFromHash(useLocation().hash);
  const [status, setStatus] = useState<'ready' | 'busy' | 'done' | 'failed'>('ready');
  const [message, setMessage] = useState<string | null>(null);
  const [email, setEmail] = useState('');
  const [resendBusy, setResendBusy] = useState(false);
  const [resendNote, setResendNote] = useState<string | null>(null);

  const confirm = async () => {
    setStatus('busy'); setMessage(null);
    try { await authService.verifyEmail(token); setStatus('done'); }
    catch (err) { setMessage((err as Error).message); setStatus('failed'); }
  };

  const resend = async (e: FormEvent) => {
    e.preventDefault();
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) { setResendNote('Please enter a valid email address'); return; }
    setResendBusy(true); setResendNote(null);
    try { await authService.resendVerification(email.trim()); setResendNote(RESEND_NOTICE); }
    catch (err) { setResendNote((err as Error).message); }
    finally { setResendBusy(false); }
  };

  const askForNewLink = (
    <form onSubmit={resend} className="mt-8 space-y-4" noValidate>
      <p className="text-sm text-neutral-600">Enter your email address and we will send a new link, if an account is waiting to be confirmed.</p>
      <Field label="Email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
      {resendNote && <p role="status" className="text-sm text-neutral-700">{resendNote}</p>}
      <button className="btn btn-outline w-full" disabled={resendBusy || !email}>{resendBusy ? 'Sending...' : 'Send a new link'}</button>
    </form>
  );

  return (
    <div className="container-x flex justify-center py-12 lg:py-20">
      <div className="w-full max-w-md">
        <h1 className="mb-4 text-5xl font-extrabold">Confirm your email</h1>
        {status === 'done' ? (
          <>
            <p role="status" className="border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-800">Your email address is confirmed. You can now log in with the password you chose.</p>
            <Link to="/login" className="btn btn-primary mt-6 w-full">Log in</Link>
          </>
        ) : !token ? (
          <>
            <p role="alert" className="text-sm text-neutral-600">This page needs the link from the confirmation email.</p>
            {askForNewLink}
          </>
        ) : (
          <>
            <p className="text-sm text-neutral-600">Press the button to confirm that this email address is yours.</p>
            {status === 'failed' && message && <div role="alert" className="mt-4 border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{message}</div>}
            {status !== 'failed' && <button type="button" onClick={confirm} disabled={status === 'busy'} className="btn btn-primary mt-6 w-full">{status === 'busy' ? 'Confirming...' : 'Confirm my email address'}</button>}
            {status === 'failed' && askForNewLink}
          </>
        )}
        <p className="mt-6 text-center text-sm text-neutral-600"><Link to="/login" className="font-semibold text-brand underline underline-offset-4">Back to log in</Link></p>
      </div>
    </div>
  );
}
