import express from 'express';
import publicApi from '../routes/api-public.js';
import errorMiddleware from '../middlewares/error-middleware.js';
import apiV1 from '../routes/api-v1.js';
import { setupWebSocket } from './ws.js';

const web = express();

web.use(express.json());
web.use(publicApi);
web.use(apiV1);

web.use(errorMiddleware);

// Initialize WebSocket server (runs on port 3001)
setupWebSocket();

export default web;
