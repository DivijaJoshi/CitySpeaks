import { Worker } from 'bullmq';
import { getBullMQClient } from '../config/redis.js';
import { geminiCall } from '../config/gemini.js';
import QUEUES from '../constants/queueNames.js';
import { getIo } from '../config/socket.js';
import { getRedisClient } from '../config/redis.js';
import { pipeline } from '@xenova/transformers';
//import similarity from 'compute-cosine-similarity';
import Issues from '../models/Issue.js';
import AppError from '../utils/AppError.js';
import logger from '../utils/logger.js';
import { v2 as cloudinary } from 'cloudinary';

// // function to find similarity between issue and nearby issues to assign a similarity score
// const cosineSimilarity = async (arr1, arr2) => {
//     const similarityScore = similarity(arr1, arr2);
//     return similarityScore || 0;
// };

// const issues = await Issue.find({
//     'analysisResult.status': 'valid',
//     isResolved: false
// }).populate('analysisResult.domain', 'name')
//     .lean()

// const leaderboard = issues.map(issue => {
//     const timeSincePosted = (Date.now() - issue.createdAt) / (1000 * 60 * 60 * 24);
//     const normalizedTimeScore = Math.exp(-(1 / 30) * timeSincePosted);
//     const votesScore = maxVotes === 0 ? 0 : Math.log1p(issue.votes) / Math.log1p(maxVotes)
//     const reopenedScore = maxReopened === 0 ? 0 : Math.log1p(issue.reopenedCount) / Math.log1p(maxReopened)
//     const severityScore = (issue.analysisResult.severity - 1) / 4;

//     const priorityScore = votesScore * 0.3 + reopenedScore * 0.2 + severityScore * 0.4 + normalizedTimeScore * 0.1;

//     return {
//         ...issue,
//         priorityScore
//     }
// }).sort((a, b) => b.priorityScore - a.priorityScore)
//     .slice(0, 10)

let extractor;
//function to initialise extractor if not defined
const getExtractor = async () => {
    try {
        if (!extractor) {
            logger.info('Initializing feature extractor');
            extractor = await pipeline('feature-extraction', 'Xenova/all-MiniLM-L6-v2');
            logger.info('Feature extractor initialized');
        }
        return extractor;
    } catch (error) {
        logger.error({ err: error }, 'Failed to initialize feature extractor');
        throw new AppError('Failed to initialize feature extractor', 500);
    }
};

// function to get vector embedding for a sentence (used to get similarity score between issues)
async function getSentenceEmbedding(sentence) {
    try {
        const extractor = await getExtractor();
        const embedding = await extractor(sentence, { pooling: 'mean', normalize: true });
        logger.debug({ sentence }, 'Embedding generated');
        return Array.from(embedding.data);
    } catch (error) {
        logger.error({ err: error }, 'Failed to get sentence embedding');
        throw new AppError('Failed to get sentence embedding for the issue', 500);
    }
}

