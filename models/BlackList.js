import mongoose from 'mongoose';
const blacklistSchema = new mongoose.Schema(
    {
        token: {
            type: String,
            required: true,
        },
        expiresAt: {
            type: Date,
            required: true,
        },
    },
    { timestamps: true },
);

blacklistSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
blacklistSchema.index({ token: 1 });
export default mongoose.model('Blacklist', blacklistSchema);
