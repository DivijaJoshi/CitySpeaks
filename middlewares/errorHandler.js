import logger from '../utils/logger.js';

const errorHandler = (error, req, res, next) => {
    logger.error({ err: error, method: req.method, path: req.path }, error.message);
    //  Mongoose ValidationError
    if (error.name === 'ValidationError') {
        return res.status(400).json({
            success: false,
            message: error.message,
        });
    }

    if (error.name === 'TokenExpiredError') {
        return res.status(401).json({
            success: false,
            message: 'Token expired. Please login again.',
        });
    }

    if (error.name === 'JsonWebTokenError') {
        return res.status(403).json({
            success: false,
            message: 'Invalid token.',
        });
    }

    if (typeof error.code === 'string') {
        return res.status(503).json({
            success: false,
            message: error.message,
        });
    }

    if (error.code === 11000) {
        return res.status(400).json({
            success: false,
            message: 'Duplicate key error' + JSON.stringify(error.keyValue),
        });
    }

    //Handle all errors
    return res.status(error.statusCode || 500).json({
        success: false,
        message: error.message || 'Internal server error',
    });
};

export default errorHandler;