export const issueAnalyseWorker = () => {
    const worker = new Worker(
        QUEUES.ISSUE_ANALYSE_QUEUE,
        async (job) => {
            const { issue, domains, locationData, roomId } = job.data;
            const title = job.data.issue.title;
            const description = job.data.issue.description;

            logger.info({ issueId: issue._id }, 'Processing issue');

            //get vector embedding for new issue
            const embedding = await getSentenceEmbedding(title + ' ' + description);

            //check location proximity for nearby issues within 500 m radious
            const nearbyIssues = (
                await Issues.find({
                    _id: { $ne: issue._id },
                    location: {
                        $near: {
                            $geometry: {
                                type: 'Point',
                                coordinates: [locationData.lon, locationData.lat],
                            },
                            $maxDistance: 500,
                        },
                    },
                }).select('_id')
            ).map((i) => i._id);

            //compare embedding with nearby issues embedding to check similarity
            let similarIssuesData = [];

            if (nearbyIssues.length > 0) {
                similarIssuesData = await Issues.aggregate([
                    {
                        $vectorSearch: {
                            index: 'vector_index',
                            path: 'embedding',
                            queryVector: embedding,
                            numCandidates: 100,
                            limit: 5,
                            filter: {
                                _id: { $in: nearbyIssues },
                            },
                        },
                    },
                    {
                        $addFields: {
                            similarityScore: { $meta: 'vectorSearchScore' },
                        },
                    },
                    {
                        $match: {
                            similarityScore: { $gte: 0.7 },
                        },
                    },
                    {
                        $project: {
                            _id: 1,
                            title: 1,
                            description: 1,
                            status: 1,
                        },
                    },
                ]);
            }

            //older approach
            // if (nearbyIssues.length > 0) {
            //     CalculateSimilarities = await Promise.all(nearbyIssues.map(async issue => {
            //         const similarity = await cosineSimilarity(embedding, issue.embedding)
            //         return { issue, similarity }
            //     }))
            // }

            // // if similarity > 0.7 consider as possible duplicate and sort in descending order of similarity
            // const similarIssues = CalculateSimilarities.filter(obj => obj.similarity > 0.7)
            //     .sort((a, b) => b.similarity - a.similarity)
            //     .slice(0, 5) //take top 5 scores

            // const similarIssuesData = similarIssues.map(obj => obj.issue).map(issue => ({
            //     _id: issue._id,
            //     title: issue.title,
            //     description: issue.description,
            //     status: issue.status
            // }))

            await Issues.findByIdAndUpdate(issue._id, { embedding });

            logger.info({ issueId: issue._id }, 'Calling Gemini for analysis');
            const response = await geminiCall(issue, similarIssuesData, domains);
            logger.debug({ issueId: issue._id, response }, 'Gemini response received');

            const analysisResult = {
                status: response.isValid
                    ? response.isDuplicate
                        ? 'duplicate'
                        : 'valid'
                    : 'invalid',
                reason: response.isValid
                    ? response.isDuplicate
                        ? response.duplicateMessage
                        : 'Issue is valid'
                    : response.invalidReason,
                domain: response.domainId || null,
                severity: response.severity || null,
                tags: response.tags || [],
                summary: response.summary || null,
                duplicateIssueId: response.duplicateIssueId || null,
            };
            const updateData = {
                analysisResult,
                isAnalysed: true,
                expiresAt: analysisResult.status !== 'valid' ? new Date() : null,
            };

            if (analysisResult.status !== 'valid') {
                const issue = await Issues.findById(issue._id).select('cloudinaryPublicId');
                if (issue?.cloudinaryPublicId) {
                    try {
                        await cloudinary.uploader.destroy(issue.cloudinaryPublicId);
                    } catch (error) {
                        logger.error({ err: error }, 'Failed to delete image from Cloudinary');
                    }
                }
            }
            await Issues.findByIdAndUpdate(issue._id, updateData);

            return analysisResult;
        },
        {
            connection: getBullMQClient(),
            concurrency: 2,
        },
    );

    worker.on('completed', async (job) => {
        const io = getIo();
        const result = job.returnvalue;
        const client = getRedisClient();

        const output = {
            success: true,
            message: 'Issue analysis completed',
            data: result,
        };

        await Promise.all([
            client.set(`issueAnalysisResult:${job.data.roomId}`, JSON.stringify(output), 'EX', 900),
            client.set(`analysisDone:${job.data.roomId}`, 'true', 'EX', 86400),
        ]);

        io.to(job.data.roomId).emit('issueAnalysisResult', output);
        logger.info({ jobId: job.id }, 'Issue analysis completed');
    });

    worker.on('failed', (job, err) => {
        const io = getIo();
        const client = getRedisClient();

        client.set(`analysisDone:${job.data.roomId}`, 'failed', 'EX', 86400); //24 hrs
        io.to(job.data.roomId).emit('issueAnalysisFailed', {
            success: false,
            message: `Issue analysis failed. ${err.message}`,
        });
        logger.error({ jobId: job.id, err: err.message }, 'Issue analysis failed');
    });

    return worker;
};

const getLeaderboardStats = async () => {
    const stats = await Issues.aggregate([
        {
            $match: {
                isAnalysed: true,
                'analysisResult.status': 'valid',
                isResolved: false,
            },
        },
        {
            $group: {
                _id: null,
                maxVotes: { $max: '$votes' },
                maxReopened: { $max: '$reopenedCount' },
            },
        },
    ]);
    return stats[0] || { maxVotes: 0, maxReopened: 0 };
};

const getTrendingTagStats = async () => {
    const last7DaysTime = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);

    const stats = await Issues.aggregate([
        {
            $match: {
                'analysisResult.status': { $nin: ['invalid', 'duplicate'] },
            },
        },
        {
            $unwind: '$analysisResult.tags',
        },
        {
            $group: {
                _id: '$analysisResult.tags',
                totalVotesCurrentWeek: {
                    $sum: {
                        $cond: [{ $gte: ['$createdAt', last7DaysTime] }, '$votes', 0],
                    },
                },
            },
        },
        {
            $group: {
                _id: null,
                maxVotesCurrentWeek: { $max: '$totalVotesCurrentWeek' },
            },
        },
    ]);
    return stats[0] || { maxVotesCurrentWeek: 0 };
};

