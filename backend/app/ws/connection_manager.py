"""WebSocket connection manager for Mule Matrix.

Manages per-room WebSocket connections and broadcasts events.
Rooms are keyed by string (case_id UUID string, or "global" for system-wide events).
"""

import asyncio
import json
import logging
from collections import defaultdict
from typing import Any, Dict, List

from fastapi import WebSocket

logger = logging.getLogger(__name__)


class ConnectionManager:
    """Manages active WebSocket connections grouped by room_id."""

    def __init__(self):
        # room_id -> list of connected WebSockets
        self._rooms: Dict[str, List[WebSocket]] = defaultdict(list)

    async def connect(self, websocket: WebSocket, room_id: str) -> None:
        """Accept and register a WebSocket in the given room."""
        await websocket.accept()
        self._rooms[room_id].append(websocket)
        logger.info("WS connected: room=%s, total=%d", room_id, len(self._rooms[room_id]))

    def disconnect(self, websocket: WebSocket, room_id: str) -> None:
        """Remove a WebSocket from the room (call on disconnect)."""
        try:
            self._rooms[room_id].remove(websocket)
        except ValueError:
            pass
        logger.info("WS disconnected: room=%s, remaining=%d", room_id, len(self._rooms[room_id]))

    async def broadcast(self, room_id: str, event: Dict[str, Any]) -> None:
        """Broadcast a JSON event to all sockets in the room."""
        dead: List[WebSocket] = []
        for ws in list(self._rooms.get(room_id, [])):
            try:
                await ws.send_json(event)
            except Exception:
                dead.append(ws)
        for ws in dead:
            self.disconnect(ws, room_id)

    async def broadcast_global(self, event: Dict[str, Any]) -> None:
        """Broadcast to ALL rooms (e.g. simulator ticker)."""
        for room_id in list(self._rooms.keys()):
            await self.broadcast(room_id, event)

    def broadcast_sync(self, room_id: str, event: Dict[str, Any]) -> None:
        """Broadcast helper safe to call from synchronous route functions."""
        try:
            loop = asyncio.get_running_loop()
            loop.create_task(self.broadcast(room_id, event))
        except RuntimeError:
            try:
                asyncio.run(self.broadcast(room_id, event))
            except Exception:
                pass

    def broadcast_global_sync(self, event: Dict[str, Any]) -> None:
        """Global broadcast helper safe to call from synchronous route functions."""
        try:
            loop = asyncio.get_running_loop()
            loop.create_task(self.broadcast_global(event))
        except RuntimeError:
            try:
                asyncio.run(self.broadcast_global(event))
            except Exception:
                pass

    def room_count(self, room_id: str) -> int:
        return len(self._rooms.get(room_id, []))


# Singleton instance — import this everywhere
manager = ConnectionManager()
