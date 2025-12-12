import express from 'express';
import authController from '../controllers/auth-controller.js';
import authenticatedMiddleware from '../middlewares/authenticated-middleware.js';

const apiV1 = express.Router();

// apiV1.use(authenticatedMiddleware);
apiV1.get('/v1/me', authController.currentUser);
apiV1.post('/v1/sessions', authController.createSession);
apiV1.get('/v1/discord-login-window', authController.getDiscordUrlLogin);
apiV1.get('/discord-login-window', authController.discordLoginWindow);

export default apiV1;
