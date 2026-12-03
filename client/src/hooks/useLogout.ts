import { useCallback, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { logoutAndReport } from '../utils/logout';

/**
 * The log-out button behaviour shared by the account page and the admin layout. The success message and the redirect happen only
 * when the SERVER confirmed the logout; on failure the real error is shown and the user stays where they are, still signed in.
 */
export function useLogout(destination: string) {
  const { logout } = useAuth();
  const { toast } = useToast();
  const navigate = useNavigate();
  const [signingOut, setSigningOut] = useState(false);

  const signOut = useCallback(async () => {
    if (signingOut) return;
    setSigningOut(true);
    try {
      await logoutAndReport({ logout, notify: toast, goTo: (path) => navigate(path), destination });
    } finally {
      setSigningOut(false);
    }
  }, [signingOut, logout, toast, navigate, destination]);

  return { signOut, signingOut };
}
