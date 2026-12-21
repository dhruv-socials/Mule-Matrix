"""WebSocket connection manager for Mule Matrix.

Manages per-room WebSocket connections and broadcasts events.
Rooms are keyed by string: a case_id UUID string, "global" for the simulator
ticker, or "identity" for identity-resolution decisions.

Routes are plain `def` functions, which FastAPI runs in a worker thread, while every
socket belongs to the server's event loop. The *_sync helpers therefore hand the send
to that loop with run_coroutine_threadsafe instead of writing from the worker thread.
"""

import asyncio
import logging
from collections import defaultdict
from typing import Any, Dict, List, Optional, Set

from fastapi import WebSocket
from fastapi.encoders import jsonable_encoder

logger = logging.getLogger(__name__)

GLOBAL_ROOM = "global"


class ConnectionManager:
    """Manages active WebSocket connections grouped by room_id."""

    def __init__(self) -> None:
        self._rooms: Dict[str, List[WebSocket]] = defaultdict(list)
        self._loop: Optional[asyncio.AbstractEventLoop] = None
        # Strong references so fire-and-forget tasks are not garbage-collected mid-send.
        self._tasks: Set[asyncio.Task] = set()

    async def connect(self, websocket: WebSocket, room_id: str) -> None:
        """Accept and register a WebSocket in the given room."""
        await websocket.accept()
        self._loop = asyncio.get_running_loop()
        self._rooms[room_id].append(websocket)
        logger.info("WS connected: room=%s, total=%d", room_id, len(self._rooms[room_id]))

    def disconnect(self, websocket: WebSocket, room_id: str) -> None:
        """Remove a WebSocket from the room (call on disconnect)."""
        room = self._rooms.get(room_id)
        if room is None:
            return
        try:
            room.remove(websocket)
        except ValueError:
            pass
        if not room:
            del self._rooms[room_id]
        logger.info("WS disconnected: room=%s, remaining=%d", room_id, len(room))

    async def broadcast(self, room_id: str, event: Dict[str, Any]) -> None:
        """Send a JSON event to every socket in the room.

        The event is encoded once up front (Decimal, UUID and datetime included), so a
        payload problem is logged as such instead of evicting healthy sockets.
        """
        sockets = list(self._rooms.get(room_id, []))
        if not sockets:
            return
        try:
            data = jsonable_encoder(event)
        except Exception:
            logger.exception("WS event for room %s could not be encoded: %s", room_id, event.get("type"))
            return

        for ws in sockets:
            try:
                await ws.send_json(data)
            except Exception as exc:
                logger.info("WS send failed, dropping socket from room %s: %s", room_id, exc)
                self.disconnect(ws, room_id)

    async def broadcast_global(self, event: Dict[str, Any]) -> None:
        """Broadcast to the global room (simulator ticker, system events)."""
        await self.broadcast(GLOBAL_ROOM, event)

    def broadcast_sync(self, room_id: str, event: Dict[str, Any]) -> None:
        """Schedule a broadcast from synchronous code; returns without waiting for delivery."""
        self._schedule(self.broadcast(room_id, event))

    def broadcast_global_sync(self, event: Dict[str, Any]) -> None:
        """Schedule a global-room broadcast from synchronous code."""
        self._schedule(self.broadcast_global(event))

    def _schedule(self, coro) -> None:
        try:
            running = asyncio.get_running_loop()
        except RuntimeError:
            running = None

        if running is not None:
            # Already on an event loop thread (async route): schedule a task there.
            task = running.create_task(coro)
            self._tasks.add(task)
            task.add_done_callback(self._tasks.discard)
        elif self._loop is not None and self._loop.is_running():
            # Worker thread (sync route): hand the send to the loop that owns the sockets.
            asyncio.run_coroutine_threadsafe(coro, self._loop)
        else:
            # No socket has ever connected, so there is nobody to deliver to.
            coro.close()

    def room_count(self, room_id: str) -> int:
        return len(self._rooms.get(room_id, []))


# Singleton instance: import this everywhere
manager = ConnectionManager()
