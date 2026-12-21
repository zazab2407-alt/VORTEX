import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { authService } from '../services/auth';
import { ApiClientError } from '../services/http';
import { classifyVerifyFailure, DEFAULT_OTP_TTL_SECONDS, DEFAULT_RESEND_SECONDS, formatCountdown, isCompleteCode, OTP_LENGTH, secondsLeft, type OtpFailure } from '../utils/registrationOtp';
import Field from '../components/Field';
import OtpInput from '../components/OtpInput';

/**
 * Forgot password, in three steps: the email address, the 6-digit code that is emailed to it, and the new password. Nothing here is stored
 * in the browser: the address, the code, the reset token and the passwords live in this component's memory only, and disappear with the page.
 */
type Step = 'email' | 'code' | 'password' | 'done';
/** The code that was emailed: where it went and when it stops working / may be asked for again (browser clock, from the server's answers). */
interface Challenge { email: string; expiresAt: number; resendAt: number }

/** One generic message per failure. The server answers every wrong, expired, used or locked code the same way, and so does this page. */
const FAILURE_MESSAGE: Record<OtpFailure, string> = {
  invalid: 'That code is not correct, or it was already used. Check the newest email, or ask for a new code.',
  expired: 'This code has expired. Ask for a new one and use the newest email.',
  network: 'We could not reach the server. Check your connection and try again.',
  rate: 'Too many attempts. Please wait a few minutes before trying again.',
  unavailable: 'Password reset is not available right now. Please try again in a moment, or use the Contact page.',
};
const RESEND_NOTICE = 'If an account exists for that address, a new code is on its way. Check your inbox and spam folder. Once it arrives, it replaces the old code.';
const TOKEN_EXPIRED = 'This reset has expired or was already used. Please start again.';
/** The same limit the server applies: 72 UTF-8 BYTES (bcrypt reads only the first 72 bytes), so "é" counts as two. */
const MAX_PASSWORD_BYTES = 72;
const passwordBytes = (value: string) => new TextEncoder().encode(value).length;

