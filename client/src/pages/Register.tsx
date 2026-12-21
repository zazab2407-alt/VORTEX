
import { useEffect, useState, type FormEvent } from 'react';
import { Link, Navigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { authService } from '../services/auth';
import { ApiClientError } from '../services/http';
import { postLoginPath } from '../utils/routing';
import { safeNext } from '../utils/safeNext';
import {
  classifyVerifyFailure, DEFAULT_OTP_TTL_SECONDS, DEFAULT_RESEND_SECONDS, formatCountdown, isCompleteCode, OTP_FAILURE_MESSAGE, OTP_LENGTH, RESEND_NOTICE, secondsLeft,
  type OtpFailure,
} from '../utils/registrationOtp';
import Field from '../components/Field';
import OtpInput from '../components/OtpInput';

/** The code that was emailed: where it went and when it stops working / may be asked for again (browser clock, from the server's answers). */
interface Challenge { email: string; expiresAt: number; resendAt: number }

export default function Register() {
  useDocumentTitle('Create account');
  const { user, register } = useAuth();
  const next = safeNext(useSearchParams()[0].get('next'));
  const [form, setForm] = useState({ name: '', email: '', password: '', confirm: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** Set after the server accepted the request (it says the same for every address). While set, the code screen is shown. */
  const [challenge, setChallenge] = useState<Challenge | null>(null);
  const [verified, setVerified] = useState(false);
  const [code, setCode] = useState('');
  const [failure, setFailure] = useState<OtpFailure | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [resendBusy, setResendBusy] = useState(false);
  const [resendNote, setResendNote] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm((f) => ({ ...f, [k]: e.target.value }));

  // One clock for both countdowns, only while the code screen is open
  useEffect(() => {
    if (!challenge || verified) return undefined;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [challenge, verified]);

  if (user) return <Navigate to={postLoginPath(user.role, next)} replace />;

  const loginTo = `/login${next ? `?next=${encodeURIComponent(next)}` : ''}`;
  const resendIn = challenge ? secondsLeft(challenge.resendAt, now) : 0;
  const expiresIn = challenge ? secondsLeft(challenge.expiresAt, now) : 0;
  const expired = Boolean(challenge) && expiresIn === 0;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const local: Record<string, string> = {};
    if (form.name.trim().length < 2) local.name = 'Please enter your name';
    if (!/^\S+@\S+\.\S+$/.test(form.email.trim())) local.email = 'Please enter a valid email address';
    if (form.password.length < 8) local.password = 'Password must be at least 8 characters';
    if (form.confirm !== form.password) local.confirm = 'Passwords do not match';
    setErrors(local); setFormError(null);
    if (Object.keys(local).length) return;

    setBusy(true);
    try {
      // Nothing is created and nobody is signed in yet. The same answer comes back whether or not the address already has an account.
      const c = await register(form.name.trim(), form.email.trim(), form.password);
      const t = Date.now();
      setChallenge({ email: c.email, expiresAt: t + (c.expiresInSeconds ?? DEFAULT_OTP_TTL_SECONDS) * 1000, resendAt: t + (c.resendInSeconds ?? DEFAULT_RESEND_SECONDS) * 1000 });
      setNow(t); setCode(''); setFailure(null); setResendNote(null);
      // The password stays in this page's memory (never stored anywhere) until the code is accepted: verifying must present it, so that only the
      // person who typed it can finish the sign-up. It is dropped as soon as verification succeeds.
    } catch (err) {
      const fe = err instanceof ApiClientError ? err.fieldErrors : undefined;
      if (fe?.length) setErrors(Object.fromEntries(fe.map((x) => [x.field, x.message])));
      else setFormError((err as Error).message);
    } finally { setBusy(false); }
  };

  const verify = async (e: FormEvent) => {
    e.preventDefault();
    if (!challenge || verifying || !isCompleteCode(code)) return;
    if (expired) { setFailure('expired'); return; }
    setVerifying(true); setFailure(null);
    try { await authService.verifyRegistration(challenge.email, code, form.password); setVerified(true); setForm((f) => ({ ...f, password: '', confirm: '' })); }
    catch (err) {
      setFailure(classifyVerifyFailure(err instanceof ApiClientError ? err.status : 0, Date.now() >= challenge.expiresAt));
      if (!(err instanceof ApiClientError) || err.status === 400) setCode('');
    } finally { setVerifying(false); }
  };

  const resend = async () => {
    if (!challenge || resendIn > 0 || resendBusy) return;
    setResendBusy(true); setResendNote(null);
    try {
      const r = await authService.resendRegistrationCode(challenge.email);
      const t = Date.now();
      setChallenge({ ...challenge, expiresAt: t + r.expiresInSeconds * 1000, resendAt: t + r.resendInSeconds * 1000 });
      setNow(t); setCode(''); setFailure(null); setResendNote(RESEND_NOTICE);
    } catch (err) { setResendNote((err as Error).message); }
    finally { setResendBusy(false); }
  };

  /** Back to the form: everything typed stays (in memory only). The code screen is shown again only after a new request. */
  const backToForm = () => { setChallenge(null); setCode(''); setFailure(null); setResendNote(null); setErrors({}); setFormError(null); };

  if (challenge && verified) {
    return (
      <div className="container-x flex justify-center py-12 lg:py-20">
        <div className="w-full max-w-md">
          <p className="font-display text-lg font-bold uppercase tracking-[0.25em] text-brand">You are in</p>
          <h1 className="mb-6 text-5xl font-extrabold">Email verified</h1>
          <p role="status" className="border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-800">
            Your email address <strong className="break-all">{challenge.email}</strong> is verified and your account is ready. Log in with the password you chose.
          </p>
          <Link to={loginTo} className="btn btn-primary mt-6 w-full">Log in</Link>
        </div>
      </div>
    );
  }

  if (challenge) {
    const message = failure ? OTP_FAILURE_MESSAGE[failure] : expired ? OTP_FAILURE_MESSAGE.expired : null;
    return (
      <div className="container-x flex justify-center py-12 lg:py-20">
        <div className="w-full max-w-md">
          <p className="font-display text-lg font-bold uppercase tracking-[0.25em] text-brand">One more step</p>
          <h1 className="mb-6 text-5xl font-extrabold">Verify your email</h1>
          <p className="mb-6 text-sm text-neutral-700">
            We have emailed a {OTP_LENGTH}-digit code to <strong className="break-all">{challenge.email}</strong>. If that address can be used for a new account, enter the code below to create it.
            Check your spam folder too.
          </p>
          <form onSubmit={verify} noValidate>
            <OtpInput value={code} onChange={(v) => { setCode(v); if (failure !== 'network') setFailure(null); }} disabled={verifying} invalid={Boolean(message)} describedBy="otp-status" autoFocus />
            <div id="otp-status" className="mt-3 min-h-[1.5rem] text-sm">
              {message
                ? <p role="alert" className="text-red-600">{message}</p>
                : <p className="text-neutral-600">The code expires in <strong>{formatCountdown(expiresIn)}</strong>.</p>}
            </div>
            <button className="btn btn-primary mt-4 w-full" disabled={verifying || !isCompleteCode(code) || expired}>{verifying ? 'Verifying...' : 'Verify'}</button>
          </form>
          {resendNote && <p role="status" className="mt-4 text-sm text-neutral-700">{resendNote}</p>}
          <button type="button" onClick={resend} disabled={resendIn > 0 || resendBusy} className="btn btn-outline mt-4 w-full">
            {resendBusy ? 'Sending...' : resendIn > 0 ? `Send a new code in ${resendIn}s` : 'Send a new code'}
          </button>
          <p className="mt-6 text-center text-sm text-neutral-600">
            Wrong address or details? Change them, then ask for a new code. <button type="button" onClick={backToForm} className="font-semibold text-brand underline underline-offset-4">Go back</button>
          </p>
          <p className="mt-3 text-center text-xs text-neutral-500">Never share this code with anyone. VORTEX will never ask for it.</p>
        </div>
      </div>
    );
  }

  return (
    <div className="container-x flex justify-center py-12 lg:py-20">
      <div className="w-full max-w-md">
        <p className="font-display text-lg font-bold uppercase tracking-[0.25em] text-brand">Join the pack</p>
        <h1 className="mb-8 text-5xl font-extrabold">Create account</h1>
        <form onSubmit={submit} className="space-y-5" noValidate>
          {formError && <div role="alert" className="border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{formError}</div>}
          <Field label="Full name" autoComplete="name" value={form.name} onChange={set('name')} error={errors.name} />
          <Field label="Email" type="email" autoComplete="email" value={form.email} onChange={set('email')} error={errors.email} hint="We will email you a 6-digit code to verify it" />
          <Field label="Password" type="password" autoComplete="new-password" value={form.password} onChange={set('password')} error={errors.password} hint="At least 8 characters" />
          <Field label="Confirm password" type="password" autoComplete="new-password" value={form.confirm} onChange={set('confirm')} error={errors.confirm} />
          <button className="btn btn-primary w-full" disabled={busy}>{busy ? 'Sending code...' : 'Create account'}</button>
        </form>
        <p className="mt-6 text-center text-sm text-neutral-600">Already have an account? <Link to={loginTo} className="font-semibold text-brand underline underline-offset-4">Log in</Link></p>
      </div>
    </div>
  );
}
