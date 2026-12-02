import dotenv from 'dotenv';
dotenv.config();
import express from 'express';
import connectDB from './config/db.js';
import cookieParser from 'cookie-parser';
import authRouter from './routes/authRoutes.js';
import adminRouter from './routes/adminRoutes.js';
import userRouter from './routes/userRoutes.js';
import issueRouter from './routes/issueRoutes.js';
import errorHandler from './middlewares/errorHandler.js';
import AppError from './utils/AppError.js';
import { redisSetup, cacheDomains, getRedisClient } from './config/redis.js';
import { bullMQSetup, getServerAdapter } from './config/bullmq.js';
import http from 'http';
import { socketSetup, getIo } from './config/socket.js';
import { leaderboardWorker, trendingTagsWorker, reopenedIssuesWorker } from './workers/worker.js';
import { workerManager } from './workers/workerManager.js';
import logger from './utils/logger.js';
import mongoose from 'mongoose';
import cors from 'cors';

const app = express();
app.use(
    cors({
        origin: process.env.ALLOWED_ORIGIN,
        credentials: true,
    }),
);
const server = http.createServer(app);

app.use(express.json());
app.use(cookieParser());

const connectServer = async () => {
    await connectDB();
    await redisSetup();
    //cache domains in redis on server startup
    await cacheDomains(getRedisClient());
    await bullMQSetup();

    socketSetup(server);
    workerManager();

    leaderboardWorker();
    trendingTagsWorker();
    reopenedIssuesWorker();

    const io = getIo();

    // Socket.IO connection handler
    io.on('connection', (socket) => {
        logger.info('User connected');

        // Get result to user after user joins room
        socket.on('joinRoom', async (roomId) => {
            socket.join(roomId);
            logger.info({ roomId }, 'User joined room');

            try {
                const client = getRedisClient();
                //fetch cached results from redis to send to user
                const roomExists = await client.exists(`issueAnalysisResult:${roomId}`);
                if (!roomExists) {
                    socket.emit('analysisStatus', {
                        success: false,
                        message: 'Invalid roomId',
                    });
                    return;
                }
                const cachedAnalysis = await client.get(`issueAnalysisResult:${roomId}`);

                //user might wait infinitely if cache expired so check if analysis done or not
                if (!cachedAnalysis) {
                    const isAnalysed = await client.get(`analysisDone:${roomId}`);

                    if (isAnalysed === 'failed') {
                        socket.emit('issueAnalysisFailed', {
                            success: false,
                            message: 'Issue analysis failed, Please retry.',
                        });
                        return;
                    }
                    //if analysis done and cache expired, inform user to fetch result by get api
                    if (isAnalysed) {
                        socket.emit('analysisStatus', {
                            success: false,
                            message: 'Analysis result expired, Fetch result by GET API',
                        });
                        return;
                    }
                    // if cache not expired tell user analysis in progress
                    socket.emit('analysisStatus', {
                        success: true,
                        message: 'Analysis in progress...',
                    });
                    return;
                }

                let parsedCache;
                try {
                    parsedCache = JSON.parse(cachedAnalysis);
                } catch (error) {
                    logger.error({ err: error }, 'Error parsing cached analysis');

                    socket.emit('issueAnalysisFailed', {
                        success: false,
                        message: `Failed to parse results `,
                    });
                    return;
                }

                // send result to user if cache exists
                socket.emit('issueAnalysisResult', parsedCache);
            } catch (error) {
                logger.error({ err: error }, 'Redis error on joinRoom');
                socket.emit('issueAnalysisFailed', {
                    success: false,
                    message: `Failed to fetch results, Fetch status by GET API `,
                });
            }
        });

        // Handle disconnection
        socket.on('disconnect', () => {
            logger.info('User disconnected');
        });
    });

    const serverAdapter = getServerAdapter();
    app.use('/api/auth', authRouter);
    app.use('/api/admin', adminRouter);
    app.use('/api/user', userRouter);
    app.use('/api/issue', issueRouter);

    app.use('/admin/queues', serverAdapter.getRouter());

    app.use((req, res, next) => {
        next(new AppError('Invalid Route', 404));
    });

    app.use(errorHandler);

    server.listen(process.env.PORT || 3000, () => {
        logger.info(`Server is running on port ${process.env.PORT}`);
    });
};
const shutdown = async () => {
    logger.info('Shutting down server...');
    await mongoose.disconnect();
    getRedisClient().quit();
    server.close(() => {
        logger.info('Server closed');
        process.exit(0);
    });
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

try {
    await connectServer();
} catch (error) {
    logger.error({ err: error }, 'Failed to start server');
}
