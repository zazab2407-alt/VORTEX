// A short two-tone chime, generated with the Web Audio API (no audio file to load). Browsers block audio until the user has
// interacted with the page, so the context starts "suspended" and only plays after `unlock()` runs from a click.

export type ChimeState = 'unavailable' | 'suspended' | 'running';

interface ChimeHost {
  AudioContext?: new () => AudioContext;
  webkitAudioContext?: new () => AudioContext;
}

export interface Chime {
  /** 'unavailable': this browser has no Web Audio. 'suspended': not allowed yet. 'running': can play now. */
  state(): ChimeState;
  /** Plays the chime. Returns false (and plays nothing) when the browser has not allowed audio. */
  play(): boolean;
  /** Must be called from a user gesture (a click). Resolves true when audio is now allowed. */
  unlock(): Promise<boolean>;
}

export function createChime(host: ChimeHost | undefined = typeof window !== 'undefined' ? (window as unknown as ChimeHost) : undefined): Chime {
  const Ctor = host?.AudioContext ?? host?.webkitAudioContext;
  let ctx: AudioContext | null = null;
  const context = (): AudioContext | null => {
    if (!Ctor) return null;
    if (!ctx) ctx = new Ctor();
    return ctx;
  };
  return {
    state() {
      if (!Ctor) return 'unavailable';
      return ctx?.state === 'running' ? 'running' : 'suspended';
    },
    play() {
      const c = context();
      if (!c || c.state !== 'running') return false;
      const t = c.currentTime;
      // Two rising notes: 880 Hz then 1318.5 Hz, each with a short fade in and out so it never clicks.
      for (const [freq, at] of [[880, 0], [1318.5, 0.14]] as const) {
        const osc = c.createOscillator();
        const gain = c.createGain();
        osc.type = 'sine';
        osc.frequency.value = freq;
        gain.gain.setValueAtTime(0.0001, t + at);
        gain.gain.exponentialRampToValueAtTime(0.25, t + at + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, t + at + 0.45);
        osc.connect(gain).connect(c.destination);
        osc.start(t + at);
        osc.stop(t + at + 0.5);
      }
      return true;
    },
    async unlock() {
      const c = context();
      if (!c) return false;
      try { await c.resume(); } catch { return false; }
      return c.state === 'running';
    },
  };
}
