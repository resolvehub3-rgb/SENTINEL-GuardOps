import { useCallback, useEffect, useRef, useState } from 'react';

interface UseSosSirenOptions {
  active: boolean;
  muted: boolean;
}

interface UseSosSirenResult {
  sounding: boolean;
  audioBlocked: boolean;
  unlockAudio: () => Promise<void>;
}

/**
 * Web Audio API dual-tone security siren synthesizer.
 * Sounds automatically when `active && !muted` and cleans up cleanly on silence/unmount.
 */
export function useSosSiren({ active, muted }: UseSosSirenOptions): UseSosSirenResult {
  const [sounding, setSounding] = useState(false);
  const [audioBlocked, setAudioBlocked] = useState(false);

  const ctxRef = useRef<AudioContext | null>(null);
  const oscRef = useRef<OscillatorNode | null>(null);
  const lfoRef = useRef<OscillatorNode | null>(null);
  const gainRef = useRef<GainNode | null>(null);

  const stopNodes = useCallback(() => {
    try {
      oscRef.current?.stop();
      oscRef.current?.disconnect();
    } catch {
      // ignore if already stopped
    }
    try {
      lfoRef.current?.stop();
      lfoRef.current?.disconnect();
    } catch {
      // ignore
    }
    try {
      gainRef.current?.disconnect();
    } catch {
      // ignore
    }
    oscRef.current = null;
    lfoRef.current = null;
    gainRef.current = null;
    setSounding(false);
  }, []);

  const ensureContext = useCallback((): AudioContext | null => {
    if (typeof window === 'undefined') return null;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;
    if (!ctxRef.current || ctxRef.current.state === 'closed') {
      ctxRef.current = new AudioCtx();
    }
    return ctxRef.current;
  }, []);

  const startSiren = useCallback(async () => {
    const ctx = ensureContext();
    if (!ctx) return;

    if (ctx.state === 'suspended') {
      try {
        await ctx.resume();
      } catch {
        // Autoplay restriction prior to user gesture
      }
    }

    if (ctx.state !== 'running') {
      setAudioBlocked(true);
      setSounding(false);
      return;
    }

    setAudioBlocked(false);
    if (oscRef.current) {
      setSounding(true);
      return;
    }

    const masterGain = ctx.createGain();
    masterGain.gain.setValueAtTime(0.001, ctx.currentTime);
    masterGain.gain.exponentialRampToValueAtTime(0.16, ctx.currentTime + 0.12);
    masterGain.connect(ctx.destination);

    // Primary emergency carrier oscillator (oscillates smoothly between 660 Hz and 980 Hz)
    const carrier = ctx.createOscillator();
    carrier.type = 'sawtooth';
    carrier.frequency.setValueAtTime(820, ctx.currentTime);

    // Low-frequency sweep oscillator for authentic command siren wail
    const lfo = ctx.createOscillator();
    lfo.type = 'sine';
    lfo.frequency.setValueAtTime(1.45, ctx.currentTime);

    const lfoDepth = ctx.createGain();
    lfoDepth.gain.setValueAtTime(160, ctx.currentTime);

    lfo.connect(lfoDepth);
    lfoDepth.connect(carrier.frequency);
    carrier.connect(masterGain);

    carrier.start();
    lfo.start();

    ctxRef.current = ctx;
    oscRef.current = carrier;
    lfoRef.current = lfo;
    gainRef.current = masterGain;
    setSounding(true);
  }, [ensureContext]);

  const unlockAudio = useCallback(async () => {
    const ctx = ensureContext();
    if (!ctx) return;
    try {
      await ctx.resume();
    } catch {
      // ignore
    }
    if (ctx.state === 'running') {
      setAudioBlocked(false);
      if (active && !muted) {
        await startSiren();
      }
    }
  }, [active, ensureContext, muted, startSiren]);

  useEffect(() => {
    if (active && !muted) {
      void startSiren();
    } else {
      stopNodes();
    }
  }, [active, muted, startSiren, stopNodes]);

  // If browser blocked autoplay before user interaction, unlock automatically on next gesture
  useEffect(() => {
    if (!active || muted || !audioBlocked) return;
    const handleUnlock = () => {
      void unlockAudio();
    };
    window.addEventListener('pointerdown', handleUnlock, { once: true });
    window.addEventListener('keydown', handleUnlock, { once: true });
    return () => {
      window.removeEventListener('pointerdown', handleUnlock);
      window.removeEventListener('keydown', handleUnlock);
    };
  }, [active, muted, audioBlocked, unlockAudio]);

  useEffect(() => {
    return () => {
      stopNodes();
      if (ctxRef.current && ctxRef.current.state !== 'closed') {
        void ctxRef.current.close().catch(() => undefined);
      }
    };
  }, [stopNodes]);

  return { sounding, audioBlocked, unlockAudio };
}
