import logger from '../application/logging.js';
import authService from '../services/auth-service.js';
import DiscordBrowser from '../services/discord-browser.js';
import discordLoginService from '../services/discord-login-service.js';
import sessionService from '../services/session-service.js';

const register = async (req, res, next) => {
    try {
        const result = await authService.register(req.body);

        res.status(201).json({
            status: true,
            message: 'Registration successfully.',
            data: result,
        });
    } catch (error) {
        next(error);
    }
};

const login = async (req, res, next) => {
    try {
        const result = await authService.login(req.body);

        res.status(200).json({
            status: true,
            message: 'Login successfully.',
            data: result,
        });
    } catch (error) {
        next(error);
    }
};

const currentUser = async (req, res, next) => {
    try {
        const result = await authService.currentUser(req);

        res.status(200).json({
            status: true,
            message: 'User data retrieved successfully.',
            data: result,
        });
    } catch (error) {
        next(error);
    }
};

const loginDiscord = async (req, res, next) => {
    try {
        const result = await new DiscordBrowser({}).login();

        res.status(200).json({
            status: true,
            message: 'Discord login successfully.',
            data: result,
        });
    } catch (error) {
        next(error);
    }
};

const scrapeMessages = async (req, res, next) => {
    try {
        const { channelUrl, options } = req.body;
        const discordBrowser = new DiscordBrowser({});
        await discordBrowser.login();

        await discordBrowser.listenForGatewayEvents(
            (event) => console.log('Gateway event:', event)
        );


        const messages = await discordBrowser.scrapeMessages(channelUrl, options);
        logger.info(`Scraped ${messages.length} messages from ${channelUrl}`);

        // await discordBrowser.listenForGatewayEvents(
        //     (event) => console.log('Gateway event:', event),
        // );

        res.status(200).json({
            status: true,
            message: 'Messages scraped successfully.',
            data: messages,
        });
    } catch (error) {
        next(error);
    }
};

const sendMessage = async (req, res, next) => {
    try {
        const { channelUrl, options } = req.body;
        const discordBrowser = new DiscordBrowser({});
        await discordBrowser.login();
        const result = await discordBrowser.sendMessage(channelUrl, options);
        logger.info(`Sent message to ${channelUrl}`);

        res.status(200).json({
            status: true,
            message: 'Message sent successfully.',
            data: result,
        });
    } catch (error) {
        next(error);
    }
};

const createSession = async (req, res, next) => {
    try {
        const { name } = req.body;

        res.status(200).json({
            status: true,
            message: 'Session created successfully.',
            data: await sessionService.createSession(name, req.user.id),
        });
    } catch (error) {
        next(error);
    }
};

const getDiscordUrlLogin = async (req, res, next) => {
    try {
        res.status(200).json({
            status: true,
            message: 'Discord login successfully.',
            data: await discordLoginService.login(),
        });
    } catch (error) {
        next(error);
    }
};

const discordLoginWindow = async (req, res, next) => {
    try {
        res.send(await discordLoginService.loginWindow(req.query.ws));
    } catch (error) {
        next(error);
    }
};

export default {
    register,
    login,
    currentUser,
    loginDiscord,
    scrapeMessages,
    sendMessage,
    createSession,
    getDiscordUrlLogin,
    discordLoginWindow,
};
