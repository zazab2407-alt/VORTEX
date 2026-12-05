// Toast bookkeeping with NO React in it, so the timer rules can be tested in Node:
//  - every toast owns exactly one timer, and that timer is cleared the moment the toast goes away for any reason
//    (dismissed, pushed out by newer toasts, or the provider unmounting), so a stale timer can never fire later;
//  - ids are never reused, so even a timer that somehow still fired could only ever remove ITS OWN toast, never a newer one.

export type ToastType = 'success' | 'error';
export interface ToastItem { id: number; message: string; type: ToastType }
export interface Scheduler { set: (fn: () => void, ms: number) => unknown; clear: (handle: unknown) => void }

export const TOAST_MS = 3200;
export const MAX_TOASTS = 3;

const realScheduler: Scheduler = { set: (fn, ms) => setTimeout(fn, ms), clear: (h) => clearTimeout(h as ReturnType<typeof setTimeout>) };

export class ToastQueue {
  private items: ToastItem[] = [];
  private timers = new Map<number, unknown>();
  private listeners = new Set<() => void>();
  private nextId = 1;
  private scheduler: Scheduler;
  constructor(scheduler: Scheduler = realScheduler) { this.scheduler = scheduler; }

  /** Stable for useSyncExternalStore: a new array only when something changed. */
  getSnapshot = (): ToastItem[] => this.items;
  subscribe = (listener: () => void): (() => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  private emit() { for (const l of this.listeners) l(); }

  add = (message: string, type: ToastType = 'success'): number => {
    const id = this.nextId++;
    const kept = this.items.slice(-(MAX_TOASTS - 1));
    for (const gone of this.items) if (!kept.includes(gone)) this.stop(gone.id); // pushed out: its timer must not outlive it
    this.items = [...kept, { id, message, type }];
    this.timers.set(id, this.scheduler.set(() => this.dismiss(id), TOAST_MS));
    this.emit();
    return id;
  };

  dismiss = (id: number): void => {
    this.stop(id);
    if (!this.items.some((t) => t.id === id)) return;
    this.items = this.items.filter((t) => t.id !== id);
    this.emit();
  };

  /** Clears every timer and every toast. The queue stays usable (React StrictMode mounts, unmounts and remounts in development). */
  dispose = (): void => {
    for (const id of [...this.timers.keys()]) this.stop(id);
    if (this.items.length) { this.items = []; this.emit(); }
  };

  pendingTimers = (): number => this.timers.size;

  private stop(id: number) {
    if (!this.timers.has(id)) return;
    this.scheduler.clear(this.timers.get(id));
    this.timers.delete(id);
  }
}
