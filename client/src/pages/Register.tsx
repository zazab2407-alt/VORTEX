import { useState, type FormEvent } from 'react';
import { Link, Navigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { authService } from '../services/auth';
import { ApiClientError } from '../services/http';
import { postLoginPath } from '../utils/routing';
import { safeNext } from '../utils/safeNext';
import { RESEND_NOTICE, VERIFY_LINK_HOURS } from '../utils/emailVerification';
import Field from '../components/Field';

export default function Register() {
  useDocumentTitle('Create account');
  const { user, register } = useAuth();
  const next = safeNext(useSearchParams()[0].get('next'));
  const [form, setForm] = useState({ name: '', email: '', password: '', confirm: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** The address the confirmation went to. Set after the server accepted the request, which says the same for every address. */
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [resendBusy, setResendBusy] = useState(false);
  const [resendNote, setResendNote] = useState<string | null>(null);
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm((f) => ({ ...f, [k]: e.target.value }));

  if (user) return <Navigate to={postLoginPath(user.role, next)} replace />;

  const loginTo = `/login${next ? `?next=${encodeURIComponent(next)}` : ''}`;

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
      // Registration signs nobody in. The same answer comes back whether or not the address already has an account.
      await register(form.name.trim(), form.email.trim(), form.password);
      setSentTo(form.email.trim());
      setForm((f) => ({ ...f, password: '', confirm: '' })); // the password is not kept in the page once it has been sent
    } catch (err) {
      const fe = err instanceof ApiClientError ? err.fieldErrors : undefined;
      if (fe?.length) setErrors(Object.fromEntries(fe.map((x) => [x.field, x.message])));
      else setFormError((err as Error).message);
    } finally { setBusy(false); }
  };

  const resend = async () => {
    if (!sentTo) return;
    setResendBusy(true); setResendNote(null);
    try { await authService.resendVerification(sentTo); setResendNote(RESEND_NOTICE); }
    catch (err) { setResendNote((err as Error).message); }
    finally { setResendBusy(false); }
  };

  if (sentTo) {
    return (
      <div className="container-x flex justify-center py-12 lg:py-20">
        <div className="w-full max-w-md">
          <p className="font-display text-lg font-bold uppercase tracking-[0.25em] text-brand">One more step</p>
          <h1 className="mb-6 text-5xl font-extrabold">Check your email</h1>
          <p role="status" className="border border-neutral-200 bg-neutral-100 px-4 py-3 text-sm">
            We have emailed <strong className="break-all">{sentTo}</strong>. If that address can be used for a new account, the email contains a link to confirm it.
            The link works once and expires after {VERIFY_LINK_HOURS} hours. You can log in as soon as you have opened it. Check your spam folder too.
          </p>
          {resendNote && <p role="status" className="mt-4 text-sm text-neutral-700">{resendNote}</p>}
          <button type="button" onClick={resend} disabled={resendBusy} className="btn btn-outline mt-6 w-full">{resendBusy ? 'Sending...' : 'Send the email again'}</button>
          <Link to={loginTo} className="btn btn-primary mt-3 w-full">Go to log in</Link>
          <p className="mt-6 text-center text-sm text-neutral-600">Used the wrong address? <button type="button" onClick={() => { setSentTo(null); setResendNote(null); }} className="font-semibold text-brand underline underline-offset-4">Start again</button></p>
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
          <Field label="Email" type="email" autoComplete="email" value={form.email} onChange={set('email')} error={errors.email} hint="We will email a link to confirm it" />
          <Field label="Password" type="password" autoComplete="new-password" value={form.password} onChange={set('password')} error={errors.password} hint="At least 8 characters" />
          <Field label="Confirm password" type="password" autoComplete="new-password" value={form.confirm} onChange={set('confirm')} error={errors.confirm} />
          <button className="btn btn-primary w-full" disabled={busy}>{busy ? 'Creating account...' : 'Create account'}</button>
        </form>
        <p className="mt-6 text-center text-sm text-neutral-600">Already have an account? <Link to={loginTo} className="font-semibold text-brand underline underline-offset-4">Log in</Link></p>
      </div>
    </div>
  );
}