export const leaderboardWorker = () => {
    const worker = new Worker(
        QUEUES.LEADERBOARD_QUEUE,
        async () => {
            const redisClient = getRedisClient();
            const { maxVotes, maxReopened } = await getLeaderboardStats();

            const leaderboard = await Issues.aggregate([
                {
                    $match: {
                        isAnalysed: true,
                        'analysisResult.status': 'valid',
                        isResolved: false,
                    },
                },
                {
                    $addFields: {
                        timeSincePosted: {
                            $divide: [
                                { $subtract: ['$$NOW', '$createdAt'] },
                                { $multiply: [1000, 60, 60, 24] },
                            ],
                        },
                        votesScore: {
                            $cond: {
                                if: { $eq: [maxVotes, 0] },
                                then: 0,
                                else: {
                                    $divide: [
                                        {
                                            $ln: { $add: [1, '$votes'] },
                                        },
                                        {
                                            $ln: { $add: [1, maxVotes] },
                                        },
                                    ],
                                },
                            },
                        },
                        reopenedScore: {
                            $cond: {
                                if: { $eq: [maxReopened, 0] },
                                then: 0,
                                else: {
                                    $divide: [
                                        {
                                            $ln: { $add: [1, '$reopenedCount'] },
                                        },
                                        {
                                            $ln: { $add: [1, maxReopened] },
                                        },
                                    ],
                                },
                            },
                        },
                        severityScore: {
                            $divide: [{ $subtract: ['$analysisResult.severity', 1] }, 4],
                        },
                    },
                },
                {
                    $addFields: {
                        normalizedTimeScore: {
                            $exp: {
                                $multiply: [{ $divide: [-1, 30] }, '$timeSincePosted'],
                            },
                        },
                    },
                },
                {
                    $addFields: {
                        priorityScore: {
                            $add: [
                                { $multiply: ['$votesScore', 0.3] },
                                { $multiply: ['$reopenedScore', 0.2] },
                                { $multiply: ['$severityScore', 0.4] },
                                { $multiply: ['$normalizedTimeScore', 0.1] },
                            ],
                        },
                    },
                },
                { $sort: { priorityScore: -1 } },
                { $limit: 10 },
                {
                    $lookup: {
                        from: 'domains',
                        localField: 'analysisResult.domain',
                        foreignField: '_id',
                        as: 'domain',
                    },
                },
                {
                    $unwind: {
                        path: '$domain',
                        preserveNullAndEmptyArrays: true,
                    },
                },
            ]);

            await redisClient.set('leaderboard', JSON.stringify(leaderboard), 'EX', 600);
        },
        { connection: getBullMQClient(), concurrency: 1 },
    );

    worker.on('failed', (job, err) => {
        logger.error({ err: err.message }, 'Leaderboard update failed');
    });

    return worker;
};

