import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';
import { Check, AlertCircle, X } from 'lucide-react';

type ToastType = 'success' | 'error';
interface Toast { id: number; message: string; type: ToastType }
const Ctx = createContext<{ toast: (m: string, t?: ToastType) => void } | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Toast[]>([]);
  const dismiss = (id: number) => setItems((l) => l.filter((t) => t.id !== id));
  const toast = useCallback((message: string, type: ToastType = 'success') => {
    const id = Date.now() + Math.random();
    setItems((l) => [...l.slice(-2), { id, message, type }]);
    setTimeout(() => dismiss(id), 3200);
  }, []);
  return (
    <Ctx.Provider value={{ toast }}>
      {children}
      <div className="fixed bottom-4 max-lg:bottom-[var(--toast-bottom-mobile,1rem)] left-4 right-4 z-[100] flex flex-col items-center gap-2 sm:left-auto sm:right-6 sm:items-end" aria-live="polite">
        {items.map((t) => t.type === 'success' ? (
          <div key={t.id} className="relative flex w-full max-w-sm animate-fade-up items-center gap-3 overflow-hidden rounded-xl border border-emerald-200/70 bg-gradient-to-br from-[#F6FCF8] via-[#EAF7EF] to-[#DCF1E4] py-3 pl-5 pr-3 text-sm text-emerald-950 shadow-[0_12px_32px_-10px_rgba(6,78,59,0.30),0_2px_8px_-2px_rgba(6,78,59,0.10)]">
            <span aria-hidden="true" className="absolute inset-y-0 left-0 w-1.5 bg-emerald-600" />
            <span aria-hidden="true" className="pointer-events-none absolute -right-7 -top-9 h-28 w-28 rounded-full bg-emerald-300/30" />
            <span aria-hidden="true" className="pointer-events-none absolute -bottom-12 right-16 h-24 w-24 rounded-full bg-emerald-400/15" />
            <span aria-hidden="true" className="pointer-events-none absolute -bottom-6 left-12 h-12 w-12 rounded-full bg-emerald-200/40" />
            <span className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-emerald-600 text-white shadow-sm shadow-emerald-900/20">
              <Check size={18} strokeWidth={3} aria-hidden="true" />
            </span>
            <span aria-hidden="true" className="relative h-6 w-px shrink-0 bg-emerald-900/15" />
            <span className="relative min-w-0 flex-1 break-words font-medium text-emerald-900">{t.message}</span>
            <button
              onClick={() => dismiss(t.id)}
              aria-label="Dismiss"
              className="relative shrink-0 rounded-md p-1.5 text-[#7A9184] transition-colors hover:bg-emerald-900/5 hover:text-emerald-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-600"
            >
              <X size={16} />
            </button>
          </div>
        ) : (
          <div key={t.id} className="flex w-full max-w-sm animate-fade-up items-center gap-3 rounded-lg bg-neutral-900 px-4 py-3 text-sm text-white shadow-2xl">
            <AlertCircle size={18} className="shrink-0 text-red-400" />
            <span className="flex-1">{t.message}</span>
            <button onClick={() => dismiss(t.id)} aria-label="Dismiss"><X size={16} className="text-white/60 hover:text-white" /></button>
          </div>
        ))}
      </div>
    </Ctx.Provider>
  );
}
export const useToast = () => {
  const c = useContext(Ctx);
  if (!c) throw new Error('useToast must be used inside ToastProvider');
  return c;
};
