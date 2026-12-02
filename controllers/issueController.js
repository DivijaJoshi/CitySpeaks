import Issues from '../models/Issue.js';
import mongoose from 'mongoose';
import Domain from '../models/Domain.js';
import AppError from '../utils/AppError.js';
import { getRedisClient } from '../config/redis.js';

export const getAllIssues = async (req, res) => {
    const limit = Math.min(parseInt(req.query.limit || 10), 100); // Limit the maximum number of issues to 100
    const { cursorDate, cursorId, domain, tag } = req.query;

    let query = { isAnalysed: true, 'analysisResult.status': { $nin: ['invalid', 'duplicate'] } };

    if (domain) {
        const domainObj = await Domain.findOne({ name: domain });
        if (!domainObj) {
            throw new AppError('Domain not found', 404);
        }
        query['analysisResult.domain'] = domainObj._id;
    }
    if (tag) {
        query['analysisResult.tags'] = tag;
    }

    //if cursorDate and cursorId are present, use them to filter the issues
    if (cursorDate && cursorId) {
        query = {
            ...query,
            //get older issues than cursorDate and cursor id ie:
            //get issues with date less than cursorDate or same as cursor date but id less than cursorId
            $or: [
                { createdAt: { $lt: new Date(cursorDate) } },
                {
                    createdAt: new Date(cursorDate),
                    _id: { $lt: new mongoose.Types.ObjectId(cursorId) },
                },
            ],
        };
    }

    //for first page, no cursorDate and cursorId, so query will be empty and all issues will be fetched
    const issues = await Issues.find(query)
        .populate('analysisResult.domain', 'name')
        .sort({
            createdAt: -1,
            _id: -1,
        })
        .limit(limit + 1); //fetch one extra issue to check if next page exists

    let nextCursor = null;
    let hasNextPage = false;
    //if length of issues more than limit, ie next page exists,
    //set nextCursor to lastIssue's createdAt and _id
    if (issues.length > limit) {
        hasNextPage = true;
        const lastIssue = issues[limit - 1];
        nextCursor = {
            cursorDate: lastIssue.createdAt.toISOString(),
            cursorId: lastIssue._id.toString(),
        };
        issues.pop(); // Remove the extra issue used for pagination
    }

    res.status(200).json({
        success: true,
        data: { issues, hasNextPage, nextCursor },
    });
};

export const getTrendingTags = async (req, res) => {
    const cachedTrendingTags = await getRedisClient().get('trendingTagsLeaderboard');
    if (!cachedTrendingTags) throw new AppError('Trending tags leaderboard not found', 404);

    return res.status(200).json({
        success: true,
        message: 'Trending tags fetched successfully',
        data: JSON.parse(cachedTrendingTags),
    });
};

export const getAILeaderboard = async (req, res) => {
    const cachedLeaderboard = await getRedisClient().get('leaderboard');
    if (!cachedLeaderboard) throw new AppError('Leaderboard not found', 404);
    res.status(200).json({
        success: true,
        message: 'Leaderboard fetched successfully',
        data: JSON.parse(cachedLeaderboard),
    });
};

export const getMostVotedIssues = async (req, res) => {
    const cachedMostVotedIssues = await getRedisClient().get('mostVotedIssues');

    if (cachedMostVotedIssues) {
        return res.status(200).json({
            success: true,
            message: 'Most voted issues fetched successfully',
            data: JSON.parse(cachedMostVotedIssues),
        });
    }
    const issues = await Issues.find({
        isAnalysed: true,
        'analysisResult.status': { $nin: ['invalid', 'duplicate'] },
        isResolved: false,
        createdAt: { $gte: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000) },
    }) // last 30 days
        .sort({ votes: -1 })
        .limit(10)
        .populate('analysisResult.domain', 'name');

    await getRedisClient().set('mostVotedIssues', JSON.stringify(issues));

    res.status(200).json({
        success: true,
        message: 'Most voted issues fetched successfully',
        data: issues,
    });
};

export const getAvgResolutionTime = async (req, res) => {
    const cachedAvgResolutionTime = await getRedisClient().get('avgResolutionTime');
    if (cachedAvgResolutionTime) {
        return res.status(200).json({
            success: true,
            message: 'Average resolution time fetched successfully',
            data: JSON.parse(cachedAvgResolutionTime),
        });
    }

    const avgResolutionTime = await Issues.aggregate([
        {
            $match: {
                isAnalysed: true,
                'analysisResult.status': { $nin: ['invalid', 'duplicate'] },
                resolutionHistory: { $elemMatch: { resolvedAt: { $exists: true } } },
            },
        },
        {
            $group: {
                _id: null,
                avgResolutionTime: {
                    $avg: {
                        $subtract: [
                            {
                                $arrayElemAt: ['$resolutionHistory.resolvedAt', 0],
                            },
                            '$createdAt',
                        ],
                    },
                },
            },
        },
    ]);

    if (avgResolutionTime.length === 0) {
        throw new AppError('No resolved issues found', 404);
    }

    await getRedisClient().set(
        'avgResolutionTime',
        JSON.stringify(avgResolutionTime[0]),
        'EX',
        300,
    );

    res.status(200).json({
        success: true,
        message: 'Average resolution time for issues fetched successfully (in hours)',
        data: Math.round(avgResolutionTime[0].avgResolutionTime / (1000 * 60 * 60)), // Convert milliseconds to hours
    });
};

export const getCountByResolution = async (req, res) => {
    const cachedCountByResolution = await getRedisClient().get('countByResolution');
    if (cachedCountByResolution) {
        return res.status(200).json({
            success: true,
            message: 'Count of issues by resolution fetched successfully',
            data: JSON.parse(cachedCountByResolution),
        });
    }
    const countByResolution = await Issues.aggregate([
        {
            $match: {
                isAnalysed: true,
                'analysisResult.status': { $nin: ['invalid', 'duplicate'] },
            },
        },
        {
            $group: {
                _id: null,
                Resolved: {
                    $sum: {
                        $cond: { if: { $eq: ['$status', 'resolved'] }, then: 1, else: 0 },
                    },
                },
                Unresolved: {
                    $sum: {
                        $cond: { if: { $eq: ['$status', 'open'] }, then: 1, else: 0 },
                    },
                },
                Reopened: {
                    $sum: {
                        $cond: { if: { $eq: ['$status', 'reopened'] }, then: 1, else: 0 },
                    },
                },
            },
        },
    ]);

    await getRedisClient().set('countByResolution', JSON.stringify(countByResolution), 'EX', 300);

    res.status(200).json({
        success: true,
        message: 'Count of issues by resolution fetched successfully',
        data: {
            Resolved: countByResolution[0]?.Resolved || 0,
            Unresolved: countByResolution[0]?.Unresolved || 0,
            Reopened: countByResolution[0]?.Reopened || 0,
        },
    });
};
