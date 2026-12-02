import { createBullBoard } from '@bull-board/api';
import { BullMQAdapter } from '@bull-board/api/bullMQAdapter';
import { ExpressAdapter } from '@bull-board/express';
import { Queue } from 'bullmq';
import QUEUES from '../constants/queueNames.js';
import { getBullMQClient } from './redis.js';
import AppError from '../utils/AppError.js';

let serverAdapter;
let issueAnalyseQueue;
let leaderboardQueue;
let trendingTagsQueue;
let reopenedIssuesQueue;

const bullMQSetup = async () => {
    const connection = getBullMQClient();

    issueAnalyseQueue = new Queue(QUEUES.ISSUE_ANALYSE_QUEUE, {
        connection,
        defaultJobOptions: {
            attempts: 3,
            backoff: {
                type: 'exponential',
                delay: 1000, // 1s, 2s, 4s
            },
            removeOnComplete: {
                age: 24 * 3600, // Keep completed jobs for 24 hours
                count: 1000, // Keep last 1000 completed jobs
            },
            removeOnFail: {
                age: 7 * 24 * 3600, // Keep failed jobs for 7 days
            },
        },
    });

    leaderboardQueue = new Queue(QUEUES.LEADERBOARD_QUEUE, { connection });

    await leaderboardQueue.add(
        'updateLeaderboard',
        {},
        {
            repeat: { every: 5 * 60 * 1000 }, // Every 5 minutes
            removeOnComplete: {
                count: 1,
            },
            removeOnFail: {
                count: 5,
            },
        },
    );

    trendingTagsQueue = new Queue(QUEUES.TRENDING_TAGS_QUEUE, { connection });

    await trendingTagsQueue.add(
        'updateTrendingTags',
        {},
        {
            repeat: { every: 30 * 60 * 1000 }, // Every 30 minutes
            removeOnComplete: {
                count: 1,
            },
            removeOnFail: {
                count: 5,
            },
        },
    );

    reopenedIssuesQueue = new Queue(QUEUES.REOPENED_ISSUES_QUEUE, { connection });
    await reopenedIssuesQueue.add(
        'checkReopenedIssues',
        {},
        {
            repeat: { every: 30 * 60 * 1000 }, // Every 30 minutes
            removeOnComplete: {
                count: 1,
            },
            removeOnFail: {
                count: 5,
            },
        },
    );

    serverAdapter = new ExpressAdapter();

    serverAdapter.setBasePath('/admin/queues');

    createBullBoard({
        queues: [
            new BullMQAdapter(issueAnalyseQueue),
            new BullMQAdapter(leaderboardQueue),
            new BullMQAdapter(trendingTagsQueue),
            new BullMQAdapter(reopenedIssuesQueue),
        ],
        serverAdapter,
    });
};

const getServerAdapter = () => {
    if (!serverAdapter) {
        throw new AppError('BullMQ server adapter not initialized.', 500);
    }
    return serverAdapter;
};

const getIssueAnalyseQueue = () => {
    if (!issueAnalyseQueue) {
        throw new AppError('Issue Analyse Queue not initialized.', 500);
    }
    return issueAnalyseQueue;
};

const getLeaderboardQueue = () => {
    if (!leaderboardQueue) {
        throw new AppError('Leaderboard Queue not initialized.', 500);
    }
    return leaderboardQueue;
};

const getTrendingTagsQueue = () => {
    if (!trendingTagsQueue) {
        throw new AppError('Trending Tags Queue not initialized.', 500);
    }
    return trendingTagsQueue;
};
const getReopenedIssuesQueue = () => {
    if (!reopenedIssuesQueue) {
        throw new AppError('Reopened Issues Queue not initialized.', 500);
    }
    return reopenedIssuesQueue;
};

const addJobsToQueue = async (jobName, data, queueInstance) => {
    await queueInstance.add(jobName, data);
};

export {
    bullMQSetup,
    getServerAdapter,
    getIssueAnalyseQueue,
    getLeaderboardQueue,
    getTrendingTagsQueue,
    getReopenedIssuesQueue,
    addJobsToQueue,
};
