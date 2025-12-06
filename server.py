# server.py
# FastAPI server with websockets for multiplayer snake

import asyncio
import json
import random
import time
from typing import Dict, List, Set, Tuple
from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.staticfiles import StaticFiles
from fastapi.responses import HTMLResponse
import uvicorn

app = FastAPI()
app.mount("/static", StaticFiles(directory="static"), name="static")

# Game configuration
WIDTH = 40
HEIGHT = 30
TICK = 0.12  # seconds per tick
START_LENGTH = 3
FOOD_COUNT = 5

# Utilities
def clamp_pos(x: int, y: int) -> Tuple[int, int]:
    """Wrap position around the board edges."""
    return (x % WIDTH, y % HEIGHT)

def random_empty_position(occupied: Set[Tuple[int, int]]) -> Tuple[int, int]:
    """Find a random position that's not occupied."""
    all_positions = [(x, y) for x in range(WIDTH) for y in range(HEIGHT)]
    empty_positions = [pos for pos in all_positions if pos not in occupied]
    if not empty_positions:
        # Fallback if board is full (shouldn't happen)
        return (random.randrange(WIDTH), random.randrange(HEIGHT))
    return random.choice(empty_positions)

class ConnectionManager:
    """Manages WebSocket connections."""
    def __init__(self):
        self.active: Dict[str, WebSocket] = {}

    async def connect(self, websocket: WebSocket, player_id: str):
        """Accept a new WebSocket connection."""
        await websocket.accept()
        self.active[player_id] = websocket

    def disconnect(self, player_id: str):
        """Remove a WebSocket connection."""
        if player_id in self.active:
            del self.active[player_id]

    async def send_to(self, player_id: str, message: dict):
        """Send a message to a specific player."""
        ws = self.active.get(player_id)
        if ws:
            try:
                await ws.send_text(json.dumps(message))
            except Exception:
                self.disconnect(player_id)

    async def broadcast(self, message: dict):
        """Send a message to all connected players."""
        data = json.dumps(message)
        to_remove = []
        for player_id, ws in list(self.active.items()):
            try:
                await ws.send_text(data)
            except Exception:
                to_remove.append(player_id)
        for pid in to_remove:
            self.disconnect(pid)

manager = ConnectionManager()

class GameState:
    """Manages the game state."""
    def __init__(self):
        self.players: Dict[str, dict] = {}
        self.food: List[Tuple[int, int]] = []
        self.occupied: Set[Tuple[int, int]] = set()
        self.tick = 0

    def spawn_food(self):
        """Spawn food until we have FOOD_COUNT pieces."""
        while len(self.food) < FOOD_COUNT:
            p = random_empty_position(self.occupied)
            self.food.append(p)
            self.occupied.add(p)

    def add_player(self, player_id: str):
        """Add a new player to the game."""
        # Pick spawn location
        head = random_empty_position(self.occupied)
        # Create initial snake body
        body = [clamp_pos(head[0] - i, head[1]) for i in range(START_LENGTH)]

        # Add body positions to occupied set
        for b in body:
            self.occupied.add(b)

        # Create player data
        self.players[player_id] = {
            "id": player_id,
            "body": body,
            "dir": (1, 0),  # Initial direction: right
            "alive": True,
            "score": 0,
            "last_input_time": time.time(),
            "pending_dir": (1, 0),  # Next direction to move
            "color": "#%06x" % random.randint(0, 0xFFFFFF),
            "name": f"P{len(self.players)+1}",
        }

    def remove_player(self, player_id: str):
        """Remove a player from the game."""
        p = self.players.get(player_id)
        if not p:
            return

        # Free body positions from occupied set
        for b in p["body"]:
            if b in self.occupied:
                self.occupied.remove(b)

        # Remove player
        del self.players[player_id]

    def step(self):
        """Advance the game by one tick."""
        # Calculate new heads for all alive snakes
        new_heads: Dict[str, Tuple[int, int]] = {}
        snakes_to_grow: List[str] = []

        # First pass: calculate new heads and update directions
        for player_id, player in self.players.items():
            if not player["alive"]:
                continue

            # Update direction if not reversing
            pending_dx, pending_dy = player["pending_dir"]
            current_dx, current_dy = player["dir"]

            # Prevent 180-degree turns
            if (pending_dx, pending_dy) != (-current_dx, -current_dy):
                player["dir"] = (pending_dx, pending_dy)

            # Calculate new head position
            head_x, head_y = player["body"][0]
            dx, dy = player["dir"]
            new_head = clamp_pos(head_x + dx, head_y + dy)
            new_heads[player_id] = new_head

            # Check if new head is on food
            if new_head in self.food:
                snakes_to_grow.append(player_id)
                self.food.remove(new_head)
                self.occupied.remove(new_head)  # Food was in occupied

        # Check for collisions
        dead_snakes: Set[str] = set()

        for player_id, player in self.players.items():
            if not player["alive"]:
                continue

            new_head = new_heads[player_id]

            # Check collision with other snakes' bodies or heads
            # Check head-to-head collisions first
            for other_id, other_new_head in new_heads.items():
                if other_id == player_id:
                    continue
                if new_head == other_new_head:
                    # Both snakes die in head-to-head collision
                    dead_snakes.add(player_id)
                    dead_snakes.add(other_id)

            # Check collision with any occupied position (including own body except tail)
            # Tail will be removed unless snake is growing
            if player_id not in dead_snakes:  # Only check if not already dead from head collision
                tail_to_remove = None
                if player_id not in snakes_to_grow and player["body"]:
                    tail_to_remove = player["body"][-1]

                # Check if new head collides with any occupied position except the tail we're about to remove
                for pos in self.occupied:
                    if pos == new_head and (tail_to_remove is None or pos != tail_to_remove):
                        dead_snakes.add(player_id)
                        break

        # Move all snakes
        self.occupied.clear()

        for player_id, player in self.players.items():
            if not player["alive"]:
                continue

            if player_id in dead_snakes:
                player["alive"] = False
                # Don't move dead snakes
                # Their body positions will be removed from occupied below
                continue

            # Add new head
            new_head = new_heads[player_id]
            player["body"].insert(0, new_head)

            # Remove tail if not growing
            if player_id in snakes_to_grow:
                player["score"] += 1
            else:
                if player["body"]:
                    player["body"].pop()

            # Add new positions to occupied set
            for segment in player["body"]:
                self.occupied.add(segment)

        # Clean up dead snakes
        for player_id in dead_snakes:
            if player_id in self.players:
                player = self.players[player_id]
                player["alive"] = False
                # Remove body from occupied set
                for segment in player["body"]:
                    if segment in self.occupied:
                        self.occupied.remove(segment)

        # Respawn food
        self.spawn_food()
        self.tick += 1

    def snapshot(self):
        """Create a lightweight snapshot for clients."""
        return {
            "tick": self.tick,
            "players": {
                pid: {
                    "body": player["body"],
                    "alive": player["alive"],
                    "color": player["color"],
                    "score": player["score"],
                    "name": player["name"]
                }
                for pid, player in self.players.items()
            },
            "food": self.food,
            "width": WIDTH,
            "height": HEIGHT,
        }

