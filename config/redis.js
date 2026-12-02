import Redis from 'ioredis';
import AppError from '../utils/AppError.js';
import Domain from '../models/Domain.js';
import logger from '../utils/logger.js';

let client;
let bullMQClient;

const redisSetup = async () => {
    client = new Redis(process.env.REDIS_URL);
    client.on('connect', () => logger.info('Connected to Redis'));
    client.on('error', (err) => logger.error({ err }, 'Redis Client Error'));

    bullMQClient = new Redis(process.env.REDIS_URL, { maxRetriesPerRequest: null });
};

const cacheDomains = async (client) => {
    if (client) {
        const domains = await client.hgetall('domains');
        if (!domains || Object.keys(domains).length === 0) {
            const allDomains = await Domain.find({}).select('name _id');
            if (allDomains.length > 0) {
                await Promise.all(
                    allDomains.map((d) =>
                        client.hset('domains', d.name.toLowerCase(), d._id.toString()),
                    ),
                );
            }
        }
    }
};

function getRedisClient() {
    if (!client) {
        throw new AppError('Redis client not initialized.', 500);
    }
    return client;
}

function getBullMQClient() {
    if (!bullMQClient) {
        throw new AppError('BullMQ Redis client not initialized.', 500);
    }
    return bullMQClient;
}

export { redisSetup, getRedisClient, getBullMQClient, cacheDomains };
