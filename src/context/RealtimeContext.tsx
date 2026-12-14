import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { supabase } from '../lib/supabase';

type Listener = (event: string, payload: unknown) => void;

interface RealtimeContextValue {
  connected: boolean;
  subscribe: (fn: Listener) => () => void;
}

interface BroadcastEnvelope {
  event: string;
  payload: unknown;
  timestamp?: string;
}

const CHANNEL_NAME =
  (import.meta.env.VITE_REALTIME_CHANNEL as string | undefined)?.trim() || 'guardops';

const RealtimeContext = createContext<RealtimeContextValue | null>(null);

export function RealtimeProvider({ children }: { children: React.ReactNode }) {
  const [connected, setConnected] = useState(false);
  const listenersRef = useRef<Set<Listener>>(new Set());

  useEffect(() => {
    const client = supabase;
    if (!client) return undefined;

    let disposed = false;
    const channel: RealtimeChannel = client.channel(CHANNEL_NAME);

    const emit = (event: string, payload: unknown) => {
      for (const listener of listenersRef.current) {
        listener(event, payload);
      }
    };

    channel.on('broadcast', { event: 'guardops' }, ({ payload }) => {
      if (disposed) return;
      const envelope = payload as BroadcastEnvelope | null;
      if (envelope && typeof envelope.event === 'string') {
        emit(envelope.event, envelope.payload);
      }
    });

    channel.subscribe((status) => {
      if (disposed) return;
      if (status === 'SUBSCRIBED') {
        setConnected(true);
        // Synthetic connect event — consumers (e.g. MaintenanceModal) listen
        // for this name from the old WebSocket transport.
        emit('ws:connected', { status: 'connected' });
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
        setConnected(false);
      }
    });

    return () => {
      disposed = true;
      setConnected(false);
      void client.removeChannel(channel);
    };
  }, []);

  const subscribe = (fn: Listener) => {
    listenersRef.current.add(fn);
    return () => {
      listenersRef.current.delete(fn);
    };
  };

  return (
    <RealtimeContext.Provider value={{ connected, subscribe }}>
      {children}
    </RealtimeContext.Provider>
  );
}

export function useRealtime(onEvent?: Listener): { connected: boolean } {
  const ctx = useContext(RealtimeContext);
  if (!ctx) throw new Error('useRealtime must be used within RealtimeProvider');

  const callbackRef = useRef<Listener | undefined>(onEvent);
  callbackRef.current = onEvent;

  useEffect(() => {
    if (!callbackRef.current) return;
    return ctx.subscribe((event, payload) => {
      callbackRef.current?.(event, payload);
    });
  }, [ctx]);

  return { connected: ctx.connected };
}
