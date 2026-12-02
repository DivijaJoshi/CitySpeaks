import express from 'express';
const router = express.Router();
import validate from '../middlewares/validation.js';
import { authLimiter } from '../middlewares/authLimiter.js';
import { signup, login, refresh, logout } from '../controllers/authController.js';

//signup endpoint
router.post(
    '/signup',
    authLimiter,
    validate({
        allowedFields: ['name', 'email', 'password', 'role', 'domain', 'adminkey'],
        requiredFields: ['name', 'email', 'password'],
    }),
    signup,
);

//login endpoint
router.post(
    '/login',
    authLimiter,
    validate({
        allowedFields: ['email', 'password'],
        requiredFields: ['email', 'password'],
    }),
    login,
);

router.post('/refresh', refresh); //refresh endpoint
router.post('/logout', logout); //logout endpoint

export default router;
