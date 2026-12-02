import Domain from '../models/Domain.js';
import Issue from '../models/Issue.js';
import AppError from '../utils/AppError.js';
import { getRedisClient } from '../config/redis.js';
import mongoose from 'mongoose';

export const createDomain = async (req, res) => {
    const { name, description } = req.body;

    const domainExists = await Domain.exists({ name: name.toLowerCase() });

    if (domainExists) {
        throw new AppError('Domain already exists', 400);
    }

    const newDomain = await Domain.create({ name: name.toLowerCase(), description });

    // Cache the new domain in Redis and check for duplicates before saving to MongoDB
    const redisClient = getRedisClient();
    if (redisClient)
        await redisClient.hset('domains', name.toLowerCase(), newDomain._id.toString());

    res.status(201).json({
        success: true,
        message: 'Domain created successfully',
    });
};

export const getDomains = async (req, res) => {
    const domains = await Domain.find({});

    res.status(200).json({
        success: true,
        message: 'Domains fetched successfully',
        data: domains,
    });
};

export const deleteDomain = async (req, res) => {
    const id = req.params.id;

    //validate mongoose format for taskId
    const isValid = mongoose.Types.ObjectId.isValid(id);
    if (!isValid) {
        throw new AppError('Invalid Mongoose ObjectID', 400);
    }

    const domain = await Domain.findById(id);
    if (!domain) {
        throw new AppError('Domain not found', 404);
    }

    await Domain.findByIdAndDelete(id);

    //remove from redis cache
    const redisClient = getRedisClient();
    if (redisClient) await redisClient.hdel('domains', domain.name.toLowerCase());

    res.status(200).json({
        success: true,
        message: 'Domain deleted successfully',
    });
};

export const resolveIssue = async (req, res) => {
    const issueId = req.params.id;
    const { resolutionComment } = req.body;

    //validate mongoose format for issueId
    const isValid = mongoose.Types.ObjectId.isValid(issueId);
    if (!isValid) {
        throw new AppError('Invalid Mongoose ObjectID', 400);
    }

    const adminDomain = req.user.domain;

    const issue = await Issue.findById(issueId).select(
        'isResolved isAnalysed analysisResult.status analysisResult.domain',
    );

    if (!issue) {
        throw new AppError('Issue not found', 404);
    }

    if (issue.isResolved) {
        throw new AppError('Issue is already resolved', 400);
    }

    if (!issue.isAnalysed) {
        throw new AppError('Issue is not analysed yet, Unable to resolve issue', 400);
    }

    if (issue.analysisResult.status !== 'valid') {
        throw new AppError('Issue is not valid, Unable to resolve issue', 400);
    }

    if (issue.analysisResult.domain.toString() !== adminDomain && req.user.role !== 'superadmin') {
        throw new AppError(
            'Issue domain does not match admin domain, Unable to resolve issue',
            403,
        );
    }

    await Issue.findByIdAndUpdate(issueId, {
        isResolved: true,
        status: 'resolved',
        $push: {
            resolutionHistory: {
                resolvedBy: req.user.id,
                resolvedAt: new Date(),
                resolutionComment: resolutionComment,
            },
        },
    });

    await getRedisClient().del('avgResolutionTime', 'countByResolution');

    res.status(200).json({
        success: true,
        message: 'Issue resolved successfully',
    });
};
