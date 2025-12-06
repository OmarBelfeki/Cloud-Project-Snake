// static/game.js

let ws = null;
let playerId = null;
let state = null;
let canvas = document.getElementById('game');
let ctx = canvas.getContext('2d');
let cellW, cellH;
let keys = {};

// Calculate cell dimensions based on canvas size
function calculateCellDimensions() {
    if (!state) return;
    cellW = canvas.width / state.width;
    cellH = canvas.height / state.height;
}

// Connect to WebSocket server
function connect(id) {
    if (!id.trim()) {
        alert('Please enter a player ID');
        return;
    }

    playerId = id.trim();
    ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws/' + playerId);

    ws.onopen = () => {
        console.log('Connected to server');
        document.getElementById('joinBtn').textContent = 'Connected';
        document.getElementById('joinBtn').disabled = true;
        document.getElementById('playerId').disabled = true;
    };

    ws.onmessage = (ev) => {
        try {
            let msg = JSON.parse(ev.data);
            if (msg.type === 'state') {
                state = msg.data;
                calculateCellDimensions();
                render();
                updatePlayerList();
            } else if (msg.type === 'init') {
                console.log('Initialized with player ID:', msg.data.player_id);
            }
        } catch (e) {
            console.error('Error parsing message:', e);
        }
    };

    ws.onclose = () => {
        console.log('Disconnected from server');
        document.getElementById('joinBtn').textContent = 'Join';
        document.getElementById('joinBtn').disabled = false;
        document.getElementById('playerId').disabled = false;
        state = null;
        // Clear canvas
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        document.getElementById('players').innerHTML = '<p>Disconnected</p>';
    };

    ws.onerror = (error) => {
        console.error('WebSocket error:', error);
        alert('Connection error. Please try again.');
    };
}

// Render the game state
function render() {
    if (!state) return;

    // Clear canvas
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    // Draw grid (optional, for visual reference)
    ctx.strokeStyle = '#ddd';
    ctx.lineWidth = 0.5;
    for (let x = 0; x <= state.width; x++) {
        ctx.beginPath();
        ctx.moveTo(x * cellW, 0);
        ctx.lineTo(x * cellW, canvas.height);
        ctx.stroke();
    }
    for (let y = 0; y <= state.height; y++) {
        ctx.beginPath();
        ctx.moveTo(0, y * cellH);
        ctx.lineTo(canvas.width, y * cellH);
        ctx.stroke();
    }

    // Draw food
    ctx.fillStyle = '#ff4444';
    for (let food of state.food) {
        const [x, y] = food;
        // Draw food as a small circle
        ctx.beginPath();
        ctx.arc(
            x * cellW + cellW / 2,
            y * cellH + cellH / 2,
            Math.min(cellW, cellH) * 0.3,
            0,
            Math.PI * 2
        );
        ctx.fill();
    }

    // Draw players
    for (let pid in state.players) {
        const player = state.players[pid];

        // Skip if player has no body
        if (!player.body || player.body.length === 0) continue;

        // Draw snake body
        ctx.fillStyle = player.color;

        // Draw each segment
        for (let i = 0; i < player.body.length; i++) {
            const [x, y] = player.body[i];

            // Draw segment as rounded rectangle
            const segmentX = x * cellW + 1;
            const segmentY = y * cellH + 1;
            const segmentWidth = cellW - 2;
            const segmentHeight = cellH - 2;
            const radius = Math.min(segmentWidth, segmentHeight) * 0.2;

            ctx.beginPath();
            ctx.roundRect(segmentX, segmentY, segmentWidth, segmentHeight, radius);
            ctx.fill();

            // Draw head differently
            if (i === 0) {
                // Add eyes to head
                ctx.fillStyle = '#ffffff';
                const eyeSize = cellW * 0.15;

                // Determine eye positions based on direction
                let eye1X, eye1Y, eye2X, eye2Y;
                if (player.body.length > 1) {
                    const head = player.body[0];
                    const neck = player.body[1];
                    const dx = neck[0] - head[0];
                    const dy = neck[1] - head[1];

                    // Normalize wrap-around differences
                    const normDX = Math.abs(dx) > state.width / 2 ?
                        (dx > 0 ? dx - state.width : dx + state.width) : dx;
                    const normDY = Math.abs(dy) > state.height / 2 ?
                        (dy > 0 ? dy - state.height : dy + state.height) : dy;

                    // Place eyes perpendicular to movement direction
                    if (Math.abs(normDX) > Math.abs(normDY)) {
                        // Moving horizontally
                        eye1X = segmentX + cellW * 0.25;
                        eye2X = segmentX + cellW * 0.75;
                        eye1Y = normDX > 0 ? segmentY + cellH * 0.25 : segmentY + cellH * 0.75;
                        eye2Y = normDX > 0 ? segmentY + cellH * 0.25 : segmentY + cellH * 0.75;
                    } else {
                        // Moving vertically
                        eye1Y = segmentY + cellH * 0.25;
                        eye2Y = segmentY + cellH * 0.75;
                        eye1X = normDY > 0 ? segmentX + cellW * 0.25 : segmentX + cellW * 0.75;
                        eye2X = normDY > 0 ? segmentX + cellW * 0.25 : segmentX + cellW * 0.75;
                    }
                } else {
                    // Default eyes if we can't determine direction
                    eye1X = segmentX + cellW * 0.25;
                    eye1Y = segmentY + cellH * 0.25;
                    eye2X = segmentX + cellW * 0.75;
                    eye2Y = segmentY + cellH * 0.25;
                }

                ctx.beginPath();
                ctx.arc(eye1X, eye1Y, eyeSize, 0, Math.PI * 2);
                ctx.arc(eye2X, eye2Y, eyeSize, 0, Math.PI * 2);
                ctx.fill();

                // Reset color for next segment
                ctx.fillStyle = player.color;
            }
        }

        // Draw player name above head
        if (player.body.length > 0) {
            const [headX, headY] = player.body[0];
            ctx.fillStyle = '#000000';
            ctx.font = '12px Arial';
            ctx.textAlign = 'center';
            ctx.fillText(
                player.name + (pid === playerId ? ' (You)' : ''),
                headX * cellW + cellW / 2,
                headY * cellH - 5
            );
        }
    }

    // Draw scoreboard overlay
    drawScoreboard();
}

