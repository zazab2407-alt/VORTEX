import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { authService } from '../services/auth';
import Field from '../components/Field';

export default function ForgotPassword() {
  useDocumentTitle('Forgot password');
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) { setError('Please enter a valid email address'); return; }
    setError(null); setBusy(true);
    try { await authService.forgotPassword(email.trim()); setSent(true); }
    catch (err) { setError((err as Error).message); }
    finally { setBusy(false); }
  };

  return (
    <div className="container-x flex justify-center py-12 lg:py-20">
      <div className="w-full max-w-md">
        <h1 className="mb-4 text-5xl font-extrabold">Forgot password</h1>
        {sent ? (
          <p role="status" className="border border-neutral-200 bg-neutral-100 px-4 py-3 text-sm">
            If an account exists for that address, we have sent it a link to reset the password. Check your inbox and spam folder. The link works once and expires after 30 minutes.
          </p>
        ) : (
          <form onSubmit={submit} className="space-y-5" noValidate>
            <p className="text-sm text-neutral-600">Enter your email address and we will send you a link to choose a new password.</p>
            {error && <div role="alert" className="border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}
            <Field label="Email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
            <button className="btn btn-primary w-full" disabled={busy || !email}>{busy ? 'Sending...' : 'Send reset link'}</button>
          </form>
        )}
        <p className="mt-6 text-center text-sm text-neutral-600"><Link to="/login" className="font-semibold text-brand underline underline-offset-4">Back to log in</Link></p>
      </div>
    </div>
  );
}
