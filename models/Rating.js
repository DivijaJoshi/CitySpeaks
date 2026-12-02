import mongoose from 'mongoose';

const ratingSchema = new mongoose.Schema(
    {
        userId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'User',
            required: true,
        },
        issueId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'Issues',
            required: true,
        },
        rating: {
            type: Number,
            required: true,
            min: 1,
            max: 5,
        },
        ratingCycle: {
            type: Number,
            default: 1,
        },
    },
    { timestamps: true },
);

ratingSchema.index({ issueId: 1, userId: 1 }, { unique: true });
ratingSchema.index({ issueId: 1, ratingCycle: 1 });

export default mongoose.model('Rating', ratingSchema);
