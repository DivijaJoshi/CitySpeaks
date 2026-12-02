import mongoose from 'mongoose';
import logger from '../utils/logger.js';
const connectDB = async () => {
    try {
        await mongoose.connect(process.env.MONGODB_URI);
        logger.info('MongoDB connection successful');
    } catch (error) {
        logger.error({ err: error }, 'Connection error');
        throw error;
    }
};
export default connectDB;
