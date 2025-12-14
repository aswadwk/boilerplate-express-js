import { chromium } from "playwright";

let browser = null;
let context = null;
let mainPage = null;
let screenshotInterval = null;
let broadcast = () => { };

export const setBroadcast = (fn) => {
    broadcast = fn;
};

async function login() {
    const browserServer = await chromium.launchServer({
        headless: false,                    // wajib false biar kelihatan
        args: ['--window-position=500,100', '--window-size=900,800']
    });

    const cdpUrl = browserServer.wsEndpoint();

    const browser = await chromium.connect(cdpUrl);

    const context = await browser.newContext({
        viewport: { width: 900, height: 800 }
    });

    const page = await context.newPage();
    await page.goto('https://discord.com/login');

    // kasih URL CDP ke frontend

    return `http://127.0.0.1:3000/discord-login-window?ws=${encodeURIComponent(cdpUrl)}`;
}

async function loginWindow(ws) {
    return `
    <!DOCTYPE html>
    <html>
    <head><title>Discord Login</title></head>
    <body style="margin:0">
        <script src="https://cdn.jsdelivr.net/npm/playwright-client@0.0.5"></script>
        <script>
        PlaywrightClient.connect("${ws}").then(async client => {
            const pages = await client.pages();
            pages[0].bringToFront();
        });
        </script>
        <div style="text-align:center;padding-top:200px;font-family:sans-serif;color:#666">
        Loading Discord login...
        </div>
    </body>
    </html>
  `
}

// Start browser
async function startBrowser(ws, data) {
    try {
        if (browser) {
            if (ws.readyState === 1) {
                ws.send(JSON.stringify({
                    type: 'log',
                    message: 'Browser already running',
                    level: 'info'
                }));
            }
            return;
        }

        const { url, headless } = data;

        broadcast({
            type: 'log',
            message: 'Launching browser...',
            level: 'info'
        });

        // Launch browser
        browser = await chromium.launch({
            headless: headless || false,
            args: [
                '--disable-blink-features=AutomationControlled',
                '--no-sandbox'
            ]
        });

        // Create context
        context = await browser.newContext({
            // view port commons 1920x1080
            viewport: { width: 1920, height: 1080 },
            userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
        });

        // Create page
        mainPage = await context.newPage();

        // Listen to console
        mainPage.on('console', msg => {
            broadcast({
                type: 'log',
                message: `Browser: ${msg.text()}`,
                level: 'info'
            });
        });

        // Navigate to URL
        await mainPage.goto(url, { waitUntil: 'networkidle' });

        broadcast({
            type: 'status',
            message: `Browser started: ${url}`,
            level: 'success',
            isRunning: true
        });

        // Start screenshot streaming
        startScreenshotStream();

    } catch (error) {
        console.error('Start browser error:', error);
        broadcast({
            type: 'error',
            message: `Failed to start browser: ${error.message}`
        });
    }
}

// Stop browser
async function stopBrowser(ws) {
    try {
        // Stop screenshot stream
        if (screenshotInterval) {
            clearInterval(screenshotInterval);
            screenshotInterval = null;
        }

        // Close browser
        if (browser) {
            await browser.close();
            browser = null;
            context = null;
            mainPage = null;
        }

        broadcast({
            type: 'status',
            message: 'Browser stopped',
            level: 'info',
            isRunning: false
        });

    } catch (error) {
        console.error('Stop browser error:', error);
        broadcast({
            type: 'error',
            message: `Failed to stop browser: ${error.message}`
        });
    }
}

// Navigate to URL
async function navigate(ws, data) {
    try {
        if (!mainPage) {
            if (ws.readyState === 1) {
                ws.send(JSON.stringify({
                    type: 'error',
                    message: 'No active browser session'
                }));
            }
            return;
        }

        const { url } = data;
        await mainPage.goto(url, { waitUntil: 'networkidle' });

        broadcast({
            type: 'log',
            message: `Navigated to: ${url}`,
            level: 'success'
        });

    } catch (error) {
        console.error('Navigate error:', error);
        broadcast({
            type: 'error',
            message: `Navigation failed: ${error.message}`
        });
    }
}

