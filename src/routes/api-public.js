import express from 'express';
import authController from '../controllers/auth-controller.js';

const publicApi = express.Router();

publicApi.post('/api/v1/register', authController.register);
publicApi.post('/api/v1/login', authController.login);

publicApi.post('/v1/login-discord', authController.loginDiscord);
publicApi.post('/v1/scrape-messages', authController.scrapeMessages);
publicApi.post('/v1/send-message', authController.sendMessage);

export default publicApi;
