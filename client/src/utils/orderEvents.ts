// Decides what a live "new order" event means for the admin screen. No browser APIs in here, so it can be tested directly.

export interface OrderCreatedEvent {
  id: string;
  orderNumber: string;
  status: string;
  total: number;
  itemCount: number;
  createdAt: string;
  isGuest: boolean;
}

/** Accepts only a well-formed summary from the server. Anything else is ignored (never trusted, never rendered as HTML). */
export function parseOrderCreated(raw: unknown): OrderCreatedEvent | null {
  if (typeof raw !== 'string') return null;
  let o: Record<string, unknown>;
  try { o = JSON.parse(raw); } catch { return null; }
  if (!o || typeof o !== 'object') return null;
  if (typeof o.id !== 'string' || !/^[a-f0-9]{24}$/.test(o.id)) return null;
  if (typeof o.orderNumber !== 'string' || o.orderNumber.length === 0 || o.orderNumber.length > 40) return null;
  if (typeof o.total !== 'number' || !Number.isFinite(o.total)) return null;
  return {
    id: o.id,
    orderNumber: o.orderNumber,
    status: typeof o.status === 'string' ? o.status : 'pending',
    total: o.total,
    itemCount: typeof o.itemCount === 'number' && Number.isFinite(o.itemCount) ? o.itemCount : 0,
    createdAt: typeof o.createdAt === 'string' ? o.createdAt : '',
    isGuest: o.isGuest === true,
  };
}

/**
 * sound:   a new order that arrived live and should be announced
 * silent:  an order that arrived while catching up after a reconnection (shown, never announced)
 * duplicate: this order was already handled (the same event arrived twice)
 * muted:   a new order, but the admin turned sound off
 * blocked: a new order, but the browser has not allowed audio yet
 */
export type NotifyResult = 'sound' | 'silent' | 'duplicate' | 'muted' | 'blocked';

export interface NotifierDeps {
  isMuted: () => boolean;
  /** Plays the chime. Returns false when the browser refused (autoplay policy, no audio). */
  play: () => boolean;
}

/** One notifier per admin screen. `seen` makes every order count at most once, however many times it is delivered. */
export function createOrderNotifier({ isMuted, play }: NotifierDeps) {
  const seen = new Set<string>();
  return {
    handle(ev: OrderCreatedEvent, live: boolean): NotifyResult {
      if (seen.has(ev.id)) return 'duplicate';
      seen.add(ev.id);
      if (!live) return 'silent';
      if (isMuted()) return 'muted';
      return play() ? 'sound' : 'blocked';
    },
    has: (id: string) => seen.has(id),
  };
}

export type SoundPref = 'on' | 'off';
export const SOUND_PREF_KEY = 'vortex.admin.orderSound';

/** Sound is on unless the admin switched it off. Reads and writes never throw (private mode, storage disabled). */
export function readSoundPref(storage: Pick<Storage, 'getItem'> | null | undefined): SoundPref {
  try { return storage?.getItem(SOUND_PREF_KEY) === 'off' ? 'off' : 'on'; } catch { return 'on'; }
}
export function writeSoundPref(storage: Pick<Storage, 'setItem'> | null | undefined, pref: SoundPref): void {
  try { storage?.setItem(SOUND_PREF_KEY, pref); } catch { /* the choice still applies for this visit */ }
}