// Handle mouse actions
async function handleMouse(ws, data) {
    try {
        if (!mainPage) {
            if (ws.readyState === 1) {
                ws.send(JSON.stringify({
                    type: 'error',
                    message: 'No active browser session'
                }));
            }
            return;
        }

        const { action, x, y } = data;

        switch (action) {
            case 'click':
                await mainPage.mouse.click(x, y);
                break;
            case 'dblclick':
                await mainPage.mouse.dblclick(x, y);
                break;
            case 'move':
                await mainPage.mouse.move(x, y);
                break;
        }

        broadcast({
            type: 'log',
            message: `Mouse ${action} at (${x}, ${y})`,
            level: 'success'
        });

    } catch (error) {
        console.error('Mouse error:', error);
        broadcast({
            type: 'error',
            message: `Mouse action failed: ${error.message}`
        });
    }
}

// Handle keyboard actions
async function handleKeyboard(ws, data) {
    try {
        if (!mainPage) {
            if (ws.readyState === 1) {
                ws.send(JSON.stringify({
                    type: 'error',
                    message: 'No active browser session'
                }));
            }
            return;
        }

        const { action, text, key } = data;

        if (action === 'type') {
            await mainPage.keyboard.type(text, { delay: 50 });
            broadcast({
                type: 'log',
                message: `Typed: "${text}"`,
                level: 'success'
            });
        } else if (action === 'press') {
            await mainPage.keyboard.press(key);
            broadcast({
                type: 'log',
                message: `Pressed: ${key}`,
                level: 'success'
            });
        }

    } catch (error) {
        console.error('Keyboard error:', error);
        broadcast({
            type: 'error',
            message: `Keyboard action failed: ${error.message}`
        });
    }
}

// Handle browser actions
async function handleBrowserAction(ws, data) {
    try {
        if (!mainPage) {
            if (ws.readyState === 1) {
                ws.send(JSON.stringify({
                    type: 'error',
                    message: 'No active browser session'
                }));
            }
            return;
        }

        const { action } = data;

        switch (action) {
            case 'back':
                await mainPage.goBack();
                break;
            case 'forward':
                await mainPage.goForward();
                break;
            case 'reload':
                await mainPage.reload();
                break;
        }

        broadcast({
            type: 'log',
            message: `Browser: ${action}`,
            level: 'info'
        });

    } catch (error) {
        console.error('Browser action error:', error);
        broadcast({
            type: 'error',
            message: `Browser action failed: ${error.message}`
        });
    }
}

// Send screenshot
async function sendScreenshot(ws) {
    try {
        if (!mainPage) {
            return;
        }

        const screenshot = await mainPage.screenshot({
            type: 'png',
            fullPage: false
        });

        if (ws.readyState === 1) {
            ws.send(JSON.stringify({
                type: 'screenshot',
                data: screenshot.toString('base64')
            }));
        }

    } catch (error) {
        console.error('Screenshot error:', error);
    }
}

// Start screenshot streaming
function startScreenshotStream() {
    if (screenshotInterval) {
        clearInterval(screenshotInterval);
    }

    screenshotInterval = setInterval(async () => {
        if (mainPage) {
            try {
                const screenshot = await mainPage.screenshot({
                    type: 'png',
                    fullPage: false
                });

                broadcast({
                    type: 'screenshot',
                    data: screenshot.toString('base64')
                });
            } catch (error) {
                // Page might be navigating, ignore
            }
        }
    }, 50); // Update every 500ms
}

function isBrowserRunning() {
    return !!browser;
}

export default {
    login,
    loginWindow,
    startBrowser,
    stopBrowser,
    navigate,
    handleMouse,
    handleKeyboard,
    handleBrowserAction,
    sendScreenshot,
    isBrowserRunning
}