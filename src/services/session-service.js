import prismaClient from '../application/database.js';
import DiscordBrowser from './discord-browser.js';

const createSession = async (name, userId) => {
    const discordBrowser = new DiscordBrowser({
        name,
        userId,
        userDataDir: `./sessions/discord/${userId}-${name}`,
    });

    await discordBrowser.login(`${userId}-${name}`);
};

const storeSession = async (name, userId, sessionData) => {
    const newSession = await prismaClient.session.create({
        data: {
            userId,
            name,
            sessionJson: JSON.stringify(sessionData),
            expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000), // 7 days from now
        },
    });

    return newSession;
};

const checkSessionExists = async (userId, name) => {
    const existingSession = await prismaClient.session.findFirst({
        where: {
            userId,
            name,
        },
        select: {
            id: true,
            name: true,
            sessionJson: true,
        },
    });

    return existingSession;
};

export default {
    createSession,
    storeSession,
    checkSessionExists,
};
