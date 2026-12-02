import { v2 as cloudinary } from 'cloudinary';
import Issues from '../models/Issue.js';
import AppError from '../utils/AppError.js';
import axios from 'axios';
import Domain from '../models/Domain.js';
import Votes from '../models/Vote.js';
import Rating from '../models/Rating.js';
import { getRedisClient } from '../config/redis.js';
import { getIssueAnalyseQueue, addJobsToQueue } from '../config/bullmq.js';
import { v4 as uuidv4 } from 'uuid';
import fs from 'fs/promises';
import mongoose from 'mongoose';
import logger from '../utils/logger.js';

// Using public Nominatim for geocoding (address => to latitude and longitude)
async function geocode(address) {
    try {
        const response = await axios.get(
            'https://nominatim.openstreetmap.org/search',

            {
                params: {
                    q: address,
                    format: 'json',
                    limit: 1,
                    addressdetails: 1,
                },
                headers: {
                    'User-Agent': `YourApp/1.0 (${process.env.EMAIL_ADDRESS})`, // Required!
                },
            },
        );

        if (response.data.length === 0) {
            throw new AppError('Invalid address. Try again.', 400);
        }

        const result = response.data[0];
        return {
            displayName: result.display_name,
            lat: parseFloat(result.lat),
            lon: parseFloat(result.lon),
            address: result.address,
        };
    } catch (error) {
        logger.error({ err: error }, 'Geocoding failed');
        if (error instanceof AppError) {
            throw error;
        }
        throw new AppError(`Error in geocoding address: ${error.message}`, 500);
    }
}

//create issue
export const createIssue = async (req, res) => {
    const { title, description, location } = req.body;
    logger.info({ title, location }, 'Issue received');

    let issue = null;
    let cloudinaryResponse = null;
    try {
        //get coordinates from location using geocoding
        const locationData = await geocode(location);
        logger.info({ address: locationData.displayName }, 'Geocoded location');

        if (req.file) {
            logger.info('Uploading to Cloudinary');
            cloudinaryResponse = await cloudinary.uploader.upload(req.file.path, {
                folder: 'CitySpeaks/issueImages',
            });
            logger.info({ publicId: cloudinaryResponse.public_id }, 'Cloudinary upload success');
        }

        issue = await Issues.create({
            title,
            description,
            imageURI: cloudinaryResponse?.secure_url || null,
            cloudinaryPublicId: cloudinaryResponse?.public_id || null,
            location: {
                type: 'Point',
                coordinates: [locationData.lon, locationData.lat],
                address: locationData.displayName,
                details: locationData.address,
            },
            createdBy: req.user.id,
        });

        //fetch domain list from redis cache, if not found fetch from MongoDB
        const redisClient = getRedisClient();

        let domains = {};
        if (redisClient) {
            domains = await redisClient.hgetall('domains');
            if (!domains || Object.keys(domains).length === 0) {
                const allDomains = await Domain.find({}).select('name _id');
                if (allDomains.length > 0) {
                    domains = Object.fromEntries(
                        allDomains.map((domain) => [
                            domain.name.toLowerCase(),
                            domain._id.toString(),
                        ]),
                    );
                    await Promise.all(
                        allDomains.map((domain) =>
                            redisClient.hset(
                                'domains',
                                domain.name.toLowerCase(),
                                domain._id.toString(),
                            ),
                        ),
                    );
                }
            }
        }

        const roomId = uuidv4();

        await getRedisClient().set(`roomExists:${roomId}`, '1', 'EX', 86400); // 24hr

        //data to be sent to queue
        const data = {
            issue: {
                _id: issue._id,
                title: issue.title,
                description: issue.description,
                location: issue.location,
            },
            locationData: { lon: locationData.lon, lat: locationData.lat },
            domains,
            roomId,
        };

        const issueAnalyseQueue = getIssueAnalyseQueue();
        await addJobsToQueue('Issue Analysis', data, issueAnalyseQueue);
        logger.info({ issueId: issue._id, roomId }, 'Job added to queue for issue analysis');

        res.status(201).json({
            success: true,
            message:
                'Issue is under analysis, checking for validity and duplicates. Join room ID for updates on issue status',
            data: { roomId },
        });
    } catch (error) {
        if (!issue && cloudinaryResponse?.public_id) {
            await cloudinary.uploader.destroy(cloudinaryResponse.public_id); // Delete the uploaded image if there's an error
        }
        // Rethrow the error
        throw error;
    } finally {
        try {
            if (req?.file) {
                await fs.unlink(req.file.path);
            }
        } catch (error) {
            logger.error({ err: error }, 'Error cleaning up temp file');
        }
    }
};

