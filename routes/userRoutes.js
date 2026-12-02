import express from 'express';
const router = express.Router();
import { auth, isUser } from '../middlewares/auth.js';
import validate from '../middlewares/validation.js';
import { createIssue, voteIssue, rateIssue } from '../controllers/userController.js';
import { upload } from '../config/multer.js';

router.post(
    '/createIssue',
    auth,
    upload.array('image', 3),
    validate({
        allowedFields: ['title', 'description', 'imageUrl', 'domain', 'location'],
        requiredFields: ['title', 'description', 'location'],
    }),
    createIssue,
); //create new issue

router.post('/voteIssue/:id', auth, isUser, voteIssue); //vote or unvote an issue
router.post(
    '/rateIssue/:id',
    auth,
    isUser,
    validate({
        allowedFields: ['rating'],
        requiredFields: ['rating'],
    }),
    rateIssue,
); //rate an issue

export default router;
