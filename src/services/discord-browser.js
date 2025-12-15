import { chromium } from 'playwright';
import logger from '../application/logging.js';
import path from 'path';
import fs from 'fs';
import zlib from 'zlib';

class DiscordBrowser {
    constructor(config = {}) {
        this.userDataDir = config?.userDataDir || './sessions/discord'; // profile directory
        this.headless = config?.headless !== undefined ? config.headless : false;
        this.browser = null;
        this.pages = new Map(); // Store multiple pages with their URLs as keys
        this.activeListeners = new Map(); // Store active listeners per page
        this.loginUrl = config.loginUrl || 'https://discord.com/login';
        this.userId = config.userId;
        this.name = config.name;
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

    async scrapeMessages(channelUrl, options = {}) {
        const { count = 50, pageKey = 'default', scrollAttempts = 3 } = options;
        const page = await this.getPage(pageKey);

        await page.goto(channelUrl, { waitUntil: 'networkidle' });
        await this.waitForMessagesLoaded(page);

        logger.info(`Scraping messages from: ${channelUrl}`);

        await this.scrollToLoadMessages(page, count, scrollAttempts);

        const messages = await page.evaluate((limit) => {
            const extractMessageData = (msgEl) => {
                const messageId = msgEl.id?.replace('chat-messages-', '') || null;

                const authorEl = msgEl.querySelector('[class*="username"]')
                    || msgEl.querySelector('[class*="headerText"] span');
                const author = authorEl?.textContent?.trim() || 'Unknown';

                const avatarEl = msgEl.querySelector('img[class*="avatar"]');
                const avatarUrl = avatarEl?.src || null;

                const contentEl = msgEl.querySelector('[id^="message-content"]');
                const content = contentEl?.textContent?.trim() || '';

                const timeEl = msgEl.querySelector('time');
                const timestamp = timeEl?.getAttribute('datetime') || null;
                const timestampText = timeEl?.textContent || '';

                const attachments = Array.from(
                    msgEl.querySelectorAll('[class*="imageWrapper"] img, [class*="attachment"] a'),
                ).map((el) => ({
                    type: el.tagName === 'IMG' ? 'image' : 'file',
                    url: el.src || el.href || null,
                    name: el.alt || el.textContent || null,
                })).filter((a) => a.url);

                const embeds = Array.from(
                    msgEl.querySelectorAll('[class*="embedWrapper"]'),
                ).map((embedEl) => ({
                    title: embedEl.querySelector('[class*="embedTitle"]')?.textContent || null,
                    description: embedEl.querySelector('[class*="embedDescription"]')?.textContent || null,
                    url: embedEl.querySelector('a')?.href || null,
                })).filter((e) => e.title || e.description);

                const reactions = Array.from(
                    msgEl.querySelectorAll('[class*="reaction"]'),
                ).map((reactionEl) => {
                    const emojiEl = reactionEl.querySelector('[class*="emoji"]');
                    return {
                        emoji: emojiEl?.alt || emojiEl?.textContent || null,
                        count: parseInt(reactionEl.querySelector('[class*="reactionCount"]')?.textContent || '0', 10),
                    };
                }).filter((r) => r.emoji);

                const replyEl = msgEl.querySelector('[class*="repliedMessage"]');
                const replyTo = replyEl ? {
                    author: replyEl.querySelector('[class*="username"]')?.textContent || null,
                    content: replyEl.querySelector('[class*="repliedTextContent"]')?.textContent || null,
                } : null;

                return {
                    messageId,
                    author,
                    avatarUrl,
                    content,
                    timestamp,
                    timestampText,
                    attachments,
                    embeds,
                    reactions,
                    replyTo,
                };
            };

            const messageElements = Array.from(
                document.querySelectorAll('[data-list-id="chat-messages"] li[id^="chat-messages"]'), // eslint-disable-line no-undef
            );

            const hasContent = (msg) => msg.content
                || msg.attachments.length > 0
                || msg.embeds.length > 0;

            return messageElements
                .slice(-limit)
                .map(extractMessageData)
                .filter(hasContent);
        }, count);

        logger.info(`Scraped ${messages.length} messages`);
        return messages;
    }

    async waitForMessagesLoaded(page, timeout = 10000) {
        try {
            await page.waitForSelector('[data-list-id="chat-messages"]', { timeout });
            await page.waitForSelector('[data-list-id="chat-messages"] li[id^="chat-messages"]', { timeout });
        } catch {
            logger.warn(`Messages container not found. UserDataDir: ${this.userDataDir}`);
        }
    }

    async scrollToLoadMessages(page, targetCount, maxAttempts = 3) {
        const scrollOnce = async () => {
            await page.evaluate(() => {
                const container = document.querySelector('[class*="messagesWrapper"] [class*="scroller"]'); // eslint-disable-line no-undef
                if (container) container.scrollTop = 0;
            });
            await page.waitForTimeout(1500);
        };

        const getCount = () => page.evaluate(
            () => document.querySelectorAll('[data-list-id="chat-messages"] li[id^="chat-messages"]').length, // eslint-disable-line no-undef
        );

        let previousCount = 0;

        const attemptScroll = async (attempt) => {
            if (attempt >= maxAttempts) return;

            const currentCount = await getCount();
            if (currentCount >= targetCount || currentCount === previousCount) return;

            previousCount = currentCount;
            logger.info(`Scroll attempt ${attempt + 1}: loaded ${currentCount} messages. Target: ${this.userDataDir}`);

            await scrollOnce();
            await attemptScroll(attempt + 1);
        };

        await attemptScroll(0);
    }

    async listenForNewMessages(channelUrl, callback, pageKey = 'default') {
        const page = await this.getPage(pageKey);

        if (page.url() !== channelUrl) {
            await page.goto(channelUrl, { waitUntil: 'networkidle' });
            await this.waitForMessagesLoaded(page);
        }

        await page.exposeFunction('onNewDiscordMessage', (messageData) => {
            callback(messageData);
        });

        await page.evaluate(() => {
            const container = document.querySelector('[data-list-id="chat-messages"]'); // eslint-disable-line no-undef
            if (!container) return;

            const extractMessageData = (msgEl) => {
                const messageId = msgEl.id?.replace('chat-messages-', '') || null;

                const authorEl = msgEl.querySelector('[class*="username"]')
                    || msgEl.querySelector('[class*="headerText"] span');
                const author = authorEl?.textContent?.trim() || 'Unknown';

                const avatarEl = msgEl.querySelector('img[class*="avatar"]');
                const avatarUrl = avatarEl?.src || null;

                const contentEl = msgEl.querySelector('[id^="message-content"]');
                const content = contentEl?.textContent?.trim() || '';

                const timeEl = msgEl.querySelector('time');
                const timestamp = timeEl?.getAttribute('datetime') || null;

                const attachments = Array.from(
                    msgEl.querySelectorAll('[class*="imageWrapper"] img, [class*="attachment"] a'),
                ).map((el) => ({
                    type: el.tagName === 'IMG' ? 'image' : 'file',
                    url: el.src || el.href || null,
                    name: el.alt || el.textContent || null,
                })).filter((a) => a.url);

                const embeds = Array.from(
                    msgEl.querySelectorAll('[class*="embedWrapper"]'),
                ).map((embedEl) => ({
                    title: embedEl.querySelector('[class*="embedTitle"]')?.textContent || null,
                    description: embedEl.querySelector('[class*="embedDescription"]')?.textContent || null,
                    url: embedEl.querySelector('a')?.href || null,
                    image: embedEl.querySelector('img')?.src || null,
                })).filter((e) => e.title || e.description || e.image);

                const reactions = Array.from(
                    msgEl.querySelectorAll('[class*="reaction"]'),
                ).map((reactionEl) => {
                    const emojiEl = reactionEl.querySelector('[class*="emoji"]');
                    return {
                        emoji: emojiEl?.alt || emojiEl?.textContent || null,
                        emojiUrl: emojiEl?.src || null,
                        count: parseInt(
                            reactionEl.querySelector('[class*="reactionCount"]')?.textContent || '1',
                            10,
                        ),
                    };
                }).filter((r) => r.emoji || r.emojiUrl);

                const replyEl = msgEl.querySelector('[class*="repliedMessage"]');
                const replyTo = replyEl ? {
                    author: replyEl.querySelector('[class*="username"]')?.textContent || null,
                    content: replyEl.querySelector('[class*="repliedTextContent"]')?.textContent || null,
                } : null;

                return {
                    messageId,
                    author,
                    avatarUrl,
                    content,
                    timestamp,
                    attachments,
                    embeds,
                    reactions,
                    replyTo,
                };
            };

            const observer = new MutationObserver((mutations) => { // eslint-disable-line no-undef
                mutations.forEach((mutation) => {
                    Array.from(mutation.addedNodes).forEach((node) => {
                        if (node.nodeType === 1 && node.id?.startsWith('chat-messages')) {
                            const data = extractMessageData(node);
                            window.onNewDiscordMessage(data); // eslint-disable-line no-undef
                        }
                    });
                });
            });

            observer.observe(container, { childList: true, subtree: true });
            window.discordMessageObserver = observer; // eslint-disable-line no-undef
        });

        this.activeListeners.set(pageKey, true);
        logger.info(`Listening for new messages on: ${channelUrl}`);
    }

    /**
     * Listen for Gateway events directly from WebSocket
     * Captures MESSAGE_CREATE, MESSAGE_UPDATE, MESSAGE_DELETE
     */

    async listenForGatewayEvents(callback, pageKey = 'default') {
        const page = await this.getPage(pageKey);

        logger.info(`Starting Discord Gateway listener on page ${pageKey}`);

        page.on('websocket', (ws) => {
            const url = ws.url();
            logger.info(`WebSocket URL: ${url}`);

            if (url.includes('gateway.discord.gg')) {
                logger.info('✅ Connected to Discord Gateway WS');

                // Buat SATU inflator untuk SEMUA frames
                const inflator = zlib.createInflate({
                    chunkSize: 128 * 1024,
                    flush: zlib.Z_SYNC_FLUSH
                });

                let buffer = Buffer.alloc(0);

                // Collect decompressed chunks
                inflator.on('data', (chunk) => {
                    buffer = Buffer.concat([buffer, chunk]);
                });

                inflator.on('error', (err) => {
                    logger.error(`Inflator error: ${err.message}`);
                });

                const suffix = Buffer.from([0x00, 0x00, 0xff, 0xff]);
                let frameCount = 0;

                ws.on('framereceived', (frame) => {
                    frameCount++;

                    try {
                        // Convert to Buffer
                        const data = Buffer.isBuffer(frame.payload)
                            ? frame.payload
                            : Buffer.from(frame.payload);

                        logger.debug(`Frame #${frameCount}: ${data.length} bytes`);

                        // Feed data ke inflator
                        inflator.write(data);

                        // Cek apakah ini akhir dari message (ada suffix)
                        const hasCompleteSuffix = data.length >= 4 &&
                            data.slice(-4).equals(suffix);

                        if (hasCompleteSuffix) {
                            // Flush untuk mendapatkan hasil decompression
                            inflator.flush(zlib.Z_SYNC_FLUSH, () => {
                                if (buffer.length === 0) {
                                    logger.warn('No data after flush');
                                    return;
                                }

                                try {
                                    const text = buffer.toString('utf8');
                                    buffer = Buffer.alloc(0); // Reset untuk message berikutnya

                                    logger.info(`✅ Decompressed ${text.length} chars`);

                                    const parsed = JSON.parse(text);

                                    logger.info(`📦 op: ${parsed.op}, type: ${parsed.t || 'N/A'}`);

                                    // Handle events
                                    if (parsed.op === 10) {
                                        logger.info('🎉 HELLO - Heartbeat interval:', parsed.d?.heartbeat_interval);
                                    }

                                    if (parsed.op === 0 && parsed.t === 'READY') {
                                        logger.info('🎉 READY - User:', parsed.d?.user?.username);
                                    }

                                    if (parsed.op === 11) {
                                        logger.debug('💓 Heartbeat ACK');
                                    }

                                    if (parsed.op === 0) {
                                        const { t, d } = parsed;

                                        if (['MESSAGE_CREATE', 'MESSAGE_UPDATE', 'MESSAGE_DELETE'].includes(t)) {
                                            logger.info(`📨 ${t}`);

                                            if (t === 'MESSAGE_CREATE' && d.author) {
                                                logger.info(`   ${d.author.username}: ${d.content?.substring(0, 100) || '[no text]'}`);
                                            }

                                            callback({ event: t, data: d });
                                        } else if (t) {
                                            logger.debug(`Other event: ${t}`);
                                        }
                                    }

                                } catch (parseError) {
                                    logger.error(`Parse error: ${parseError.message}`);
                                    logger.debug(`Text preview: ${buffer.toString('utf8').substring(0, 200)}`);
                                }
                            });
                        } else {
                            logger.debug(`   Waiting for more data (no suffix yet)...`);
                        }

                    } catch (error) {
                        logger.error(`Frame error: ${error.message}`);
                    }
                });

                ws.on('close', () => {
                    logger.warn('⚠️ WebSocket closed');
                    inflator.end();
                    logger.info(`Total frames processed: ${frameCount}`);
                });
            }
        });

        this.activeListeners.set(pageKey + '_gateway', true);
    }

    // Helper function untuk process event
    processEvent(data, callback) {
        if (data.op === 10) {
            logger.info('🎉 EVENT: Hello');
        }

        if (data.op === 0 && data.t === 'READY') {
            logger.info('🎉 EVENT: Ready');
        }

        if (data.op === 0) {
            const { t, d } = data;
            if (['MESSAGE_CREATE', 'MESSAGE_UPDATE', 'MESSAGE_DELETE'].includes(t)) {
                logger.info(`📨 EVENT: ${t}`);
                callback({ event: t, data: d });
            }
        }
    }


    async stopListening(pageKey = 'default') {
        const page = this.pages.get(pageKey);
        if (!page || !this.activeListeners.has(pageKey)) return;

        await page.evaluate(() => {
            if (window.discordMessageObserver) { // eslint-disable-line no-undef
                window.discordMessageObserver.disconnect(); // eslint-disable-line no-undef
                delete window.discordMessageObserver; // eslint-disable-line no-undef
            }
        });

        this.activeListeners.delete(pageKey);
        logger.info(`Stopped listening on page: ${pageKey}`);
    }

    async sendMessage(channelUrl, options = {}) {
        const {
            text = '',
            files = [],
            pageKey = 'default',
        } = options;

        const page = await this.getPage(pageKey);

        if (page.url() !== channelUrl) {
            await page.goto(channelUrl, { waitUntil: 'networkidle' });
            await this.waitForMessagesLoaded(page);
        }

        const textboxSelector = '[role="textbox"][data-slate-editor="true"]';
        await page.waitForSelector(textboxSelector, { timeout: 10000 });

        // Upload files if provided
        if (files.length > 0) {
            await this.uploadFiles(page, files);
        }

        // Type and send text message
        if (text) {
            await page.click(textboxSelector);
            await page.fill(textboxSelector, text);
        }

        // Send message with Enter key (only if there's text or files)
        if (text || files.length > 0) {
            await page.keyboard.press('Enter');
            await page.waitForTimeout(500);
        }

        logger.info(`Message sent to: ${channelUrl}`);
        return { success: true, text, filesCount: files.length };
    }

    async uploadFiles(page, filePaths) {
        const uploadButtonSelector = '[class*="attachButton"], [class*="uploadInput"]';

        // Find the file input element
        const fileInput = await page.$('input[type="file"]');

        if (fileInput) {
            await fileInput.setInputFiles(filePaths);
        } else {
            // Click attach button to trigger file dialog
            await page.click(uploadButtonSelector);
            const input = await page.waitForSelector('input[type="file"]', { timeout: 5000 });
            await input.setInputFiles(filePaths);
        }

        // Wait for upload preview to appear
        await page.waitForTimeout(1000);
        logger.info(`[${this.userDataDir}] Uploaded ${filePaths.length} file(s)`);
    }

    async sendImage(channelUrl, imagePath, caption = '', pageKey = 'default') {
        return this.sendMessage(channelUrl, {
            text: caption,
            files: [imagePath],
            pageKey,
        });
    }

    async sendVideo(channelUrl, videoPath, caption = '', pageKey = 'default') {
        return this.sendMessage(channelUrl, {
            text: caption,
            files: [videoPath],
            pageKey,
        });
    }

    async sendFiles(channelUrl, filePaths, caption = '', pageKey = 'default') {
        return this.sendMessage(channelUrl, {
            text: caption,
            files: Array.isArray(filePaths) ? filePaths : [filePaths],
            pageKey,
        });
    }

    async replyToMessage(channelUrl, messageId, text, pageKey = 'default') {
        const page = await this.getPage(pageKey);

        if (page.url() !== channelUrl) {
            await page.goto(channelUrl, { waitUntil: 'networkidle' });
            await this.waitForMessagesLoaded(page);
        }

        // Find and right-click the message to reply
        const messageSelector = `li[id="chat-messages-${messageId}"]`;
        await page.waitForSelector(messageSelector, { timeout: 10000 });

        // Hover over message to show action buttons
        await page.hover(messageSelector);
        await page.waitForTimeout(300);

        // Click reply button
        const replyButtonSelector = '[class*="replyButton"], [aria-label="Reply"]';
        await page.click(replyButtonSelector);
        await page.waitForTimeout(300);

        // Type and send reply
        const textboxSelector = '[role="textbox"][data-slate-editor="true"]';
        await page.fill(textboxSelector, text);
        await page.keyboard.press('Enter');

        logger.info(`Replied to message ${messageId}`);
        return { success: true, messageId, text };
    }

    async addReaction(channelUrl, messageId, emoji, pageKey = 'default') {
        const page = await this.getPage(pageKey);

        if (page.url() !== channelUrl) {
            await page.goto(channelUrl, { waitUntil: 'networkidle' });
            await this.waitForMessagesLoaded(page);
        }

        const messageSelector = `li[id="chat-messages-${messageId}"]`;
        await page.waitForSelector(messageSelector, { timeout: 10000 });

        // Hover over message
        await page.hover(messageSelector);
        await page.waitForTimeout(300);

        // Click add reaction button
        const addReactionSelector = '[class*="addReactionButton"], [aria-label*="Add Reaction"]';
        await page.click(addReactionSelector);
        await page.waitForTimeout(500);

        // Search and click emoji
        const emojiSearchSelector = '[class*="emojiPicker"] input, [placeholder*="emoji"]';
        await page.waitForSelector(emojiSearchSelector, { timeout: 5000 });
        await page.fill(emojiSearchSelector, emoji);
        await page.waitForTimeout(500);

        // Click first matching emoji
        const emojiResultSelector = '[class*="emojiItem"], [class*="result"] [class*="emoji"]';
        await page.click(emojiResultSelector);

        logger.info(`Added reaction ${emoji} to message ${messageId}`);
        return { success: true, messageId, emoji };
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