export const voteIssue = async (req, res) => {
    const issueId = req.params.id;
    const userId = req.user.id;

    if (!mongoose.Types.ObjectId.isValid(issueId)) {
        throw new AppError('Invalid issue id', 400);
    }
    const session = await mongoose.startSession();
    session.startTransaction();

    try {
        const issueExists = await Issues.findOne({ _id: issueId }).session(session);
        if (!issueExists) {
            throw new AppError('Issue not found', 404);
        }
        if (!issueExists.isAnalysed || issueExists.analysisResult.status !== 'valid')
            throw new AppError('Issue is not analysed yet', 400);

        const checkAlreadyVoted = await Votes.findOne({ issueId, userId }).session(session);
        if (checkAlreadyVoted) {
            await Votes.findOneAndDelete({ issueId, userId }, { session });
            await Issues.findByIdAndUpdate(issueId, { $inc: { votes: -1 } }, { session });
            await session.commitTransaction();
            await getRedisClient().del('mostVotedIssues');

            return res.status(200).json({
                success: true,
                message: 'You have removed your vote successfully',
            });
        }
        await Votes.create([{ issueId, userId }], { session });

        await Issues.findByIdAndUpdate(issueId, { $inc: { votes: 1 } }, { session });

        await session.commitTransaction();

        await getRedisClient().del('mostVotedIssues');

        res.status(200).json({
            success: true,
            message: 'You have voted successfully',
        });
    } catch (error) {
        await session.abortTransaction();
        if (error instanceof AppError) {
            throw error;
        }
        throw new AppError(`Error in voting for issue: ${error.message}`, 500);
    } finally {
        session.endSession();
    }
};

export const rateIssue = async (req, res) => {
    const issueId = req.params.id;
    const { rating } = req.body;
    const userId = req.user.id;

    if (!mongoose.Types.ObjectId.isValid(issueId)) {
        throw new AppError('Invalid issue id', 400);
    }

    const session = await mongoose.startSession();
    try {
        session.startTransaction();

        const issueExists = await Issues.findOne({ _id: issueId }).session(session);
        if (!issueExists) {
            throw new AppError('Issue not found', 404);
        }
        if (!issueExists.isResolved) throw new AppError('Issue is not resolved yet', 400);

        const checkAlreadyRated = await Rating.findOne({
            issueId,
            userId,
            ratingCycle: issueExists.currentRatingCycle,
        }).session(session);

        if (checkAlreadyRated) {
            throw new AppError('You have already rated this issue', 400);
        }
        const [ratings] = await Rating.create(
            [{ issueId, userId, rating, ratingCycle: issueExists.currentRatingCycle }],
            { session },
        );
        await Issues.findByIdAndUpdate(
            issueId,
            { $inc: { totalRating: rating, ratingsCount: 1 } },
            { session },
        );

        const avgRating = (issueExists.totalRating + rating) / (issueExists.ratingsCount + 1);
        await Issues.findByIdAndUpdate(
            issueId,
            { $set: { averageRating: avgRating } },
            { session },
        );

        await session.commitTransaction();

        res.status(201).json({
            success: true,
            message: 'Issue rated successfully',
            data: ratings,
        });
    } catch (error) {
        await session.abortTransaction();
        throw error;
    } finally {
        session.endSession();
    }
};
