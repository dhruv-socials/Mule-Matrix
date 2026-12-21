"""WebSocket router for Mule Matrix real-time features.

Endpoints:
  /ws/investigation/{case_id}  — per-case investigation room (trace events, identity push)
  /ws/global                   — global room (simulator ticker, system events)
  /ws/identity                 — identity resolution decision push
"""

import logging
from fastapi import APIRouter, WebSocket, WebSocketDisconnect

from app.ws.connection_manager import manager

logger = logging.getLogger(__name__)

ws_router = APIRouter()


@ws_router.websocket("/ws/investigation/{case_id}")
async def ws_investigation(websocket: WebSocket, case_id: str):
    """Per-case WebSocket room. Receives trace progress and identity decision events."""
    await manager.connect(websocket, room_id=case_id)
    try:
        # Keep connection alive; server pushes events, client only sends pings
        while True:
            data = await websocket.receive_text()
            # Echo pings back as pongs
            if data == "ping":
                await websocket.send_text("pong")
    except WebSocketDisconnect:
        manager.disconnect(websocket, room_id=case_id)
    except Exception as exc:
        logger.warning("WS investigation error: %s", exc)
        manager.disconnect(websocket, room_id=case_id)


@ws_router.websocket("/ws/global")
async def ws_global(websocket: WebSocket):
    """Global WebSocket room — receives simulator transaction ticker events."""
    await manager.connect(websocket, room_id="global")
    try:
        while True:
            data = await websocket.receive_text()
            if data == "ping":
                await websocket.send_text("pong")
    except WebSocketDisconnect:
        manager.disconnect(websocket, room_id="global")
    except Exception as exc:
        logger.warning("WS global error: %s", exc)
        manager.disconnect(websocket, room_id="global")


@ws_router.websocket("/ws/identity")
async def ws_identity(websocket: WebSocket):
    """Identity resolution WebSocket room — receives IDENTITY_DECISION events."""
    await manager.connect(websocket, room_id="identity")
    try:
        while True:
            data = await websocket.receive_text()
            if data == "ping":
                await websocket.send_text("pong")
    except WebSocketDisconnect:
        manager.disconnect(websocket, room_id="identity")
    except Exception as exc:
        logger.warning("WS identity error: %s", exc)
        manager.disconnect(websocket, room_id="identity")
