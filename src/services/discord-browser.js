import fs from 'fs';
import path from 'path';
import { chromium } from 'playwright';
import logger from '../application/logging.js';

class DiscordBrowser {
    constructor(config = {}) {
        this.userDataDir = config?.userDataDir || './sessions/discord';
        this.headless = config?.headless !== undefined ? config.headless : false;
        this.browser = null;
        this.pages = new Map(); // Store multiple pages with their URLs as keys
        this.activeListeners = new Map(); // Store active listeners per page
        this.loginUrl = config.loginUrl || 'https://discord.com/login';
        this.email = config.email;
        this.password = config.password;
        this.proxy = config.proxy || null;
        this.isLaunched = false;

        logger.info(`DiscordBrowser initialized with userDataDir: ${this.userDataDir}`);
    }

    async launch() {
        this.browser = await chromium.launchPersistentContext(this.userDataDir, {
            headless: this.headless,
            proxy: this.proxy ? {
                server: this.proxy.server,
                username: this.proxy.username,
                password: this.proxy.password,
            } : undefined,
            // Prevent Chrome from pausing JS/timers on backgrounded tabs
            args: [
                '--disable-background-timer-throttling',
                '--disable-renderer-backgrounding',
                '--disable-backgrounding-occluded-windows',
                '--disable-features=CalculateNativeWinOcclusion',
            ],
        });

        this.isLaunched = true;

        // Reuse the automatically-created about:blank page instead of opening a new one
        const [initialPage] = this.browser.pages();
        this.pages.set('default', initialPage);

        logger.info('Browser launched with persistent context');
    }

    async getPage(pageKey = 'default') {
        if (!this.browser || !this.isLaunched) {
            await this.launch();
        }

        if (!this.pages.has(pageKey)) {
            const newPage = await this.browser.newPage();
            this.pages.set(pageKey, newPage);

            // Close the initial about:blank tab once at least one real tab exists
            if (pageKey !== 'default' && this.pages.has('default')) {
                try {
                    const blank = this.pages.get('default');
                    await blank.close();
                    this.pages.delete('default');
                    logger.info('Closed initial about:blank tab');
                } catch (_) { /* ignore */ }
            }

            logger.info(`Created new page: ${pageKey}`);
        }

        return this.pages.get(pageKey);
    }

    async login(pageKey = 'default') {
        const page = await this.getPage(pageKey);

        const sessionPath = path.join(this.userDataDir, 'session.json');

        // Load cookies kalau sudah login sebelumnya
        if (fs.existsSync(sessionPath)) {
            const cookies = JSON.parse(fs.readFileSync(sessionPath));
            await this.browser.addCookies(cookies);
            logger.info('Cookies loaded. Skipping login.');
            await page.goto('https://discord.com/channels/@me', { waitUntil: 'networkidle' });
            return;
        }

        await page.goto(this.loginUrl, { waitUntil: 'networkidle' });

        logger.info('Waiting user login...');

        // Capture "login success" event
        // This only appears when the user has actually entered the Discord dashboard
        await page.waitForSelector('#app-mount', { timeout: 120000 });

        // Login success event captured here
        logger.info('Login successful! Saving session...');
        const cookies = await this.browser.cookies();
        fs.writeFileSync(sessionPath, JSON.stringify(cookies, null, 2));

        logger.info('Session saved. Browser will remain open.');
    }

    async scrapeMessages(channelUrl, pageKey = 'default') {
        const page = await this.getPage(pageKey);
        await page.goto(channelUrl, { waitUntil: 'networkidle' });

        logger.info(`Scraping messages from: ${channelUrl}`);

        // Example: Scrape the last 20 messages
        const messages = await page.evaluate(() => {
            const messageElements = Array.from(document.querySelectorAll('[data-list-id="chat-messages"] [role="article"]'));
            return messageElements.slice(-20).map(msgEl => {
                const author = msgEl.querySelector('[data-sender-name]')?.textContent || 'Unknown';
                const content = msgEl.querySelector('[data-message-content]')?.textContent || '';
                const timestamp = msgEl.querySelector('time')?.getAttribute('datetime') || '';
                return { author, content, timestamp };
            });
        });

        logger.info(`Scraped ${messages.length} messages.`);
        return messages;
    }

    async close() {
        if (this.browser && this.isLaunched) {
            await this.browser.close();
            this.isLaunched = false;
            logger.info('Browser closed');
        }
    }
}

export default DiscordBrowser;
