import { useEffect, useRef, useState } from 'react';

export type Change = { conversation: string; version: number };
export function acceptChange(seen: Map<string, number>, event: Change) {
  if (typeof event?.conversation !== 'string' || !Number.isSafeInteger(event.version)) return false;
  if (!event.conversation) return true;
  if ((seen.get(event.conversation) ?? 0) >= event.version) return false;
  if (seen.size >= 512) seen.clear();
  seen.set(event.conversation, event.version);
  return true;
}
export function useFeed(org: string, refresh: () => Promise<void>, poll: boolean) {
  const handler = useRef(refresh);
  handler.current = refresh;
  const [online, set] = useState(false);
  useEffect(() => {
    let socket: WebSocket | undefined,
      stopped = false,
      running = false,
      again = false,
      backoff = 2000;
    const seen = new Map<string, number>();
    let debounce = 0,
      reconnect = 0,
      fallback = 0,
      renew = 0;
    const visible = () => !stopped && document.visibilityState === 'visible';
    function schedule(ms = 350) {
      if (!visible() || debounce) return;
      debounce = window.setTimeout(async () => {
        debounce = 0;
        if (!visible()) return;
        if (running) {
          again = true;
          return;
        }
        running = true;
        try {
          await handler.current();
        } catch {
          // Retry reads only, never sends. A new socket also restores API state.
          if (poll) schedule(30000);
        } finally {
          running = false;
          if (again) {
            again = false;
            schedule();
          }
        }
      }, ms);
    }
    function disconnected() {
      set(false);
      if (!visible()) return;
      if (poll && !fallback) fallback = window.setInterval(() => schedule(0), 30000);
      reconnect = window.setTimeout(connect, backoff + Math.random() * 700);
      backoff = Math.min(120000, backoff * 2);
    }
    function connect() {
      if (!visible()) return;
      const url = new URL('/api/o/' + encodeURIComponent(org) + '/live', location.href);
      url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
      try {
        const ws = (socket = new WebSocket(url));
        ws.onopen = () => {
          if (ws !== socket) return ws.close(1000);
          set(true);
          backoff = 2000;
          clearInterval(fallback);
          fallback = 0;
          seen.clear();
          schedule(0);
          // Reauthenticate idle sockets and repair lost delivery without a heartbeat loop.
          renew = window.setTimeout(() => ws.close(1000), 600000);
        };
        ws.onmessage = (event) => {
          if (ws !== socket) return;
          try {
            if (acceptChange(seen, JSON.parse(event.data))) schedule();
          } catch {
            /* invalid frame */
          }
        };
        ws.onclose = (event) => {
          if (ws !== socket) return;
          socket = undefined;
          clearTimeout(renew);
          if (event.code === 4001) {
            location.reload();
            return;
          }
          disconnected();
        };
      } catch {
        disconnected();
      }
    }
    function pause() {
      clearTimeout(reconnect);
      clearInterval(fallback);
      fallback = 0;
      clearTimeout(renew);
      clearTimeout(debounce);
      debounce = 0;
      const ws = socket;
      socket = undefined;
      ws?.close(1000);
    }
    function visibility() {
      pause();
      if (visible()) {
        schedule(0);
        connect();
      } else set(false);
    }
    connect();
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('online', visibility);
    return () => {
      stopped = true;
      pause();
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('online', visibility);
    };
  }, [org, poll]);
  return online;
}
