/**
 * useWebSocket: WebSocket hook with auto-reconnect.
 *
 * Usage:
 *   const { lastEvent, status, send } = useWebSocket<MyEventType>('/ws/global', onEvent);
 *
 * A socket closed by cleanup (unmount, or a new `path`) never reconnects; only an
 * unexpected close does, after RECONNECT_MS.
 */
import { useEffect, useRef, useState, useCallback } from 'react';

export type WsStatus = 'connecting' | 'open' | 'closed' | 'error';

export interface UseWebSocketResult<T> {
  lastEvent: T | null;
  status: WsStatus;
  send: (msg: string) => void;
}

const RECONNECT_MS = 3000;
const HEARTBEAT_MS = 25_000;

export function useWebSocket<T = unknown>(
  path: string,
  onEvent?: (event: T) => void,
  enabled: boolean = true,
): UseWebSocketResult<T> {
  const active = enabled && !!path;
  const [lastEvent, setLastEvent] = useState<T | null>(null);
  const [status, setStatus] = useState<WsStatus>(active ? 'connecting' : 'closed');
  const wsRef = useRef<WebSocket | null>(null);
  const onEventRef = useRef(onEvent);
  onEventRef.current = onEvent;

  useEffect(() => {
    if (!active) {
      setStatus('closed');
      return;
    }

    let disposed = false;
    let reconnectTimer: ReturnType<typeof setTimeout> | undefined;

    const connect = () => {
      if (disposed) return;
      // The Vite dev server proxies /ws/* to the backend on :8000
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const url = `${protocol}//${window.location.host}${path}`;

      let ws: WebSocket;
      try {
        ws = new WebSocket(url);
      } catch {
        setStatus('error');
        reconnectTimer = setTimeout(connect, RECONNECT_MS);
        return;
      }
      wsRef.current = ws;
      setStatus('connecting');

      ws.onopen = () => {
        if (!disposed) setStatus('open');
      };

      ws.onmessage = (e) => {
        if (disposed) return;
        let parsed: T;
        try {
          parsed = JSON.parse(e.data) as T;
        } catch {
          return; // non-JSON frame such as "pong"
        }
        setLastEvent(parsed);
        onEventRef.current?.(parsed);
      };

      ws.onerror = () => {
        if (!disposed) setStatus('error');
      };

      ws.onclose = () => {
        if (disposed) return;
        setStatus('closed');
        reconnectTimer = setTimeout(connect, RECONNECT_MS);
      };
    };

    connect();

    const heartbeat = setInterval(() => {
      if (wsRef.current?.readyState === WebSocket.OPEN) wsRef.current.send('ping');
    }, HEARTBEAT_MS);

    return () => {
      disposed = true;
      clearInterval(heartbeat);
      clearTimeout(reconnectTimer);
      wsRef.current?.close();
      wsRef.current = null;
    };
  }, [path, active]);

  const send = useCallback((msg: string) => {
    if (wsRef.current?.readyState === WebSocket.OPEN) wsRef.current.send(msg);
  }, []);

  return { lastEvent, status, send };
}
