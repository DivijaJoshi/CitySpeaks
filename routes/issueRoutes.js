import express from 'express';
import { auth } from '../middlewares/auth.js';
import {
    getAllIssues,
    getAILeaderboard,
    getMostVotedIssues,
    getAvgResolutionTime,
    getCountByResolution,
    getTrendingTags,
} from '../controllers/issueController.js';
const router = express.Router();

router.get('/getAllIssues', auth, getAllIssues); //get all issues, or get issues by domain/ tag
router.get('/getTrendingTags', auth, getTrendingTags); //get trending tags
router.get('/getAILeaderboard', auth, getAILeaderboard); //get leaderboard data
router.get('/getMostVotedIssues', auth, getMostVotedIssues); //get most voted issues unresolved issues
router.get('/avgResolutionTime', auth, getAvgResolutionTime); //get average resolution time
router.get('/getCountByResolution', auth, getCountByResolution); //get count of issues Resolved/Unresolved

//implement route for trending tags
export default router;
