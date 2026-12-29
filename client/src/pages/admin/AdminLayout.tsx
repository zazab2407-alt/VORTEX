import { NavLink, Outlet, Link } from 'react-router-dom';
import { Bell, ClipboardList, FolderTree, LayoutDashboard, LogOut, Package, Ruler, Ticket, Users, Volume2, VolumeX, X } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { AdminEventsProvider, useAdminEvents } from '../../context/AdminEventsContext';
import { useLogout } from '../../hooks/useLogout';
import Logo from '../../components/Logo';

const NAV = [
  { to: '/admin', label: 'Dashboard', icon: LayoutDashboard, end: true },
  { to: '/admin/orders', label: 'Orders', icon: ClipboardList },
  { to: '/admin/products', label: 'Products', icon: Package },
  { to: '/admin/categories', label: 'Categories', icon: FolderTree },
  { to: '/admin/coupons', label: 'Coupons', icon: Ticket },
  { to: '/admin/size-charts', label: 'Size charts', icon: Ruler },
  { to: '/admin/customers', label: 'Customers', icon: Users },
];

/** The sound switch. It always shows what is really happening, and a blocked browser gets a button instead of a fake "on". */
function SoundControl() {
  const { sound, toggleSound, enableSound } = useAdminEvents();
  if (sound === 'unavailable') return <p className="text-xs text-neutral-400">Order sound is not available in this browser.</p>;
  if (sound === 'blocked') {
    return (
      <button onClick={() => void enableSound()} className="flex items-center gap-2 bg-brand px-3 py-2 text-sm font-semibold text-white hover:bg-brand-dark">
        <Volume2 size={16} /> Enable order sound
      </button>
    );
  }
  const on = sound === 'on';
  return (
    <button onClick={toggleSound} aria-pressed={on} aria-label={on ? 'Order sound is on. Turn it off' : 'Order sound is off. Turn it on'}
      className="flex items-center gap-2 py-1 text-sm text-neutral-300 hover:text-brand">
      {on ? <Volume2 size={16} /> : <VolumeX size={16} />} Order sound: {on ? 'on' : 'muted'}
    </button>
  );
}

/** One quiet banner that counts new orders until the admin dismisses it. No popup per order. */
function NewOrdersBanner() {
  const { newOrders, clearNewOrders, connection } = useAdminEvents();
  return (
    <>
      {connection === 'reconnecting' && (
        <p role="status" className="mb-4 bg-amber-100 px-4 py-2 text-sm text-amber-900">Live updates are reconnecting. The list refreshes automatically when the connection returns.</p>
      )}
      {newOrders > 0 && (
        <div role="status" aria-live="polite" className="mb-4 flex flex-wrap items-center justify-between gap-3 bg-brand px-4 py-3 text-white">
          <span className="flex items-center gap-2 font-semibold"><Bell size={18} /> {newOrders} new {newOrders === 1 ? 'order' : 'orders'} received</span>
          <span className="flex items-center gap-4">
            <Link to="/admin/orders" onClick={clearNewOrders} className="font-display font-bold uppercase tracking-wider underline">View orders</Link>
            <button onClick={clearNewOrders} aria-label="Dismiss new order notice" className="hover:opacity-80"><X size={18} /></button>
          </span>
        </div>
      )}
    </>
  );
}

function Shell() {
  const { user } = useAuth();
  const { signOut, signingOut } = useLogout('/login');

  return (
    <div className="min-h-screen bg-neutral-100 lg:flex">
      <aside className="bg-neutral-950 text-white lg:sticky lg:top-0 lg:flex lg:h-screen lg:w-64 lg:shrink-0 lg:flex-col">
        <div className="flex items-center justify-between gap-3 p-4 lg:p-6">
          <div className="flex items-center gap-3"><Logo light /><span className="bg-brand px-2 py-0.5 font-display text-sm font-bold uppercase tracking-widest">Admin</span></div>
          <div className="flex items-center gap-1 lg:hidden">
            <SoundControl />
            <button onClick={() => void signOut()} disabled={signingOut} aria-label="Log out" className="flex h-10 w-10 items-center justify-center hover:text-brand"><LogOut size={20} /></button>
          </div>
        </div>
        <nav className="flex gap-1 overflow-x-auto px-3 pb-3 lg:flex-col lg:px-4 lg:pb-0" aria-label="Admin">
          {NAV.map(({ to, label, icon: Icon, end }) => (
            <NavLink key={to} to={to} end={end}
              className={({ isActive }) => `flex items-center gap-2.5 whitespace-nowrap px-4 py-2.5 font-display text-xl font-semibold uppercase tracking-wide transition-colors ${isActive ? 'bg-brand text-white' : 'text-neutral-300 hover:bg-white/10'}`}>
              <Icon size={18} /> {label}
            </NavLink>
          ))}
        </nav>
        <div className="mt-auto hidden border-t border-white/10 p-4 lg:block">
          <div className="mb-3"><SoundControl /></div>
          <p className="truncate text-sm font-semibold">{user?.name}</p>
          <p className="truncate text-xs text-neutral-400">{user?.email}</p>
          <button onClick={() => void signOut()} disabled={signingOut} className="mt-3 flex items-center gap-2 py-1 text-sm text-neutral-300 hover:text-brand"><LogOut size={15} /> Log out</button>
        </div>
      </aside>
      <main className="min-w-0 flex-1 p-4 sm:p-6 lg:p-10">
        <NewOrdersBanner />
        <Outlet />
      </main>
    </div>
  );
}

export default function AdminLayout() {
  return (
    <AdminEventsProvider>
      <Shell />
    </AdminEventsProvider>
  );
}
