import jwt from 'jsonwebtoken';
import AppError from '../utils/AppError.js';
import Blacklist from '../models/BlackList.js';
import Issue from '../models/Issue.js';
import logger from '../utils/logger.js';

const ACCESS_TOKEN_EXPIRY = process.env.ACCESS_TOKEN_EXPIRY || '1d';
const REFRESH_TOKEN_EXPIRY = process.env.REFRESH_TOKEN_EXPIRY || '7d';

export const auth = async (req, res, next) => {
    //extract auth header : Bearer: token
    const accessToken = req.headers.authorization?.split(' ')[1];
    //get refresh token from cookie
    const refreshToken = req.cookies['refreshToken'];

    //if both authHeader and refresh token not present, user not authenticated at all
    if (!accessToken && !refreshToken) {
        throw new AppError('Access denied. No token provided.', 401);
    }

    //if access token present, verify and check if blacklisted
    if (accessToken) {
        try {
            //verify access token if present
            const decoded = jwt.verify(accessToken, process.env.ACCESS_SECRET_KEY);

            // Check if that token is blacklisted
            const accessBlacklisted = await Blacklist.exists({ token: accessToken });
            if (accessBlacklisted) {
                logger.warn({ userId: decoded.id }, 'Blacklisted access token used');
                throw new AppError('Token is blacklisted. Please login again.', 401);
            }

            //store payload in req.user so can be later accessed
            req.user = decoded;

            //call next middleware
            return next();

            //if token not verfied or expired throws error and goes to catch block
        } catch (error) {
            if (error instanceof AppError) throw error;
            //if access token invalid, skip to check if refresh token exists,
            // avoid throwing error
        }
    }

    //if no refresh token
    if (!refreshToken) {
        throw new AppError('Access denied. No refresh token provided.', 401);
    }

    try {
        //verify refresh token
        const decoded = jwt.verify(refreshToken, process.env.REFRESH_SECRET_KEY);

        const refreshBlacklisted = await Blacklist.exists({ token: refreshToken });
        if (refreshBlacklisted) {
            logger.warn({ userId: decoded.id }, 'Blacklisted refresh token used');
            throw new AppError('Token is blacklisted. Please login again.', 401);
        }

        //generates new access and refresh token if refresh token verified
        const newAccessToken = jwt.sign(
            { id: decoded.id, role: decoded.role, domain: decoded.domain },
            process.env.ACCESS_SECRET_KEY,
            { expiresIn: ACCESS_TOKEN_EXPIRY },
        );
        const newRefreshToken = jwt.sign(
            { id: decoded.id, role: decoded.role, domain: decoded.domain },
            process.env.REFRESH_SECRET_KEY,
            { expiresIn: REFRESH_TOKEN_EXPIRY },
        );

        req.user = decoded;

        await Blacklist.create({
            token: refreshToken,
            expiresAt: new Date(decoded.exp * 1000),
        });
        res.cookie('refreshToken', newRefreshToken, { httpOnly: true, sameSite: 'strict' }) //reset cookie
            .header('Authorization', newAccessToken); //set new access token in auth header
        return next();
    } catch (error) {
        if (error instanceof AppError) throw error;
        //if no refresh token- ie expired, user needs to login again
        throw new AppError('Invalid token.', 401);
    }
};

//middleware to check if role is admin
export const isAdmin = (req, res, next) => {
    if (req.user.role === 'admin' || req.user.role === 'superadmin') {
        return next();
    }
    throw new AppError('Access Denied, role should be admin', 403);
};

//middleware to check if role is admin
export const isSuperAdmin = (req, res, next) => {
    if (req.user.role === 'superadmin') {
        return next();
    }
    throw new AppError('Access Denied, role should be superadmin', 403);
};

//middleware to check if role is user
export const isUser = (req, res, next) => {
    if (req.user.role === 'user') {
        return next();
    }
    throw new AppError('Access Denied, role should be user', 403);
};

//middleware to check if domain matches
export const matchDomain = async (req, res, next) => {
    if (req.user.role === 'superadmin') return next();

    const issue = await Issue.findById(req.params.id).select('domain');
    if (!issue) throw new AppError('Issue not found', 404);

    //comparing object Id string
    if (req.user.domain === issue.domain.toString()) {
        return next();
    }
    throw new AppError('Access Denied, Domain does not match', 403);
};
