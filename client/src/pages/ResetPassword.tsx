import { useEffect, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { authService } from '../services/auth';
import { ApiClientError } from '../services/http';
import { readResetToken, withoutHash } from '../utils/resetToken';
import Field from '../components/Field';

export default function ResetPassword() {
  useDocumentTitle('Reset password');
  const location = useLocation();
  const navigate = useNavigate();
  // The token is read from the URL once and kept in memory only. As soon as it is read, the hash is REPLACED (not pushed) with
  // a hash-free URL, so it does not stay in the address bar, the history entry, a copied link or any later navigation.
  const [token, setToken] = useState(() => readResetToken(location.hash));
  useEffect(() => {
    if (!location.hash) return;
    const fresh = readResetToken(location.hash); // a new link pasted into this same tab only changes the hash
    if (fresh) setToken(fresh);
    navigate(withoutHash(location), { replace: true });
  }, [location.hash]); // eslint-disable-line react-hooks/exhaustive-deps
  const { refreshSession } = useAuth();
  const [form, setForm] = useState({ password: '', confirm: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const local: Record<string, string> = {};
    if (form.password.length < 8) local.password = 'Password must be at least 8 characters';
    if (form.confirm !== form.password) local.confirm = 'Passwords do not match';
    setErrors(local); setFormError(null);
    if (Object.keys(local).length) return;
    setBusy(true);
    try {
      await authService.resetPassword(token, form.password);
      setDone(true);
      await refreshSession(); // the reset ended every session, including one open in this browser
    } catch (err) {
      const fe = err instanceof ApiClientError ? err.fieldErrors : undefined;
      const password = fe?.find((x) => x.field === 'password');
      if (password) setErrors({ password: password.message });
      else setFormError((err as Error).message);
    } finally { setBusy(false); }
  };

  return (
    <div className="container-x flex justify-center py-12 lg:py-20">
      <div className="w-full max-w-md">
        <h1 className="mb-4 text-5xl font-extrabold">Reset password</h1>
        {done ? (
          <>
            <p role="status" className="border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-800">Your password has been changed. Every device has been signed out.</p>
            <Link to="/login" className="btn btn-primary mt-6 w-full">Log in</Link>
          </>
        ) : !token ? (
          <>
            <p role="alert" className="text-sm text-neutral-600">This page needs the link from the password reset email.</p>
            <Link to="/forgot-password" className="btn btn-primary mt-6 w-full">Send me a new link</Link>
          </>
        ) : (
          <form onSubmit={submit} className="space-y-5" noValidate>
            {formError && (
              <div role="alert" className="border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
                {formError} <Link to="/forgot-password" className="font-semibold underline underline-offset-4">Ask for a new link</Link>
              </div>
            )}
            <Field label="New password" type="password" autoComplete="new-password" value={form.password} onChange={set('password')} error={errors.password} hint="At least 8 characters" />
            <Field label="Confirm new password" type="password" autoComplete="new-password" value={form.confirm} onChange={set('confirm')} error={errors.confirm} />
            <button className="btn btn-primary w-full" disabled={busy}>{busy ? 'Saving...' : 'Change password'}</button>
          </form>
        )}
      </div>
    </div>
  );
}