export default function ForgotPassword() {
  useDocumentTitle('Forgot password');
  const [step, setStep] = useState<Step>('email');
  const [email, setEmail] = useState('');
  const [challenge, setChallenge] = useState<Challenge | null>(null);
  const [code, setCode] = useState('');
  const [failure, setFailure] = useState<OtpFailure | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [resendBusy, setResendBusy] = useState(false);
  const [resendNote, setResendNote] = useState<string | null>(null);
  /** Held in memory only, for the single step that spends it. Never stored anywhere. */
  const [resetToken, setResetToken] = useState('');
  const [form, setForm] = useState({ password: '', confirm: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [tokenDead, setTokenDead] = useState(false);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  // One clock for both countdowns, only while the code screen is open
  useEffect(() => {
    if (step !== 'code' || !challenge) return undefined;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [step, challenge]);

  const resendIn = challenge ? secondsLeft(challenge.resendAt, now) : 0;
  const expiresIn = challenge ? secondsLeft(challenge.expiresAt, now) : 0;
  const expired = step === 'code' && Boolean(challenge) && expiresIn === 0;

  /** Back to the start: everything held in memory is dropped. */
  const startOver = () => {
    setStep('email'); setChallenge(null); setCode(''); setFailure(null); setResendNote(null);
    setResetToken(''); setForm({ password: '', confirm: '' }); setErrors({}); setFormError(null); setTokenDead(false);
  };

  const sendCode = async (e: FormEvent) => {
    e.preventDefault();
    const address = email.trim().toLowerCase();
    if (!/^\S+@\S+\.\S+$/.test(address)) { setFormError('Please enter a valid email address'); return; }
    setFormError(null); setBusy(true);
    try {
      // The same answer for every address, so the page cannot tell an account from an unknown address either
      const c = await authService.forgotPassword(address);
      const t = Date.now();
      setEmail(address);
      setChallenge({ email: address, expiresAt: t + (c.expiresInSeconds ?? DEFAULT_OTP_TTL_SECONDS) * 1000, resendAt: t + (c.resendInSeconds ?? DEFAULT_RESEND_SECONDS) * 1000 });
      setNow(t); setCode(''); setFailure(null); setResendNote(null);
      setStep('code');
    } catch (err) {
      setFormError((err as Error).message);
    } finally { setBusy(false); }
  };

  const verify = async (e: FormEvent) => {
    e.preventDefault();
    if (!challenge || verifying || !isCompleteCode(code)) return;
    if (expired) { setFailure('expired'); return; }
    setVerifying(true); setFailure(null);
    try {
      const r = await authService.verifyResetCode(challenge.email, code);
      setResetToken(r.resetToken);
      setCode(''); setChallenge(null);
      setStep('password');
    } catch (err) {
      setFailure(classifyVerifyFailure(err instanceof ApiClientError ? err.status : 0, Date.now() >= challenge.expiresAt));
      if (!(err instanceof ApiClientError) || err.status === 400) setCode('');
    } finally { setVerifying(false); }
  };

  const resend = async () => {
    if (!challenge || resendIn > 0 || resendBusy) return;
    setResendBusy(true); setResendNote(null);
    try {
      const c = await authService.forgotPassword(challenge.email);
      const t = Date.now();
      setChallenge({ ...challenge, expiresAt: t + c.expiresInSeconds * 1000, resendAt: t + c.resendInSeconds * 1000 });
      setNow(t); setCode(''); setFailure(null); setResendNote(RESEND_NOTICE);
    } catch (err) { setResendNote((err as Error).message); }
    finally { setResendBusy(false); }
  };

  const setPassword = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const savePassword = async (e: FormEvent) => {
    e.preventDefault();
    const local: Record<string, string> = {};
    if (form.password.length < 8) local.password = 'Password must be at least 8 characters';
    else if (passwordBytes(form.password) > MAX_PASSWORD_BYTES) local.password = 'Password is too long (max 72 characters)';
    if (form.confirm !== form.password) local.confirm = 'Passwords do not match';
    setErrors(local); setFormError(null);
    if (Object.keys(local).length) return;
    setBusy(true);
    try {
      await authService.resetPassword(resetToken, form.password);
      // The token and the passwords are dropped the moment they have been used
      setResetToken(''); setForm({ password: '', confirm: '' });
      setStep('done');
    } catch (err) {
      const fe = err instanceof ApiClientError ? err.fieldErrors : undefined;
      const password = fe?.find((x) => x.field === 'password');
      if (password) setErrors({ password: password.message });
      else if (err instanceof ApiClientError && err.status === 400) { setFormError(TOKEN_EXPIRED); setTokenDead(true); }
      else setFormError((err as Error).message);
    } finally { setBusy(false); }
  };

  if (step === 'done') {
    return (
      <div className="container-x flex justify-center py-12 lg:py-20">
        <div className="w-full max-w-md">
          <p className="font-display text-lg font-bold uppercase tracking-[0.25em] text-brand">All set</p>
          <h1 className="mb-6 text-5xl font-extrabold">Password changed</h1>
          <p role="status" className="border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-800">
            Your password has been changed and every device has been signed out. Log in with your new password.
          </p>
          <Link to="/login" className="btn btn-primary mt-6 w-full">Log in</Link>
        </div>
      </div>
    );
  }

  if (step === 'password') {
    return (
      <div className="container-x flex justify-center py-12 lg:py-20">
        <div className="w-full max-w-md">
          <p className="font-display text-lg font-bold uppercase tracking-[0.25em] text-brand">Last step</p>
          <h1 className="mb-6 text-5xl font-extrabold">Choose a new password</h1>
          <form onSubmit={savePassword} className="space-y-5" noValidate>
            {formError && (
              <div role="alert" className="border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
                {formError}{tokenDead && <> <button type="button" onClick={startOver} className="font-semibold underline underline-offset-4">Start again</button></>}
              </div>
            )}
            <Field label="New password" type="password" autoComplete="new-password" value={form.password} onChange={setPassword('password')} error={errors.password} hint="At least 8 characters" />
            <Field label="Confirm new password" type="password" autoComplete="new-password" value={form.confirm} onChange={setPassword('confirm')} error={errors.confirm} />
            <button className="btn btn-primary w-full" disabled={busy || tokenDead}>{busy ? 'Saving...' : 'Change password'}</button>
          </form>
        </div>
      </div>
    );
  }

  if (step === 'code' && challenge) {
    const message = failure ? FAILURE_MESSAGE[failure] : expired ? FAILURE_MESSAGE.expired : null;
    return (
      <div className="container-x flex justify-center py-12 lg:py-20">
        <div className="w-full max-w-md">
          <p className="font-display text-lg font-bold uppercase tracking-[0.25em] text-brand">Check your email</p>
          <h1 className="mb-6 text-5xl font-extrabold">Enter your code</h1>
          <p className="mb-6 text-sm text-neutral-700">
            If an account exists for <strong className="break-all">{challenge.email}</strong>, we have emailed a {OTP_LENGTH}-digit code to it. Enter the code below to choose a new password.
            Check your spam folder too.
          </p>
          <form onSubmit={verify} noValidate>
            <OtpInput value={code} onChange={(v) => { setCode(v); if (failure !== 'network') setFailure(null); }} disabled={verifying} invalid={Boolean(message)} describedBy="reset-status" autoFocus />
            <div id="reset-status" className="mt-3 min-h-[1.5rem] text-sm" aria-live="polite">
              {message
                ? <p role="alert" className="text-red-600">{message}</p>
                : <p className="text-neutral-600">The code expires in <strong>{formatCountdown(expiresIn)}</strong>.</p>}
            </div>
            <button className="btn btn-primary mt-4 w-full" disabled={verifying || !isCompleteCode(code) || expired}>{verifying ? 'Checking...' : 'Continue'}</button>
          </form>
          {resendNote && <p role="status" className="mt-4 text-sm text-neutral-700">{resendNote}</p>}
          <button type="button" onClick={resend} disabled={resendIn > 0 || resendBusy} className="btn btn-outline mt-4 w-full">
            {resendBusy ? 'Sending...' : resendIn > 0 ? `Send a new code in ${resendIn}s` : 'Send a new code'}
          </button>
          <p className="mt-6 text-center text-sm text-neutral-600">
            Wrong address? <button type="button" onClick={startOver} className="font-semibold text-brand underline underline-offset-4">Start again</button>
          </p>
          <p className="mt-3 text-center text-xs text-neutral-500">Never share this code with anyone. VORTEX will never ask for it.</p>
        </div>
      </div>
    );
  }

  return (
    <div className="container-x flex justify-center py-12 lg:py-20">
      <div className="w-full max-w-md">
        <p className="font-display text-lg font-bold uppercase tracking-[0.25em] text-brand">Account help</p>
        <h1 className="mb-6 text-5xl font-extrabold">Forgot password</h1>
        <form onSubmit={sendCode} className="space-y-5" noValidate>
          <p className="text-sm text-neutral-600">Enter the email address of your account. We will email you a {OTP_LENGTH}-digit code to choose a new password.</p>
          {formError && <div role="alert" className="border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{formError}</div>}
          <Field label="Email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          <button className="btn btn-primary w-full" disabled={busy || !email}>{busy ? 'Sending code...' : 'Send me a code'}</button>
        </form>
        <p className="mt-6 text-center text-sm text-neutral-600"><Link to="/login" className="font-semibold text-brand underline underline-offset-4">Back to log in</Link></p>
      </div>
    </div>
  );
}
