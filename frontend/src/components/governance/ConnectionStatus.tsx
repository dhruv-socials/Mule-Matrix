import React from 'react';
import type { WsStatus } from '../../hooks/useWebSocket';
import { StatusDot } from '../ui';

/** Live connection state for a WebSocket room, as dot plus words. */
export const ConnectionStatus: React.FC<{ status: WsStatus; liveLabel?: string }> = ({ status, liveLabel = 'Live' }) => (
  <StatusDot tone={status === 'open' ? 'ok' : status === 'connecting' ? 'pending' : 'offline'}>
    {status === 'open' ? liveLabel : status === 'connecting' ? 'Connecting' : 'Offline, retrying'}
  </StatusDot>
);
