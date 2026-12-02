import validator from 'validator';
import mongoose from 'mongoose';

const issuesSchema = mongoose.Schema(
    {
        title: {
            type: String,
            required: [true, 'Title is required'],
            validate: {
                validator: (value) => {
                    return validator.isLength(value, { min: 10, max: 100 });
                },
                message: 'Title name should be between 10 and 100 characters',
            },
        },
        description: {
            type: String,
            required: [true, 'Description is required'],
            validate: {
                validator: (value) => {
                    return validator.isLength(value, { min: 20 });
                },
                message: 'Description should be longer than 20 characters',
            },
        },
        location: {
            type: {
                type: String,
                enum: ['Point'],
                default: 'Point',
            },
            coordinates: {
                type: [Number],
                required: true,
                validate: {
                    validator: (value) => value.length === 2,
                    message: 'Coordinates must be an array of [longitude, latitude]',
                },
            },
            address: {
                type: String,
                default: null,
                required: true,
            },
            details: {
                type: Object,
                default: null,
                required: true,
            },
        },
        embedding: {
            type: [Number],
        },

        createdBy: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'User',
            required: true,
        },
        status: {
            type: String,
            enum: {
                values: ['open', 'resolved', 'reopened'],
                message: 'Status can only be open, resolved or reopened',
            },
            default: 'open',
        },
        votes: {
            type: Number,
            default: 0,
        },
        isResolved: {
            type: Boolean,
            default: false,
        },
        resolutionHistory: [
            {
                resolvedBy: {
                    type: mongoose.Schema.Types.ObjectId,
                    ref: 'User',
                },
                resolvedAt: {
                    type: Date,
                },
                reopenedAt: {
                    type: Date,
                    default: null,
                },
                avgRatingForReopenedIssue: {
                    type: Number,
                    min: [1, 'Average rating should be greater than or equal to 1'],
                    max: [5, 'Average rating should be less than or equal to 5'],
                    default: null,
                },
                resolutionComment: {
                    type: String,
                    default: null,
                },
            },
        ],
        ratingsCount: {
            type: Number,
            default: 0,
        },
        totalRating: {
            type: Number,
            default: 0,
        },
        averageRating: {
            type: Number,
            min: [1, 'Average rating should be greater than or equal to 1'],
            max: [5, 'Average rating should be less than or equal to 5'],
            default: null,
        },
        currentRatingCycle: {
            type: Number,
            default: 1,
        },
        reopenedCount: {
            type: Number,
            default: 0,
        },
        imageURI: {
            type: String,
            default: null,
        },
        cloudinaryPublicId: {
            type: String,
            default: null,
        },
        priorityScore: {
            type: Number,
            default: 0,
        },
        isAnalysed: {
            type: Boolean,
            default: false,
        },
        analysisResult: {
            status: {
                type: String,
                enum: ['valid', 'invalid', 'duplicate'],
                default: null,
            },
            reason: {
                type: String,
                default: null,
            },
            domain: {
                type: mongoose.Schema.Types.ObjectId,
                ref: 'Domain',
                default: null,
            },
            severity: {
                type: Number,
                min: [1, 'Severity should be greater than or equal to 1'],
                max: [5, 'Severity should be less than or equal to 5'],
                default: null,
            },
            tags: {
                type: [String],
                default: [],
            },
            summary: {
                type: String,
                default: null,
            },
            duplicateIssueId: {
                type: mongoose.Schema.Types.ObjectId,
                ref: 'Issues',
                default: null,
            },
        },
        expiresAt: {
            type: Date,
            default: null,
        },
    },
    { timestamps: true },
);

issuesSchema.index({ location: '2dsphere' });
issuesSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 900 }); //delete after 15 minutes of expiry time
issuesSchema.index({ 'analysisResult.status': 1 });
issuesSchema.index({ 'analysisResult.domain': 1 });
issuesSchema.index({ 'analysisResult.tags': 1 });
issuesSchema.index({ isResolved: 1, averageRating: 1 });
issuesSchema.index({ votes: -1 });
issuesSchema.index({
    createdAt: -1,
    _id: -1,
});
export default mongoose.model('Issues', issuesSchema);

//if isValid is false or isDuplicate is true, set expiresAt to current time so that the issue gets automatically deleted
