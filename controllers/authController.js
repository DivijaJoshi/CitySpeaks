import AppError from '../utils/AppError.js';
import bcrypt from 'bcrypt';
import User from '../models/User.js';
import jwt from 'jsonwebtoken';
import Blacklist from '../models/BlackList.js';
import Domain from '../models/Domain.js';
import logger from '../utils/logger.js';

const ACCESS_TOKEN_EXPIRY = process.env.ACCESS_TOKEN_EXPIRY || '1d';
const REFRESH_TOKEN_EXPIRY = process.env.REFRESH_TOKEN_EXPIRY || '7d';

const generateAccessToken = (user) => {
    return jwt.sign(
        { id: user.id, role: user.role, domain: user.domain },
        process.env.ACCESS_SECRET_KEY,
        { expiresIn: ACCESS_TOKEN_EXPIRY },
    );
};
const generateRefreshToken = (user) => {
    return jwt.sign(
        { id: user.id, role: user.role, domain: user.domain },
        process.env.REFRESH_SECRET_KEY,
        { expiresIn: REFRESH_TOKEN_EXPIRY },
    );
};

//signup
export const signup = async (req, res) => {
    const { name, email, password, role, domain, adminkey } = req.body;

    // Check if user already exists
    const existingUser = await User.findOne({ email });
    if (existingUser) {
        throw new AppError('User already exists, Please login', 400);
    }

    //verify admin key if role is admin
    if (role === 'superadmin' && adminkey !== process.env.SUPER_ADMIN_KEY) {
        throw new AppError('Invalid Superadmin Key', 400);
    }

    //verify admin key if role is admin
    if (role === 'admin' && adminkey !== process.env.ADMIN_KEY) {
        throw new AppError('Invalid Admin Key', 400);
    }

    //if role is admin then domain is required
    if (role === 'admin' && !domain) {
        throw new AppError('Domain is required for admin users', 400);
    }
    if (role === 'admin' && domain) {
        //check if domain exists
        const domainExists = await Domain.findOne({ name: domain });
        if (!domainExists) {
            throw new AppError('Invalid domain', 400);
        }
    }
    if (role === 'user' && domain) {
        throw new AppError('Users cannot have a domain', 400);
    }

    //create new user
    await User.create({
        name,
        email,
        password,
        role,
        domain,
    });

    res.status(201).json({
        success: true,
        message: 'User created successfully',
    });
};

//login
export const login = async (req, res) => {
    const { email, password } = req.body;

    //check if user exists
    const userExists = await User.findOne({ email }).select('+password');
    if (!userExists) {
        throw new AppError('Invalid credentials', 401);
    }

    //verify password
    const passwordMatched = await bcrypt.compare(password, userExists.password);
    if (!passwordMatched) {
        throw new AppError('Invalid credentials', 401);
    }

    const accessToken = generateAccessToken(userExists);
    const refreshToken = generateRefreshToken(userExists);

    res.cookie('refreshToken', refreshToken, { httpOnly: true, sameSite: 'strict' }).send({
        success: true,
        message: 'Login successful',
        data: { accessToken },
    });
};
export const logout = async (req, res) => {
    const refreshToken = req.cookies['refreshToken'];
    const accessToken = req.headers['authorization']?.split(' ')[1];

    if (!accessToken && !refreshToken) {
        throw new AppError('No token provided.', 400);
    }

    //array to store tokens
    const blacklistTokens = [];
    if (refreshToken) {
        const checkIfBlacklisted = await Blacklist.exists({ token: refreshToken }); // Check if that token is blacklisted
        if (!checkIfBlacklisted) {
            const { exp } = jwt.verify(refreshToken, process.env.REFRESH_SECRET_KEY);
            if (!exp) throw new AppError('Invalid refresh token', 400);
            blacklistTokens.push({ token: refreshToken, expiresAt: new Date(exp * 1000) });
        }
    }

    if (accessToken) {
        const checkIfBlacklisted = await Blacklist.exists({ token: accessToken });
        if (!checkIfBlacklisted) {
            const { exp } = jwt.verify(accessToken, process.env.ACCESS_SECRET_KEY);
            if (!exp) throw new AppError('Invalid access token', 400);
            blacklistTokens.push({ token: accessToken, expiresAt: new Date(exp * 1000) });
        }
    }
    if (blacklistTokens.length > 0) {
        await Blacklist.insertMany(blacklistTokens);
    }

    // Also clear request cookie on client
    res.clearCookie('refreshToken', { httpOnly: true, sameSite: 'strict' }).status(200).json({
        success: true,
        message: 'You are logged out!',
    });
};

//refresh token
export const refresh = async (req, res) => {
    //get refresh token from cookies
    const refreshToken = req.cookies['refreshToken'];

    //if no refresh token found , send please login
    if (!refreshToken) {
        throw new AppError('Access Denied. No refresh token provided. Please login.', 401);
    }

    const isBlacklisted = await Blacklist.exists({ token: refreshToken });
    if (isBlacklisted) {
        throw new AppError('Token is blacklisted. Please login again.', 401);
    }

    //verify refresh token and generate new access token
    const decoded = jwt.verify(refreshToken, process.env.REFRESH_SECRET_KEY);
    const newAccessToken = generateAccessToken(decoded);
    const newRefreshToken = generateRefreshToken(decoded);

    await Blacklist.create({
        token: refreshToken,
        expiresAt: new Date(decoded.exp * 1000),
    });

    logger.info({ userId: decoded.id }, 'Token refreshed');
    res.cookie('refreshToken', newRefreshToken, { httpOnly: true, sameSite: 'strict' }).json({
        success: true,
        message: 'Token refreshed successfully',
        data: { newAccessToken },
    });
};