// Draw scoreboard
function drawScoreboard() {
    if (!state || !state.players) return;

    const playersList = Object.entries(state.players)
        .sort((a, b) => b[1].score - a[1].score);

    ctx.fillStyle = 'rgba(255, 255, 255, 0.8)';
    ctx.fillRect(10, 10, 180, 40 + playersList.length * 25);

    ctx.fillStyle = '#000000';
    ctx.font = 'bold 16px Arial';
    ctx.textAlign = 'left';
    ctx.fillText('Scoreboard', 20, 30);

    ctx.font = '14px Arial';
    playersList.forEach(([pid, player], index) => {
        const y = 55 + index * 25;
        ctx.fillStyle = player.color;
        ctx.fillRect(20, y - 10, 10, 10);
        ctx.fillStyle = '#000000';
        let playerText = `${player.name}: ${player.score}`;
        if (pid === playerId) playerText += ' (You)';
        if (!player.alive) playerText += ' [DEAD]';
        ctx.fillText(playerText, 35, y);
    });
}

// Update the player list UI
function updatePlayerList() {
    if (!state || !state.players) return;

    const playersDiv = document.getElementById('players');
    let html = '<h4>Players Online</h4>';

    Object.entries(state.players).forEach(([pid, player]) => {
        let status = player.alive ? '🟢' : '🔴';
        let you = (pid === playerId) ? ' (You)' : '';
        html += `<p>${status} ${player.name}${you}: ${player.score} points</p>`;
    });

    playersDiv.innerHTML = html;
}

// Send input to server
function sendInput(dx, dy) {
    if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({
            type: 'input',
            dir: [dx, dy]
        }));
    }
}

// Send respawn request
function sendRespawn() {
    if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({
            type: 'respawn'
        }));
    }
}

// Handle keyboard input
document.addEventListener('keydown', (e) => {
    // Prevent arrow keys from scrolling the page
    if ([37, 38, 39, 40, 65, 87, 68, 83].includes(e.keyCode)) {
        e.preventDefault();
    }

    keys[e.key] = true;

    // Arrow keys
    if (e.key === 'ArrowUp' || e.key === 'w' || e.key === 'W') {
        sendInput(0, -1);
    } else if (e.key === 'ArrowDown' || e.key === 's' || e.key === 'S') {
        sendInput(0, 1);
    } else if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') {
        sendInput(-1, 0);
    } else if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') {
        sendInput(1, 0);
    } else if (e.key === 'r' || e.key === 'R') {
        // R key to respawn
        sendRespawn();
    } else if (e.key === 'Escape') {
        // Space bar to pause/unpause (placeholder for future feature)
        console.log('Escape pressed');
    }
});

document.addEventListener('keyup', (e) => {
    keys[e.key] = false;
});

// Join button handler
document.getElementById('joinBtn').addEventListener('click', () => {
    const idInput = document.getElementById('playerId');
    const id = idInput.value || `Player${Math.floor(Math.random() * 1000)}`;
    connect(id);
});

// Allow Enter key to join
document.getElementById('playerId').addEventListener('keypress', (e) => {
    if (e.key === 'Enter') {
        document.getElementById('joinBtn').click();
    }
});

// Auto-generate random player ID if field is empty
document.getElementById('playerId').addEventListener('focus', (e) => {
    if (!e.target.value) {
        e.target.value = `Player${Math.floor(Math.random() * 1000)}`;
    }
});

// Handle window resize
window.addEventListener('resize', () => {
    calculateCellDimensions();
    if (state) render();
});

// Add polyfill for roundRect if not supported
if (!ctx.roundRect) {
    ctx.roundRect = function(x, y, width, height, radius) {
        if (width < 2 * radius) radius = width / 2;
        if (height < 2 * radius) radius = height / 2;
        this.beginPath();
        this.moveTo(x + radius, y);
        this.arcTo(x + width, y, x + width, y + height, radius);
        this.arcTo(x + width, y + height, x, y + height, radius);
        this.arcTo(x, y + height, x, y, radius);
        this.arcTo(x, y, x + width, y, radius);
        this.closePath();
        return this;
    };
}

// Initial UI setup
document.getElementById('players').innerHTML = '<p>Not connected</p>';

// Game loop for smoother rendering
function gameLoop() {
    if (state) {
        render();
    }
    requestAnimationFrame(gameLoop);
}

// Start the game loop
gameLoop();