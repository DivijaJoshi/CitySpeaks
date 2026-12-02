import express from 'express';
const router = express.Router();
import { auth, isAdmin, isSuperAdmin } from '../middlewares/auth.js';
import validate from '../middlewares/validation.js';
import {
    createDomain,
    getDomains,
    deleteDomain,
    resolveIssue,
} from '../controllers/adminController.js';

router.post(
    '/createDomain',
    auth,
    isSuperAdmin,
    validate({
        allowedFields: ['name', 'description'],
        requiredFields: ['name', 'description'],
    }),
    createDomain,
);

router.get('/getDomains', auth, getDomains);

router.post(
    '/resolve/issue/:id',
    auth,
    isAdmin,
    validate({
        allowedFields: ['resolutionComment'],
        requiredFields: ['resolutionComment'],
    }),
    resolveIssue,
); //resolve an issue;

router.delete('/deleteDomain/:id', auth, isSuperAdmin, deleteDomain);

export default router;