game = GameState()

# Background game loop task
async def game_loop():
    """Main game loop running in the background."""
    while True:
        try:
            game.step()
            await manager.broadcast({"type": "state", "data": game.snapshot()})
        except Exception as e:
            print(f"Error in game loop: {e}")
        await asyncio.sleep(TICK)

@app.on_event("startup")
async def startup_event():
    """Initialize game state and start game loop."""
    game.spawn_food()
    asyncio.create_task(game_loop())

@app.get("/")
async def get_index():
    """Serve the main HTML page."""
    try:
        html = open("static/index.html", "r", encoding="utf-8").read()
        return HTMLResponse(html)
    except FileNotFoundError:
        return HTMLResponse("<h1>Error: static/index.html not found</h1>", status_code=404)

@app.websocket("/ws/{player_id}")
async def websocket_endpoint(websocket: WebSocket, player_id: str):
    """Handle WebSocket connections for players."""
    await manager.connect(websocket, player_id)

    try:
        # Add player to game
        game.add_player(player_id)

        # Send initial state
        await manager.send_to(player_id, {"type": "init", "data": {"player_id": player_id}})
        await manager.send_to(player_id, {"type": "state", "data": game.snapshot()})

        # Handle messages from player
        while True:
            text = await websocket.receive_text()
            try:
                msg = json.loads(text)
            except json.JSONDecodeError:
                continue

            # Handle input messages
            if msg.get("type") == "input":
                direction = msg.get("dir")
                if (isinstance(direction, list) and len(direction) == 2 and
                        player_id in game.players and game.players[player_id]["alive"]):
                    # Validate direction
                    dx, dy = direction
                    if dx in (-1, 0, 1) and dy in (-1, 0, 1) and (dx != 0 or dy != 0):
                        game.players[player_id]["pending_dir"] = (dx, dy)
                        game.players[player_id]["last_input_time"] = time.time()

            elif msg.get("type") == "respawn":
                # Handle respawn request
                if player_id in game.players:
                    if not game.players[player_id]["alive"]:
                        game.remove_player(player_id)
                        game.add_player(player_id)

            elif msg.get("type") == "rename":
                # Handle name change
                new_name = msg.get("name")
                if (player_id in game.players and new_name and
                        isinstance(new_name, str) and len(new_name.strip()) > 0):
                    game.players[player_id]["name"] = new_name.strip()[:20]

    except WebSocketDisconnect:
        # Player disconnected
        manager.disconnect(player_id)
        game.remove_player(player_id)
    except Exception as e:
        print(f"WebSocket error for player {player_id}: {e}")
        manager.disconnect(player_id)
        game.remove_player(player_id)

if __name__ == "__main__":
    uvicorn.run("server:app", host="0.0.0.0", port=10000, log_level="info", reload=True)