export const trendingTagsWorker = () => {
    const worker = new Worker(
        QUEUES.TRENDING_TAGS_QUEUE,
        async () => {
            const redisClient = getRedisClient();
            const { maxVotesCurrentWeek } = await getTrendingTagStats();

            const last14DaysTime = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000);
            const last7DaysTime = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);

            const tags = await Issues.aggregate([
                {
                    $match: {
                        isAnalysed: true,
                        'analysisResult.status': { $nin: ['invalid', 'duplicate'] },
                    },
                },
                { $unwind: '$analysisResult.tags' },
                {
                    $group: {
                        _id: '$analysisResult.tags',
                        tagCount: { $sum: 1 },
                        totalVotes: { $sum: '$votes' },
                        avgSeverity: { $avg: '$analysisResult.severity' },
                        latestCreatedAt: { $max: '$createdAt' },
                        currentWeekVotes: {
                            $sum: {
                                $cond: [{ $gte: ['$createdAt', last7DaysTime] }, '$votes', 0],
                            },
                        },
                        tagCountSpikeLastWeek: {
                            $sum: {
                                $cond: [
                                    {
                                        $and: [
                                            { $gte: ['$createdAt', last14DaysTime] },
                                            { $lt: ['$createdAt', last7DaysTime] },
                                        ],
                                    },
                                    1,
                                    0,
                                ],
                            },
                        },
                        tagCountSpikeCurrentWeek: {
                            $sum: {
                                $cond: [{ $gte: ['$createdAt', last7DaysTime] }, 1, 0],
                            },
                        },
                    },
                },
                {
                    $addFields: {
                        tagCountSpike: {
                            $subtract: ['$tagCountSpikeCurrentWeek', '$tagCountSpikeLastWeek'],
                        },
                        timeSincePosted: {
                            $divide: [
                                { $subtract: ['$$NOW', '$latestCreatedAt'] },
                                { $multiply: [1000, 60, 60, 24] },
                            ],
                        },
                    },
                },
                {
                    $addFields: {
                        percentHike: {
                            $max: [
                                0,
                                {
                                    $cond: [
                                        { $eq: ['$tagCountSpikeLastWeek', 0] },
                                        1,
                                        { $divide: ['$tagCountSpike', '$tagCountSpikeLastWeek'] },
                                    ],
                                },
                            ],
                        },
                        normalisedVote: {
                            $cond: {
                                if: { $eq: [maxVotesCurrentWeek, 0] },
                                then: 0,
                                else: {
                                    $divide: [
                                        {
                                            $ln: { $add: [1, '$currentWeekVotes'] },
                                        },
                                        {
                                            $ln: { $add: [1, maxVotesCurrentWeek] },
                                        },
                                    ],
                                },
                            },
                        },
                        normalisedAvgSeverity: {
                            $divide: [{ $subtract: ['$avgSeverity', 1] }, 4],
                        },
                        normalizedTimeScore: {
                            $exp: {
                                $multiply: [{ $divide: [-1, 7] }, '$timeSincePosted'],
                            },
                        },
                    },
                },
                {
                    $addFields: {
                        tagGrowthScore: {
                            $multiply: [
                                '$percentHike',
                                {
                                    $ln: {
                                        $add: ['$tagCountSpikeCurrentWeek', 1],
                                    },
                                },
                            ],
                        },
                    },
                },

                {
                    $addFields: {
                        trendScore: {
                            $add: [
                                { $multiply: ['$tagGrowthScore', 0.5] },
                                { $multiply: ['$normalisedVote', 0.3] },
                                { $multiply: ['$normalisedAvgSeverity', 0.1] },
                                { $multiply: ['$normalizedTimeScore', 0.1] },
                            ],
                        },
                    },
                },
                { $sort: { trendScore: -1 } },
                { $limit: 10 },
            ]);

            await redisClient.set('trendingTagsLeaderboard', JSON.stringify(tags), 'EX', 2400);
        },
        { connection: getBullMQClient(), concurrency: 1 },
    );

    worker.on('failed', (job, err) => {
        logger.error({ err }, 'Leaderboard update failed');
    });
    return worker;
};

export const reopenedIssuesWorker = () => {
    const worker = new Worker(
        QUEUES.REOPENED_ISSUES_QUEUE,
        async () => {
            const issuesToReopen = await Issues.find(
                {
                    isResolved: true,
                    averageRating: { $lt: 2.5 },
                    $expr: {
                        $gte: ['$ratingsCount', { $max: [10, { $multiply: ['$votes', 0.1] }] }],
                    },
                },
                { averageRating: 1 },
            );

            const promiseState = await Promise.allSettled(
                issuesToReopen.map(async (issue) => {
                    await Issues.findByIdAndUpdate(
                        issue._id,
                        {
                            $inc: { currentRatingCycle: 1, reopenedCount: 1 },
                            $set: {
                                status: 'reopened',
                                isResolved: false,
                                averageRating: null, //reset values of previous reopened cycle
                                ratingsCount: 0,
                                totalRating: 0,
                                'resolutionHistory.$[elem].reopenedAt': new Date(),
                                'resolutionHistory.$[elem].avgRatingForReopenedIssue':
                                    issue.averageRating,
                            },
                        },
                        {
                            arrayFilters: [{ 'elem.reopenedAt': null }],
                        },
                    );
                    return issue._id;
                }),
            );
            promiseState.forEach((result, index) => {
                if (result.status === 'rejected') {
                    logger.error(
                        { issueId: issuesToReopen[index]._id, err: result.reason },
                        'Failed to reopen issue',
                    );
                }
            });

            await getRedisClient().del('countByResolution');
            logger.info('Reopened issues worker completed');
        },
        { connection: getBullMQClient(), concurrency: 1 },
    );

    worker.on('failed', (job, err) => {
        logger.error({ err }, 'Reopened issues check failed');
    });
    return worker;
};
