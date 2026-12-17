import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { API_BASE } from '../services/http';
import { createChime, type ChimeState } from '../utils/orderChime';
import { createOrderNotifier, parseOrderCreated, readSoundPref, writeSoundPref, type SoundPref } from '../utils/orderEvents';

export type Connection = 'connecting' | 'live' | 'reconnecting';
/** What the admin sees: 'on' (will sound), 'muted' (switched off), 'blocked' (browser needs a click), 'unavailable' (no audio here). */
export type SoundStatus = 'on' | 'muted' | 'blocked' | 'unavailable';
type Listener = (kind: 'refresh' | 'resync') => void;

interface AdminEvents {
  connection: Connection;
  sound: SoundStatus;
  newOrders: number;
  toggleSound(): void;
  enableSound(): Promise<void>;
  clearNewOrders(): void;
  subscribe(listener: Listener): () => void;
}

const Ctx = createContext<AdminEvents | null>(null);

/**
 * One live connection for the whole admin area (mounted once in AdminLayout). Pages subscribe to refresh their data; the
 * sound and the counter are handled here only, so one event can never play two sounds.
 */
export function AdminEventsProvider({ children }: { children: ReactNode }) {
  const chime = useMemo(() => createChime(), []);
  const [pref, setPref] = useState<SoundPref>(() => readSoundPref(safeStorage()));
  const prefRef = useRef(pref);
  prefRef.current = pref;
  const [audio, setAudio] = useState<ChimeState>(() => chime.state());
  const [connection, setConnection] = useState<Connection>('connecting');
  const [newOrders, setNewOrders] = useState(0);
  const listeners = useRef(new Set<Listener>());
  const notify = useCallback((kind: 'refresh' | 'resync') => { listeners.current.forEach((fn) => fn(kind)); }, []);

  const notifier = useMemo(() => createOrderNotifier({
    isMuted: () => prefRef.current === 'off',
    play: () => chime.play(),
  }), [chime]);

  useEffect(() => {
    if (typeof EventSource === 'undefined') { setConnection('reconnecting'); return undefined; }
    let live = false; // false while replaying what was missed; true after the server's `ready`
    const es = new EventSource(`${API_BASE}/admin/events`, { withCredentials: true });
    es.onopen = () => setConnection('live');
    es.onerror = () => { live = false; setConnection('reconnecting'); }; // the browser retries on its own
    es.addEventListener('ready', () => { live = true; notify('refresh'); });
    es.addEventListener('resync', () => notify('resync'));
    es.addEventListener('order.created', (e) => {
      const ev = parseOrderCreated((e as MessageEvent).data);
      if (!ev) return;
      const result = notifier.handle(ev, live);
      if (result === 'duplicate') return;
      notify('refresh');
      if (result === 'sound' || result === 'muted' || result === 'blocked') setNewOrders((n) => n + 1);
      if (result === 'blocked') setAudio(chime.state()); // be honest: say so in the UI, never pretend it played
    });
    return () => { es.close(); };
  }, [notifier, chime, notify]);

  const toggleSound = useCallback(() => {
    const next: SoundPref = prefRef.current === 'on' ? 'off' : 'on';
    writeSoundPref(safeStorage(), next);
    setPref(next);
  }, []);

  const enableSound = useCallback(async () => {
    if (prefRef.current === 'off') { writeSoundPref(safeStorage(), 'on'); setPref('on'); }
    await chime.unlock();
    setAudio(chime.state());
  }, [chime]);

  const subscribe = useCallback((listener: Listener) => {
    listeners.current.add(listener);
    return () => { listeners.current.delete(listener); };
  }, []);

  const sound: SoundStatus = audio === 'unavailable' ? 'unavailable' : pref === 'off' ? 'muted' : audio === 'running' ? 'on' : 'blocked';
  const value = useMemo<AdminEvents>(() => ({
    connection, sound, newOrders, toggleSound, enableSound, clearNewOrders: () => setNewOrders(0), subscribe,
  }), [connection, sound, newOrders, toggleSound, enableSound, subscribe]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

function safeStorage(): Storage | null {
  try { return typeof window !== 'undefined' ? window.localStorage : null; } catch { return null; }
}

export function useAdminEvents(): AdminEvents {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAdminEvents must be used inside AdminEventsProvider');
  return v;
}

/** Runs `onRefresh` whenever new orders arrive or the connection is re-synchronised. Always uses the latest callback. */
export function useOrderEventRefresh(onRefresh: () => void) {
  const { subscribe } = useAdminEvents();
  const ref = useRef(onRefresh);
  ref.current = onRefresh;
  useEffect(() => subscribe(() => ref.current()), [subscribe]);
}
