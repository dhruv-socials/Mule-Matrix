/**
 * useWebSocket — generic WebSocket hook with auto-reconnect.
 *
 * Usage:
 *   const { lastEvent, status, send } = useWebSocket<MyEventType>('/ws/global');
 */
import { useEffect, useRef, useState, useCallback } from 'react';

export type WsStatus = 'connecting' | 'open' | 'closed' | 'error';

export interface UseWebSocketResult<T> {
  lastEvent: T | null;
  status: WsStatus;
  send: (msg: string) => void;
}

export function useWebSocket<T = unknown>(
  path: string,
  onEvent?: (event: T) => void,
  enabled: boolean = true,
): UseWebSocketResult<T> {
  const [lastEvent, setLastEvent] = useState<T | null>(null);
  const [status, setStatus] = useState<WsStatus>(enabled && path ? 'connecting' : 'closed');
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onEventRef = useRef(onEvent);
  onEventRef.current = onEvent;

  const connect = useCallback(() => {
    if (!enabled || !path) {
      setStatus('closed');
      return;
    }
    // Derive the ws:// URL from the current page host
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const host = window.location.host; // e.g. localhost:5173
    // Vite dev server proxies /ws/* to localhost:8000
    const url = `${protocol}//${host}${path}`;

    try {
      const ws = new WebSocket(url);
      wsRef.current = ws;
      setStatus('connecting');

      ws.onopen = () => {
        setStatus('open');
        // Clear any pending reconnect
        if (reconnectTimer.current) clearTimeout(reconnectTimer.current);
      };

      ws.onmessage = (e) => {
        try {
          const parsed = JSON.parse(e.data) as T;
          setLastEvent(parsed);
          onEventRef.current?.(parsed);
        } catch {
          // non-JSON frame (e.g. "pong") — ignore
        }
      };

      ws.onerror = () => setStatus('error');

      ws.onclose = () => {
        setStatus('closed');
        // Auto-reconnect after 3 seconds if still enabled
        if (enabled && path) {
          reconnectTimer.current = setTimeout(() => {
            connect();
          }, 3000);
        }
      };
    } catch {
      setStatus('error');
    }
  }, [path, enabled]);

  useEffect(() => {
    connect();
    // Heartbeat ping every 25s to keep the connection alive
    const ping = setInterval(() => {
      if (wsRef.current?.readyState === WebSocket.OPEN) {
        wsRef.current.send('ping');
      }
    }, 25_000);

    return () => {
      clearInterval(ping);
      if (reconnectTimer.current) clearTimeout(reconnectTimer.current);
      wsRef.current?.close();
    };
  }, [connect]);

  const send = useCallback((msg: string) => {
    wsRef.current?.send(msg);
  }, []);

  return { lastEvent, status, send };
}
