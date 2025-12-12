import { WebSocketServer } from 'ws';
import discordLoginService, { setBroadcast } from '../services/discord-login-service.js';

export const setupWebSocket = () => {
    const PORT = 3001;
    const wss = new WebSocketServer({ port: PORT });
    console.log(`WebSocket server running on port ${PORT}`);

    // Set the broadcast function in the service
    setBroadcast((data) => {
        const message = JSON.stringify(data);
        wss.clients.forEach((client) => {
            if (client.readyState === 1) {
                client.send(message);
            }
        });
    });

    wss.on('connection', (ws) => {
        console.log('✅ Client connected');

        // Send connection confirmation
        if (ws.readyState === 1) {
            ws.send(JSON.stringify({
                type: 'status',
                message: 'Connected to browser control server',
                level: 'success',
                isRunning: discordLoginService.isBrowserRunning()
            }));
        }

        // Handle messages from client
        ws.on('message', async (message) => {
            try {
                const data = JSON.parse(message);
                await handleMessage(ws, data);
            } catch (error) {
                console.error('Message handling error:', error);
                if (ws.readyState === 1) {
                    ws.send(JSON.stringify({
                        type: 'error',
                        message: error.message
                    }));
                }
            }
        });

        ws.on('close', () => {
            console.log('❌ Client disconnected');
        });

        ws.on('error', (error) => {
            console.error('WebSocket error:', error);
        });
    });

    // Graceful shutdown
    process.on('SIGINT', async () => {
        console.log('\n🛑 Shutting down WebSocket and Browser...');

        await discordLoginService.stopBrowser(); // Ensure browser is closed

        wss.close(() => {
            console.log('WebSocket server closed');
            process.exit(0);
        });
    });
};

// Main message handler
async function handleMessage(ws, data) {
    const { type } = data;

    switch (type) {
        case 'start':
            await discordLoginService.startBrowser(ws, data);
            break;

        case 'stop':
            await discordLoginService.stopBrowser(ws);
            break;

        case 'navigate':
            await discordLoginService.navigate(ws, data);
            break;

        case 'mouse':
            await discordLoginService.handleMouse(ws, data);
            break;

        case 'keyboard':
            await discordLoginService.handleKeyboard(ws, data);
            break;

        case 'browser':
            await discordLoginService.handleBrowserAction(ws, data);
            break;

        case 'screenshot':
            await discordLoginService.sendScreenshot(ws);
            break;

        default:
            if (ws.readyState === 1) {
                ws.send(JSON.stringify({
                    type: 'error',
                    message: `Unknown command: ${type}`
                }));
            }
    }
}
