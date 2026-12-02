import pino from 'pino';
import dotenv from 'dotenv';
dotenv.config();

const logger = pino({
    level: process.env.NODE_ENV === 'production' ? 'warn' : 'debug',
    transport:
        process.env.NODE_ENV !== 'production'
            ? {
                  target: 'pino-pretty',
                  options: {
                      colorize: true,
                      translateTime: 'SYS:standard',
                      ignore: 'pid,hostname',
                  },
              }
            : undefined,
});

export default logger;
