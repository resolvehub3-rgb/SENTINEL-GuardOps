import type { RealtimeChannel } from '@supabase/supabase-js';
import { supabase } from './database.ts';

// Shared broadcast channel between the server and every browser client.
// Both sides derive the same name so they meet on the same channel.
const CHANNEL_NAME =
  process.env.REALTIME_CHANNEL?.trim() ||
  process.env.VITE_REALTIME_CHANNEL?.trim() ||
  'guardops';

// Single event name; the app-level event type travels inside the payload so
// clients can multiplex many app events over one Supabase broadcast channel.
const BROADCAST_EVENT = 'guardops';

interface QueuedEvent {
  event: string;
  payload: unknown;
  timestamp: string;
}

let channel: RealtimeChannel | null = null;
let subscribed = false;
const queue: QueuedEvent[] = [];

function ensureChannel(): RealtimeChannel | null {
  if (!supabase) return null;
  if (channel) return channel;

  channel = supabase.channel(CHANNEL_NAME, {
    config: { broadcast: { self: false } },
  });

  channel.subscribe((status) => {
    if (status === 'SUBSCRIBED') {
      subscribed = true;
      flushQueue();
    } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
      // Allow a fresh attempt on the next broadcast.
      subscribed = false;
    }
  });

  return channel;
}

function flushQueue(): void {
  if (!channel || !subscribed) return;
  while (queue.length > 0) {
    const item = queue.shift();
    if (!item) continue;
    void channel.send({
      type: 'broadcast',
      event: BROADCAST_EVENT,
      payload: item,
    });
  }
}

/**
 * Broadcast an application event to every connected browser client via
 * Supabase Realtime. Safe to call fire-and-forget from request handlers;
 * events emitted before the channel finishes subscribing are queued.
 */
export function broadcastEvent(event: string, payload: unknown): void {
  if (!supabase) return;
  const item: QueuedEvent = {
    event,
    payload,
    timestamp: new Date().toISOString(),
  };
  const ch = ensureChannel();
  if (!ch || !subscribed) {
    queue.push(item);
    // Cap the queue so a long outage cannot grow memory unbounded.
    if (queue.length > 200) queue.shift();
    return;
  }
  void ch.send({ type: 'broadcast', event: BROADCAST_EVENT, payload: item });
}
